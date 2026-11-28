-- Phase 10: production user_settings, blocking/reporting RPCs, and pg_net Expo Push dispatcher.

create extension if not exists pg_net;

-- 1. Persistent per-user privacy & notification settings
create table public.user_settings (
  user_id uuid primary key references auth.users (id) on delete cascade,
  show_active_status boolean not null default true,
  match_notifications boolean not null default true,
  safety_notifications boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger user_settings_set_updated_at
before update on public.user_settings
for each row execute function public.set_updated_at();

alter table public.user_settings enable row level security;

create policy user_settings_select_own on public.user_settings
for select to authenticated
using (user_id = (select auth.uid()));

create policy user_settings_insert_own on public.user_settings
for insert to authenticated
with check (user_id = (select auth.uid()));

create policy user_settings_update_own on public.user_settings
for update to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));

grant select, insert, update on table public.user_settings to authenticated;

insert into public.user_settings (user_id)
select u.id from auth.users u
on conflict (user_id) do nothing;

-- Update handle_new_user so every new user gets both profile + user_settings
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  digits text;
begin
  digits := lpad(
    ((abs(hashtext(new.id::text)::bigint) % 900000) + 100000)::text,
    6,
    '0'
  );

  insert into public.profiles (id, nickname, status, last_seen)
  values (new.id, 'some' || digits, 'offline', now())
  on conflict (id) do nothing;

  insert into public.user_settings (user_id)
  values (new.id)
  on conflict (user_id) do nothing;

  return new;
end;
$$;

revoke all on function public.handle_new_user() from public, anon, authenticated;

-- 2. Expo Push Tokens & server-side pg_net Push Dispatcher (for closed-app push delivery)
create table public.push_tokens (
  user_id uuid not null references auth.users (id) on delete cascade,
  expo_push_token text not null check (char_length(trim(expo_push_token)) between 16 and 256),
  platform text not null default 'unknown' check (platform in ('android', 'ios', 'web', 'unknown')),
  updated_at timestamptz not null default now(),
  primary key (user_id, expo_push_token)
);

create trigger push_tokens_set_updated_at
before update on public.push_tokens
for each row execute function public.set_updated_at();

alter table public.push_tokens enable row level security;

create policy push_tokens_own_all on public.push_tokens
for all to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));

grant select, insert, update, delete on table public.push_tokens to authenticated;

