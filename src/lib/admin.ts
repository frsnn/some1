import { Platform } from 'react-native';

import type { DrawingData } from '@/lib/drawings';
import { supabase } from '@/lib/supabase';
import { extractErrorMessage } from '@/lib/telemetry';

export type AdminMetrics = {
  totalUsers: number;
  waitingQueue: number;
  staleQueue: number;
  activeMatches: number;
  expiredMatches24h: number;
  totalMatches24h: number;
  openReports: number;
  activeBans?: number;
  unresolvedErrors: number;
  matchmakingErrors: number;
  pushTokensTotal: number;
  pushTokensAndroid: number;
  pushTokensIos: number;
  totalBlocks: number;
};

export type AdminReportRow = {
  id: string;
  reporter_id: string;
  reporter_nickname: string;
  reported_user_id: string;
  reported_nickname: string;
  conversation_id: string | null;
  reason: string;
  description: string;
  status: 'open' | 'reviewing' | 'resolved' | 'dismissed';
  created_at: string;
  reported_total_reports: number;
  reported_total_blocks: number;
  reported_is_banned?: boolean;
  reported_ban_expires_at?: string | null;
};

export type AdminBanRow = {
  user_id: string;
  nickname: string;
  reason: string;
  banned_at: string;
  expires_at: string | null;
  revoked_at: string | null;
  is_active: boolean;
};

export type UserBanStatus = {
  isBanned: boolean;
  reason: string;
  bannedAt: string | null;
  expiresAt: string | null;
  isPermanent: boolean;
  remainingSeconds: number | null;
};

export type AdminErrorRow = {
  id: string;
  user_id: string | null;
  user_nickname: string;
  category: 'matchmaking' | 'push' | 'media' | 'chat' | 'auth' | 'system';
  severity: 'warning' | 'error' | 'critical';
  operation: string;
  message: string;
  metadata: Record<string, unknown>;
  platform: string;
  resolved_at: string | null;
  created_at: string;
};

export type AdminMatchRow = {
  id: string;
  conversation_id: string;
  user_one_nickname: string;
  user_two_nickname: string;
  status: 'active' | 'ended' | 'cancelled';
  ended_reason: 'left' | 'expired' | null;
  intro_started_at: string | null;
  created_at: string;
  ended_at: string | null;
};

export type AdminPushLogRow = {
  id: string;
  recipient_id: string;
  recipient_nickname: string;
  category: string;
  event_type: string;
  token_prefix: string;
  error_message: string | null;
  http_status: number | null;
  response_preview: string | null;
  created_at: string;
};

export type AdminPushTokenRow = {
  user_id: string;
  nickname: string;
  platform: string;
  token_prefix: string;
  updated_at: string;
};

export type AdminModerationEventRow = {
  id: string;
  user_id: string;
  nickname: string;
  event_type: string;
  metadata: Record<string, unknown>;
  created_at: string;
};

export type AdminOverviewPayload = {
  metrics: AdminMetrics;
  reports: AdminReportRow[];
  bans?: AdminBanRow[];
  errors: AdminErrorRow[];
  matches: AdminMatchRow[];
  pushLogs: AdminPushLogRow[];
  pushTokens: AdminPushTokenRow[];
  moderationEvents: AdminModerationEventRow[];
};

export type AdminWaitingQueueItem = {
  user_id: string;
  nickname: string;
  queued_at: string;
  blocked_by_24h_cooldown: boolean;
  blocked_by_report: boolean;
  blocked_by_user_block: boolean;
};

export type AdminConversationMessage = {
  id: string;
  sender_id: string;
  sender_nickname: string;
  message_type: 'text' | 'image' | 'voice';
  content: string;
  media_path: string | null;
  created_at: string;
  deleted_at: string | null;
};

export type AdminConversationDrawing = {
  id: string;
  user_id: string;
  user_nickname: string;
  prompt: string;
  drawing_data: DrawingData;
  is_ready: boolean;
  created_at: string;
};

export type AdminConversationDetails = {
  conversation: {
    id: string;
    type: 'random' | 'direct';
    created_at: string;
    updated_at: string;
  };
  participants: {
    user_id: string;
    nickname: string;
    joined_at: string;
  }[];
  messages: AdminConversationMessage[];
  drawings: AdminConversationDrawing[];
  reports: {
    id: string;
    reporter_id: string;
    reporter_nickname: string;
    reported_user_id: string;
    reported_nickname: string;
    reason: string;
    description: string;
    status: AdminReportRow['status'];
    created_at: string;
  }[];
};

const WEB_ADMIN_SESSION_KEY = 'some1:admin_session_token';
let memoryAdminToken: string | null = null;

export function getCachedAdminToken(): string | null {
  if (memoryAdminToken) return memoryAdminToken;
  if (Platform.OS === 'web' && typeof window !== 'undefined' && window.sessionStorage) {
    try {
      const saved = window.sessionStorage.getItem(WEB_ADMIN_SESSION_KEY);
      if (saved) {
        memoryAdminToken = saved;
        return saved;
      }
    } catch {
      // Ignore storage errors
    }
  }
  return null;
}

export function clearCachedAdminToken(): void {
  memoryAdminToken = null;
  if (Platform.OS === 'web' && typeof window !== 'undefined' && window.sessionStorage) {
    try {
      window.sessionStorage.removeItem(WEB_ADMIN_SESSION_KEY);
    } catch {
      // Ignore storage errors
    }
  }
}

