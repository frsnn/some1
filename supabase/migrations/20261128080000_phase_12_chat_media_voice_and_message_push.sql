-- Phase 12: private chat-media Storage bucket (images & voice notes) + message push notifications.

-- 1. Private Supabase Storage bucket for conversation images & voice recordings (max 15 MB)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'chat-media',
  'chat-media',
  false,
  15728640,
  array[
    'image/jpeg',
    'image/jpg',
    'image/png',
    'image/webp',
    'image/heic',
    'image/heif',
    'image/gif',
    'audio/mp4',
    'audio/m4a',
    'audio/x-m4a',
    'audio/aac',
    'audio/mpeg',
    'audio/mp3',
    'audio/webm',
    'audio/ogg',
    'audio/3gpp',
    'application/octet-stream'
  ]
)
on conflict (id) do update
set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists chat_media_select_members on storage.objects;
create policy chat_media_select_members on storage.objects
for select to authenticated
using (
  bucket_id = 'chat-media'
  and split_part(name, '/', 1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  and public.is_conversation_member(split_part(name, '/', 1)::uuid, (select auth.uid()))
);

drop policy if exists chat_media_insert_sender on storage.objects;
create policy chat_media_insert_sender on storage.objects
for insert to authenticated
with check (
  bucket_id = 'chat-media'
  and split_part(name, '/', 1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  and split_part(name, '/', 2) = (select auth.uid())::text
  and public.can_send_message(split_part(name, '/', 1)::uuid, (select auth.uid()))
);

-- 2. Push notification trigger for incoming chat messages (text, photo, voice)
create or replace function public.on_message_push_notify()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  recipient uuid;
  sender_label text;
  preview_body text;
  conv_type public.conversation_type;
begin
  -- Skip initial synchronized icebreaker drawing messages
  if new.media_path is not null and new.media_path like 'drawing:%' then
    return new;
  end if;

  select c.type
  into conv_type
  from public.conversations c
  where c.id = new.conversation_id;

  for recipient in
    select cm.user_id
    from public.conversation_members cm
    where cm.conversation_id = new.conversation_id
      and cm.user_id <> new.sender_id
  loop
    if public.has_block_between(new.sender_id, recipient) then
      continue;
    end if;

    select coalesce(
      (select fa.custom_name from public.friend_aliases fa where fa.owner_id = recipient and fa.friend_id = new.sender_id),
      (select p.nickname from public.profiles p where p.id = new.sender_id),
      'some1'
    ) into sender_label;

    if new.message_type = 'voice' then
      preview_body := sender_label || ' sesli mesaj gönderdi.';
    elsif new.message_type = 'image' then
      preview_body := sender_label || ' bir fotoğraf gönderdi.';
    else
      preview_body := sender_label || ': ' || left(trim(new.content), 90);
    end if;

    perform public.dispatch_expo_push(
      recipient,
      'social',
      'some1',
      preview_body,
      jsonb_build_object(
        'type', 'chat_message',
        'conversationId', new.conversation_id,
        'senderId', new.sender_id,
        'senderName', sender_label,
        'mode', case when conv_type = 'direct' then 'direct' else 'random' end
      )
    );
  end loop;

  return new;
end;
$$;

revoke all on function public.on_message_push_notify() from public, anon, authenticated;

drop trigger if exists messages_after_insert_push on public.messages;
create trigger messages_after_insert_push
after insert on public.messages
for each row execute function public.on_message_push_notify();

notify pgrst, 'reload schema';
