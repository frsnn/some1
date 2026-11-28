-- Phase 9: rebrand default anonymous handles to `someXXXXXX` and enforce
-- a 1-hour per-friend cooldown on nudges ("Dürt").
--
-- 1. Provision new anonymous profiles with `some` + 6 deterministic digits
--    (e.g. `some213231`) instead of `Anon XXXXXX`.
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
  values (
    new.id,
    'some' || digits,
    'offline',
    now()
  )
  on conflict (id) do nothing;

  return new;
end;
$$;

revoke all on function public.handle_new_user() from public, anon, authenticated;

-- 2. Update existing auto-generated `Anon ...` nicknames to `someXXXXXX`
--    while preserving any custom nicknames users may have chosen.
update public.profiles
set nickname = 'some' || lpad(((abs(hashtext(id::text)::bigint) % 900000) + 100000)::text, 6, '0')
where nickname like 'Anon %';

-- 3. Enforce a 1-hour cooldown per (sender_id, recipient_id) pair on public.nudges.
create or replace function public.enforce_nudge_hourly_cooldown()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(
    hashtext('nudge:' || new.sender_id::text || ':' || new.recipient_id::text)
  );

  if exists (
    select 1
    from public.nudges n
    where n.sender_id = new.sender_id
      and n.recipient_id = new.recipient_id
      and n.created_at > now() - interval '1 hour'
  ) then
    raise exception 'NUDGE_COOLDOWN_ACTIVE';
  end if;

  return new;
end;
$$;

revoke all on function public.enforce_nudge_hourly_cooldown() from public, anon, authenticated;

drop trigger if exists nudges_enforce_hourly_cooldown on public.nudges;
create trigger nudges_enforce_hourly_cooldown
before insert on public.nudges
for each row execute function public.enforce_nudge_hourly_cooldown();

-- 4. Refresh PostgREST schema metadata.
notify pgrst, 'reload schema';
