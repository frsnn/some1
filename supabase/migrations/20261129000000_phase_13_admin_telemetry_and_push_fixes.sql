-- Phase 13: system/matchmaking telemetry, push delivery diagnostics + friendship triggers,
-- push token deduplication, and server-authenticated hidden Admin Panel RPCs.

create extension if not exists pgcrypto;
create extension if not exists pg_net;

-- 1. Client & server operational error logs (matchmaking, push, media, chat, auth, system)
create table if not exists public.system_error_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id) on delete set null,
  category text not null check (category in ('matchmaking', 'push', 'media', 'chat', 'auth', 'system')),
  severity text not null default 'error' check (severity in ('warning', 'error', 'critical')),
  operation text not null check (char_length(trim(operation)) between 1 and 120),
  message text not null check (char_length(trim(message)) between 1 and 2000),
  metadata jsonb not null default '{}'::jsonb,
  platform text not null default 'unknown' check (platform in ('android', 'ios', 'web', 'server', 'unknown')),
  resolved_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists system_error_logs_created_idx
  on public.system_error_logs (created_at desc);
create index if not exists system_error_logs_open_category_idx
  on public.system_error_logs (category, created_at desc)
  where resolved_at is null;

alter table public.system_error_logs enable row level security;

-- Rate-limited client telemetry writer (no direct table SELECT/INSERT grants to clients)
create or replace function public.log_client_error(
  p_category text,
  p_operation text,
  p_message text,
  p_metadata jsonb default '{}'::jsonb,
  p_platform text default 'unknown',
  p_severity text default 'error'
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  clean_cat text := lower(trim(coalesce(p_category, 'system')));
  clean_op text := left(trim(coalesce(p_operation, 'unknown')), 120);
  clean_msg text := left(trim(coalesce(p_message, 'Unknown error')), 2000);
  clean_plat text := lower(trim(coalesce(p_platform, 'unknown')));
  clean_sev text := lower(trim(coalesce(p_severity, 'error')));
  recent_count integer := 0;
  inserted_id uuid;
begin
  if uid is null then
    raise exception 'Authentication is required';
  end if;

  if clean_cat not in ('matchmaking', 'push', 'media', 'chat', 'auth', 'system') then
    clean_cat := 'system';
  end if;

  if clean_plat not in ('android', 'ios', 'web', 'server', 'unknown') then
    clean_plat := 'unknown';
  end if;

  if clean_sev not in ('warning', 'error', 'critical') then
    clean_sev := 'error';
  end if;

  if clean_op = '' or clean_msg = '' then
    return null;
  end if;

  select count(*)::integer
  into recent_count
  from public.system_error_logs l
  where l.user_id = uid
    and l.created_at >= now() - interval '5 minutes';

  if recent_count >= 30 then
    return null;
  end if;

  insert into public.system_error_logs (
    user_id,
    category,
    severity,
    operation,
    message,
    metadata,
    platform
  )
  values (
    uid,
    clean_cat,
    clean_sev,
    clean_op,
    clean_msg,
    coalesce(p_metadata, '{}'::jsonb),
    clean_plat
  )
  returning id into inserted_id;

  return inserted_id;
end;
$$;

revoke all on function public.log_client_error(text, text, text, jsonb, text, text) from public, anon;
grant execute on function public.log_client_error(text, text, text, jsonb, text, text) to authenticated;

-- 2. Push token registration RPC (deduplicates token across old anonymous sessions on the same device)
--    and server-side push dispatch audit log linked to pg_net responses.
create table if not exists public.push_dispatch_logs (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid references auth.users (id) on delete cascade,
  category text not null,
  event_type text not null default 'unknown',
  expo_push_token text,
  pg_net_request_id bigint,
  error_message text,
  created_at timestamptz not null default now()
);

create index if not exists push_dispatch_logs_created_idx
  on public.push_dispatch_logs (created_at desc);

alter table public.push_dispatch_logs enable row level security;

create or replace function public.register_push_token(
  p_expo_push_token text,
  p_platform text default 'unknown'
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  clean_token text := trim(coalesce(p_expo_push_token, ''));
  clean_plat text := lower(trim(coalesce(p_platform, 'unknown')));
begin
  if uid is null then
    raise exception 'Authentication is required';
  end if;

  if char_length(clean_token) < 16 or char_length(clean_token) > 256 then
    raise exception 'Invalid Expo push token';
  end if;

  if clean_plat not in ('android', 'ios', 'web', 'unknown') then
    clean_plat := 'unknown';
  end if;

  -- Ensure one physical device token only points to the currently signed-in anonymous user
  delete from public.push_tokens
  where expo_push_token = clean_token
    and user_id <> uid;

  insert into public.push_tokens (user_id, expo_push_token, platform, updated_at)
  values (uid, clean_token, clean_plat, now())
  on conflict (user_id, expo_push_token)
  do update set
    platform = excluded.platform,
    updated_at = now();
end;
$$;

revoke all on function public.register_push_token(text, text) from public, anon;
grant execute on function public.register_push_token(text, text) to authenticated;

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
  req_id bigint;
  ev_type text := coalesce(p_data ->> 'type', p_category, 'unknown');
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
    begin
      select net.http_post(
        url := 'https://exp.host/--/api/v2/push/send',
        headers := '{"Content-Type":"application/json","Accept":"application/json","Accept-Encoding":"gzip, deflate"}'::jsonb,
        body := jsonb_build_object(
          'to', tok,
          'title', p_title,
          'body', p_body,
          'sound', 'default',
          'priority', 'high',
          'ttl', 86400,
          'channelId', 'some1-alerts-v2',
          'data', coalesce(p_data, '{}'::jsonb)
        )
      ) into req_id;

      insert into public.push_dispatch_logs (
        recipient_id,
        category,
        event_type,
        expo_push_token,
        pg_net_request_id
      )
      values (
        p_recipient_id,
        p_category,
        ev_type,
        tok,
        req_id
      );
    exception
      when others then
        insert into public.push_dispatch_logs (
          recipient_id,
          category,
          event_type,
          expo_push_token,
          error_message
        )
        values (
          p_recipient_id,
          p_category,
          ev_type,
          tok,
          SQLERRM
        );

        insert into public.system_error_logs (
          user_id,
          category,
          severity,
          operation,
          message,
          metadata,
          platform
        )
        values (
          p_recipient_id,
          'push',
          'error',
          'dispatch_expo_push',
          SQLERRM,
          jsonb_build_object('event_type', ev_type, 'category', p_category),
          'server'
        );
    end;
  end loop;

  -- Prune dispatch logs older than 7 days to keep table compact
  delete from public.push_dispatch_logs
  where created_at < now() - interval '7 days';
exception
  when others then
    null;
end;
$$;

revoke all on function public.dispatch_expo_push(uuid, text, text, text, jsonb) from public, anon, authenticated;

-- Enrich nudge & message push payloads with event IDs for client-side deduplication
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
    'some1 · Dürtme',
    sender_name || ' seni dürttü.',
    jsonb_build_object(
      'type', 'nudge',
      'nudgeId', new.id,
      'senderId', new.sender_id,
      'senderName', sender_name
    )
  );
  return new;
end;
$$;

revoke all on function public.on_nudge_push_notify() from public, anon, authenticated;

create or replace function public.on_message_push_notify()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  recipient uuid;
  sender_label text;
  preview_body text;
  conv_type public.conversation_type;
begin
  if new.media_path is not null and new.media_path like 'drawing:%' then
    return new;
  end if;

  select c.type
  into conv_type
  from public.conversations c
  where c.id = new.conversation_id;

  for recipient in
    select cm.user_id
    from public.conversation_members cm
    where cm.conversation_id = new.conversation_id
      and cm.user_id <> new.sender_id
  loop
    if public.has_block_between(new.sender_id, recipient) then
      continue;
    end if;

    select coalesce(
      (select fa.custom_name from public.friend_aliases fa where fa.owner_id = recipient and fa.friend_id = new.sender_id),
      (select p.nickname from public.profiles p where p.id = new.sender_id),
      'some1'
    ) into sender_label;

    if new.message_type = 'voice' then
      preview_body := sender_label || ' sesli mesaj gönderdi.';
    elsif new.message_type = 'image' then
      preview_body := sender_label || ' bir fotoğraf gönderdi.';
    else
      preview_body := sender_label || ': ' || left(trim(new.content), 90);
    end if;

    perform public.dispatch_expo_push(
      recipient,
      'social',
      'some1',
      preview_body,
      jsonb_build_object(
        'type', 'chat_message',
        'messageId', new.id,
        'conversationId', new.conversation_id,
        'senderId', new.sender_id,
        'senderName', sender_label,
        'mode', case when conv_type = 'direct' then 'direct' else 'random' end
      )
    );
  end loop;

  return new;
end;
$$;

revoke all on function public.on_message_push_notify() from public, anon, authenticated;

-- Friendship request & acceptance push notifications
create or replace function public.on_friendship_push_notify()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_name text;
begin
  if tg_op = 'INSERT' and new.status = 'pending' then
    select coalesce(
      (select p.nickname from public.profiles p where p.id = new.requester_id),
      'some1'
    ) into actor_name;

    perform public.dispatch_expo_push(
      new.addressee_id,
      'social',
      'some1 · Arkadaşlık İsteği',
      actor_name || ' seni arkadaş olarak eklemek istiyor.',
      jsonb_build_object(
        'type', 'friend_request',
        'friendshipId', new.id,
        'senderId', new.requester_id,
        'senderName', actor_name
      )
    );
  elsif tg_op = 'UPDATE' and old.status = 'pending' and new.status = 'accepted' then
    select coalesce(
      (select p.nickname from public.profiles p where p.id = new.addressee_id),
      'some1'
    ) into actor_name;

    perform public.dispatch_expo_push(
      new.requester_id,
      'social',
      'some1 · Yeni Arkadaş',
      actor_name || ' arkadaşlık isteğini kabul etti.',
      jsonb_build_object(
        'type', 'friend_accepted',
        'friendshipId', new.id,
        'senderId', new.addressee_id,
        'senderName', actor_name
      )
    );
  end if;

  return new;
end;
$$;

revoke all on function public.on_friendship_push_notify() from public, anon, authenticated;

drop trigger if exists friendships_after_write_push on public.friendships;
create trigger friendships_after_write_push
after insert or update on public.friendships
for each row execute function public.on_friendship_push_notify();

-- 3. Hidden Admin Console: server-only bcrypt credentials & token sessions
create table if not exists public.admin_config (
  id smallint primary key default 1 check (id = 1),
  passcode_hash text not null,
  updated_at timestamptz not null default now()
);

alter table public.admin_config enable row level security;

create table if not exists public.admin_sessions (
  token_hash text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '12 hours')
);