create or replace function public.dispatch_expo_push(
  p_recipient_id uuid,
  p_category text,
  p_title text,
  p_body text,
  p_data jsonb default '{}'::jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  tok text;
  allow_match boolean := true;
  allow_safety boolean := true;
begin
  select s.match_notifications, s.safety_notifications
  into allow_match, allow_safety
  from public.user_settings s
  where s.user_id = p_recipient_id;

  if p_category = 'match' and coalesce(allow_match, true) = false then
    return;
  end if;

  if p_category = 'safety' and coalesce(allow_safety, true) = false then
    return;
  end if;

  for tok in
    select pt.expo_push_token
    from public.push_tokens pt
    where pt.user_id = p_recipient_id
  loop
    perform net.http_post(
      url := 'https://exp.host/--/api/v2/push/send',
      headers := '{"Content-Type":"application/json","Accept":"application/json"}'::jsonb,
      body := jsonb_build_object(
        'to', tok,
        'title', p_title,
        'body', p_body,
        'sound', 'default',
        'priority', 'high',
        'channelId', 'some1-alerts-v2',
        'data', p_data
      )
    );
  end loop;
exception
  when others then
    -- Never fail core social/matchmaking transactions if push dispatch encounters an error
    null;
end;
$$;

revoke all on function public.dispatch_expo_push(uuid, text, text, text, jsonb) from public, anon, authenticated;

create or replace function public.on_nudge_push_notify()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  sender_name text;
begin
  select coalesce(
    (select fa.custom_name from public.friend_aliases fa where fa.owner_id = new.recipient_id and fa.friend_id = new.sender_id),
    (select p.nickname from public.profiles p where p.id = new.sender_id),
    'Bir arkadaşın'
  ) into sender_name;

  perform public.dispatch_expo_push(
    new.recipient_id,
    'social',
    'some1',
    sender_name || ' seni dürttü.',
    jsonb_build_object('type', 'nudge', 'senderId', new.sender_id)
  );
  return new;
end;
$$;

revoke all on function public.on_nudge_push_notify() from public, anon, authenticated;

drop trigger if exists nudges_after_insert_push on public.nudges;
create trigger nudges_after_insert_push
after insert on public.nudges
for each row execute function public.on_nudge_push_notify();

create or replace function public.on_chat_invite_push_notify()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  sender_name text;
begin
  select coalesce(
    (select fa.custom_name from public.friend_aliases fa where fa.owner_id = new.recipient_id and fa.friend_id = new.sender_id),
    (select p.nickname from public.profiles p where p.id = new.sender_id),
    'Bir arkadaşın'
  ) into sender_name;

  perform public.dispatch_expo_push(
    new.recipient_id,
    'social',
    'some1 · Sohbet İsteği',
    sender_name || ' sohbet isteği gönderdi. Katılmak için dokun.',
    jsonb_build_object(
      'type', 'chat_invite',
      'inviteId', new.id,
      'conversationId', new.conversation_id,
      'senderId', new.sender_id,
      'senderName', sender_name
    )
  );
  return new;
end;
$$;

revoke all on function public.on_chat_invite_push_notify() from public, anon, authenticated;

drop trigger if exists chat_invites_after_insert_push on public.chat_invites;
create trigger chat_invites_after_insert_push
after insert on public.chat_invites
for each row execute function public.on_chat_invite_push_notify();

create or replace function public.on_match_created_push_notify()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'active' then
    perform public.dispatch_expo_push(
      new.user_one_id,
      'match',
      'some1 · Eşleşme Bulundu',
      'Yeni bir karşılaşma hazır. Tanışma sorusu seni bekliyor.',
      jsonb_build_object('type', 'match_found', 'conversationId', new.conversation_id)
    );
    perform public.dispatch_expo_push(
      new.user_two_id,
      'match',
      'some1 · Eşleşme Bulundu',
      'Yeni bir karşılaşma hazır. Tanışma sorusu seni bekliyor.',
      jsonb_build_object('type', 'match_found', 'conversationId', new.conversation_id)
    );
  end if;
  return new;
end;
$$;

revoke all on function public.on_match_created_push_notify() from public, anon, authenticated;

drop trigger if exists matches_after_insert_push on public.matches;
create trigger matches_after_insert_push
after insert on public.matches
for each row execute function public.on_match_created_push_notify();

-- 3. Blocking, Unblocking, Reporting & Moderation RPCs + Base Grants
grant select, insert, delete on table public.blocks to authenticated;
grant select, insert on table public.reports to authenticated;

create or replace function public.block_user(
  p_target_user_id uuid,
  p_conversation_id uuid default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  active_mid uuid;
begin
  if uid is null then
    raise exception 'Authentication is required';
  end if;

  if p_target_user_id is null or p_target_user_id = uid then
    raise exception 'Invalid block target';
  end if;

  insert into public.blocks (blocker_id, blocked_id)
  values (uid, p_target_user_id)
  on conflict (blocker_id, blocked_id) do nothing;

  -- Remove any existing friendship and private aliases in both directions
  delete from public.friendships
  where (requester_id = uid and addressee_id = p_target_user_id)
     or (requester_id = p_target_user_id and addressee_id = uid);

  delete from public.friend_aliases
  where (owner_id = uid and friend_id = p_target_user_id)
     or (owner_id = p_target_user_id and friend_id = uid);

  -- Decline pending chat invites and clear unread nudges between blocked pair
  update public.chat_invites
  set status = 'declined'
  where status = 'pending'
    and ((sender_id = uid and recipient_id = p_target_user_id)
      or (sender_id = p_target_user_id and recipient_id = uid));

  update public.nudges
  set read_at = now()
  where read_at is null
    and ((sender_id = uid and recipient_id = p_target_user_id)
      or (sender_id = p_target_user_id and recipient_id = uid));

  -- End any active random match involving this pair
  for active_mid in
    select m.id
    from public.matches m
    where m.status = 'active'
      and ((m.user_one_id = uid and m.user_two_id = p_target_user_id)
        or (m.user_one_id = p_target_user_id and m.user_two_id = uid)
        or (p_conversation_id is not null and m.conversation_id = p_conversation_id and uid in (m.user_one_id, m.user_two_id)))
  loop
    perform public.end_random_match(active_mid, uid, 'left');
  end loop;

  insert into public.moderation_events (user_id, event_type, metadata)
  values (
    uid,
    'user_blocked',
    jsonb_build_object('blocked_user_id', p_target_user_id, 'conversation_id', p_conversation_id)
  );
end;
$$;

create or replace function public.unblock_user(p_blocked_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'Authentication is required';
  end if;

  delete from public.blocks
  where blocker_id = uid and blocked_id = p_blocked_user_id;

  insert into public.moderation_events (user_id, event_type, metadata)
  values (
    uid,
    'user_unblocked',
    jsonb_build_object('unblocked_user_id', p_blocked_user_id)
  );
end;
$$;

create or replace function public.list_blocked_users()
returns table (
  blocked_id uuid,
  nickname text,
  blocked_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'Authentication is required';
  end if;

  return query
  select
    b.blocked_id,
    coalesce(p.nickname, 'some1') as nickname,
    b.created_at as blocked_at
  from public.blocks b
  left join public.profiles p on p.id = b.blocked_id
  where b.blocker_id = uid
  order by b.created_at desc;
end;
$$;

create or replace function public.submit_user_report(
  p_reported_user_id uuid,
  p_conversation_id uuid default null,
  p_reason text default '',
  p_description text default ''
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  clean_reason text := trim(coalesce(p_reason, ''));
  clean_desc text := trim(coalesce(p_description, ''));
  rid uuid;
begin
  if uid is null then
    raise exception 'Authentication is required';
  end if;

  if p_reported_user_id is null or p_reported_user_id = uid then
    raise exception 'Invalid reported user';
  end if;

  if char_length(clean_reason) < 3 or char_length(clean_reason) > 120 then
    raise exception 'Report reason must be between 3 and 120 characters';
  end if;

  if char_length(clean_desc) > 2000 then
    raise exception 'Report description cannot exceed 2000 characters';
  end if;

  if p_conversation_id is not null and not public.is_conversation_member(p_conversation_id, uid) then
    raise exception 'Not a member of the specified conversation';
  end if;

  insert into public.reports (
    reporter_id,
    reported_user_id,
    conversation_id,
    reason,
    description
  )
  values (
    uid,
    p_reported_user_id,
    p_conversation_id,
    clean_reason,
    clean_desc
  )
  returning id into rid;

  insert into public.moderation_events (user_id, event_type, metadata)
  values (
    uid,
    'report_submitted',
    jsonb_build_object(
      'report_id', rid,
      'reported_user_id', p_reported_user_id,
      'conversation_id', p_conversation_id,
      'reason', clean_reason
    )
  );

  return rid;
end;
$$;

create or replace function public.list_recent_contacts()
returns table (
  contact_id uuid,
  nickname text,
  conversation_id uuid,
  last_interaction_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'Authentication is required';
  end if;

  return query
  select
    sub.contact_id,
    sub.nickname,
    sub.conversation_id,
    sub.last_interaction_at
  from (
    select distinct on (other_cm.user_id)
      other_cm.user_id as contact_id,
      coalesce(
        (select fa.custom_name from public.friend_aliases fa where fa.owner_id = uid and fa.friend_id = other_cm.user_id),
        p.nickname,
        'some1'
      ) as nickname,
      c.id as conversation_id,
      c.updated_at as last_interaction_at
    from public.conversation_members my_cm
    join public.conversations c on c.id = my_cm.conversation_id
    join public.conversation_members other_cm
      on other_cm.conversation_id = c.id and other_cm.user_id <> uid
    left join public.profiles p on p.id = other_cm.user_id
    where my_cm.user_id = uid
    order by other_cm.user_id, c.updated_at desc
  ) sub
  order by sub.last_interaction_at desc
  limit 20;
end;
$$;

revoke all on function public.block_user(uuid, uuid) from public, anon;
revoke all on function public.unblock_user(uuid) from public, anon;
revoke all on function public.list_blocked_users() from public, anon;
revoke all on function public.submit_user_report(uuid, uuid, text, text) from public, anon;
revoke all on function public.list_recent_contacts() from public, anon;

grant execute on function public.block_user(uuid, uuid) to authenticated;
grant execute on function public.unblock_user(uuid) to authenticated;
grant execute on function public.list_blocked_users() to authenticated;
grant execute on function public.submit_user_report(uuid, uuid, text, text) to authenticated;
grant execute on function public.list_recent_contacts() to authenticated;

notify pgrst, 'reload schema';