function setCachedAdminToken(token: string): void {
  memoryAdminToken = token;
  if (Platform.OS === 'web' && typeof window !== 'undefined' && window.sessionStorage) {
    try {
      window.sessionStorage.setItem(WEB_ADMIN_SESSION_KEY, token);
    } catch {
      // Ignore storage errors
    }
  }
}

export function isAdminMigrationMissingError(error: unknown): boolean {
  const msg = extractErrorMessage(error).toLowerCase();
  return (
    msg.includes('could not find the function') ||
    msg.includes('admin_login') ||
    msg.includes('schema cache')
  );
}

export async function loginAdmin(passcode: string): Promise<{ token: string; expiresAt: string }> {
  const { data, error } = await supabase.rpc('admin_login', {
    p_passcode: passcode,
  });

  if (error) throw error;

  const row = (Array.isArray(data) ? data[0] : data) as
    | { session_token?: string; expires_at?: string }
    | undefined;

  if (!row?.session_token) {
    throw new Error('ADMIN_SESSION_INVALID');
  }

  setCachedAdminToken(row.session_token);
  return {
    token: row.session_token,
    expiresAt: row.expires_at ?? '',
  };
}

export async function logoutAdmin(token: string | null): Promise<void> {
  clearCachedAdminToken();
  if (!token) return;
  try {
    await supabase.rpc('admin_logout', { p_admin_token: token });
  } catch {
    // Ignore logout errors if session already expired
  }
}

export async function fetchAdminOverview(token: string): Promise<AdminOverviewPayload> {
  const { data, error } = await supabase.rpc('admin_get_overview', {
    p_admin_token: token,
  });

  if (error) throw error;
  if (!data || typeof data !== 'object') {
    throw new Error('ADMIN_OVERVIEW_EMPTY');
  }

  return data as AdminOverviewPayload;
}

export async function fetchAdminWaitingQueueDiagnostics(
  token: string,
): Promise<AdminWaitingQueueItem[]> {
  const { data, error } = await supabase.rpc('admin_get_waiting_queue_diagnostics', {
    p_admin_token: token,
  });
  if (error) throw error;
  return Array.isArray(data) ? (data as AdminWaitingQueueItem[]) : [];
}

export async function fetchAdminConversationDetails(
  token: string,
  conversationId: string,
): Promise<AdminConversationDetails> {
  const { data, error } = await supabase.rpc('admin_get_conversation_details', {
    p_admin_token: token,
    p_conversation_id: conversationId,
  });
  if (error) throw error;
  if (!data || typeof data !== 'object') {
    throw new Error('CONVERSATION_NOT_FOUND');
  }
  return data as AdminConversationDetails;
}

export async function updateAdminReportStatus(
  token: string,
  reportId: string,
  status: AdminReportRow['status'],
): Promise<void> {
  const { error } = await supabase.rpc('admin_update_report', {
    p_admin_token: token,
    p_report_id: reportId,
    p_status: status,
  });
  if (error) throw error;
}

export async function resolveAdminErrorLog(
  token: string,
  logId: string,
  resolved: boolean,
): Promise<void> {
  const { error } = await supabase.rpc('admin_resolve_error_log', {
    p_admin_token: token,
    p_log_id: logId,
    p_resolved: resolved,
  });
  if (error) throw error;
}

export async function sendAdminTestPush(
  token: string,
  targetUserId?: string | null,
): Promise<number> {
  const { data, error } = await supabase.rpc('admin_send_test_push', {
    p_admin_token: token,
    p_target_user_id: targetUserId ?? null,
  });
  if (error) throw error;
  return Number(data ?? 0);
}

export async function changeAdminPasscode(token: string, newPasscode: string): Promise<void> {
  const { error } = await supabase.rpc('admin_change_passcode', {
    p_admin_token: token,
    p_new_passcode: newPasscode,
  });
  if (error) throw error;
}

export async function banAdminUser(params: {
  token: string;
  targetUserId: string;
  durationHours: number | null;
  reason: string;
  reportId?: string | null;
}): Promise<void> {
  const { error } = await supabase.rpc('admin_ban_user', {
    p_admin_token: params.token,
    p_target_user_id: params.targetUserId,
    p_duration_hours: params.durationHours,
    p_reason: params.reason.trim(),
    p_report_id: params.reportId ?? null,
  });
  if (error) throw error;
}

export async function unbanAdminUser(token: string, targetUserId: string): Promise<void> {
  const { error } = await supabase.rpc('admin_unban_user', {
    p_admin_token: token,
    p_target_user_id: targetUserId,
  });
  if (error) throw error;
}

export async function fetchMyBanStatus(): Promise<UserBanStatus> {
  const { data, error } = await supabase.rpc('get_my_ban_status');
  if (error) throw error;

  const row = (Array.isArray(data) ? data[0] : data) as
    | {
        is_banned?: boolean;
        reason?: string | null;
        banned_at?: string | null;
        expires_at?: string | null;
        is_permanent?: boolean;
        remaining_seconds?: number | null;
      }
    | undefined;

  if (!row || !row.is_banned) {
    return {
      isBanned: false,
      reason: '',
      bannedAt: null,
      expiresAt: null,
      isPermanent: false,
      remainingSeconds: 0,
    };
  }

  return {
    isBanned: true,
    reason: row.reason ?? 'Topluluk kuralları ihlali',
    bannedAt: row.banned_at ?? null,
    expiresAt: row.expires_at ?? null,
    isPermanent: Boolean(row.is_permanent),
    remainingSeconds:
      typeof row.remaining_seconds === 'number' ? Math.max(0, row.remaining_seconds) : null,
  };
}
