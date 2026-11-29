import type { RealtimeChannel } from '@supabase/supabase-js';

import { supabase } from '@/lib/supabase';
import { reportClientError } from '@/lib/telemetry';

export type MatchQueueStatus = 'waiting' | 'matched' | 'cancelled';

export type CurrentMatch = {
  matchId: string;
  conversationId: string;
  partnerId: string;
};

export type MatchState = {
  matchId: string;
  status: 'active' | 'ended' | 'cancelled';
  endedByUserId: string | null;
  endedReason: 'left' | 'expired' | null;
  introStartedAt?: string | null;
};

export type MatchIntroSync = {
  status: MatchState['status'];
  bothPresent: boolean;
  introStartedAt: string | null;
  elapsedMs: number;
};

export type MatchQueueSnapshot = {
  status: MatchQueueStatus;
  queuedAt: string | null;
};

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

  if (error) {
    const msg = error.message?.toLowerCase() ?? '';
    reportClientError({
      category: 'matchmaking',
      operation: 'joinRandomMatch',
      error,
      severity: msg.includes('conflicted') ? 'warning' : 'error',
    });
    throw error;
  }
  return getFirstRow(data);
}

export async function getCurrentRandomMatch(): Promise<CurrentMatch | null> {
  const { data, error } = await supabase.rpc('get_current_random_match');
  if (error) {
    reportClientError({
      category: 'matchmaking',
      operation: 'getCurrentRandomMatch',
      error,
    });
    throw error;
  }

  const row = Array.isArray(data) ? data[0] : data;
  if (!row) return null;

  const match = row as { match_id: string; conversation_id: string; partner_id: string };
  return {
    matchId: match.match_id,
    conversationId: match.conversation_id,
    partnerId: match.partner_id,
  };
}

export async function getOwnMatchQueueSnapshot(): Promise<MatchQueueSnapshot | null> {
  const { data, error } = await supabase
    .from('match_queue')
    .select('status, queued_at')
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const typed = data as { status?: MatchQueueStatus; queued_at?: string | null };
  if (!typed.status) return null;
  return {
    status: typed.status,
    queuedAt: typed.queued_at ?? null,
  };
}

export async function getOwnMatchQueueStatus(): Promise<MatchQueueStatus | null> {
  const snap = await getOwnMatchQueueSnapshot();
  return snap?.status ?? null;
}

export async function cancelRandomMatch() {
  const { data, error } = await supabase.rpc('cancel_random_match');
  if (error) {
    reportClientError({
      category: 'matchmaking',
      operation: 'cancelRandomMatch',
      error,
    });
    throw error;
  }
  return data as MatchQueueStatus;
}

export async function leaveRandomMatch(conversationId: string) {
  const { data, error } = await supabase.rpc('leave_random_match', {
    p_conversation_id: conversationId,
  });
  if (error) {
    reportClientError({
      category: 'matchmaking',
      operation: 'leaveRandomMatch',
      error,
      metadata: { conversationId },
    });
    throw error;
  }
  return data as MatchState['status'];
}

export async function getRandomMatchState(conversationId: string): Promise<MatchState | null> {
  const { data, error } = await supabase.rpc('get_random_match_state', {
    p_conversation_id: conversationId,
  });
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : data;
  return row
    ? {
        matchId: row.match_id,
        status: row.match_status,
        endedByUserId: row.ended_by_user_id,
        endedReason: row.ended_reason,
      }
    : null;
}

export async function refreshRandomMatchLease(conversationId: string) {
  const { data, error } = await supabase.rpc('refresh_random_match_lease', {
    p_conversation_id: conversationId,
  });
  if (error) throw error;
  return data as MatchState['status'];
}

export async function syncMatchIntro(conversationId: string): Promise<MatchIntroSync> {
  const reqStart = Date.now();
  const { data, error } = await supabase.rpc('sync_match_intro', {
    p_conversation_id: conversationId,
  });
  if (error) {
    reportClientError({
      category: 'matchmaking',
      operation: 'syncMatchIntro',
      error,
      metadata: { conversationId },
    });
    throw error;
  }
  const rttHalf = Math.min(400, Math.round((Date.now() - reqStart) / 2));

  const row = Array.isArray(data) ? data[0] : data;
  if (!row || typeof row !== 'object') throw new Error('MATCH_INTRO_SYNC_INVALID');

  const typed = row as {
    match_status: MatchState['status'];
    both_present: boolean;
    intro_started_at: string | null;
    server_now: string;
  };

  const startedMs = typed.intro_started_at ? new Date(typed.intro_started_at).getTime() : Number.NaN;
  const serverMs = typed.server_now ? new Date(typed.server_now).getTime() : Number.NaN;
  const elapsedMs =
    typed.both_present && !Number.isNaN(startedMs) && !Number.isNaN(serverMs)
      ? Math.max(0, serverMs - startedMs + rttHalf)
      : 0;

  return {
    status: typed.match_status,
    bothPresent: Boolean(typed.both_present && typed.intro_started_at),
    introStartedAt: typed.intro_started_at ?? null,
    elapsedMs,
  };
}

export function subscribeToMatchQueue(
  userId: string,
  onStatusChange: (status: MatchQueueStatus) => void,
  onConnection?: (status: string) => void,
) {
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

export function subscribeToMatch(
  conversationId: string,
  onChange: (state: MatchState) => void,
  onConnection?: (status: string) => void,
) {
  const channel: RealtimeChannel = supabase
    .channel(`match:${conversationId}`)
    .on(
      'postgres_changes',
      {
        event: 'UPDATE',
        schema: 'public',
        table: 'matches',
        filter: `conversation_id=eq.${conversationId}`,
      },
      (payload) => {
        const row = payload.new as {
          id: string;
          status: MatchState['status'];
          ended_by_user_id: string | null;
          ended_reason: MatchState['endedReason'];
          intro_started_at?: string | null;
        };
        onChange({
          matchId: row.id,
          status: row.status,
          endedByUserId: row.ended_by_user_id,
          endedReason: row.ended_reason,
          introStartedAt: row.intro_started_at ?? null,
        });
      },
    )
    .subscribe((status) => onConnection?.(status));
  return () => {
    void supabase.removeChannel(channel);
  };
}
