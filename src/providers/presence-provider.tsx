import {
  addNotificationResponseReceivedListener,
  clearLastNotificationResponse,
  getLastNotificationResponse,
  type NotificationResponse,
} from 'expo-notifications';
import { router, usePathname } from 'expo-router';
import { createContext, PropsWithChildren, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Platform, Pressable, StyleSheet, Text, Vibration, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AnonColors, AnonFont, AnonRadius, AnonSpacing } from '@/constants/anon-theme';
import {
  fetchAcceptedFriends,
  fetchUnreadIncomingSocialEvents,
  markNudgeRead,
  resolveFriendDisplayName,
  respondToChatInvite,
  subscribeToIncomingChatInvites,
  subscribeToIncomingNudges,
  type ChatInviteEvent,
  type NudgeEvent,
} from '@/lib/friends';
import {
  initializeNotifications,
  presentSocialNotificationImmediate,
  syncPushTokenForUser,
  type SocialNotificationPayload,
} from '@/lib/notifications';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/providers/auth-provider';
import { useSettings } from '@/providers/settings-provider';

export type PresenceStatus = 'online' | 'away' | 'offline';

type PresenceMeta = {
  user_id?: string;
  state?: 'active' | 'away';
};

type IncomingInviteBanner = {
  inviteId: string;
  conversationId: string;
  senderId: string;
  senderName: string;
};

type PresenceContextValue = {
  getUserPresence: (targetUserId: string) => PresenceStatus;
  onlineCount: number;
};

const PresenceContext = createContext<PresenceContextValue | undefined>(undefined);

function isAppInBackground(): boolean {
  if (Platform.OS === 'web') {
    return typeof document !== 'undefined' && document.visibilityState === 'hidden';
  }
  return AppState.currentState !== 'active';
}