create index if not exists admin_sessions_expires_idx
  on public.admin_sessions (expires_at);

alter table public.admin_sessions enable row level security;

create table if not exists public.admin_login_attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  attempted_at timestamptz not null default now()
);

create index if not exists admin_login_attempts_user_idx
  on public.admin_login_attempts (user_id, attempted_at desc);

alter table public.admin_login_attempts enable row level security;

-- Seed initial admin passcode ("some1-admin-2026") if not already configured
insert into public.admin_config (id, passcode_hash)
select 1, extensions.crypt('some1-admin-2026', extensions.gen_salt('bf'))
where not exists (select 1 from public.admin_config where id = 1);

create or replace function public.verify_admin_session(p_admin_token text)
returns uuid
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  uid uuid := auth.uid();
  hashed text;
  matched_uid uuid;
begin
  if uid is null or p_admin_token is null or char_length(trim(p_admin_token)) < 32 then
    raise exception 'ADMIN_UNAUTHORIZED';
  end if;

  delete from public.admin_sessions where expires_at <= now();

  hashed := encode(digest(trim(p_admin_token), 'sha256'), 'hex');

  select s.user_id
  into matched_uid
  from public.admin_sessions s
  where s.token_hash = hashed
    and s.user_id = uid
    and s.expires_at > now();

  if matched_uid is null then
    raise exception 'ADMIN_UNAUTHORIZED';
  end if;

  return matched_uid;
