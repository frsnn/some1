-- Phase 11: server-synchronized dual-arrival gate for match prompt & 45s drawing timer.
-- Ensures neither participant sees the prompt or starts the countdown until BOTH users
-- have entered the match intro, stamping a single authoritative intro_started_at timestamp.

alter table public.matches
  add column if not exists user_one_intro_at timestamptz,
  add column if not exists user_two_intro_at timestamptz,
  add column if not exists intro_started_at timestamptz;

create or replace function public.sync_match_intro(p_conversation_id uuid)
returns table (
  match_status public.match_status,
  both_present boolean,
  intro_started_at timestamptz,
  server_now timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  m record;
  now_ts timestamptz := clock_timestamp();
  next_u1 timestamptz;
  next_u2 timestamptz;
  next_started timestamptz;
begin
  if uid is null then
    raise exception 'Authentication is required';
  end if;

  select
    mt.id,
    mt.status,
    mt.user_one_id,
    mt.user_two_id,
    mt.user_one_intro_at,
    mt.user_two_intro_at,
    mt.intro_started_at
  into m
  from public.matches mt
  where mt.conversation_id = p_conversation_id
    and uid in (mt.user_one_id, mt.user_two_id)
  for update;

  if m.id is null then
    raise exception 'Match not found for authenticated user';
  end if;

  next_u1 := case
    when uid = m.user_one_id then coalesce(m.user_one_intro_at, now_ts)
    else m.user_one_intro_at
  end;

  next_u2 := case
    when uid = m.user_two_id then coalesce(m.user_two_intro_at, now_ts)
    else m.user_two_intro_at
  end;

  next_started := m.intro_started_at;
  if m.status = 'active' and next_started is null and next_u1 is not null and next_u2 is not null then
    next_started := now_ts;
  end if;

  if next_u1 is distinct from m.user_one_intro_at
     or next_u2 is distinct from m.user_two_intro_at
     or next_started is distinct from m.intro_started_at then
    update public.matches mt
    set
      user_one_intro_at = next_u1,
      user_two_intro_at = next_u2,
      intro_started_at = next_started
    where mt.id = m.id;
  end if;

  return query
  select
    m.status,
    (next_started is not null) as both_present,
    next_started as intro_started_at,
    now_ts as server_now;
end;
$$;

revoke all on function public.sync_match_intro(uuid) from public, anon;
grant execute on function public.sync_match_intro(uuid) to authenticated;

notify pgrst, 'reload schema';
