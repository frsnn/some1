-- Phase 14: Admin conversation inspector (messages, drawings, media access) + waiting queue diagnostics.

-- 1. Helper for Storage RLS so an actively authenticated admin session can preview
--    reported photos & voice notes inside the Admin Console.
create or replace function public.is_active_admin(p_user_id uuid default auth.uid())
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.admin_sessions s
    where s.user_id = p_user_id
      and s.expires_at > now()
  );
$$;

revoke all on function public.is_active_admin(uuid) from public, anon;
grant execute on function public.is_active_admin(uuid) to authenticated;

drop policy if exists chat_media_select_admin on storage.objects;
create policy chat_media_select_admin on storage.objects
for select to authenticated
using (
  bucket_id = 'chat-media'
  and public.is_active_admin((select auth.uid()))
);

-- 2. Full conversation transcript & drawings inspector for Admin Panel
create or replace function public.admin_get_conversation_details(
  p_admin_token text,
  p_conversation_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  conv_json jsonb;
  participants_json jsonb;
  messages_json jsonb;
  drawings_json jsonb;
  reports_json jsonb;
begin
  perform public.verify_admin_session(p_admin_token);

  select row_to_json(t)::jsonb
  into conv_json
  from (
    select
      c.id,
      c.type,
      c.created_at,
      c.updated_at
    from public.conversations c
    where c.id = p_conversation_id
  ) t;

  if conv_json is null then
    raise exception 'CONVERSATION_NOT_FOUND';
  end if;

  select coalesce(jsonb_agg(row_to_json(t)), '[]'::jsonb)
  into participants_json
  from (
    select
      cm.user_id,
      coalesce(p.nickname, 'some1') as nickname,
      cm.joined_at
    from public.conversation_members cm
    left join public.profiles p on p.id = cm.user_id
    where cm.conversation_id = p_conversation_id
    order by cm.joined_at asc
  ) t;

  select coalesce(jsonb_agg(row_to_json(t)), '[]'::jsonb)
  into messages_json
  from (
    select
      m.id,
      m.sender_id,
      coalesce(p.nickname, 'some1') as sender_nickname,
      m.message_type,
      m.content,
      m.media_path,
      m.created_at,
      m.deleted_at
    from public.messages m
    left join public.profiles p on p.id = m.sender_id
    where m.conversation_id = p_conversation_id
    order by m.created_at asc
    limit 200
  ) t;

  select coalesce(jsonb_agg(row_to_json(t)), '[]'::jsonb)
  into drawings_json
  from (
    select
      d.id,
      d.user_id,
      coalesce(p.nickname, 'some1') as user_nickname,
      d.prompt,
      d.drawing_data,
      d.is_ready,
      d.created_at
    from public.match_drawings d
    left join public.profiles p on p.id = d.user_id
    where d.conversation_id = p_conversation_id
    order by d.created_at asc
  ) t;

  select coalesce(jsonb_agg(row_to_json(t)), '[]'::jsonb)
  into reports_json
  from (
    select
      r.id,
      r.reporter_id,
      coalesce(pr.nickname, 'some1') as reporter_nickname,
      r.reported_user_id,
      coalesce(pt.nickname, 'some1') as reported_nickname,
      r.reason,
      r.description,
      r.status,
      r.created_at
    from public.reports r
    left join public.profiles pr on pr.id = r.reporter_id
    left join public.profiles pt on pt.id = r.reported_user_id
    where r.conversation_id = p_conversation_id
    order by r.created_at desc
  ) t;

  return jsonb_build_object(
    'conversation', conv_json,
    'participants', participants_json,
    'messages', messages_json,
    'drawings', drawings_json,
    'reports', reports_json
  );
end;
$$;

revoke all on function public.admin_get_conversation_details(text, uuid) from public, anon;
grant execute on function public.admin_get_conversation_details(text, uuid) to authenticated;

-- 3. Extend admin_get_overview to also include waitingQueueUsers with mismatch reasons
--    (e.g. 24h recent match cooldown, report between pair, block between pair).
create or replace function public.admin_get_waiting_queue_diagnostics(p_admin_token text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  queue_json jsonb;
begin
  perform public.verify_admin_session(p_admin_token);
  perform public.expire_stale_random_matches();

  select coalesce(jsonb_agg(row_to_json(t)), '[]'::jsonb)
  into queue_json
  from (
    select
      q.user_id,
      coalesce(p.nickname, 'some1') as nickname,
      q.queued_at,
      exists (
        select 1
        from public.match_queue q2
        where q2.status = 'waiting'
          and q2.user_id <> q.user_id
          and q2.queued_at >= now() - interval '15 minutes'
          and exists (
            select 1
            from public.matches m
            where m.created_at >= now() - interval '24 hours'
              and ((m.user_one_id = q.user_id and m.user_two_id = q2.user_id)
                or (m.user_two_id = q.user_id and m.user_one_id = q2.user_id))
          )
      ) as blocked_by_24h_cooldown,
      exists (
        select 1
        from public.match_queue q2
        where q2.status = 'waiting'
          and q2.user_id <> q.user_id
          and q2.queued_at >= now() - interval '15 minutes'
          and exists (
            select 1
            from public.reports r
            where (r.reporter_id = q.user_id and r.reported_user_id = q2.user_id)
               or (r.reporter_id = q2.user_id and r.reported_user_id = q.user_id)
          )
      ) as blocked_by_report,
      exists (
        select 1
        from public.match_queue q2
        where q2.status = 'waiting'
          and q2.user_id <> q.user_id
          and q2.queued_at >= now() - interval '15 minutes'
          and public.has_block_between(q.user_id, q2.user_id)
      ) as blocked_by_user_block
    from public.match_queue q
    left join public.profiles p on p.id = q.user_id
    where q.status = 'waiting'
      and q.queued_at >= now() - interval '15 minutes'
    order by q.queued_at asc
    limit 30
  ) t;

  return queue_json;
end;
$$;

revoke all on function public.admin_get_waiting_queue_diagnostics(text) from public, anon;
grant execute on function public.admin_get_waiting_queue_diagnostics(text) to authenticated;

notify pgrst, 'reload schema';
