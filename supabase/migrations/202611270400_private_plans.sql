create table public.private_plans (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  version integer not null check (version > 0),
  state jsonb not null check (jsonb_typeof(state) = 'object' and state ? 'snapshotId'),
  unique (id, owner_id)
);

create table public.private_plan_versions (
  plan_id uuid not null,
  owner_id uuid not null,
  request_id uuid not null,
  base_version integer not null,
  version integer not null check (base_version >= 0 and version = base_version + 1),
  state jsonb not null,
  primary key (plan_id, version),
  foreign key (plan_id, owner_id) references public.private_plans(id, owner_id) on delete cascade,
  unique (owner_id, request_id)
);

alter table public.private_plans enable row level security;
alter table public.private_plan_versions enable row level security;
create policy read_own_plans on public.private_plans for select to authenticated
  using (owner_id = (select auth.uid()));
create policy read_own_versions on public.private_plan_versions for select to authenticated
  using (owner_id = (select auth.uid()));
revoke all on public.private_plans, public.private_plan_versions from public, anon, authenticated;
grant select on public.private_plans, public.private_plan_versions to authenticated;
grant select, insert, update on public.private_plans to service_role;
grant select, insert on public.private_plan_versions to service_role;

-- The server passes the authenticated user and its own computed state.
create function public.write_private_plan(
  p_owner uuid, p_plan uuid, p_request uuid, p_base integer, p_state jsonb
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  previous public.private_plan_versions;
  current_version integer;
  target uuid := p_plan;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_owner::text || p_request::text, 0));
  select * into previous from public.private_plan_versions
    where owner_id = p_owner and request_id = p_request;
  if found then
    if previous.base_version <> p_base or
       (p_plan is null and previous.base_version <> 0) or
       (p_plan is not null and previous.plan_id <> p_plan) then
      return jsonb_build_object('code', 'request_id_reused');
    end if;
    return previous.state || jsonb_build_object('id', previous.plan_id, 'version', previous.version);
  end if;

  if p_plan is null then
    if p_base is distinct from 0 then raise exception 'invalid initial version'; end if;
    insert into public.private_plans(owner_id, version, state)
      values(p_owner, 1, p_state) returning id into target;
  else
    select version into current_version from public.private_plans
      where id = p_plan and owner_id = p_owner for update;
    if not found then return jsonb_build_object('code', 'not_found'); end if;
    if current_version is distinct from p_base then
      return jsonb_build_object('code', 'version_conflict', 'currentVersion', current_version);
    end if;
    update public.private_plans set version = p_base + 1, state = p_state where id = target;
  end if;

  insert into public.private_plan_versions(plan_id, owner_id, request_id, base_version, version, state)
    values(target, p_owner, p_request, p_base, p_base + 1, p_state);
  return p_state || jsonb_build_object('id', target, 'version', p_base + 1);
end;
$$;
revoke all on function public.write_private_plan(uuid,uuid,uuid,integer,jsonb) from public, anon, authenticated;
grant execute on function public.write_private_plan(uuid,uuid,uuid,integer,jsonb) to service_role;
