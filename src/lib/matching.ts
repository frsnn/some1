import type { RealtimeChannel } from '@supabase/supabase-js';

import { supabase } from '@/lib/supabase';

export type MatchQueueStatus = 'waiting' | 'matched' | 'cancelled';

export type CurrentMatch = {
  matchId: string;
  conversationId: string;
  partnerId: string;
};
export type MatchState = { matchId: string; status: 'active' | 'ended' | 'cancelled'; endedByUserId: string | null; endedReason: 'left' | 'expired' | null };

type MatchRpcRow = {
  queue_status: MatchQueueStatus;
  match_id: string | null;
  conversation_id: string | null;
  partner_id: string | null;
};

function getFirstRow(data: unknown): MatchRpcRow {
  const row = Array.isArray(data) ? data[0] : data;
  if (!row || typeof row !== 'object') throw new Error('MATCH_RESPONSE_INVALID');
  return row as MatchRpcRow;
}

export async function joinRandomMatch(selectedInterests: string[]) {
  const { data, error } = await supabase.rpc('join_random_match', {
    p_selected_interests: selectedInterests,
  });

  if (error) throw error;
  return getFirstRow(data);
}

export async function getCurrentRandomMatch(): Promise<CurrentMatch | null> {
  const { data, error } = await supabase.rpc('get_current_random_match');
  if (error) throw error;

  const row = Array.isArray(data) ? data[0] : data;
  if (!row) return null;

  const match = row as { match_id: string; conversation_id: string; partner_id: string };
  return { matchId: match.match_id, conversationId: match.conversation_id, partnerId: match.partner_id };
}

export async function getOwnMatchQueueStatus(): Promise<MatchQueueStatus | null> {
  const { data, error } = await supabase.from('match_queue').select('status').maybeSingle();
  if (error) throw error;
  return (data?.status as MatchQueueStatus | undefined) ?? null;
}

export async function cancelRandomMatch() {
  const { data, error } = await supabase.rpc('cancel_random_match');
  if (error) throw error;
  return data as MatchQueueStatus;
}

export async function leaveRandomMatch(conversationId: string) {
  const { data, error } = await supabase.rpc('leave_random_match', { p_conversation_id: conversationId });
  if (error) throw error;
  return data as MatchState['status'];
}

export async function getRandomMatchState(conversationId: string): Promise<MatchState | null> {
  const { data, error } = await supabase.rpc('get_random_match_state', { p_conversation_id: conversationId });
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : data;
  return row ? { matchId: row.match_id, status: row.match_status, endedByUserId: row.ended_by_user_id, endedReason: row.ended_reason } : null;
}
export async function refreshRandomMatchLease(conversationId: string) {
  const { data, error } = await supabase.rpc('refresh_random_match_lease', { p_conversation_id: conversationId });
  if (error) throw error;
  return data as MatchState['status'];
}

export function subscribeToMatchQueue(userId: string, onStatusChange: (status: MatchQueueStatus) => void, onConnection?: (status: string) => void) {
  const channel: RealtimeChannel = supabase
    .channel(`match-queue:${userId}`)
    .on(
      'postgres_changes',
      { event: 'UPDATE', schema: 'public', table: 'match_queue', filter: `user_id=eq.${userId}` },
      (payload) => {
        const status = (payload.new as { status?: MatchQueueStatus }).status;
        if (status) onStatusChange(status);
      },
    )
    .subscribe((status) => onConnection?.(status));

  return () => {
    void supabase.removeChannel(channel);
  };
}

export function subscribeToMatch(conversationId: string, onChange: (state: MatchState) => void, onConnection?: (status: string) => void) {
  const channel: RealtimeChannel = supabase.channel(`match:${conversationId}`).on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'matches', filter: `conversation_id=eq.${conversationId}` }, (payload) => {
    const row = payload.new as { id: string; status: MatchState['status']; ended_by_user_id: string | null; ended_reason: MatchState['endedReason'] };
    onChange({ matchId: row.id, status: row.status, endedByUserId: row.ended_by_user_id, endedReason: row.ended_reason });
  }).subscribe((status) => onConnection?.(status));
  return () => { void supabase.removeChannel(channel); };
}
