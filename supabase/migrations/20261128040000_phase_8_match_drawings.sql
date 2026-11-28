-- Phase 8: synchronized icebreaker prompt & drawing intro before random chat.
--
-- 1. match_drawings stores each participant's vector drawing and ready state for
--    a matched conversation so both users see live ready indicators and can view
--    each other's artwork inside the chat and in full-screen preview.
create table public.match_drawings (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  prompt text not null check (char_length(trim(prompt)) between 3 and 240),
  drawing_data jsonb not null default '{"bg":"#FFFCF8","strokes":[]}'::jsonb,
  is_ready boolean not null default false,
  submitted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (conversation_id, user_id)
);

create index match_drawings_conversation_idx on public.match_drawings (conversation_id, created_at asc);

create trigger match_drawings_set_updated_at
before update on public.match_drawings
for each row execute function public.set_updated_at();

alter table public.match_drawings enable row level security;

create policy match_drawings_select_members on public.match_drawings
for select to authenticated
using (public.is_conversation_member(conversation_id, (select auth.uid())));

create policy match_drawings_insert_own on public.match_drawings
for insert to authenticated
with check (
  user_id = (select auth.uid())
  and public.is_conversation_member(conversation_id, (select auth.uid()))
);

create policy match_drawings_update_own on public.match_drawings
for update to authenticated
using (
  user_id = (select auth.uid())
  and public.is_conversation_member(conversation_id, (select auth.uid()))
)
with check (
  user_id = (select auth.uid())
  and public.is_conversation_member(conversation_id, (select auth.uid()))
);

grant select, insert, update on table public.match_drawings to authenticated;

-- 2. Publish public.match_drawings on supabase_realtime so partners see live
--    "hazır" state transitions and completed drawings immediately.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1
      from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'match_drawings'
    ) then
      alter publication supabase_realtime add table public.match_drawings;
    end if;
  end if;
end $$;

-- 3. Reload PostgREST schema cache.
notify pgrst, 'reload schema';
