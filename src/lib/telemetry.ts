import { Platform } from 'react-native';

import { supabase } from '@/lib/supabase';

export type TelemetryCategory = 'matchmaking' | 'push' | 'media' | 'chat' | 'auth' | 'system';
export type TelemetrySeverity = 'warning' | 'error' | 'critical';

export type LocalErrorSnapshot = {
  id: string;
  category: TelemetryCategory;
  severity: TelemetrySeverity;
  operation: string;
  message: string;
  metadata: Record<string, unknown>;
  platform: string;
  createdAt: string;
};

const DEDUPE_WINDOW_MS = 60_000;
const MAX_LOCAL_BUFFER = 30;

const recentFingerprints = new Map<string, number>();
const localBuffer: LocalErrorSnapshot[] = [];

export function extractErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message) {
    return error.message;
  }
  if (typeof error === 'string' && error.trim()) {
    return error.trim();
  }
  if (typeof error === 'object' && error !== null) {
    const maybeMsg = (error as { message?: unknown }).message;
    const maybeDetails = (error as { details?: unknown }).details;
    const maybeCode = (error as { code?: unknown }).code;
    const parts = [
      typeof maybeCode === 'string' ? `[${maybeCode}]` : '',
      typeof maybeMsg === 'string' ? maybeMsg : '',
      typeof maybeDetails === 'string' ? maybeDetails : '',
    ].filter(Boolean);
    if (parts.length > 0) return parts.join(' ');
    try {
      return JSON.stringify(error);
    } catch {
      return 'Bilinmeyen hata nesnesi';
    }
  }
  return 'Bilinmeyen hata';
}

export function getRecentLocalErrors(): LocalErrorSnapshot[] {
  return [...localBuffer];
}

export function reportClientError(params: {
  category: TelemetryCategory;
  operation: string;
  error: unknown;
  severity?: TelemetrySeverity;
  metadata?: Record<string, unknown>;
}): void {
  const message = extractErrorMessage(params.error).slice(0, 1800);
  const severity: TelemetrySeverity = params.severity ?? 'error';
  const platform =
    Platform.OS === 'android'
      ? 'android'
      : Platform.OS === 'ios'
        ? 'ios'
        : Platform.OS === 'web'
          ? 'web'
          : 'unknown';

  const fingerprint = `${params.category}:${params.operation}:${message}`;
  const now = Date.now();
  const prev = recentFingerprints.get(fingerprint);
  if (prev && now - prev < DEDUPE_WINDOW_MS) {
    return;
  }
  recentFingerprints.set(fingerprint, now);

  const snapshot: LocalErrorSnapshot = {
    id: `${now}-${Math.random().toString(36).slice(2, 8)}`,
    category: params.category,
    severity,
    operation: params.operation,
    message,
    metadata: params.metadata ?? {},
    platform,
    createdAt: new Date(now).toISOString(),
  };

  localBuffer.unshift(snapshot);
  if (localBuffer.length > MAX_LOCAL_BUFFER) {
    localBuffer.length = MAX_LOCAL_BUFFER;
  }

  void (async () => {
    try {
      await supabase.rpc('log_client_error', {
        p_category: params.category,
        p_operation: params.operation,
        p_message: message,
        p_metadata: params.metadata ?? {},
        p_platform: platform,
        p_severity: severity,
      });
    } catch {
      // Gracefully ignore when offline or before Phase 13 SQL migration is applied
    }
  })();
}
