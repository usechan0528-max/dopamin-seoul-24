create table public.companion_listings (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users on delete cascade,
  request_id uuid not null,
  source_plan_id uuid,
  shared_segment jsonb not null,
  language text not null check(language in ('ko','en','ja','zh-CN','zh-TW','zh-Hans','zh-Hant')),
  deadline timestamptz not null,
  matched boolean not null default false,
  unique(owner_id,request_id)
);
create table public.companion_applications (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null references public.companion_listings on delete cascade,
  applicant_id uuid not null references auth.users on delete cascade,
  unique(listing_id, applicant_id)
);
create table public.rooms (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null unique references public.companion_listings on delete cascade,
  shared_segment jsonb not null,
  shared_version integer not null default 1,
  last_seq bigint not null default 0,
  closed_at timestamptz
);
create table public.room_members (
  room_id uuid not null references public.rooms on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  left_at timestamptz,
  primary key(room_id,user_id)
);
create table public.companion_blocks (
  actor_id uuid not null references auth.users on delete cascade,
  target_id uuid not null references auth.users on delete cascade,
  primary key(actor_id,target_id)
);
alter table public.companion_blocks enable row level security;
revoke all on public.companion_blocks from public,anon,authenticated;
create function public.companion_pair_blocked(a uuid,b uuid) returns boolean
language sql stable set search_path = '' as $$
  select exists(select from public.companion_blocks
    where (actor_id=a and target_id=b) or (actor_id=b and target_id=a))
$$;
revoke all on function public.companion_pair_blocked(uuid,uuid) from public,anon,authenticated;
alter table public.companion_listings enable row level security;
alter table public.companion_applications enable row level security;
alter table public.rooms enable row level security;
alter table public.room_members enable row level security;

create function public.can_read_room(p_room uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.room_members m join public.rooms r on r.id=m.room_id
    where r.id=p_room and r.closed_at is null and m.user_id=auth.uid() and m.left_at is null
    and exists(select from public.room_members peer where peer.room_id=r.id and peer.user_id<>m.user_id and peer.left_at is null
        and not public.companion_pair_blocked(m.user_id,peer.user_id)))
$$;
create policy active_rooms on public.rooms for select to authenticated using(public.can_read_room(id));
create policy active_members on public.room_members for select to authenticated using(public.can_read_room(room_id));
-- Only the RPC returns public listing data. Applicant and owner IDs stay private.
revoke all on public.rooms,public.room_members,public.companion_listings,public.companion_applications from anon,authenticated;
grant select on public.rooms,public.room_members to authenticated;

create function public.publish_listing(p_plan uuid,p_segment text,p_request uuid,p_language text,p_deadline timestamptz)
returns uuid language plpgsql security definer set search_path = '' as $$
declare me uuid:=auth.uid(); existing uuid; seg jsonb;
begin
  if me is null then raise insufficient_privilege; end if;
  select id into existing from public.companion_listings where owner_id=me and request_id=p_request;
  if found then return existing; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_plan::text || ':' || p_segment,0));
  select id into existing from public.companion_listings where owner_id=me and source_plan_id=p_plan
    and shared_segment->>'id'=p_segment and not matched and deadline>clock_timestamp();
  if found then return existing; end if;
  select s into seg from public.private_plans p cross join lateral jsonb_array_elements(p.state->'selected'->'segments') s
   where p.id=p_plan and p.owner_id=me and s->>'id'=p_segment and s->>'kind'='meal';
  if seg is null then raise insufficient_privilege; end if;
  if p_deadline <= clock_timestamp() then raise exception 'deadline passed' using errcode='P0001'; end if;
  insert into public.companion_listings(owner_id,source_plan_id,request_id,shared_segment,language,deadline)
  values(me,p_plan,p_request,jsonb_build_object('id',seg->>'id','kind','meal','placeId',seg->>'to','startAt',seg->>'startAt','endAt',seg->>'endAt','costWon',seg->'costWon'),p_language,p_deadline)
  on conflict(owner_id,request_id) do update set request_id=excluded.request_id returning id into existing;
  return existing;
end $$;
create function public.apply_listing(p_id uuid) returns uuid language plpgsql security definer set search_path = '' as $$
declare l public.companion_listings; result uuid;
begin
  select * into strict l from public.companion_listings where id=p_id for update;
  if auth.uid() is null or auth.uid()=l.owner_id or public.companion_pair_blocked(auth.uid(),l.owner_id) then raise insufficient_privilege; end if;
  select id into result from public.companion_applications where listing_id=p_id and applicant_id=auth.uid();
  if found then return result; end if;
  if l.matched or l.deadline<=clock_timestamp() then raise exception 'closed'; end if;
  insert into public.companion_applications(listing_id,applicant_id) values(p_id,auth.uid()) returning id into result;
  return result;
end $$;
create function public.approve_application(p_id uuid) returns uuid language plpgsql security definer set search_path = '' as $$
declare a public.companion_applications; l public.companion_listings; rid uuid;
begin
  select * into strict a from public.companion_applications where id=p_id;
  select * into strict l from public.companion_listings where id=a.listing_id for update;
  if auth.uid() is distinct from l.owner_id or public.companion_pair_blocked(l.owner_id,a.applicant_id) then raise insufficient_privilege; end if;
  select r.id into rid from public.rooms r join public.room_members m on m.room_id=r.id
  where r.listing_id=l.id and m.user_id=a.applicant_id;
  if found then return rid; end if;
  if l.matched or l.deadline<=clock_timestamp() then raise exception 'closed'; end if;
  insert into public.rooms(listing_id,shared_segment) values(l.id,l.shared_segment) returning id into rid;
  insert into public.room_members(room_id,user_id) values(rid,l.owner_id),(rid,a.applicant_id);
  update public.companion_listings set matched=true where id=l.id;
  return rid;
end $$;
create function public.browse_listings() returns jsonb language sql stable security definer set search_path = '' as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',l.id,'segment',l.shared_segment,'language',l.language,
  'deadline',l.deadline,'mine',l.owner_id=auth.uid(),'status',case when l.matched then 'matched' when l.deadline<=now() then 'expired' else 'open' end,
  'applied',exists(select from public.companion_applications a where a.listing_id=l.id and a.applicant_id=auth.uid()),
  'applications',case when l.owner_id=auth.uid() then (select coalesce(jsonb_agg(a.id order by a.id),'[]') from public.companion_applications a where a.listing_id=l.id) else '[]'::jsonb end,
  'roomId',(select r.id from public.rooms r where r.listing_id=l.id and public.can_read_room(r.id))) order by l.deadline),'[]')
 from public.companion_listings l where auth.uid() is not null and not public.companion_pair_blocked(auth.uid(),l.owner_id) and
 (l.owner_id=auth.uid() or (not l.matched and l.deadline>now()) or exists(select from public.companion_applications a where a.listing_id=l.id and a.applicant_id=auth.uid()))
$$;
revoke all on function public.can_read_room(uuid),public.publish_listing(uuid,text,uuid,text,timestamptz),public.apply_listing(uuid),public.approve_application(uuid),public.browse_listings() from public,anon;
grant execute on function public.can_read_room(uuid),public.publish_listing(uuid,text,uuid,text,timestamptz),public.apply_listing(uuid),public.approve_application(uuid),public.browse_listings() to authenticated;
