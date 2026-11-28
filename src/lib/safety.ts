import { supabase } from '@/lib/supabase';

export const REPORT_REASONS = [
  'Taciz veya hakaret',
  'Uygunsuz çizim veya mesaj',
  'Spam veya reklam',
  'Tehdit veya güvenlik riski',
  'Topluluk kuralları ihlali',
  'Diğer',
] as const;

export type UserSettings = {
  showActiveStatus: boolean;
  matchNotifications: boolean;
  safetyNotifications: boolean;
};

export type BlockedUserItem = {
  blockedId: string;
  nickname: string;
  blockedAt: string;
};

export type RecentContactItem = {
  contactId: string;
  nickname: string;
  conversationId: string;
  lastInteractionAt: string;
};

export type UserReportItem = {
  id: string;
  reason: string;
  description: string;
  status: 'open' | 'reviewing' | 'resolved' | 'dismissed';
  createdAt: string;
};

export const DEFAULT_USER_SETTINGS: UserSettings = {
  showActiveStatus: true,
  matchNotifications: true,
  safetyNotifications: true,
};

type UserSettingsRow = {
  user_id: string;
  show_active_status: boolean;
  match_notifications: boolean;
  safety_notifications: boolean;
};

export async function fetchUserSettings(userId: string): Promise<UserSettings> {
  const { data, error } = await supabase
    .from('user_settings')
    .select('user_id, show_active_status, match_notifications, safety_notifications')
    .eq('user_id', userId)
    .maybeSingle();

  if (error) throw error;

  if (!data) {
    const { data: created, error: insertError } = await supabase
      .from('user_settings')
      .upsert({ user_id: userId }, { onConflict: 'user_id' })
      .select('user_id, show_active_status, match_notifications, safety_notifications')
      .single();
    if (insertError) throw insertError;
    const row = created as UserSettingsRow;
    return {
      showActiveStatus: row.show_active_status,
      matchNotifications: row.match_notifications,
      safetyNotifications: row.safety_notifications,
    };
  }

  const row = data as UserSettingsRow;
  return {
    showActiveStatus: row.show_active_status,
    matchNotifications: row.match_notifications,
    safetyNotifications: row.safety_notifications,
  };
}

export async function updateUserSettings(
  userId: string,
  patch: Partial<UserSettings>,
): Promise<UserSettings> {
  const dbPatch: Record<string, boolean> = {};
  if (patch.showActiveStatus !== undefined) dbPatch.show_active_status = patch.showActiveStatus;
  if (patch.matchNotifications !== undefined) dbPatch.match_notifications = patch.matchNotifications;
  if (patch.safetyNotifications !== undefined) dbPatch.safety_notifications = patch.safetyNotifications;

  const { data, error } = await supabase
    .from('user_settings')
    .upsert({ user_id: userId, ...dbPatch }, { onConflict: 'user_id' })
    .select('user_id, show_active_status, match_notifications, safety_notifications')
    .single();

  if (error) throw error;
  const row = data as UserSettingsRow;
  return {
    showActiveStatus: row.show_active_status,
    matchNotifications: row.match_notifications,
    safetyNotifications: row.safety_notifications,
  };
}

export async function blockUser(
  targetUserId: string,
  conversationId?: string | null,
): Promise<void> {
  const { error } = await supabase.rpc('block_user', {
    p_target_user_id: targetUserId,
    p_conversation_id: conversationId ?? null,
  });
  if (error) throw error;
}

export async function unblockUser(blockedUserId: string): Promise<void> {
  const { error } = await supabase.rpc('unblock_user', {
    p_blocked_user_id: blockedUserId,
  });
  if (error) throw error;
}

export async function fetchBlockedUsers(): Promise<BlockedUserItem[]> {
  const { data, error } = await supabase.rpc('list_blocked_users');
  if (error) throw error;
  const rows = (Array.isArray(data) ? data : []) as {
    blocked_id: string;
    nickname: string;
    blocked_at: string;
  }[];
  return rows.map((row) => ({
    blockedId: row.blocked_id,
    nickname: row.nickname,
    blockedAt: row.blocked_at,
  }));
}

export async function fetchRecentContacts(): Promise<RecentContactItem[]> {
  const { data, error } = await supabase.rpc('list_recent_contacts');
  if (error) throw error;
  const rows = (Array.isArray(data) ? data : []) as {
    contact_id: string;
    nickname: string;
    conversation_id: string;
    last_interaction_at: string;
  }[];
  return rows.map((row) => ({
    contactId: row.contact_id,
    nickname: row.nickname,
    conversationId: row.conversation_id,
    lastInteractionAt: row.last_interaction_at,
  }));
}

export async function submitUserReport(params: {
  reportedUserId: string;
  conversationId?: string | null;
  reason: string;
  description?: string;
}): Promise<string> {
  const { data, error } = await supabase.rpc('submit_user_report', {
    p_reported_user_id: params.reportedUserId,
    p_conversation_id: params.conversationId ?? null,
    p_reason: params.reason.trim(),
    p_description: (params.description ?? '').trim(),
  });
  if (error) throw error;
  return String(data);
}

export async function fetchMyReports(userId: string): Promise<UserReportItem[]> {
  const { data, error } = await supabase
    .from('reports')
    .select('id, reason, description, status, created_at')
    .eq('reporter_id', userId)
    .order('created_at', { ascending: false })
    .limit(10);

  if (error) throw error;
  return (
    (data ?? []) as {
      id: string;
      reason: string;
      description: string;
      status: UserReportItem['status'];
      created_at: string;
    }[]
  ).map((row) => ({
    id: row.id,
    reason: row.reason,
    description: row.description,
    status: row.status,
    createdAt: row.created_at,
  }));
}

export async function registerUserPushToken(
  userId: string,
  expoPushToken: string,
  platform: 'android' | 'ios' | 'web' | 'unknown',
): Promise<void> {
  const { error } = await supabase.from('push_tokens').upsert(
    {
      user_id: userId,
      expo_push_token: expoPushToken,
      platform,
    },
    { onConflict: 'user_id,expo_push_token' },
  );
  if (error) throw error;
}