end;
$$;

revoke all on function public.verify_admin_session(text) from public, anon, authenticated;

create or replace function public.admin_login(p_passcode text)
returns table (
  session_token text,
  expires_at timestamptz
)
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  uid uuid := auth.uid();
  stored_hash text;
  failed_recent integer := 0;
  raw_token text;
  hashed_token text;
  exp timestamptz := now() + interval '12 hours';
begin
  if uid is null then
    raise exception 'Authentication is required';
  end if;

  delete from public.admin_login_attempts
  where attempted_at < now() - interval '30 minutes';

  select count(*)::integer
  into failed_recent
  from public.admin_login_attempts a
  where a.user_id = uid
    and a.attempted_at >= now() - interval '10 minutes';

  if failed_recent >= 6 then
    raise exception 'ADMIN_RATE_LIMITED';
  end if;

  select c.passcode_hash
  into stored_hash
  from public.admin_config c
  where c.id = 1;

  if stored_hash is null or p_passcode is null or extensions.crypt(p_passcode, stored_hash) <> stored_hash then
    insert into public.admin_login_attempts (user_id) values (uid);
    raise exception 'ADMIN_INVALID_CREDENTIALS';
  end if;

  delete from public.admin_login_attempts where user_id = uid;
  delete from public.admin_sessions where user_id = uid or expires_at <= now();

  raw_token := encode(gen_random_bytes(32), 'hex');
  hashed_token := encode(digest(raw_token, 'sha256'), 'hex');

  insert into public.admin_sessions (token_hash, user_id, expires_at)
  values (hashed_token, uid, exp);

  insert into public.moderation_events (user_id, event_type, metadata)
  values (uid, 'admin_login_succeeded', '{}'::jsonb);

  return query select raw_token, exp;
