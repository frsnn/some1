import type { RealtimeChannel } from '@supabase/supabase-js';

import { supabase } from '@/lib/supabase';

export const NUDGE_COOLDOWN_MS = 60 * 60 * 1000; // 1 hour

export type FriendshipStatus = 'pending' | 'accepted' | 'rejected';

export type Friendship = {
  id: string;
  requesterId: string;
  addresseeId: string;
  status: FriendshipStatus;
  createdAt: string;
  updatedAt: string;
};

export type FriendItem = {
  friendshipId: string;
  friendId: string;
  originalNickname: string;
  customName: string | null;
  displayName: string;
  lastNudgedAt: string | null;
  createdAt: string;
};

export type NudgeEvent = {
  id: string;
  senderId: string;
  recipientId: string;
  createdAt: string;
};

export type ChatInviteEvent = {
  id: string;
  conversationId: string;
  senderId: string;
  recipientId: string;
  status: 'pending' | 'accepted' | 'declined';
  createdAt: string;
};

type FriendshipRow = {
  id: string;
  requester_id: string;
  addressee_id: string;
  status: FriendshipStatus;
  created_at: string;
  updated_at: string;
};

type NudgeRow = {
  id: string;
  sender_id: string;
  recipient_id: string;
  created_at: string;
};

type ChatInviteRow = {
  id: string;
  conversation_id: string;
  sender_id: string;
  recipient_id: string;
  status: ChatInviteEvent['status'];
  created_at: string;
};

const friendshipColumns = 'id, requester_id, addressee_id, status, created_at, updated_at';

function toFriendship(row: FriendshipRow): Friendship {
  return {
    id: row.id,
    requesterId: row.requester_id,
    addresseeId: row.addressee_id,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function isNudgeOnCooldown(lastNudgedAt: string | null | undefined, nowMs = Date.now()): boolean {
  if (!lastNudgedAt) return false;
  const ts = new Date(lastNudgedAt).getTime();
  if (Number.isNaN(ts)) return false;
  return nowMs - ts < NUDGE_COOLDOWN_MS;
}

export async function getFriendshipBetween(
  userId: string,
  partnerId: string,
): Promise<Friendship | null> {
  const { data, error } = await supabase
    .from('friendships')
    .select(friendshipColumns)
    .or(
      `and(requester_id.eq.${userId},addressee_id.eq.${partnerId}),and(requester_id.eq.${partnerId},addressee_id.eq.${userId})`,
    )
    .maybeSingle();

  if (error) throw error;
  return data ? toFriendship(data as FriendshipRow) : null;
}

export async function sendFriendRequest(
  requesterId: string,
  addresseeId: string,
): Promise<Friendship> {
  const { data, error } = await supabase
    .from('friendships')
    .insert({ requester_id: requesterId, addressee_id: addresseeId })
    .select(friendshipColumns)
    .single();

  if (error) throw error;
  return toFriendship(data as FriendshipRow);
}

export async function respondToFriendRequest(
  friendshipId: string,
  status: 'accepted' | 'rejected',
): Promise<Friendship> {
  const { data, error } = await supabase
    .from('friendships')
    .update({ status })
    .eq('id', friendshipId)
    .select(friendshipColumns)
    .single();

  if (error) throw error;
  return toFriendship(data as FriendshipRow);
}

export function subscribeToFriendship(
  userId: string,
  partnerId: string,
  onChange: (friendship: Friendship | null) => void,
  onConnection?: (status: string) => void,
) {
  const isPair = (row?: Partial<FriendshipRow>) =>
    Boolean(
      row &&
        ((row.requester_id === userId && row.addressee_id === partnerId) ||
          (row.requester_id === partnerId && row.addressee_id === userId)),
    );

  const channel: RealtimeChannel = supabase
    .channel(`friendship:${[userId, partnerId].sort().join(':')}`)
    .on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'friendships' },
      (payload) => {
        const row = payload.new as FriendshipRow | undefined;
        if (row && isPair(row)) onChange(toFriendship(row));
      },
    )
    .on(
      'postgres_changes',
      { event: 'UPDATE', schema: 'public', table: 'friendships' },
      (payload) => {
        const row = payload.new as FriendshipRow | undefined;
        if (row && isPair(row)) onChange(toFriendship(row));
      },
    )
    .on(
      'postgres_changes',
      { event: 'DELETE', schema: 'public', table: 'friendships' },
      (payload) => {
        const oldRow = payload.old as Partial<FriendshipRow> | undefined;
        if (oldRow && isPair(oldRow)) onChange(null);
      },
    )
    .subscribe((status) => onConnection?.(status));

  return () => {
    void supabase.removeChannel(channel);
  };
}

