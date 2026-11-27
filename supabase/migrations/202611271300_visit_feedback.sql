-- A visit is scoped to its selected plan. Deleting the review keeps its completion.
create table public.visit_feedback (
  plan_id uuid not null,
  owner_id uuid not null,
  segment_id text not null,
  selected_version integer not null,
  rating smallint check (rating between 1 and 5),
  reason text check (reason in ('stroll', 'long_walk', 'wait')),
  note text check (char_length(note) <= 140),
  primary key (plan_id, segment_id),
  foreign key (plan_id, owner_id) references public.private_plans(id, owner_id) on delete cascade,
  foreign key (plan_id, selected_version) references public.private_plan_versions(plan_id, version) on delete cascade,
  check (rating is not null or (reason is null and note is null))
);
create index visit_feedback_owner on public.visit_feedback(owner_id, reason, rating);
alter table public.visit_feedback enable row level security;
create policy read_own_visits on public.visit_feedback for select to authenticated
  using (owner_id = (select auth.uid()));
revoke all on public.visit_feedback from public, anon, authenticated;
grant select on public.visit_feedback to authenticated;

create function public.write_visit_feedback(
  p_plan uuid, p_version integer, p_segment text, p_action text,
  p_rating integer, p_reason text, p_note text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  current_plan public.private_plans;
  kind text;
  visit public.visit_feedback;
begin
  select * into current_plan from public.private_plans
    where id = p_plan and owner_id = auth.uid() for update;
  if not found then return jsonb_build_object('code', 'not_found'); end if;
  if p_version is distinct from current_plan.version then
    return jsonb_build_object('code', 'version_conflict', 'currentVersion', current_plan.version);
  end if;
  select segment->>'kind' into kind from jsonb_array_elements(current_plan.state #> '{selected,segments}') segment
    where segment->>'id' = p_segment;
  if not found then return jsonb_build_object('code', 'unknown_segment'); end if;

  if p_action = 'complete' then
    insert into public.visit_feedback(plan_id, owner_id, segment_id, selected_version)
      values (p_plan, current_plan.owner_id, p_segment, current_plan.version)
      on conflict (plan_id, segment_id) do nothing;
  elsif p_action in ('save', 'delete') then
    if p_action = 'save' and (
      p_rating is null or p_rating not between 1 and 5 or char_length(p_note) > 140 or
      (p_reason is not null and not (
        (p_reason = 'stroll' and kind = 'stroll') or
        (p_reason = 'long_walk' and kind in ('walk','ride')) or
        (p_reason = 'wait' and kind = 'meal')
      ))) then
      return jsonb_build_object('code', 'invalid_feedback');
    end if;
    update public.visit_feedback set
      rating = case when p_action = 'save' then p_rating end,
      reason = case when p_action = 'save' then p_reason end,
      note = case when p_action = 'save' then nullif(btrim(p_note), '') end
      where plan_id = p_plan and segment_id = p_segment;
    if not found then return jsonb_build_object('code', 'completion_required'); end if;
  else
    return jsonb_build_object('code', 'invalid_feedback');
  end if;

  select * into strict visit from public.visit_feedback where plan_id = p_plan and segment_id = p_segment;
  return jsonb_build_object('segment_id', visit.segment_id, 'rating', visit.rating, 'reason', visit.reason, 'note', visit.note);
end;
$$;
revoke all on function public.write_visit_feedback(uuid,integer,text,text,integer,text,text) from public, anon;
grant execute on function public.write_visit_feedback(uuid,integer,text,text,integer,text,text) to authenticated;

-- A revision preview may predate the completion, or a concurrent selection may
-- arrive after the server computed new candidates. Recheck under the plan row lock.
create function public.preserve_completed_visits() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  last_completed bigint;
begin
  if old.state->'selected' is not distinct from new.state->'selected' then return new; end if;
  select max(s.position) into last_completed
    from jsonb_array_elements(old.state #> '{selected,segments}') with ordinality as s(segment, position)
    join public.visit_feedback v on v.plan_id = old.id and v.segment_id = s.segment->>'id';
  if last_completed is not null and exists (
    select 1 from jsonb_array_elements(old.state #> '{selected,segments}') with ordinality as s(segment, position)
    where s.position <= last_completed and
      (new.state #> '{selected,segments}')->(s.position::integer - 1) is distinct from s.segment
  ) then
    raise exception 'selected itinerary changed a completed visit' using errcode = '40001';
  end if;
  return new;
end;
$$;
revoke all on function public.preserve_completed_visits() from public, anon, authenticated;
create trigger preserve_completed_visits before update of state on public.private_plans
  for each row execute function public.preserve_completed_visits();
