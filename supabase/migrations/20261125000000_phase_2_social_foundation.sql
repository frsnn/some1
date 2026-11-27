-- ANON Phase 2: persistent social and messaging foundation.
-- This migration is additive and intentionally does not create matchmaking RPCs.

create type public.profile_status as enum ('online', 'offline', 'away');
create type public.friendship_status as enum ('pending', 'accepted', 'rejected');
create type public.conversation_type as enum ('random', 'direct');
create type public.message_type as enum ('text', 'image', 'voice');
create type public.match_queue_status as enum ('waiting', 'matched', 'cancelled');
create type public.match_status as enum ('active', 'ended', 'cancelled');
create type public.report_status as enum ('open', 'reviewing', 'resolved', 'dismissed');

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  nickname text not null check (char_length(nickname) between 3 and 32),
  avatar_url text,
  status public.profile_status not null default 'offline',
  last_seen timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.friendships (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references auth.users (id) on delete cascade,
  addressee_id uuid not null references auth.users (id) on delete cascade,
  status public.friendship_status not null default 'pending',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint friendships_distinct_users check (requester_id <> addressee_id)
);

-- A canonical pair index prevents duplicate requests in either direction.
create unique index friendships_unique_pair_idx
  on public.friendships (least(requester_id, addressee_id), greatest(requester_id, addressee_id));
create index friendships_requester_status_idx on public.friendships (requester_id, status, updated_at desc);
create index friendships_addressee_status_idx on public.friendships (addressee_id, status, updated_at desc);

create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  type public.conversation_type not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.conversation_members (
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  joined_at timestamptz not null default now(),
  last_read_at timestamptz,
  primary key (conversation_id, user_id)
);
create index conversation_members_user_idx on public.conversation_members (user_id, conversation_id);

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  sender_id uuid not null references auth.users (id) on delete cascade,
  message_type public.message_type not null default 'text',
  content text not null default '' check (char_length(content) <= 4000),
  media_path text,
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  constraint messages_payload_check check (
    (message_type = 'text' and length(trim(content)) > 0 and media_path is null)
    or (message_type in ('image', 'voice') and media_path is not null)
  )
);
create index messages_conversation_created_idx on public.messages (conversation_id, created_at desc);
create index messages_sender_created_idx on public.messages (sender_id, created_at desc);

create table public.match_queue (
  user_id uuid primary key references auth.users (id) on delete cascade,
  status public.match_queue_status not null default 'waiting',
  selected_interests text[] not null default '{}',
  queued_at timestamptz not null default now(),
  constraint match_queue_interest_limit check (cardinality(selected_interests) <= 12)
);
create index match_queue_waiting_idx on public.match_queue (queued_at) where status = 'waiting';

create table public.matches (
  id uuid primary key default gen_random_uuid(),
  user_one_id uuid not null references auth.users (id) on delete cascade,
  user_two_id uuid not null references auth.users (id) on delete cascade,
  conversation_id uuid not null unique references public.conversations (id) on delete cascade,
  status public.match_status not null default 'active',
  created_at timestamptz not null default now(),
  ended_at timestamptz,
  constraint matches_distinct_users check (user_one_id <> user_two_id),
  constraint matches_ended_state_check check (
    (status = 'active' and ended_at is null)
    or (status in ('ended', 'cancelled') and ended_at is not null)
  )
);
-- A user can participate in only one active random match at a time.
create unique index matches_one_active_user_one_idx
  on public.matches (user_one_id) where status = 'active' and ended_at is null;
create unique index matches_one_active_user_two_idx
  on public.matches (user_two_id) where status = 'active' and ended_at is null;
create index matches_recent_pair_idx on public.matches (user_one_id, user_two_id, created_at desc);

create table public.blocks (
  blocker_id uuid not null references auth.users (id) on delete cascade,
  blocked_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  constraint blocks_distinct_users check (blocker_id <> blocked_id)
);
create index blocks_blocked_idx on public.blocks (blocked_id);

create table public.reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references auth.users (id) on delete cascade,
  reported_user_id uuid not null references auth.users (id) on delete cascade,
  conversation_id uuid references public.conversations (id) on delete set null,
  reason text not null check (char_length(reason) between 3 and 120),
  description text not null default '' check (char_length(description) <= 2000),
  created_at timestamptz not null default now(),
  status public.report_status not null default 'open',
  constraint reports_distinct_users check (reporter_id <> reported_user_id)
);
create index reports_reporter_created_idx on public.reports (reporter_id, created_at desc);
create index reports_open_created_idx on public.reports (created_at) where status in ('open', 'reviewing');