end;
$$;

revoke all on function public.admin_login(text) from public, anon;
grant execute on function public.admin_login(text) to authenticated;

create or replace function public.admin_logout(p_admin_token text)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  uid uuid := auth.uid();
  hashed text;
begin
  if uid is null or p_admin_token is null then
    return;
  end if;
  hashed := encode(digest(trim(p_admin_token), 'sha256'), 'hex');
  delete from public.admin_sessions
  where token_hash = hashed and user_id = uid;
end;
$$;

revoke all on function public.admin_logout(text) from public, anon;
grant execute on function public.admin_logout(text) to authenticated;

create or replace function public.admin_change_passcode(
  p_admin_token text,
  p_new_passcode text
)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  uid uuid;
  clean_next text := trim(coalesce(p_new_passcode, ''));
  current_hash text;
begin
  uid := public.verify_admin_session(p_admin_token);

  if char_length(clean_next) < 8 or char_length(clean_next) > 128 then
    raise exception 'ADMIN_WEAK_PASSCODE';
  end if;

  update public.admin_config
  set
    passcode_hash = extensions.crypt(clean_next, extensions.gen_salt('bf')),
    updated_at = now()
  where id = 1;

  current_hash := encode(digest(trim(p_admin_token), 'sha256'), 'hex');
  delete from public.admin_sessions where token_hash <> current_hash;

  insert into public.moderation_events (user_id, event_type, metadata)
  values (uid, 'admin_passcode_changed', '{}'::jsonb);
end;
$$;

revoke all on function public.admin_change_passcode(text, text) from public, anon;
grant execute on function public.admin_change_passcode(text, text) to authenticated;

create or replace function public.admin_update_report(
  p_admin_token text,
  p_report_id uuid,
  p_status public.report_status
)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  uid uuid;
begin
  uid := public.verify_admin_session(p_admin_token);

  update public.reports
  set status = p_status
  where id = p_report_id;

  insert into public.moderation_events (user_id, event_type, metadata)
  values (
    uid,
    'admin_report_updated',
    jsonb_build_object('report_id', p_report_id, 'status', p_status)
  );
end;
$$;

revoke all on function public.admin_update_report(text, uuid, public.report_status) from public, anon;
grant execute on function public.admin_update_report(text, uuid, public.report_status) to authenticated;

