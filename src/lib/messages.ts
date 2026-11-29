import type { RealtimeChannel } from '@supabase/supabase-js';
import { File as ExpoFile } from 'expo-file-system';
import { Platform } from 'react-native';

import { supabase } from '@/lib/supabase';
import { reportClientError } from '@/lib/telemetry';

export const CHAT_MEDIA_BUCKET = 'chat-media';
export const STORAGE_MEDIA_PREFIX = 'storage:';

export type ChatMessage = {
  id: string;
  conversationId: string;
  senderId: string;
  messageType: 'text' | 'image' | 'voice';
  content: string;
  mediaPath: string | null;
  createdAt: string;
  deletedAt: string | null;
};

type MessageRow = {
  id: string;
  conversation_id: string;
  sender_id: string;
  message_type: ChatMessage['messageType'];
  content: string;
  media_path: string | null;
  created_at: string;
  deleted_at: string | null;
};

const messageColumns =
  'id, conversation_id, sender_id, message_type, content, media_path, created_at, deleted_at';

const localPreviewUriCache = new Map<string, string>();
const signedUrlCache = new Map<string, { url: string; expiresAt: number }>();

function toChatMessage(row: MessageRow): ChatMessage {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    senderId: row.sender_id,
    messageType: row.message_type,
    content: row.content,
    mediaPath: row.media_path,
    createdAt: row.created_at,
    deletedAt: row.deleted_at,
  };
}

export function extractStoragePath(mediaPath: string | null | undefined): string | null {
  if (!mediaPath || !mediaPath.startsWith(STORAGE_MEDIA_PREFIX)) return null;
  const trimmed = mediaPath.slice(STORAGE_MEDIA_PREFIX.length).trim();
  return trimmed || null;
}

export function formatAudioDuration(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function decodeBase64ToArrayBuffer(base64: string): ArrayBuffer {
  const clean = base64.replace(/^data:[^;]+;base64,/, '').replace(/\s/g, '');
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const lookup = new Uint8Array(256);
  for (let i = 0; i < chars.length; i += 1) {
    lookup[chars.charCodeAt(i)] = i;
  }

  let bufferLength = Math.floor((clean.length * 3) / 4);
  if (clean.endsWith('==')) bufferLength -= 2;
  else if (clean.endsWith('=')) bufferLength -= 1;

  const bytes = new Uint8Array(bufferLength);
  let p = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const encoded1 = lookup[clean.charCodeAt(i)];
    const encoded2 = lookup[clean.charCodeAt(i + 1)];
    const encoded3 = lookup[clean.charCodeAt(i + 2)];
    const encoded4 = lookup[clean.charCodeAt(i + 3)];

    bytes[p] = (encoded1 << 2) | (encoded2 >> 4);
    p += 1;
    if (p < bufferLength) {
      bytes[p] = ((encoded2 & 15) << 4) | (encoded3 >> 2);
      p += 1;
    }
    if (p < bufferLength) {
      bytes[p] = ((encoded3 & 3) << 6) | (encoded4 & 63);
      p += 1;
    }
  }
  return bytes.buffer;
}

async function readMediaToArrayBuffer(uri: string, base64?: string | null): Promise<ArrayBuffer> {
  if (base64 && base64.length > 0) {
    return decodeBase64ToArrayBuffer(base64);
  }
  if (Platform.OS === 'web') {
    const response = await fetch(uri);
    if (!response.ok) {
      throw new Error(`MEDIA_FETCH_FAILED_${response.status}`);
    }
    return await response.arrayBuffer();
  }

  const normalizedUri = uri.startsWith('/') ? `file://${uri}` : uri;
  try {
    const file = new ExpoFile(normalizedUri);
    const buf = await file.arrayBuffer();
    if (buf.byteLength > 0) {
      return buf;
    }
  } catch {
    // Fall back to fetch() for content:// or provider-backed URIs on Android
  }

  const fallbackResponse = await fetch(normalizedUri);
  return await fallbackResponse.arrayBuffer();
}