create table public.moderation_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  event_type text not null check (char_length(event_type) between 3 and 80),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index moderation_events_user_created_idx on public.moderation_events (user_id, created_at desc);

-- Timestamp and immutable-column guards keep client writes narrow.
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create or replace function public.protect_profile_identity()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.id <> old.id or new.created_at <> old.created_at then
    raise exception 'Profile identity fields cannot be changed';
  end if;
  return new;
end;
$$;

create or replace function public.protect_friendship_transition()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.requester_id <> old.requester_id
    or new.addressee_id <> old.addressee_id
    or new.created_at <> old.created_at then
    raise exception 'Friendship identity fields cannot be changed';
  end if;

  if old.status <> 'pending' or new.status not in ('accepted', 'rejected') then
    raise exception 'Only pending friendship requests can be accepted or rejected';
  end if;
  return new;
end;
$$;

create or replace function public.protect_conversation_member()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.conversation_id <> old.conversation_id
    or new.user_id <> old.user_id
    or new.joined_at <> old.joined_at then
    raise exception 'Conversation membership fields cannot be changed';
  end if;

  if old.last_read_at is not null and new.last_read_at is not null and new.last_read_at < old.last_read_at then
    raise exception 'last_read_at cannot move backwards';
  end if;
  return new;
end;
$$;

create or replace function public.protect_message_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.conversation_id <> old.conversation_id
    or new.sender_id <> old.sender_id
    or new.message_type <> old.message_type
    or new.content <> old.content
    or new.media_path is distinct from old.media_path
    or new.created_at <> old.created_at then
    raise exception 'Messages are immutable except for soft deletion';
  end if;

  if old.deleted_at is not null or new.deleted_at is null then
    raise exception 'Messages can only be soft-deleted once';
  end if;
  return new;
end;
$$;

create trigger profiles_set_updated_at
before update on public.profiles
for each row execute function public.set_updated_at();
create trigger profiles_protect_identity
before update on public.profiles
for each row execute function public.protect_profile_identity();
create trigger friendships_set_updated_at
before update on public.friendships
for each row execute function public.set_updated_at();
create trigger friendships_protect_transition
before update on public.friendships
for each row execute function public.protect_friendship_transition();
create trigger conversations_set_updated_at
before update on public.conversations
for each row execute function public.set_updated_at();
create trigger conversation_members_protect_mutation
before update on public.conversation_members
for each row execute function public.protect_conversation_member();
create trigger messages_protect_mutation
before update on public.messages
for each row execute function public.protect_message_mutation();

-- These helpers intentionally bypass RLS to prevent recursive policy evaluation.
-- Each uses fully-qualified references, an empty search_path, and execute is limited to authenticated users.
create or replace function public.is_conversation_member(p_conversation_id uuid, p_user_id uuid default auth.uid())
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.conversation_members
    where conversation_id = p_conversation_id and user_id = p_user_id
  );
$$;

create or replace function public.are_accepted_friends(p_user_one uuid, p_user_two uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.friendships
    where status = 'accepted'
      and ((requester_id = p_user_one and addressee_id = p_user_two)
        or (requester_id = p_user_two and addressee_id = p_user_one))
  );
$$;

create or replace function public.have_shared_conversation(p_user_one uuid, p_user_two uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.conversation_members one_member
    join public.conversation_members two_member
      on two_member.conversation_id = one_member.conversation_id
    where one_member.user_id = p_user_one and two_member.user_id = p_user_two
  );
$$;

create or replace function public.has_block_between(p_user_one uuid, p_user_two uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.blocks
    where (blocker_id = p_user_one and blocked_id = p_user_two)
       or (blocker_id = p_user_two and blocked_id = p_user_one)
  );
$$;

create or replace function public.can_send_message(p_conversation_id uuid, p_sender_id uuid default auth.uid())
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_conversation_member(p_conversation_id, p_sender_id)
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

revoke all on function public.is_conversation_member(uuid, uuid) from public;
revoke all on function public.are_accepted_friends(uuid, uuid) from public;
revoke all on function public.have_shared_conversation(uuid, uuid) from public;
revoke all on function public.has_block_between(uuid, uuid) from public;
revoke all on function public.can_send_message(uuid, uuid) from public;
grant execute on function public.is_conversation_member(uuid, uuid) to authenticated;
grant execute on function public.are_accepted_friends(uuid, uuid) to authenticated;
grant execute on function public.have_shared_conversation(uuid, uuid) to authenticated;
grant execute on function public.has_block_between(uuid, uuid) to authenticated;
grant execute on function public.can_send_message(uuid, uuid) to authenticated;

