-- Phase 15: Admin timed & permanent user bans, server-side ban enforcement across
-- matchmaking/chat/social RPCs, and real-time client lockout status.

-- 1. Authoritative user_bans table (published to supabase_realtime for instant in-app lockout)
create table if not exists public.user_bans (
  user_id uuid primary key references auth.users (id) on delete cascade,
  reason text not null default 'Topluluk kuralları ihlali' check (char_length(trim(reason)) between 3 and 500),
  banned_at timestamptz not null default now(),
  expires_at timestamptz,
  banned_by uuid references auth.users (id) on delete set null,
  report_id uuid references public.reports (id) on delete set null,
  revoked_at timestamptz,
  updated_at timestamptz not null default now()
);

create index if not exists user_bans_active_idx
  on public.user_bans (expires_at)
  where revoked_at is null;

drop trigger if exists user_bans_set_updated_at on public.user_bans;
create trigger user_bans_set_updated_at
before update on public.user_bans
for each row execute function public.set_updated_at();

alter table public.user_bans enable row level security;

drop policy if exists user_bans_select_own on public.user_bans;
create policy user_bans_select_own on public.user_bans
for select to authenticated
using (user_id = (select auth.uid()));

grant select on table public.user_bans to authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1
      from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'user_bans'
    ) then
      alter publication supabase_realtime add table public.user_bans;
    end if;
  end if;
end $$;

-- 2. Server-time ban check predicate & client status RPC (immune to device clock tampering)
create or replace function public.is_user_banned(p_user_id uuid default auth.uid())
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.user_bans b
    where b.user_id = p_user_id
      and b.revoked_at is null
      and (b.expires_at is null or b.expires_at > now())
  );
$$;

revoke all on function public.is_user_banned(uuid) from public, anon;
grant execute on function public.is_user_banned(uuid) to authenticated;