export function PresenceProvider({ children }: PropsWithChildren) {
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const { settings } = useSettings();
  const pathname = usePathname();
  const insets = useSafeAreaInsets();

  const [presenceMap, setPresenceMap] = useState<Record<string, PresenceStatus>>({});
  const [nudgeBanner, setNudgeBanner] = useState<string | null>(null);
  const [inviteBanner, setInviteBanner] = useState<IncomingInviteBanner | null>(null);

  const bannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inviteTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seenEventIdsRef = useRef<Set<string>>(new Set());
  const friendNamesRef = useRef<Map<string, string>>(new Map());
  const showActiveStatusRef = useRef<boolean>(settings.showActiveStatus);
  const globalChannelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const pathnameRef = useRef<string>(pathname);
  const hasPushTokenRef = useRef<boolean>(false);

  useEffect(() => {
    pathnameRef.current = pathname;
  }, [pathname]);

  useEffect(() => {
    showActiveStatusRef.current = settings.showActiveStatus;
    const ch = globalChannelRef.current;
    if (!ch || !userId) return;
    if (!settings.showActiveStatus) {
      void ch.untrack();
    } else {
      const hidden = isAppInBackground();
      void ch.track({ user_id: userId, state: hidden ? 'away' : 'active' }).catch(() => undefined);
    }
  }, [settings.showActiveStatus, userId]);

  // Register device push token whenever authenticated user is ready & retry on resume
  useEffect(() => {
    if (!userId) return;
    const syncToken = () => {
      void syncPushTokenForUser(userId).then((registered) => {
        hasPushTokenRef.current = registered;
      });
    };
    syncToken();
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active' && !hasPushTokenRef.current) {
        syncToken();
      }
    });
    return () => sub.remove();
  }, [userId]);

  // Request OS notification permission on launch & handle notification taps (including cold start)
  useEffect(() => {
    void initializeNotifications();

    if (Platform.OS === 'web') return;

    const handleNotificationTap = (response: NotificationResponse | null) => {
      if (!response) return;
      const rawData = response.notification.request.content.data as
        | Partial<SocialNotificationPayload>
        | undefined;
      if (!rawData) return;

      clearLastNotificationResponse();

      if (
        rawData.type === 'chat_invite' &&
        rawData.inviteId &&
        rawData.conversationId &&
        rawData.senderId
      ) {
        setInviteBanner(null);
        void respondToChatInvite(rawData.inviteId, 'accepted').catch(() => undefined);
        router.push({
          pathname: '/chat',
          params: {
            conversationId: rawData.conversationId,
            partnerId: rawData.senderId,
            partner: rawData.senderName ?? 'Arkadaşın',
            mode: 'direct',
          },
        });
      } else if (rawData.type === 'nudge') {
        router.push('/friends');
      } else if (rawData.type === 'chat_message' && rawData.conversationId && rawData.senderId) {
        if (pathnameRef.current !== '/chat') {
          router.push({
            pathname: '/chat',
            params: {
              conversationId: rawData.conversationId,
              partnerId: rawData.senderId,
              partner: rawData.senderName ?? 'some1',
              ...(rawData.mode === 'direct' ? { mode: 'direct' } : {}),
            },
          });
        }
      } else if (rawData.type === 'match_found') {
        const current = pathnameRef.current;
        if (current !== '/matching' && current !== '/draw-intro' && current !== '/chat') {
          router.push('/matching');
        }
      }
    };

    const initialResponse = getLastNotificationResponse();
    if (initialResponse) {
      setTimeout(() => handleNotificationTap(initialResponse), 0);
    }

    const sub = addNotificationResponseReceivedListener(handleNotificationTap);

    return () => {
      sub.remove();
    };
  }, []);

  useEffect(() => {
    if (!userId) return;

    const channel = supabase.channel('presence:global', {
      config: { presence: { key: userId } },
    });
    globalChannelRef.current = channel;

    const syncPresence = () => {
      const state = channel.presenceState<PresenceMeta>();
      const next: Record<string, PresenceStatus> = {};
      for (const [key, metas] of Object.entries(state)) {
        if (!metas || metas.length === 0) continue;
        const hasActive = metas.some((meta) => meta.state !== 'away');
        next[key] = hasActive ? 'online' : 'away';
      }
      setPresenceMap(next);
    };

    const trackState = (state: 'active' | 'away') => {
      if (!showActiveStatusRef.current) {
        void channel.untrack();
        return;
      }
      void channel.track({ user_id: userId, state }).catch(() => undefined);
    };

    channel
      .on('presence', { event: 'sync' }, syncPresence)
      .on('presence', { event: 'join' }, syncPresence)
      .on('presence', { event: 'leave' }, syncPresence)
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          trackState(isAppInBackground() ? 'away' : 'active');
        }
      });

    const appStateSub = AppState.addEventListener('change', (nextState) => {
      trackState(nextState === 'active' ? 'active' : 'away');
    });

    const handleVisibility = () => {
      if (typeof document === 'undefined') return;
      trackState(document.visibilityState === 'visible' ? 'active' : 'away');
    };

    const handlePageHide = () => {
      void channel.untrack();
    };

    if (Platform.OS === 'web' && typeof document !== 'undefined' && typeof window !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibility);
      window.addEventListener('pagehide', handlePageHide);
    }

    return () => {
      globalChannelRef.current = null;
      appStateSub.remove();
      if (Platform.OS === 'web' && typeof document !== 'undefined' && typeof window !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibility);
        window.removeEventListener('pagehide', handlePageHide);
      }
      void channel.untrack();
      void supabase.removeChannel(channel);
    };
  }, [userId]);

  useEffect(() => {
    if (!userId) return;

    const warmFriendNamesCache = () => {
      void fetchAcceptedFriends(userId)
        .then((friends) => {
          const nextMap = new Map<string, string>();
          for (const item of friends) {
            nextMap.set(item.friendId, item.displayName);
          }
          friendNamesRef.current = nextMap;
        })
        .catch(() => undefined);
    };

    warmFriendNamesCache();

    const deliverNudge = (nudge: NudgeEvent, options?: { fromCatchUp?: boolean }) => {
      const key = `nudge:${nudge.id}`;
      if (seenEventIdsRef.current.has(key)) return;
      seenEventIdsRef.current.add(key);

      const cachedName = friendNamesRef.current.get(nudge.senderId) ?? 'Bir arkadaşın';
      const immediateText = `${cachedName} seni dürttü.`;
      const createdAtMs = new Date(nudge.createdAt).getTime();
      const isFreshEvent = Number.isNaN(createdAtMs) || Date.now() - createdAtMs < 8000;

      // Only emit a local OS notification when backgrounded without remote FCM push AND fresh,
      // preventing stale buffered events from popping up a delayed phone notification on app open.
      if (isAppInBackground() && !hasPushTokenRef.current && isFreshEvent && !options?.fromCatchUp) {
        presentSocialNotificationImmediate({
          title: 'some1',
          body: immediateText,
          data: { type: 'nudge', senderId: nudge.senderId },
        });
      }

      if (Platform.OS !== 'web') {
        Vibration.vibrate(140);
      }

      setNudgeBanner(immediateText);
      if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
      bannerTimerRef.current = setTimeout(() => {
        setNudgeBanner(null);
      }, 5000);

      void markNudgeRead(nudge.id).catch(() => undefined);

      // Refine banner text asynchronously if friend wasn't cached yet
      if (!friendNamesRef.current.has(nudge.senderId)) {
        void resolveFriendDisplayName(userId, nudge.senderId)
          .then((resolvedName) => {
            friendNamesRef.current.set(nudge.senderId, resolvedName);
            setNudgeBanner((prev) => (prev === immediateText ? `${resolvedName} seni dürttü.` : prev));
          })
          .catch(() => undefined);
      }
    };

    const deliverInvite = (invite: ChatInviteEvent, options?: { fromCatchUp?: boolean }) => {
      const key = `invite:${invite.id}`;
      if (seenEventIdsRef.current.has(key)) return;
      seenEventIdsRef.current.add(key);

      const cachedName = friendNamesRef.current.get(invite.senderId) ?? 'Bir arkadaşın';
      const createdAtMs = new Date(invite.createdAt).getTime();
      const isFreshEvent = Number.isNaN(createdAtMs) || Date.now() - createdAtMs < 8000;

      // Only emit local OS notification when backgrounded without remote FCM push AND fresh
      if (isAppInBackground() && !hasPushTokenRef.current && isFreshEvent && !options?.fromCatchUp) {
        presentSocialNotificationImmediate({
          title: 'some1 · Sohbet İsteği',
          body: `${cachedName} sohbet isteği gönderdi. Katılmak için dokun.`,
          data: {
            type: 'chat_invite',
            inviteId: invite.id,
            conversationId: invite.conversationId,
            senderId: invite.senderId,
            senderName: cachedName,
          },
        });
      }

      if (Platform.OS !== 'web') {
        Vibration.vibrate(180);
      }

      setInviteBanner({
        inviteId: invite.id,
        conversationId: invite.conversationId,
        senderId: invite.senderId,
        senderName: cachedName,
      });

      if (inviteTimerRef.current) clearTimeout(inviteTimerRef.current);
      inviteTimerRef.current = setTimeout(() => {
        setInviteBanner(null);
      }, 20000);

      if (!friendNamesRef.current.has(invite.senderId)) {
        void resolveFriendDisplayName(userId, invite.senderId)
          .then((resolvedName) => {
            friendNamesRef.current.set(invite.senderId, resolvedName);
            setInviteBanner((prev) =>
              prev && prev.inviteId === invite.id ? { ...prev, senderName: resolvedName } : prev,
            );
          })
          .catch(() => undefined);
      }
    };

    const catchUpMissedEvents = () => {
      void fetchUnreadIncomingSocialEvents(userId)
        .then(({ nudges, invites }) => {
          if (nudges[0]) deliverNudge(nudges[0], { fromCatchUp: true });
          for (const extra of nudges.slice(1)) {
            seenEventIdsRef.current.add(`nudge:${extra.id}`);
            void markNudgeRead(extra.id).catch(() => undefined);
          }
          if (invites[0]) deliverInvite(invites[0], { fromCatchUp: true });
        })
        .catch(() => undefined);
    };

    const initialCatchUp = setTimeout(catchUpMissedEvents, 0);
    const pollTimer = setInterval(catchUpMissedEvents, 6000);
    const unsubscribeNudges = subscribeToIncomingNudges(userId, (nudge) => deliverNudge(nudge));
    const unsubscribeInvites = subscribeToIncomingChatInvites(userId, (invite) => deliverInvite(invite));

    const appStateSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        warmFriendNamesCache();
        catchUpMissedEvents();
      }
    });

    return () => {
      clearTimeout(initialCatchUp);
      clearInterval(pollTimer);
      if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
      if (inviteTimerRef.current) clearTimeout(inviteTimerRef.current);
      appStateSub.remove();
      unsubscribeNudges();
      unsubscribeInvites();
    };
  }, [userId]);

  const handleJoinInvite = () => {
    if (!inviteBanner) return;
    const current = inviteBanner;
    setInviteBanner(null);
    if (inviteTimerRef.current) clearTimeout(inviteTimerRef.current);
    void respondToChatInvite(current.inviteId, 'accepted').catch(() => undefined);
    router.push({
      pathname: '/chat',
      params: {
        conversationId: current.conversationId,
        partnerId: current.senderId,
        partner: current.senderName,
        mode: 'direct',
      },
    });
  };

  const handleDismissInvite = () => {
    if (!inviteBanner) return;
    const current = inviteBanner;
    setInviteBanner(null);
    if (inviteTimerRef.current) clearTimeout(inviteTimerRef.current);
    void respondToChatInvite(current.inviteId, 'declined').catch(() => undefined);
  };

  const getUserPresence = useCallback(
    (targetUserId: string): PresenceStatus => {
      if (!userId) return 'offline';
      return presenceMap[targetUserId] ?? 'offline';
    },
    [presenceMap, userId],
  );

  const onlineCount = useMemo(() => {
    const count = Object.keys(presenceMap).length;
    return userId ? Math.max(count, 1) : count;
  }, [presenceMap, userId]);

  const value = useMemo<PresenceContextValue>(
    () => ({ getUserPresence, onlineCount }),
    [getUserPresence, onlineCount],
  );

  return (
    <PresenceContext.Provider value={value}>
      {children}
      {(inviteBanner || nudgeBanner) && (
        <View
          pointerEvents="box-none"
          style={[styles.bannerWrap, { top: Math.max(insets.top + 8, 16) }]}
        >
          {inviteBanner && (
            <View style={styles.inviteBanner}>
              <View style={styles.inviteCopy}>
                <Text style={styles.inviteText}>
                  {inviteBanner.senderName} sohbet isteği gönderdi.
                </Text>
              </View>
              <Pressable
                accessibilityRole="button"
                onPress={handleJoinInvite}
                style={({ pressed }) => [styles.joinBtn, pressed && styles.pressed]}
              >
                <Text style={styles.joinBtnText}>Sohbete katıl</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Kapat"
                onPress={handleDismissInvite}
                hitSlop={8}
                style={styles.dismissBtn}
              >
                <Text style={styles.dismissText}>✕</Text>
              </Pressable>
            </View>
          )}
          {nudgeBanner && (
            <Pressable
              accessibilityRole="button"
              onPress={() => setNudgeBanner(null)}
              style={styles.banner}
            >
              <Text style={styles.bannerGlyph}>✦</Text>
              <Text style={styles.bannerText}>{nudgeBanner}</Text>
            </Pressable>
          )}
        </View>
      )}
    </PresenceContext.Provider>
  );
}