create or replace function public.admin_resolve_error_log(
  p_admin_token text,
  p_log_id uuid,
  p_resolved boolean default true
)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  perform public.verify_admin_session(p_admin_token);

  update public.system_error_logs
  set resolved_at = case when p_resolved then now() else null end
  where id = p_log_id;
end;
$$;

revoke all on function public.admin_resolve_error_log(text, uuid, boolean) from public, anon;
grant execute on function public.admin_resolve_error_log(text, uuid, boolean) to authenticated;

create or replace function public.admin_send_test_push(
  p_admin_token text,
  p_target_user_id uuid default null
)
returns integer
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  uid uuid;
  target_id uuid;
  token_count integer := 0;
begin
  uid := public.verify_admin_session(p_admin_token);
  target_id := coalesce(p_target_user_id, uid);

  select count(*)::integer
  into token_count
  from public.push_tokens pt
  where pt.user_id = target_id;

  if token_count > 0 then
    perform public.dispatch_expo_push(
      target_id,
      'social',
      'some1 · Push Testi',
      'Kapalı uygulama / arka plan bildirim testi başarıyla tetiklendi.',
      jsonb_build_object('type', 'safety', 'test', true)
    );
  end if;

  return token_count;
end;
$$;

revoke all on function public.admin_send_test_push(text, uuid) from public, anon;
grant execute on function public.admin_send_test_push(text, uuid) to authenticated;