function makeObjectId(ext: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${Date.now()}-${rand}.${ext}`;
}

export async function resolveChatMediaUrl(storagePath: string): Promise<string> {
  const localUri = localPreviewUriCache.get(storagePath);
  if (localUri) return localUri;

  const cached = signedUrlCache.get(storagePath);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.url;
  }

  const { data, error } = await supabase.storage
    .from(CHAT_MEDIA_BUCKET)
    .createSignedUrl(storagePath, 3600);

  if (error || !data?.signedUrl) {
    const err = error ?? new Error('SIGNED_URL_UNAVAILABLE');
    reportClientError({
      category: 'media',
      operation: 'resolveChatMediaUrl',
      error: err,
      severity: 'warning',
      metadata: { storagePath },
    });
    throw err;
  }

  signedUrlCache.set(storagePath, {
    url: data.signedUrl,
    expiresAt: Date.now() + 50 * 60 * 1000,
  });

  return data.signedUrl;
}

export async function fetchConversationMessages(conversationId: string): Promise<ChatMessage[]> {
  const { data, error } = await supabase
    .from('messages')
    .select(messageColumns)
    .eq('conversation_id', conversationId)
    .is('deleted_at', null)
    .order('created_at', { ascending: true });

  if (error) throw error;
  return ((data ?? []) as MessageRow[]).map(toChatMessage);
}

export async function sendTextMessage(
  conversationId: string,
  senderId: string,
  content: string,
): Promise<ChatMessage> {
  const trimmed = content.trim();
  if (!trimmed) throw new Error('EMPTY_MESSAGE');

  const { data, error } = await supabase
    .from('messages')
    .insert({
      conversation_id: conversationId,
      sender_id: senderId,
      message_type: 'text',
      content: trimmed,
    })
    .select(messageColumns)
    .single();

  if (error) {
    reportClientError({
      category: 'chat',
      operation: 'sendTextMessage',
      error,
      metadata: { conversationId },
    });
    throw error;
  }
  return toChatMessage(data as MessageRow);
}

export async function uploadAndSendImageMessage(params: {
  conversationId: string;
  senderId: string;
  uri: string;
  mimeType?: string | null;
  base64?: string | null;
}): Promise<ChatMessage> {
  try {
    const rawMime = (params.mimeType ?? '').toLowerCase();
    const lowerUri = params.uri.toLowerCase();
    const ext =
      rawMime.includes('png') || lowerUri.endsWith('.png')
        ? 'png'
        : rawMime.includes('webp') || lowerUri.endsWith('.webp')
          ? 'webp'
          : rawMime.includes('gif') || lowerUri.endsWith('.gif')
            ? 'gif'
            : rawMime.includes('heic') || lowerUri.endsWith('.heic')
              ? 'heic'
              : 'jpg';
    const contentType =
      ext === 'png'
        ? 'image/png'
        : ext === 'webp'
          ? 'image/webp'
          : ext === 'gif'
            ? 'image/gif'
            : ext === 'heic'
              ? 'image/heic'
              : 'image/jpeg';

    const objectPath = `${params.conversationId}/${params.senderId}/${makeObjectId(ext)}`;
    const buffer = await readMediaToArrayBuffer(params.uri, params.base64);
    if (buffer.byteLength === 0) {
      throw new Error('EMPTY_IMAGE_BUFFER');
    }

    const { error: uploadError } = await supabase.storage
      .from(CHAT_MEDIA_BUCKET)
      .upload(objectPath, buffer, {
        contentType,
        upsert: false,
      });

    if (uploadError) throw uploadError;

    localPreviewUriCache.set(objectPath, params.uri);

    const { data, error } = await supabase
      .from('messages')
      .insert({
        conversation_id: params.conversationId,
        sender_id: params.senderId,
        message_type: 'image',
        content: 'Fotoğraf',
        media_path: `${STORAGE_MEDIA_PREFIX}${objectPath}`,
      })
      .select(messageColumns)
      .single();

    if (error) throw error;
    return toChatMessage(data as MessageRow);
  } catch (error) {
    reportClientError({
      category: 'media',
      operation: 'uploadAndSendImageMessage',
      error,
      metadata: { conversationId: params.conversationId, mimeType: params.mimeType ?? null },
    });
    throw error;
  }
}

export async function uploadAndSendVoiceMessage(params: {
  conversationId: string;
  senderId: string;
  uri: string;
  durationSeconds: number;
}): Promise<ChatMessage> {
  try {
    const isWeb = Platform.OS === 'web';
    const lowerUri = params.uri.toLowerCase();
    const ext =
      isWeb || lowerUri.endsWith('.webm')
        ? 'webm'
        : lowerUri.endsWith('.ogg')
          ? 'ogg'
          : lowerUri.endsWith('.3gp')
            ? '3gp'
            : 'm4a';
    const contentType =
      ext === 'webm'
        ? 'audio/webm'
        : ext === 'ogg'
          ? 'audio/ogg'
          : ext === '3gp'
            ? 'audio/3gpp'
            : 'audio/mp4';

    const objectPath = `${params.conversationId}/${params.senderId}/${makeObjectId(ext)}`;
    const buffer = await readMediaToArrayBuffer(params.uri);
    if (buffer.byteLength === 0) {
      throw new Error('EMPTY_AUDIO_BUFFER');
    }

    const { error: uploadError } = await supabase.storage
      .from(CHAT_MEDIA_BUCKET)
      .upload(objectPath, buffer, {
        contentType,
        upsert: false,
      });

    if (uploadError) throw uploadError;

    localPreviewUriCache.set(objectPath, params.uri);

    const durationText = formatAudioDuration(Math.max(1, params.durationSeconds));

    const { data, error } = await supabase
      .from('messages')
      .insert({
        conversation_id: params.conversationId,
        sender_id: params.senderId,
        message_type: 'voice',
        content: durationText,
        media_path: `${STORAGE_MEDIA_PREFIX}${objectPath}`,
      })
      .select(messageColumns)
      .single();

    if (error) throw error;
    return toChatMessage(data as MessageRow);
  } catch (error) {
    reportClientError({
      category: 'media',
      operation: 'uploadAndSendVoiceMessage',
      error,
      metadata: {
        conversationId: params.conversationId,
        durationSeconds: params.durationSeconds,
      },
    });
    throw error;
  }
}

export function subscribeToConversationMessages(
  conversationId: string,
  onInsert: (message: ChatMessage) => void,
  onUpdate?: (message: ChatMessage) => void,
  onConnection?: (status: string) => void,
) {
  const channel: RealtimeChannel = supabase
    .channel(`messages:${conversationId}`)
    .on(
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'messages',
        filter: `conversation_id=eq.${conversationId}`,
      },
      (payload) => {
        const row = payload.new as MessageRow | undefined;
        if (row?.id && !row.deleted_at) {
          onInsert(toChatMessage(row));
        }
      },
    )
    .on(
      'postgres_changes',
      {
        event: 'UPDATE',
        schema: 'public',
        table: 'messages',
        filter: `conversation_id=eq.${conversationId}`,
      },
      (payload) => {
        const row = payload.new as MessageRow | undefined;
        if (row?.id) {
          onUpdate?.(toChatMessage(row));
        }
      },
    )
    .subscribe((status) => onConnection?.(status));

  return () => {
    void supabase.removeChannel(channel);
  };
}
