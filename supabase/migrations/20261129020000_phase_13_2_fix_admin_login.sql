-- Phase 13.1: qualify admin_sessions.expires_at in admin_login to resolve RETURNS TABLE ambiguity.
drop function if exists public.admin_login(text);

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
  delete from public.admin_sessions s where s.user_id = uid or s.expires_at <= now();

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

notify pgrst, 'reload schema';