-- Provision one persistent profile for every anonymous (or future permanent) auth user.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, nickname, status, last_seen)
  values (
    new.id,
    'Anon ' || upper(substring(replace(new.id::text, '-', '') from 1 for 6)),
    'offline',
    now()
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.handle_new_user();

-- Backfill safely if anonymous users existed before this migration.
insert into public.profiles (id, nickname, status, last_seen)
select
  users.id,
  'Anon ' || upper(substring(replace(users.id::text, '-', '') from 1 for 6)),
  'offline',
  users.created_at
from auth.users as users
on conflict (id) do nothing;

alter table public.profiles enable row level security;
alter table public.friendships enable row level security;
alter table public.conversations enable row level security;
alter table public.conversation_members enable row level security;
alter table public.messages enable row level security;
alter table public.match_queue enable row level security;
alter table public.matches enable row level security;
alter table public.blocks enable row level security;
alter table public.reports enable row level security;
alter table public.moderation_events enable row level security;

-- Profiles: own profile plus the limited social graph (friends or shared conversations).
create policy profiles_select_authorized on public.profiles
for select to authenticated
using (
  id = (select auth.uid())
  or public.are_accepted_friends((select auth.uid()), id)
  or public.have_shared_conversation((select auth.uid()), id)
);
create policy profiles_select_not_blocked on public.profiles
as restrictive for select to authenticated
using (not public.has_block_between((select auth.uid()), id));
create policy profiles_update_own on public.profiles
for update to authenticated
using (id = (select auth.uid()))
with check (id = (select auth.uid()));

-- Friend requests: sender creates, recipient alone accepts/rejects, either party can remove.
create policy friendships_select_participants on public.friendships
for select to authenticated
using ((select auth.uid()) in (requester_id, addressee_id));
create policy friendships_insert_requester on public.friendships
for insert to authenticated
with check (requester_id = (select auth.uid()));
create policy friendships_insert_not_blocked on public.friendships
as restrictive for insert to authenticated
with check (not public.has_block_between(requester_id, addressee_id));
create policy friendships_update_addressee on public.friendships
for update to authenticated
using (addressee_id = (select auth.uid()) and status = 'pending')
with check (
  addressee_id = (select auth.uid())
  and status in ('accepted', 'rejected')
);
create policy friendships_delete_participants on public.friendships
for delete to authenticated
using ((select auth.uid()) in (requester_id, addressee_id));

-- Conversations and membership are created by future server-side RPCs only.
create policy conversations_select_members on public.conversations
for select to authenticated
using (public.is_conversation_member(id, (select auth.uid())));
create policy conversation_members_select_members on public.conversation_members
for select to authenticated
using (public.is_conversation_member(conversation_id, (select auth.uid())));
create policy conversation_members_update_own_read_marker on public.conversation_members
for update to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));

-- Messages: a member can read, and only the authenticated sender can append or soft-delete.
create policy messages_select_members on public.messages
for select to authenticated
using (public.is_conversation_member(conversation_id, (select auth.uid())));
create policy messages_insert_member_sender on public.messages
for insert to authenticated
with check (
  sender_id = (select auth.uid())
  and public.is_conversation_member(conversation_id, (select auth.uid()))
);
create policy messages_insert_not_blocked on public.messages
as restrictive for insert to authenticated
with check (public.can_send_message(conversation_id, sender_id));
create policy messages_update_own_soft_delete on public.messages
for update to authenticated
using (sender_id = (select auth.uid()))
with check (sender_id = (select auth.uid()));

-- Match queue and matches are private reads; future transactional RPCs own all writes.
create policy match_queue_select_own on public.match_queue
for select to authenticated
using (user_id = (select auth.uid()));
create policy matches_select_participants on public.matches
for select to authenticated
using ((select auth.uid()) in (user_one_id, user_two_id));

-- Blocks are private to the blocker. Their effect is enforced in friendship/message policies and future RPCs.
create policy blocks_select_blocker on public.blocks
for select to authenticated
using (blocker_id = (select auth.uid()));
create policy blocks_insert_blocker on public.blocks
for insert to authenticated
with check (blocker_id = (select auth.uid()));
create policy blocks_delete_blocker on public.blocks
for delete to authenticated
using (blocker_id = (select auth.uid()));

-- Reports are writable/readable only by their reporter; moderation access is server-only.
create policy reports_select_reporter on public.reports
for select to authenticated
using (reporter_id = (select auth.uid()));
create policy reports_insert_reporter on public.reports
for insert to authenticated
with check (reporter_id = (select auth.uid()));
create policy reports_insert_related_conversation on public.reports
as restrictive for insert to authenticated
with check (
  conversation_id is null
  or public.is_conversation_member(conversation_id, (select auth.uid()))
);

-- No policy is intentionally created for moderation_events. RLS denies ordinary clients.
