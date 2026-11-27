create table public.room_messages (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms on delete cascade,
  seq bigint not null check(seq>0),
  sender_id uuid not null references auth.users on delete cascade,
  request_id uuid not null,
  original text not null check(length(btrim(original)) between 1 and 2000),
  language text not null check(language in ('ko','en','ja','zh-CN','zh-TW','zh-Hans','zh-Hant')),
  translations jsonb not null default '{}',
  unique(room_id,seq), unique(room_id,sender_id,request_id)
);
create table public.room_actions (
  room_id uuid not null references public.rooms on delete cascade,
  actor_id uuid not null references auth.users on delete cascade,
  target_id uuid not null references auth.users on delete cascade,
  kind text not null check(kind in ('leave','block','report')),
  reason text not null check(length(reason)<=1000),
  created_at timestamptz not null default now(),
  primary key(room_id,actor_id,kind)
);
alter table public.room_actions enable row level security;
alter table public.room_messages enable row level security;
create policy messages_for_members on public.room_messages for select to authenticated using(public.can_read_room(room_id));
revoke all on public.room_actions,public.room_messages from anon,authenticated;
grant select on public.room_messages to authenticated;

create function public.send_room_message(p_room uuid,p_request uuid,p_original text,p_language text,p_translations jsonb)
returns public.room_messages language plpgsql security definer set search_path = '' as $$
declare r public.rooms; m public.room_messages;
begin
  select * into strict r from public.rooms where id=p_room for update;
  if not public.can_read_room(p_room) then raise insufficient_privilege; end if;
  select * into m from public.room_messages where room_id=p_room and sender_id=auth.uid() and request_id=p_request;
  if found then return m; end if;
  update public.rooms set last_seq=last_seq+1 where id=p_room returning last_seq into r.last_seq;
  insert into public.room_messages(room_id,seq,sender_id,request_id,original,language,translations)
  values(p_room,r.last_seq,auth.uid(),p_request,p_original,p_language,'{}') returning * into m;
  return m;
end $$;
create function public.save_room_translation(p_room uuid,p_message uuid,p_actor uuid,p_locale text,p_text text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.rooms where id=p_room and closed_at is null for update;
  if not found or not exists(select from public.room_members where room_id=p_room and user_id=p_actor and left_at is null) then
    raise insufficient_privilege;
  end if;
  update public.room_messages set translations=translations || jsonb_build_object(p_locale,p_text)
    where id=p_message and room_id=p_room;
  return found;
end $$;
revoke all on function public.save_room_translation(uuid,uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.save_room_translation(uuid,uuid,uuid,text,text) to service_role;
create function public.room_action(p_room uuid,p_kind text,p_reason text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare peer uuid;
begin
  perform 1 from public.rooms where id=p_room for update;
  if not exists(select from public.room_members where room_id=p_room and user_id=auth.uid()) then raise insufficient_privilege; end if;
  select user_id into strict peer from public.room_members where room_id=p_room and user_id<>auth.uid();
  insert into public.room_actions values(p_room,auth.uid(),peer,p_kind,p_reason,now())
    on conflict(room_id,actor_id,kind) do update set reason=excluded.reason,created_at=excluded.created_at
    where excluded.kind='report' and public.room_actions.reason<>excluded.reason;
  if p_kind='block' then
    insert into public.companion_blocks values(auth.uid(),peer) on conflict do nothing;
    update public.rooms r set closed_at=now() where closed_at is null
      and exists(select from public.room_members m where m.room_id=r.id and m.user_id=auth.uid())
      and exists(select from public.room_members m where m.room_id=r.id and m.user_id=peer);
  end if;
  if p_kind in ('leave','block') then
    update public.room_members set left_at=coalesce(left_at,now()) where room_id=p_room and user_id=auth.uid();
    update public.rooms set closed_at=coalesce(closed_at,now()) where id=p_room;
  end if;
  return true;
end $$;
revoke all on function public.send_room_message(uuid,uuid,text,text,jsonb),public.room_action(uuid,text,text) from public,anon;
grant execute on function public.send_room_message(uuid,uuid,text,text,jsonb),public.room_action(uuid,text,text) to authenticated;
do $$ begin
  if exists(select from pg_publication where pubname='supabase_realtime') and
     not exists(select from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='room_messages') then
    alter publication supabase_realtime add table public.room_messages;
  end if;
end $$;
