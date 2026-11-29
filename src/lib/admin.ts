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
  errors: AdminErrorRow[];
  matches: AdminMatchRow[];
  pushLogs: AdminPushLogRow[];
  pushTokens: AdminPushTokenRow[];
  moderationEvents: AdminModerationEventRow[];
};

let memoryAdminToken: string | null = null;

export function getCachedAdminToken(): string | null {
  return memoryAdminToken;
}

export function clearCachedAdminToken(): void {
  memoryAdminToken = null;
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

  memoryAdminToken = row.session_token;
  return {
    token: row.session_token,
    expiresAt: row.expires_at ?? '',
  };
}

export async function logoutAdmin(token: string | null): Promise<void> {
  memoryAdminToken = null;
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