create or replace function public.get_my_ban_status()
returns table (
  is_banned boolean,
  reason text,
  banned_at timestamptz,
  expires_at timestamptz,
  is_permanent boolean,
  remaining_seconds bigint
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  b record;
begin
  if uid is null then
    return query select false, null::text, null::timestamptz, null::timestamptz, false, 0::bigint;
    return;
  end if;

  select
    ub.reason,
    ub.banned_at,
    ub.expires_at
  into b
  from public.user_bans ub
  where ub.user_id = uid
    and ub.revoked_at is null
    and (ub.expires_at is null or ub.expires_at > now())
  limit 1;

  if not found then
    return query select false, null::text, null::timestamptz, null::timestamptz, false, 0::bigint;
    return;
  end if;

  return query
  select
    true as is_banned,
    b.reason,
    b.banned_at,
    b.expires_at,
    (b.expires_at is null) as is_permanent,
    case
      when b.expires_at is null then null::bigint
      else greatest(0::bigint, ceil(extract(epoch from (b.expires_at - now())))::bigint)
    end as remaining_seconds;
end;
$$;

revoke all on function public.get_my_ban_status() from public, anon;
grant execute on function public.get_my_ban_status() to authenticated;

-- 3. Enforce ban across matchmaking, messaging, media upload, friendships, nudges, and direct invites
create or replace function public.can_send_message(
  p_conversation_id uuid,
  p_sender_id uuid default auth.uid()
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select not public.is_user_banned(p_sender_id)
    and public.is_conversation_member(p_conversation_id, p_sender_id)
    and not exists (
      select 1
      from public.matches m
      where m.conversation_id = p_conversation_id
        and m.status <> 'active'
    )
    and not exists (
      select 1
      from public.conversation_members other_member
      join public.blocks
        on (blocks.blocker_id = p_sender_id and blocks.blocked_id = other_member.user_id)
        or (blocks.blocked_id = p_sender_id and blocks.blocker_id = other_member.user_id)
      where other_member.conversation_id = p_conversation_id
        and other_member.user_id <> p_sender_id
    );
$$;

revoke all on function public.can_send_message(uuid, uuid) from public, anon;
grant execute on function public.can_send_message(uuid, uuid) to authenticated;

create or replace function public.join_random_match(p_selected_interests text[] default '{}'::text[])
returns table (
  queue_status public.match_queue_status,
  match_id uuid,
  conversation_id uuid,
  partner_id uuid
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  candidate uuid;
  mid uuid;
  cid uuid;
  partner uuid;
  interests text[] := coalesce(p_selected_interests, '{}'::text[]);
begin
  if uid is null then
    raise exception 'Authentication is required';
  end if;

  if public.is_user_banned(uid) then
    raise exception 'USER_BANNED';
  end if;

  if cardinality(interests) > 12 or exists (
    select 1 from unnest(interests) i where char_length(trim(i)) not between 1 and 32
  ) then
    raise exception 'Selected interests are invalid';
  end if;

  perform public.expire_stale_random_matches();
  update public.match_queue
  set status = 'cancelled'
  where status = 'waiting' and queued_at < now() - interval '15 minutes';

  select m.id, m.conversation_id, case when m.user_one_id = uid then m.user_two_id else m.user_one_id end
  into mid, cid, partner
  from public.matches m
  where m.status = 'active' and uid in (m.user_one_id, m.user_two_id)
  order by m.created_at desc
  limit 1
  for update;

  if found then
    return query select 'matched'::public.match_queue_status, mid, cid, partner;
    return;
  end if;

  insert into public.match_queue (user_id, status, selected_interests, queued_at)
  values (uid, 'waiting', interests, now())
  on conflict (user_id) do update
  set
    status = 'waiting',
    selected_interests = excluded.selected_interests,
    queued_at = excluded.queued_at
  where public.match_queue.status <> 'matched';

  select m.id, m.conversation_id, case when m.user_one_id = uid then m.user_two_id else m.user_one_id end
  into mid, cid, partner
  from public.matches m
  where m.status = 'active' and uid in (m.user_one_id, m.user_two_id)
  order by m.created_at desc
  limit 1
  for update;

  if found then
    return query select 'matched'::public.match_queue_status, mid, cid, partner;
    return;
  end if;

  select q.user_id
  into candidate
  from public.match_queue q
  where q.status = 'waiting'
    and q.user_id <> uid
    and q.queued_at >= now() - interval '15 minutes'
    and not public.is_user_banned(q.user_id)
    and not public.has_block_between(uid, q.user_id)
    and not exists (
      select 1
      from public.reports r
      where (r.reporter_id = uid and r.reported_user_id = q.user_id)
         or (r.reporter_id = q.user_id and r.reported_user_id = uid)
    )
    and not exists (
      select 1
      from public.matches m
      where m.status = 'active' and q.user_id in (m.user_one_id, m.user_two_id)
    )
    and not exists (
      select 1
      from public.matches m
      where m.created_at >= now() - interval '24 hours'
        and ((m.user_one_id = uid and m.user_two_id = q.user_id)
          or (m.user_two_id = uid and m.user_one_id = q.user_id))
    )
  order by case when q.selected_interests && interests then 0 else 1 end, q.queued_at
  limit 1
  for update skip locked;

  if candidate is null then
    return query select 'waiting'::public.match_queue_status, null::uuid, null::uuid, null::uuid;
    return;
  end if;

  insert into public.conversations (type) values ('random') returning id into cid;
  insert into public.conversation_members (conversation_id, user_id) values (cid, uid), (cid, candidate);
  insert into public.matches (user_one_id, user_two_id, conversation_id, status)
  values (uid, candidate, cid, 'active')
  returning id into mid;
  insert into public.active_match_participants (match_id, user_id, lease_expires_at)
  values (mid, uid, now() + interval '10 minutes'), (mid, candidate, now() + interval '10 minutes');
  update public.match_queue set status = 'matched' where user_id in (uid, candidate);

  return query select 'matched'::public.match_queue_status, mid, cid, candidate;
exception
  when unique_violation then
    raise exception 'Matchmaking request conflicted; please retry';
end;
$$;

revoke all on function public.join_random_match(text[]) from public, anon;
grant execute on function public.join_random_match(text[]) to authenticated;

create or replace function public.start_friend_chat_invite(p_friend_id uuid)
returns table (invite_id uuid, conversation_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  cid uuid;
  iid uuid;
begin
  if uid is null then
    raise exception 'Authentication is required';
  end if;

  if public.is_user_banned(uid) then
    raise exception 'USER_BANNED';
  end if;

  if p_friend_id is null or p_friend_id = uid then
    raise exception 'Invalid friend target';
  end if;

  if public.is_user_banned(p_friend_id) then
    raise exception 'Target user is currently restricted';
  end if;

  if not public.are_accepted_friends(uid, p_friend_id) then
    raise exception 'Users must be accepted friends to start a direct chat';
  end if;

  if public.has_block_between(uid, p_friend_id) then
    raise exception 'Cannot invite a blocked user';
  end if;

  perform pg_advisory_xact_lock(
    hashtext(least(uid::text, p_friend_id::text) || ':' || greatest(uid::text, p_friend_id::text))
  );

  select c.id
  into cid
  from public.conversations c
  join public.conversation_members m1
    on m1.conversation_id = c.id and m1.user_id = uid
  join public.conversation_members m2
    on m2.conversation_id = c.id and m2.user_id = p_friend_id
  where c.type = 'direct'
  order by c.created_at asc
  limit 1;

  if cid is null then
    insert into public.conversations (type)
    values ('direct')
    returning id into cid;

    insert into public.conversation_members (conversation_id, user_id)
    values (cid, uid), (cid, p_friend_id);
  end if;

  insert into public.chat_invites (conversation_id, sender_id, recipient_id, status)
  values (cid, uid, p_friend_id, 'pending')
  returning id into iid;

  return query select iid, cid;
end;
$$;

revoke all on function public.start_friend_chat_invite(uuid) from public, anon;
grant execute on function public.start_friend_chat_invite(uuid) to authenticated;

create or replace function public.enforce_not_banned_social_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is not null and public.is_user_banned(uid) then
    raise exception 'USER_BANNED';
  end if;
  return new;
end;
$$;

revoke all on function public.enforce_not_banned_social_write() from public, anon, authenticated;

drop trigger if exists friendships_enforce_not_banned on public.friendships;
create trigger friendships_enforce_not_banned
before insert or update on public.friendships
for each row execute function public.enforce_not_banned_social_write();

drop trigger if exists nudges_enforce_not_banned on public.nudges;
create trigger nudges_enforce_not_banned
before insert on public.nudges
for each row execute function public.enforce_not_banned_social_write();

-- 4. Admin Ban & Unban RPCs + Enriched Overview Payload
create or replace function public.admin_ban_user(
  p_admin_token text,
  p_target_user_id uuid,
  p_duration_hours integer default null,
  p_reason text default 'Topluluk kuralları ihlali',
  p_report_id uuid default null
)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  admin_uid uuid;
  clean_reason text := left(trim(coalesce(p_reason, '')), 500);
  v_expires_at timestamptz;
  active_mid uuid;
  push_body text;
begin
  admin_uid := public.verify_admin_session(p_admin_token);

  if p_target_user_id is null then
    raise exception 'INVALID_BAN_TARGET';
  end if;

  if p_target_user_id = admin_uid then
    raise exception 'CANNOT_BAN_SELF';
  end if;

  if char_length(clean_reason) < 3 then
    clean_reason := 'Topluluk kuralları ihlali';
  end if;

  if p_duration_hours is not null and p_duration_hours > 0 then
    v_expires_at := now() + make_interval(hours => least(p_duration_hours, 87600));
  else
    v_expires_at := null;
  end if;

  insert into public.user_bans (
    user_id,
    reason,
    banned_at,
    expires_at,
    banned_by,
    report_id,
    revoked_at
  )
  values (
    p_target_user_id,
    clean_reason,
    now(),
    v_expires_at,
    admin_uid,
    p_report_id,
    null
  )
  on conflict (user_id) do update
  set
    reason = excluded.reason,
    banned_at = excluded.banned_at,
    expires_at = excluded.expires_at,
    banned_by = excluded.banned_by,
    report_id = coalesce(excluded.report_id, public.user_bans.report_id),
    revoked_at = null,
    updated_at = now();

  -- Cancel any waiting matchmaking queue entry
  update public.match_queue
  set status = 'cancelled'
  where user_id = p_target_user_id and status = 'waiting';

  -- Terminate any active random match involving the banned user
  for active_mid in
    select m.id
    from public.matches m
    where m.status = 'active'
      and p_target_user_id in (m.user_one_id, m.user_two_id)
  loop
    perform public.end_random_match(active_mid, p_target_user_id, 'left');
  end loop;

  -- Decline pending direct chat invites involving the banned user
  update public.chat_invites
  set status = 'declined'
  where status = 'pending'
    and p_target_user_id in (sender_id, recipient_id);

  -- Mark open/reviewing reports against this user as resolved
  update public.reports
  set status = 'resolved'
  where reported_user_id = p_target_user_id
    and (p_report_id is null or id = p_report_id or status in ('open', 'reviewing'))
    and status in ('open', 'reviewing');

  insert into public.moderation_events (user_id, event_type, metadata)
  values (
    admin_uid,
    case when v_expires_at is null then 'admin_user_banned_permanent' else 'admin_user_banned_timed' end,
    jsonb_build_object(
      'target_user_id', p_target_user_id,
      'duration_hours', p_duration_hours,
      'expires_at', v_expires_at,
      'reason', clean_reason,
      'report_id', p_report_id
    )
  );

  push_body := case
    when v_expires_at is null then 'Hesabının erişimi kalıcı olarak durduruldu. Sebep: ' || left(clean_reason, 90)
    else 'Hesabın ' || p_duration_hours::text || ' saat süreyle kısıtlandı. Sebep: ' || left(clean_reason, 90)
  end;

  perform public.dispatch_expo_push(
    p_target_user_id,
    'safety',
    'some1 · Hesap Kısıtlaması',
    push_body,
    jsonb_build_object('type', 'safety', 'banned', true)
  );
end;
$$;

revoke all on function public.admin_ban_user(text, uuid, integer, text, uuid) from public, anon;
grant execute on function public.admin_ban_user(text, uuid, integer, text, uuid) to authenticated;

create or replace function public.admin_unban_user(
  p_admin_token text,
  p_target_user_id uuid
)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  admin_uid uuid;
begin
  admin_uid := public.verify_admin_session(p_admin_token);

  update public.user_bans
  set
    revoked_at = now(),
    updated_at = now()
  where user_id = p_target_user_id
    and revoked_at is null;

  insert into public.moderation_events (user_id, event_type, metadata)
  values (
    admin_uid,
    'admin_user_unbanned',
    jsonb_build_object('target_user_id', p_target_user_id)
  );
end;
$$;

revoke all on function public.admin_unban_user(text, uuid) from public, anon;
grant execute on function public.admin_unban_user(text, uuid) to authenticated;

-- Update admin_get_overview to include activeBans metric, ban status on reports, and bans list
create or replace function public.admin_get_overview(p_admin_token text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  metrics_json jsonb;
  reports_json jsonb;
  bans_json jsonb;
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
    'activeBans', (
      select count(*)::int
      from public.user_bans ub
      where ub.revoked_at is null and (ub.expires_at is null or ub.expires_at > now())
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
      ) as reported_total_blocks,
      public.is_user_banned(r.reported_user_id) as reported_is_banned,
      (
        select ub.expires_at
        from public.user_bans ub
        where ub.user_id = r.reported_user_id
          and ub.revoked_at is null
          and (ub.expires_at is null or ub.expires_at > now())
        limit 1
      ) as reported_ban_expires_at
    from public.reports r
    left join public.profiles pr on pr.id = r.reporter_id
    left join public.profiles pt on pt.id = r.reported_user_id
    order by
      case when r.status in ('open', 'reviewing') then 0 else 1 end,
      r.created_at desc
    limit 60
  ) t;

  select coalesce(jsonb_agg(row_to_json(t)), '[]'::jsonb)
  into bans_json
  from (
    select
      ub.user_id,
      coalesce(p.nickname, 'some1') as nickname,
      ub.reason,
      ub.banned_at,
      ub.expires_at,
      ub.revoked_at,
      (ub.revoked_at is null and (ub.expires_at is null or ub.expires_at > now())) as is_active
    from public.user_bans ub
    left join public.profiles p on p.id = ub.user_id
    order by
      case when ub.revoked_at is null and (ub.expires_at is null or ub.expires_at > now()) then 0 else 1 end,
      ub.banned_at desc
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
    'bans', bans_json,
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