export function usePresence() {
  const context = useContext(PresenceContext);
  if (!context) throw new Error('usePresence must be used within a PresenceProvider.');
  return context;
}

const styles = StyleSheet.create({
  bannerWrap: {
    position: 'absolute',
    left: AnonSpacing.md,
    right: AnonSpacing.md,
    zIndex: 1000,
    alignItems: 'center',
    gap: 8,
  },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    backgroundColor: AnonColors.ink,
    paddingHorizontal: AnonSpacing.md,
    paddingVertical: 12,
    borderRadius: AnonRadius.pill,
    shadowColor: '#000000',
    shadowOpacity: 0.18,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
  },
  bannerGlyph: { color: AnonColors.taupeLight, fontSize: 13 },
  bannerText: {
    color: AnonColors.white,
    fontFamily: AnonFont.sans,
    fontSize: 13,
    fontWeight: '700',
  },
  inviteBanner: {
    width: '100%',
    maxWidth: 460,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: AnonColors.white,
    borderWidth: 1,
    borderColor: AnonColors.taupeLight,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: AnonRadius.md,
    shadowColor: '#000000',
    shadowOpacity: 0.14,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
  },
  inviteCopy: { flex: 1 },
  inviteText: {
    color: AnonColors.charcoal,
    fontFamily: AnonFont.sans,
    fontSize: 13,
    fontWeight: '700',
    lineHeight: 18,
  },
  joinBtn: {
    backgroundColor: AnonColors.ink,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: AnonRadius.pill,
  },
  joinBtnText: {
    color: AnonColors.white,
    fontFamily: AnonFont.sans,
    fontSize: 12,
    fontWeight: '800',
  },
  dismissBtn: { paddingHorizontal: 4, paddingVertical: 4 },
  dismissText: { color: AnonColors.taupe, fontSize: 14, fontWeight: '700' },
  pressed: { opacity: 0.74 },
});
