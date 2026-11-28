-- Phase 6: friendships Realtime/grants, private friend aliases, and friend nudges.
--
-- 1. Grant narrow base table privileges on public.friendships (Phase 2 RLS
--    policies remain enabled and enforce requester/addressee transitions and
--    bidirectional block checks).
grant select, insert, update, delete on table public.friendships to authenticated;

-- 2. Private per-user friend aliases ("SADECE KENDİSİ İÇİN").
--    Only the owner can read, create, update, or delete their own custom names.
create table public.friend_aliases (
  owner_id uuid not null references auth.users (id) on delete cascade,
  friend_id uuid not null references auth.users (id) on delete cascade,
  custom_name text not null check (char_length(trim(custom_name)) between 1 and 32),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (owner_id, friend_id),
  constraint friend_aliases_distinct_users check (owner_id <> friend_id)
);

create trigger friend_aliases_set_updated_at
before update on public.friend_aliases
for each row execute function public.set_updated_at();

alter table public.friend_aliases enable row level security;

create policy friend_aliases_select_own on public.friend_aliases
for select to authenticated
using (owner_id = (select auth.uid()));

create policy friend_aliases_insert_own on public.friend_aliases
for insert to authenticated
with check (
  owner_id = (select auth.uid())
  and public.are_accepted_friends((select auth.uid()), friend_id)
);

create policy friend_aliases_update_own on public.friend_aliases
for update to authenticated
using (owner_id = (select auth.uid()))
with check (owner_id = (select auth.uid()));

create policy friend_aliases_delete_own on public.friend_aliases
for delete to authenticated
using (owner_id = (select auth.uid()));

grant select, insert, update, delete on table public.friend_aliases to authenticated;

-- 3. Friend nudges ("Dürt").
--    Only accepted, unblocked friends can nudge each other.
create table public.nudges (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references auth.users (id) on delete cascade,
  recipient_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  read_at timestamptz,
  constraint nudges_distinct_users check (sender_id <> recipient_id)
);

create index nudges_recipient_created_idx on public.nudges (recipient_id, created_at desc);
create index nudges_sender_recipient_created_idx on public.nudges (sender_id, recipient_id, created_at desc);

alter table public.nudges enable row level security;

create policy nudges_select_participants on public.nudges
for select to authenticated
using ((select auth.uid()) in (sender_id, recipient_id));

create policy nudges_insert_friend_sender on public.nudges
for insert to authenticated
with check (
  sender_id = (select auth.uid())
  and public.are_accepted_friends(sender_id, recipient_id)
  and not public.has_block_between(sender_id, recipient_id)
);

create policy nudges_update_recipient_read on public.nudges
for update to authenticated
using (recipient_id = (select auth.uid()))
with check (recipient_id = (select auth.uid()));

grant select, insert, update on table public.nudges to authenticated;

-- 4. Add friendships and nudges to supabase_realtime so friend requests and
--    nudges arrive immediately under RLS.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'friendships'
    ) then
      alter publication supabase_realtime add table public.friendships;
    end if;

    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'nudges'
    ) then
      alter publication supabase_realtime add table public.nudges;
    end if;
  end if;
end $$;

-- 5. Refresh PostgREST schema metadata.
notify pgrst, 'reload schema';
