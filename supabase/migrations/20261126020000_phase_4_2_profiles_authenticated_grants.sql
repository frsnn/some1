-- Phase 4.2: RLS policies do not grant base table privileges. Anonymous users
-- authenticate with the `authenticated` role and need these narrow grants for
-- the existing profile read/nickname update flows. RLS remains enabled and is
-- still the row-level authorization boundary.
grant select, update on table public.profiles to authenticated;