export async function fetchAcceptedFriends(userId: string): Promise<FriendItem[]> {
  const { data: rows, error } = await supabase
    .from('friendships')
    .select(friendshipColumns)
    .eq('status', 'accepted')
    .or(`requester_id.eq.${userId},addressee_id.eq.${userId}`)
    .order('updated_at', { ascending: false });

  if (error) throw error;

  const friendships = (rows ?? []) as FriendshipRow[];
  if (friendships.length === 0) return [];

  const friendIds = friendships.map((row) =>
    row.requester_id === userId ? row.addressee_id : row.requester_id,
  );

  const oneHourAgoIso = new Date(Date.now() - NUDGE_COOLDOWN_MS).toISOString();

  const [
    { data: profiles, error: profileError },
    { data: aliases, error: aliasError },
    { data: recentNudges, error: nudgeError },
  ] = await Promise.all([
    supabase.from('profiles').select('id, nickname').in('id', friendIds),
    supabase
      .from('friend_aliases')
      .select('friend_id, custom_name')
      .eq('owner_id', userId)
      .in('friend_id', friendIds),
    supabase
      .from('nudges')
      .select('recipient_id, created_at')
      .eq('sender_id', userId)
      .in('recipient_id', friendIds)
      .gte('created_at', oneHourAgoIso)
      .order('created_at', { ascending: false }),
  ]);

  if (profileError) throw profileError;
  if (aliasError) throw aliasError;
  if (nudgeError) throw nudgeError;

  const profileMap = new Map<string, string>();
  for (const profile of (profiles ?? []) as { id: string; nickname: string }[]) {
    profileMap.set(profile.id, profile.nickname);
  }

  const aliasMap = new Map<string, string>();
  for (const alias of (aliases ?? []) as { friend_id: string; custom_name: string }[]) {
    aliasMap.set(alias.friend_id, alias.custom_name);
  }

  const nudgeMap = new Map<string, string>();
  for (const nudge of (recentNudges ?? []) as { recipient_id: string; created_at: string }[]) {
    if (!nudgeMap.has(nudge.recipient_id)) {
      nudgeMap.set(nudge.recipient_id, nudge.created_at);
    }
  }

  return friendships.map((row) => {
    const friendId = row.requester_id === userId ? row.addressee_id : row.requester_id;
    const originalNickname = profileMap.get(friendId) ?? 'some1';
    const customName = aliasMap.get(friendId) ?? null;
    return {
      friendshipId: row.id,
      friendId,
      originalNickname,
      customName,
      displayName: customName ?? originalNickname,
      lastNudgedAt: nudgeMap.get(friendId) ?? null,
      createdAt: row.updated_at,
    };
  });
}

export async function saveFriendAlias(
  ownerId: string,
  friendId: string,
  customName: string,
): Promise<string | null> {
  const trimmed = customName.trim();
  if (!trimmed) {
    const { error } = await supabase
      .from('friend_aliases')
      .delete()
      .eq('owner_id', ownerId)
      .eq('friend_id', friendId);
    if (error) throw error;
    return null;
  }

  const { data, error } = await supabase
    .from('friend_aliases')
    .upsert(
      { owner_id: ownerId, friend_id: friendId, custom_name: trimmed },
      { onConflict: 'owner_id,friend_id' },
    )
    .select('custom_name')
    .single();

  if (error) throw error;
  return (data as { custom_name: string }).custom_name;
}

export async function sendNudge(senderId: string, recipientId: string): Promise<NudgeEvent> {
  const { data, error } = await supabase
    .from('nudges')
    .insert({ sender_id: senderId, recipient_id: recipientId })
    .select('id, sender_id, recipient_id, created_at')
    .single();

  if (error) throw error;
  const row = data as NudgeRow;
  return {
    id: row.id,
    senderId: row.sender_id,
    recipientId: row.recipient_id,
    createdAt: row.created_at,
  };
}

