import Constants from 'expo-constants';
import {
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

export const SOCIAL_CHANNEL_ID = 'some1-alerts-v2';

export type SocialNotificationPayload =
  | {
      type: 'nudge';
      senderId: string;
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
      conversationId: string;
      senderId: string;
      senderName?: string;
      mode?: 'direct' | 'random';
    }
  | {
      type: 'match_found';
      conversationId?: string;
    }
  | {
      type: 'safety';
    };

if (Platform.OS !== 'web') {
  setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
      priority: AndroidNotificationPriority.MAX,
    }),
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

      if (Platform.OS === 'android') {
        await setNotificationChannelAsync(SOCIAL_CHANNEL_ID, {
          name: 'some1 Bildirimleri',
          importance: AndroidImportance.MAX,
          vibrationPattern: [0, 240, 120, 240],
          enableVibrate: true,
          enableLights: true,
          lightColor: '#141312',
        });
      }
      channelReady = true;
    } catch {
      channelReady = true;
    }
  })();

  return initPromise;
}

export async function syncPushTokenForUser(userId: string): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  try {
    await initializeNotifications();
    const { status } = await getPermissionsAsync();
    if (status !== 'granted') return false;

    const projectId =
      Constants.easConfig?.projectId ??
      (Constants.expoConfig?.extra?.eas as { projectId?: string } | undefined)?.projectId;
    if (!projectId) return false;

    const tokenResult = await getExpoPushTokenAsync({ projectId });
    if (tokenResult?.data) {
      const platform = Platform.OS === 'android' ? 'android' : Platform.OS === 'ios' ? 'ios' : 'unknown';
      await registerUserPushToken(userId, tokenResult.data, platform);
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Dispatches a local OS notification WITHOUT awaiting any JS timers or network promises
 * when already initialized — crucial on Android so notifications fire immediately even
 * while React Native's JavaTimerManager is paused in background (`AppState !== 'active'`).
 */
export function presentSocialNotificationImmediate(params: {
  title: string;
  body: string;
  data: SocialNotificationPayload;
}): void {
  if (Platform.OS === 'web') {
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      try {
        new Notification(params.title, { body: params.body });
      } catch {
        // Ignore browser notification errors
      }
    }
    return;
  }

  const dispatchNow = () => {
    void scheduleNotificationAsync({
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
}): Promise<void> {
  presentSocialNotificationImmediate(params);
}