create or replace function public.admin_get_overview(p_admin_token text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  metrics_json jsonb;
  reports_json jsonb;
  errors_json jsonb;
  matches_json jsonb;
  push_logs_json jsonb;
  push_tokens_json jsonb;
  mod_events_json jsonb;
  has_net_responses boolean := false;
begin
  perform public.verify_admin_session(p_admin_token);
  perform public.expire_stale_random_matches();

  select exists (
    select 1
    from pg_catalog.pg_class c
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'net' and c.relname = '_http_response'
  ) into has_net_responses;

  select jsonb_build_object(
    'totalUsers', (select count(*)::int from public.profiles),
    'waitingQueue', (
      select count(*)::int
      from public.match_queue q
      where q.status = 'waiting' and q.queued_at >= now() - interval '15 minutes'
    ),
    'staleQueue', (
      select count(*)::int
      from public.match_queue q
      where q.status = 'waiting' and q.queued_at < now() - interval '15 minutes'
    ),
    'activeMatches', (select count(*)::int from public.matches m where m.status = 'active'),
    'expiredMatches24h', (
      select count(*)::int
      from public.matches m
      where m.ended_reason = 'expired' and m.ended_at >= now() - interval '24 hours'
    ),
    'totalMatches24h', (
      select count(*)::int
      from public.matches m
      where m.created_at >= now() - interval '24 hours'
    ),
    'openReports', (
      select count(*)::int
      from public.reports r
      where r.status in ('open', 'reviewing')
    ),
    'unresolvedErrors', (
      select count(*)::int
      from public.system_error_logs e
      where e.resolved_at is null
    ),
    'matchmakingErrors', (
      select count(*)::int
      from public.system_error_logs e
      where e.resolved_at is null and e.category = 'matchmaking'
    ),
    'pushTokensTotal', (select count(*)::int from public.push_tokens),
    'pushTokensAndroid', (select count(*)::int from public.push_tokens where platform = 'android'),
    'pushTokensIos', (select count(*)::int from public.push_tokens where platform = 'ios'),
    'totalBlocks', (select count(*)::int from public.blocks)
  ) into metrics_json;

  select coalesce(jsonb_agg(row_to_json(t)), '[]'::jsonb)
  into reports_json
  from (
    select
      r.id,
      r.reporter_id,
      coalesce(pr.nickname, 'some1') as reporter_nickname,
      r.reported_user_id,
      coalesce(pt.nickname, 'some1') as reported_nickname,
      r.conversation_id,
      r.reason,
      r.description,
      r.status,
      r.created_at,
      (
        select count(*)::int
        from public.reports r2
        where r2.reported_user_id = r.reported_user_id
      ) as reported_total_reports,
      (
        select count(*)::int
        from public.blocks b
        where b.blocked_id = r.reported_user_id
      ) as reported_total_blocks
    from public.reports r
    left join public.profiles pr on pr.id = r.reporter_id
    left join public.profiles pt on pt.id = r.reported_user_id
    order by
      case when r.status in ('open', 'reviewing') then 0 else 1 end,
      r.created_at desc
    limit 60
  ) t;

  select coalesce(jsonb_agg(row_to_json(t)), '[]'::jsonb)
  into errors_json
  from (
    select
      e.id,
      e.user_id,
      coalesce(p.nickname, 'anonim') as user_nickname,
      e.category,
      e.severity,
      e.operation,
      e.message,
      e.metadata,
      e.platform,
      e.resolved_at,
      e.created_at
    from public.system_error_logs e
    left join public.profiles p on p.id = e.user_id
    order by
      case when e.resolved_at is null then 0 else 1 end,
      e.created_at desc
    limit 80
  ) t;

  select coalesce(jsonb_agg(row_to_json(t)), '[]'::jsonb)
  into matches_json
  from (
    select
      m.id,
      m.conversation_id,
      coalesce(p1.nickname, 'some1') as user_one_nickname,
      coalesce(p2.nickname, 'some1') as user_two_nickname,
      m.status,
      m.ended_reason,
      m.intro_started_at,
      m.created_at,
      m.ended_at
    from public.matches m
    left join public.profiles p1 on p1.id = m.user_one_id
    left join public.profiles p2 on p2.id = m.user_two_id
    order by m.created_at desc
    limit 40
  ) t;

  if has_net_responses then
    execute $q$
      select coalesce(jsonb_agg(row_to_json(t)), '[]'::jsonb)
      from (
        select
          d.id,
          d.recipient_id,
          coalesce(p.nickname, 'some1') as recipient_nickname,
          d.category,
          d.event_type,
          left(coalesce(d.expo_push_token, ''), 32) as token_prefix,
          d.error_message,
          nr.status_code as http_status,
          left(coalesce(nr.content, ''), 300) as response_preview,
          d.created_at
        from public.push_dispatch_logs d
        left join public.profiles p on p.id = d.recipient_id
        left join net._http_response nr on nr.id = d.pg_net_request_id
        order by d.created_at desc
        limit 40
      ) t
    $q$ into push_logs_json;
  else
    select coalesce(jsonb_agg(row_to_json(t)), '[]'::jsonb)
    into push_logs_json
    from (
      select
        d.id,
        d.recipient_id,
        coalesce(p.nickname, 'some1') as recipient_nickname,
        d.category,
        d.event_type,
        left(coalesce(d.expo_push_token, ''), 32) as token_prefix,
        d.error_message,
        null::int as http_status,
        null::text as response_preview,
        d.created_at
      from public.push_dispatch_logs d
      left join public.profiles p on p.id = d.recipient_id
      order by d.created_at desc
      limit 40
    ) t;
  end if;

  select coalesce(jsonb_agg(row_to_json(t)), '[]'::jsonb)
  into push_tokens_json
  from (
    select
      pt.user_id,
      coalesce(p.nickname, 'some1') as nickname,
      pt.platform,
      left(pt.expo_push_token, 32) as token_prefix,
      pt.updated_at
    from public.push_tokens pt
    left join public.profiles p on p.id = pt.user_id
    order by pt.updated_at desc
    limit 30
  ) t;

  select coalesce(jsonb_agg(row_to_json(t)), '[]'::jsonb)
  into mod_events_json
  from (
    select
      me.id,
      me.user_id,
      coalesce(p.nickname, 'some1') as nickname,
      me.event_type,
      me.metadata,
      me.created_at
    from public.moderation_events me
    left join public.profiles p on p.id = me.user_id
    order by me.created_at desc
    limit 40
  ) t;

  return jsonb_build_object(
    'metrics', metrics_json,
    'reports', reports_json,
    'errors', errors_json,
    'matches', matches_json,
    'pushLogs', push_logs_json,
    'pushTokens', push_tokens_json,
    'moderationEvents', mod_events_json
  );
end;
$$;

revoke all on function public.admin_get_overview(text) from public, anon;
grant execute on function public.admin_get_overview(text) to authenticated;

notify pgrst, 'reload schema';
