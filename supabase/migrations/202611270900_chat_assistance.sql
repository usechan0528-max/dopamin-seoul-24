create table public.chat_help (
  room_id uuid primary key references public.rooms on delete cascade,
  enabled uuid[] not null default '{}',
  epoch bigint not null default 0,
  processed bigint not null default 0,
  latest integer not null default 0
);
create table public.room_proposals (
  room_id uuid references public.rooms on delete cascade,
  version integer not null,
  epoch bigint not null,
  shared_version integer not null,
  first_seq bigint not null,
  last_seq bigint not null,
  card jsonb not null,
  rejected boolean not null default false,
  primary key(room_id,version)
);
alter table public.chat_help enable row level security;
alter table public.room_proposals enable row level security;
revoke all on public.chat_help, public.room_proposals from public, anon, authenticated;

create function public.require_proposal_room(p_room uuid) returns public.rooms
language plpgsql security definer set search_path='' as $$
declare r public.rooms;
begin
  select * into r from public.rooms where id=p_room for update;
  if r.id is null or r.closed_at is not null or not public.can_read_room(p_room) or auth.uid() is null or
    not exists(select from public.room_members where room_id=p_room and user_id=auth.uid() and left_at is null) or
    2<>(select count(*) from public.room_members where room_id=p_room and left_at is null)
  then raise insufficient_privilege; end if;
  return r;
end $$;
create function public.set_chat_help(p_room uuid,p_enabled boolean) returns void
language plpgsql security definer set search_path='' as $$
declare r public.rooms; h public.chat_help;
begin
  r:=public.require_proposal_room(p_room);
  insert into public.chat_help(room_id) values(p_room) on conflict do nothing;
  select * into strict h from public.chat_help where room_id=p_room;
  if p_enabled is distinct from (auth.uid()=any(h.enabled)) then
    update public.chat_help set enabled=case when p_enabled then array_append(enabled,auth.uid()) else array_remove(enabled,auth.uid()) end,
      epoch=epoch+1, processed=r.last_seq where room_id=p_room;
  end if;
end $$;
create function public.assistance_job(p_room uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare r public.rooms; h public.chat_help; prior jsonb; was_rejected boolean; msgs jsonb; upto bigint;
begin
  r:=public.require_proposal_room(p_room);
  select * into h from public.chat_help where room_id=p_room;
  if not found or cardinality(h.enabled)<>2 or h.processed>=r.last_seq then return null; end if;
  upto:=least(h.processed+24,r.last_seq);
  select jsonb_agg(jsonb_build_object('id',id,'seq',seq,'original',original,'language',language,'sender',sender_id) order by seq)
    into msgs from public.room_messages where room_id=p_room and seq>h.processed and seq<=upto;
  select card,rejected into prior,was_rejected from public.room_proposals where room_id=p_room and version=h.latest and epoch=h.epoch and shared_version=r.shared_version;
  return jsonb_build_object('epoch',h.epoch,'after',h.processed,'through',upto,'sharedVersion',r.shared_version,
    'segment',r.shared_segment,'previous',prior,'rejected',coalesce(was_rejected,false),'messages',msgs);
end $$;

-- Only the server can submit a validated card. All room writers lock the same rooms row first.
create function public.finish_chat_help(p_room uuid,p_epoch bigint,p_after bigint,p_through bigint,p_shared integer,p_card jsonb)
returns boolean language plpgsql security definer set search_path='' as $$
declare r public.rooms; h public.chat_help; prior public.room_proposals;
begin
  select * into r from public.rooms where id=p_room for update;
  select * into h from public.chat_help where room_id=p_room;
  if h.room_id is null or r.closed_at is not null or h.epoch<>p_epoch or h.processed<>p_after or cardinality(h.enabled)<>2
    or r.shared_version<>p_shared or p_through<=p_after or p_through>r.last_seq or (p_through<r.last_seq and p_through-p_after<24)
    or 2<>(select count(*) from public.room_members where room_id=p_room and left_at is null and user_id=any(h.enabled))
  then return false; end if;
  select * into prior from public.room_proposals where room_id=p_room and version=h.latest;
  if p_card is not null and (prior.version is null or prior.rejected or prior.shared_version<>p_shared or prior.epoch<>p_epoch or
     (prior.card-'evidence') is distinct from (p_card-'evidence')) then
    h.latest:=h.latest+1;
    insert into public.room_proposals(room_id,version,epoch,shared_version,first_seq,last_seq,card)
      values(p_room,h.latest,p_epoch,p_shared,p_after+1,p_through,p_card);
  end if;
  update public.chat_help set processed=p_through,latest=h.latest where room_id=p_room;
  return true;
end $$;
revoke all on function public.require_proposal_room(uuid),public.set_chat_help(uuid,boolean),public.assistance_job(uuid),
  public.finish_chat_help(uuid,bigint,bigint,bigint,integer,jsonb) from public,anon,authenticated;
grant execute on function public.set_chat_help(uuid,boolean),public.assistance_job(uuid) to authenticated;
grant execute on function public.finish_chat_help(uuid,bigint,bigint,bigint,integer,jsonb) to service_role;

