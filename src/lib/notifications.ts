import Constants from 'expo-constants';
import {
  addPushTokenListener,
  AndroidImportance,
  AndroidNotificationPriority,
  getExpoPushTokenAsync,
  getPermissionsAsync,
  requestPermissionsAsync,
  scheduleNotificationAsync,
  setNotificationChannelAsync,
  setNotificationHandler,
} from 'expo-notifications';
import { Platform } from 'react-native';

import { registerUserPushToken } from '@/lib/safety';
import { supabase } from '@/lib/supabase';
import { reportClientError } from '@/lib/telemetry';

export const SOCIAL_CHANNEL_ID = 'some1-alerts-v2';
const FALLBACK_EAS_PROJECT_ID = 'ff712274-4390-496c-9a15-b81d872db346';

export type SocialNotificationPayload =
  | {
      type: 'nudge';
      nudgeId?: string;
      senderId: string;
      senderName?: string;
    }
  | {
      type: 'chat_invite';
      inviteId: string;
      conversationId: string;
      senderId: string;
      senderName: string;
    }
  | {
      type: 'chat_message';
      messageId?: string;
      conversationId: string;
      senderId: string;
      senderName?: string;
      mode?: 'direct' | 'random';
    }
  | {
      type: 'friend_request' | 'friend_accepted';
      friendshipId?: string;
      senderId: string;
      senderName?: string;
    }
  | {
      type: 'match_found';
      conversationId?: string;
    }
  | {
      type: 'safety';
      test?: boolean;
    };

let activeChatConversationId: string | null = null;

export function setActiveChatConversationId(conversationId: string | null): void {
  activeChatConversationId = conversationId;
}

export function getActiveChatConversationId(): string | null {
  return activeChatConversationId;
}

if (Platform.OS !== 'web') {
  setNotificationHandler({
    handleNotification: async (notification) => {
      const data = notification.request.content.data as Partial<SocialNotificationPayload> | undefined;
      const isViewingSameChat =
        data?.type === 'chat_message' &&
        Boolean(data.conversationId) &&
        data.conversationId === activeChatConversationId;

      return {
        shouldShowBanner: !isViewingSameChat,
        shouldShowList: !isViewingSameChat,
        shouldPlaySound: !isViewingSameChat,
        shouldSetBadge: false,
        priority: AndroidNotificationPriority.MAX,
      };
    },
  });
}

let initPromise: Promise<void> | null = null;
let channelReady = false;

export function initializeNotifications(): Promise<void> {
  if (initPromise) return initPromise;

  initPromise = (async () => {
    if (Platform.OS === 'web') {
      channelReady = true;
      if (
        typeof window !== 'undefined' &&
        typeof Notification !== 'undefined' &&
        Notification.permission === 'default'
      ) {
        const requestOnFirstGesture = () => {
          void Notification.requestPermission().catch(() => undefined);
          window.removeEventListener('pointerdown', requestOnFirstGesture);
        };
        window.addEventListener('pointerdown', requestOnFirstGesture, { once: true });
      }
      return;
    }

    try {
      if (Platform.OS === 'android') {
        await setNotificationChannelAsync(SOCIAL_CHANNEL_ID, {
          name: 'some1 Bildirimleri',
          importance: AndroidImportance.MAX,
          vibrationPattern: [0, 240, 120, 240],
          enableVibrate: true,
          enableLights: true,
          lightColor: '#141312',
          lockscreenVisibility: 1,
          bypassDnd: false,
        });
      }

      const { status: existingStatus } = await getPermissionsAsync();
      if (existingStatus !== 'granted') {
        await requestPermissionsAsync({
          ios: {
            allowAlert: true,
            allowBadge: false,
            allowSound: true,
          },
        });
      }
      channelReady = true;
    } catch (error) {
      channelReady = true;
      reportClientError({
        category: 'push',
        operation: 'initializeNotifications',
        error,
        severity: 'warning',
      });
    }
  })();

  return initPromise;
}

async function persistPushTokenForUser(
  userId: string,
  expoPushToken: string,
  platform: 'android' | 'ios' | 'web' | 'unknown',
): Promise<void> {
  const { error: rpcError } = await supabase.rpc('register_push_token', {
    p_expo_push_token: expoPushToken,
    p_platform: platform,
  });

  if (!rpcError) return;

  // Fallback to Phase 10 upsert if Phase 13 migration has not been executed yet
  await registerUserPushToken(userId, expoPushToken, platform);
}

export async function syncPushTokenForUser(userId: string): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  try {
    await initializeNotifications();
    const { status } = await getPermissionsAsync();
    if (status !== 'granted') {
      reportClientError({
        category: 'push',
        operation: 'notificationPermission',
        error: `OS bildirim izni verilmedi (status=${status})`,
        severity: 'warning',
      });
      return false;
    }

    const projectId =
      Constants.easConfig?.projectId ??
      (Constants.expoConfig?.extra?.eas as { projectId?: string } | undefined)?.projectId ??
      FALLBACK_EAS_PROJECT_ID;

    const tokenResult = await getExpoPushTokenAsync({ projectId });
    if (tokenResult?.data) {
      const platform =
        Platform.OS === 'android' ? 'android' : Platform.OS === 'ios' ? 'ios' : 'unknown';
      await persistPushTokenForUser(userId, tokenResult.data, platform);
      return true;
    }
    return false;
  } catch (error) {
    reportClientError({
      category: 'push',
      operation: 'getExpoPushTokenAsync',
      error,
      severity: 'warning',
      metadata: {
        executionEnvironment: String(Constants.executionEnvironment ?? 'unknown'),
        appOwnership: String(Constants.appOwnership ?? 'unknown'),
      },
    });
    return false;
  }
}

export function subscribeToPushTokenChanges(userId: string): () => void {
  if (Platform.OS === 'web') return () => undefined;

  const sub = addPushTokenListener(() => {
    void syncPushTokenForUser(userId);
  });

  return () => {
    sub.remove();
  };
}

/**
 * Dispatches a local OS notification WITHOUT awaiting any JS timers or network promises
 * when already initialized — crucial on Android so notifications fire immediately while
 * backgrounded without waiting for app open.
 */
export function presentSocialNotificationImmediate(params: {
  title: string;
  body: string;
  data: SocialNotificationPayload;
  identifier?: string;
}): void {
  if (Platform.OS === 'web') {
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      try {
        new Notification(params.title, {
          body: params.body,
          tag: params.identifier,
        });
      } catch {
        // Ignore browser notification errors
      }
    }
    return;
  }

  const dispatchNow = () => {
    void scheduleNotificationAsync({
      ...(params.identifier ? { identifier: params.identifier } : {}),
      content: {
        title: params.title,
        body: params.body,
        sound: true,
        priority: AndroidNotificationPriority.MAX,
        data: params.data as unknown as Record<string, unknown>,
      },
      trigger:
        Platform.OS === 'android'
          ? { channelId: SOCIAL_CHANNEL_ID }
          : null,
    }).catch(() => undefined);
  };

  if (channelReady) {
    dispatchNow();
  } else {
    void initializeNotifications().then(dispatchNow);
  }
}

export async function presentSocialNotification(params: {
  title: string;
  body: string;
  data: SocialNotificationPayload;
  identifier?: string;
}): Promise<void> {
  presentSocialNotificationImmediate(params);
}