export async function resolveFriendDisplayName(
  viewerId: string,
  friendId: string,
): Promise<string> {
  const [{ data: alias }, { data: profile }] = await Promise.all([
    supabase
      .from('friend_aliases')
      .select('custom_name')
      .eq('owner_id', viewerId)
      .eq('friend_id', friendId)
      .maybeSingle(),
    supabase.from('profiles').select('nickname').eq('id', friendId).maybeSingle(),
  ]);

  return (
    (alias as { custom_name?: string } | null)?.custom_name ??
    (profile as { nickname?: string } | null)?.nickname ??
    'Bir arkadaşın'
  );
}

export function subscribeToIncomingNudges(
  userId: string,
  onNudge: (nudge: NudgeEvent) => void,
) {
  const channel: RealtimeChannel = supabase
    .channel(`nudges:${userId}`)
    .on(
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'nudges',
        filter: `recipient_id=eq.${userId}`,
      },
      (payload) => {
        const row = payload.new as NudgeRow | undefined;
        if (row?.id) {
          onNudge({
            id: row.id,
            senderId: row.sender_id,
            recipientId: row.recipient_id,
            createdAt: row.created_at,
          });
        }
      },
    )
    .subscribe();

  return () => {
    void supabase.removeChannel(channel);
  };
}

export async function startFriendChatInvite(
  friendId: string,
): Promise<{ inviteId: string; conversationId: string }> {
  const { data, error } = await supabase.rpc('start_friend_chat_invite', {
    p_friend_id: friendId,
  });
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : data;
  if (!row || typeof row !== 'object') throw new Error('CHAT_INVITE_INVALID');
  const typed = row as { invite_id: string; conversation_id: string };
  return { inviteId: typed.invite_id, conversationId: typed.conversation_id };
}

export async function respondToChatInvite(
  inviteId: string,
  status: 'accepted' | 'declined',
): Promise<void> {
  const { error } = await supabase
    .from('chat_invites')
    .update({ status })
    .eq('id', inviteId);
  if (error) throw error;
}

export function subscribeToIncomingChatInvites(
  userId: string,
  onInvite: (invite: ChatInviteEvent) => void,
) {
  const channel: RealtimeChannel = supabase
    .channel(`chat-invites:${userId}`)
    .on(
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'chat_invites',
        filter: `recipient_id=eq.${userId}`,
      },
      (payload) => {
        const row = payload.new as ChatInviteRow | undefined;
        if (row?.id && row.status === 'pending') {
          onInvite({
            id: row.id,
            conversationId: row.conversation_id,
            senderId: row.sender_id,
            recipientId: row.recipient_id,
            status: row.status,
            createdAt: row.created_at,
          });
        }
      },
    )
    .subscribe();

  return () => {
    void supabase.removeChannel(channel);
  };
}

export async function markNudgeRead(nudgeId: string): Promise<void> {
  await supabase
    .from('nudges')
    .update({ read_at: new Date().toISOString() })
    .eq('id', nudgeId)
    .is('read_at', null);
}

export async function fetchUnreadIncomingSocialEvents(userId: string): Promise<{
  nudges: NudgeEvent[];
  invites: ChatInviteEvent[];
}> {
  const oneHourAgo = new Date(Date.now() - NUDGE_COOLDOWN_MS).toISOString();
  const fifteenMinAgo = new Date(Date.now() - 15 * 60 * 1000).toISOString();

  const [{ data: nudgeRows }, { data: inviteRows }] = await Promise.all([
    supabase
      .from('nudges')
      .select('id, sender_id, recipient_id, created_at')
      .eq('recipient_id', userId)
      .is('read_at', null)
      .gte('created_at', oneHourAgo)
      .order('created_at', { ascending: false })
      .limit(5),
    supabase
      .from('chat_invites')
      .select('id, conversation_id, sender_id, recipient_id, status, created_at')
      .eq('recipient_id', userId)
      .eq('status', 'pending')
      .gte('created_at', fifteenMinAgo)
      .order('created_at', { ascending: false })
      .limit(3),
  ]);

  return {
    nudges: ((nudgeRows ?? []) as NudgeRow[]).map((row) => ({
      id: row.id,
      senderId: row.sender_id,
      recipientId: row.recipient_id,
      createdAt: row.created_at,
    })),
    invites: ((inviteRows ?? []) as ChatInviteRow[]).map((row) => ({
      id: row.id,
      conversationId: row.conversation_id,
      senderId: row.sender_id,
      recipientId: row.recipient_id,
      status: row.status,
      createdAt: row.created_at,
    })),
  };
}
