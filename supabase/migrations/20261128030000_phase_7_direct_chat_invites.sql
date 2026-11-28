-- Phase 7: persistent direct friend conversations and real-time chat invites.
--
-- 1. chat_invites table: notifies a friend that the sender wants to open their
--    persistent direct conversation.
create table public.chat_invites (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  sender_id uuid not null references auth.users (id) on delete cascade,
  recipient_id uuid not null references auth.users (id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint chat_invites_distinct_users check (sender_id <> recipient_id)
);

create index chat_invites_recipient_created_idx on public.chat_invites (recipient_id, created_at desc);

create trigger chat_invites_set_updated_at
before update on public.chat_invites
for each row execute function public.set_updated_at();

alter table public.chat_invites enable row level security;

create policy chat_invites_select_participants on public.chat_invites
for select to authenticated
using ((select auth.uid()) in (sender_id, recipient_id));

create policy chat_invites_update_recipient on public.chat_invites
for update to authenticated
using (recipient_id = (select auth.uid()))
with check (
  recipient_id = (select auth.uid())
  and status in ('accepted', 'declined')
);

grant select, update on table public.chat_invites to authenticated;

-- 2. SECURITY DEFINER RPC: find or create the single persistent direct
--    conversation between two accepted friends and emit a chat invite.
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

  if p_friend_id is null or p_friend_id = uid then
    raise exception 'Invalid friend target';
  end if;

  if not public.are_accepted_friends(uid, p_friend_id) then
    raise exception 'Users must be accepted friends to start a direct chat';
  end if;

  if public.has_block_between(uid, p_friend_id) then
    raise exception 'Cannot invite a blocked user';
  end if;

  -- Serialize per-pair creation using advisory transaction lock on canonical UUID pair.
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

-- 3. Add public.chat_invites to supabase_realtime so recipients receive
--    "sohbet isteği gönderdi" notifications immediately.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1
      from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'chat_invites'
    ) then
      alter publication supabase_realtime add table public.chat_invites;
    end if;
  end if;
end $$;

-- 4. Refresh PostgREST schema metadata.
notify pgrst, 'reload schema';
