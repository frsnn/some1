-- Phase 4.3: narrow matchmaking table grants, RPC enum-cast lint fixes,
-- and trigger-function execute lockdown.
--
-- 1. Client reconciliation (`getOwnMatchQueueStatus`) and Supabase Realtime
--    `postgres_changes` subscriptions evaluate RLS as the `authenticated` role.
--    Without base `SELECT` table privileges, PostgREST returns
--    "permission denied for table match_queue" and Realtime drops change events.
--    Writes remain strictly owned by SECURITY DEFINER RPCs; RLS remains enabled
--    and restricts reads to own queue rows and own matches.
grant select on table public.match_queue to authenticated;
grant select on table public.matches to authenticated;

-- 2. Resolve supabase db lint warnings (SQLSTATE 42804) by explicitly casting
--    enum literals returned from cancel_random_match and leave_random_match.
create or replace function public.cancel_random_match()
returns public.match_queue_status
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  state public.match_queue_status;
begin
  if uid is null then
    raise exception 'Authentication is required';
  end if;

  perform public.expire_stale_random_matches();

  update public.match_queue
  set status = 'cancelled'
  where user_id = uid and status = 'waiting'
  returning status into state;

  if state is not null then
    return state;
  end if;

  if exists (
    select 1
    from public.matches m
    where m.status = 'active' and uid in (m.user_one_id, m.user_two_id)
  ) then
    return 'matched'::public.match_queue_status;
  end if;

  return 'cancelled'::public.match_queue_status;
end;
$$;

create or replace function public.leave_random_match(p_conversation_id uuid)
returns public.match_status
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  mid uuid;
  state public.match_status;
begin
  if uid is null then
    raise exception 'Authentication is required';
  end if;

  perform public.expire_stale_random_matches();

  select m.id, m.status
  into mid, state
  from public.matches m
  where m.conversation_id = p_conversation_id
    and uid in (m.user_one_id, m.user_two_id)
  for update;

  if mid is null then
    raise exception 'Match not found for authenticated user';
  end if;

  if state = 'active' then
    perform public.end_random_match(mid, uid, 'left');
    return 'ended'::public.match_status;
  end if;

  return state;
end;
$$;

revoke all on function public.cancel_random_match() from public, anon;
revoke all on function public.leave_random_match(uuid) from public, anon;
grant execute on function public.cancel_random_match() to authenticated;
grant execute on function public.leave_random_match(uuid) to authenticated;

-- 3. Trigger functions are invoked internally by PostgreSQL and should not be
--    directly callable via PostgREST by anon or authenticated roles.
revoke all on function public.handle_new_user() from public, anon, authenticated;
revoke all on function public.set_updated_at() from public, anon, authenticated;
revoke all on function public.protect_profile_identity() from public, anon, authenticated;
revoke all on function public.protect_friendship_transition() from public, anon, authenticated;
revoke all on function public.protect_conversation_member() from public, anon, authenticated;
revoke all on function public.protect_message_mutation() from public, anon, authenticated;

-- 4. Refresh PostgREST schema metadata after RPC and privilege updates.
notify pgrst, 'reload schema';
