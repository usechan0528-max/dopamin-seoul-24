create table public.proposal_votes (
  room_id uuid, version integer, user_id uuid not null references auth.users on delete cascade,
  primary key(room_id,version,user_id),
  foreign key(room_id,version) references public.room_proposals on delete cascade
);
create table public.shared_agreements (
  room_id uuid primary key, id uuid not null unique default gen_random_uuid(), version integer not null,
  foreign key(room_id,version) references public.room_proposals on delete cascade
);
alter table public.proposal_votes enable row level security;
alter table public.shared_agreements enable row level security;
revoke all on public.proposal_votes,public.shared_agreements from public,anon,authenticated;
create function public.proposal_state(p_room uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare r public.rooms; h public.chat_help; proposal jsonb; agreement jsonb;
begin
  r:=public.require_proposal_room(p_room);
  select * into h from public.chat_help where room_id=p_room;
  select jsonb_build_object('version',p.version,'card',p.card,'rejected',p.rejected,
    'accepted',exists(select from public.proposal_votes v where v.room_id=p_room and v.version=p.version and v.user_id=auth.uid()),
    'votes',(select count(*) from public.proposal_votes v where v.room_id=p_room and v.version=p.version)) into proposal
    from public.room_proposals p where p.room_id=p_room and p.version=h.latest and p.epoch=h.epoch
      and p.shared_version=r.shared_version and cardinality(h.enabled)=2;
  select jsonb_build_object('id',a.id,'version',a.version,'card',p.card) into agreement from public.shared_agreements a
    join public.room_proposals p using(room_id,version) where a.room_id=p_room;
  return jsonb_build_object('enabled',coalesce(auth.uid()=any(h.enabled),false),'both',coalesce(cardinality(h.enabled)=2,false),
    'proposal',proposal,'agreement',agreement,'pending',coalesce(cardinality(h.enabled)=2 and h.processed<r.last_seq,false));
end $$;
create function public.decide_proposal(p_room uuid,p_version integer,p_accept boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare state jsonb; p jsonb;
begin
  state:=public.proposal_state(p_room);
  p:=state->'proposal';
  if (p->>'version')::integer is distinct from p_version or (p_accept and (p->>'rejected')::boolean)
    or (state->>'pending')::boolean or (p_accept and p->'card'->>'question' is not null) then
    return state||'{"conflict":true}'::jsonb;
  end if;
  if (state->'agreement'->>'version')::integer=p_version then
    return state||jsonb_build_object('conflict',not p_accept);
  end if;
  if p_accept then
    insert into public.proposal_votes values(p_room,p_version,auth.uid()) on conflict do nothing;
    if 2=(select count(*) from public.proposal_votes where room_id=p_room and version=p_version) then
      insert into public.shared_agreements(room_id,version) values(p_room,p_version)
        on conflict(room_id) do update set version=excluded.version;
    end if;
  else
    update public.room_proposals set rejected=true where room_id=p_room and version=p_version;
  end if;
  return public.proposal_state(p_room);
end $$;
revoke all on function public.proposal_state(uuid),public.decide_proposal(uuid,integer,boolean) from public,anon,authenticated;
grant execute on function public.proposal_state(uuid),public.decide_proposal(uuid,integer,boolean) to authenticated;

