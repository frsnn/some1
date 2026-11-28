-- Phase 5: live 1-to-1 messaging grants, Realtime publication, and active-match send guard.
--
-- 1. Grant narrow base table privileges to `authenticated` for chat reads/writes.
--    RLS policies from Phase 2 remain enabled and enforce conversation membership,
--    sender identity, and bidirectional block restrictions.
grant select on table public.conversations to authenticated;
grant select, update on table public.conversation_members to authenticated;
grant select, insert, update on table public.messages to authenticated;

-- 2. Prevent sending new messages into a random match that has already ended or
--    been cancelled, while preserving existing membership and block checks.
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
  select public.is_conversation_member(p_conversation_id, p_sender_id)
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

-- 3. Add public.messages to supabase_realtime so conversation participants receive
--    new messages and soft-delete updates in real time under RLS.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1
      from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'messages'
    ) then
      alter publication supabase_realtime add table public.messages;
    end if;
  end if;
end $$;

-- 4. Reload PostgREST schema cache.
notify pgrst, 'reload schema';
