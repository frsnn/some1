import {
  addNotificationReceivedListener,
  addNotificationResponseReceivedListener,
  clearLastNotificationResponse,
  getLastNotificationResponse,
  type NotificationResponse,
} from 'expo-notifications';
import { router, usePathname } from 'expo-router';
import {
  createContext,
  PropsWithChildren,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  AppState,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  Vibration,
  View,
} from 'react-native';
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
  getActiveChatConversationId,
  initializeNotifications,
  presentSocialNotificationImmediate,
  subscribeToPushTokenChanges,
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

type QuickToastBanner = {
  text: string;
  onPress?: () => void;
};

type PresenceContextValue = {
  getUserPresence: (targetUserId: string) => PresenceStatus;
  onlineCount: number;
};

const PresenceContext = createContext<PresenceContextValue | undefined>(undefined);

function isAppStrictlyBackground(): boolean {
  if (Platform.OS === 'web') {
    return typeof document !== 'undefined' && document.visibilityState === 'hidden';
  }
  return AppState.currentState === 'background';
}

function isAppHiddenOrAway(): boolean {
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
  const [toastBanner, setToastBanner] = useState<QuickToastBanner | null>(null);
  const [inviteBanner, setInviteBanner] = useState<IncomingInviteBanner | null>(null);

  const bannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inviteTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seenEventIdsRef = useRef<Set<string>>(new Set());
  const remotePushEventIdsRef = useRef<Set<string>>(new Set());
  const remotePushVerifiedRef = useRef<boolean>(false);
  const friendNamesRef = useRef<Map<string, string>>(new Map());
  const showActiveStatusRef = useRef<boolean>(settings.showActiveStatus);
  const globalChannelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const pathnameRef = useRef<string>(pathname);
  const hasPushTokenRef = useRef<boolean>(false);
  // Suppresses delayed local OS notifications during app resume transitions so opening
  // the app never triggers stale buffered phone notifications from the top bar.
  const resumeSuppressUntilRef = useRef<number>(0);
  const prevAppStateRef = useRef<string | null | undefined>(AppState.currentState);

  useEffect(() => {
    pathnameRef.current = pathname;
  }, [pathname]);

  useEffect(() => {
    resumeSuppressUntilRef.current = Date.now() + 2500;
    const sub = AppState.addEventListener('change', (nextState) => {
      const prev = prevAppStateRef.current;
      prevAppStateRef.current = nextState;
      if (prev !== 'active' && nextState === 'active') {
        resumeSuppressUntilRef.current = Date.now() + 2800;
      }
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    showActiveStatusRef.current = settings.showActiveStatus;
    const ch = globalChannelRef.current;
    if (!ch || !userId) return;
    if (!settings.showActiveStatus) {
      void ch.untrack();
    } else {
      const hidden = isAppHiddenOrAway();
      void ch.track({ user_id: userId, state: hidden ? 'away' : 'active' }).catch(() => undefined);
    }
  }, [settings.showActiveStatus, userId]);

  // Register device push token whenever authenticated user is ready & retry on resume / token change
  useEffect(() => {
    if (!userId) return;
    const syncToken = () => {
      void syncPushTokenForUser(userId).then((registered) => {
        hasPushTokenRef.current = registered;
      });
    };
    syncToken();
    const unsubscribeToken = subscribeToPushTokenChanges(userId);
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active' && !hasPushTokenRef.current) {
        syncToken();
      }
    });
    return () => {
      unsubscribeToken();
      sub.remove();
    };
  }, [userId]);

  // Track real incoming remote push deliveries to avoid duplicate local notifications,
  // and handle notification taps (including cold start).
  useEffect(() => {
    void initializeNotifications();

    if (Platform.OS === 'web') return;

    const receivedSub = addNotificationReceivedListener((notification) => {
      const trigger = notification.request.trigger as { type?: string } | null;
      const data = notification.request.content.data as Partial<SocialNotificationPayload> | undefined;
      if (trigger?.type === 'push') {
        remotePushVerifiedRef.current = true;
        if (data?.type === 'nudge' && data.nudgeId) {
          remotePushEventIdsRef.current.add(`nudge:${data.nudgeId}`);
        } else if (data?.type === 'chat_invite' && data.inviteId) {
          remotePushEventIdsRef.current.add(`invite:${data.inviteId}`);
        } else if (data?.type === 'chat_message' && data.messageId) {
          remotePushEventIdsRef.current.add(`msg:${data.messageId}`);
        } else if (
          (data?.type === 'friend_request' || data?.type === 'friend_accepted') &&
          data.friendshipId
        ) {
          remotePushEventIdsRef.current.add(`friend:${data.friendshipId}:${data.type}`);
        }
      }
    });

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
      } else if (
        rawData.type === 'nudge' ||
        rawData.type === 'friend_request' ||
        rawData.type === 'friend_accepted'
      ) {
        router.push('/friends');
      } else if (rawData.type === 'chat_message' && rawData.conversationId && rawData.senderId) {
        if (
          pathnameRef.current !== '/chat' ||
          getActiveChatConversationId() !== rawData.conversationId
        ) {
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

    const tapSub = addNotificationResponseReceivedListener(handleNotificationTap);

    return () => {
      receivedSub.remove();
      tapSub.remove();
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
          trackState(isAppHiddenOrAway() ? 'away' : 'active');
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

  const showToast = useCallback((text: string, onPress?: () => void) => {
    setToastBanner({ text, onPress });
    if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
    bannerTimerRef.current = setTimeout(() => {
      setToastBanner(null);
    }, 5500);
  }, []);

  /**
   * Emits a local OS notification ONLY when the app is genuinely in background
   * (never during resume transitions or catch-up polls) and deduplicates against remote push.
   */
  const maybeEmitBackgroundNotification = useCallback(
    (params: {
      dedupeKey: string;
      createdAtIso?: string;
      fromCatchUp?: boolean;
      title: string;
      body: string;
      data: SocialNotificationPayload;
    }) => {
      if (params.fromCatchUp) return;
      if (!isAppStrictlyBackground()) return;
      if (Date.now() < resumeSuppressUntilRef.current) return;

      if (params.createdAtIso) {
        const createdMs = new Date(params.createdAtIso).getTime();
        // Clock-skew-tolerant freshness check (ignores stale buffered events >45s old)
        if (!Number.isNaN(createdMs) && Date.now() - createdMs > 45_000) {
          return;
        }
      }

      if (remotePushEventIdsRef.current.has(params.dedupeKey)) {
        return;
      }

      if (!hasPushTokenRef.current) {
        presentSocialNotificationImmediate({
          identifier: params.dedupeKey,
          title: params.title,
          body: params.body,
          data: params.data,
        });
        return;
      }

      // If a push token exists on client but remote FCM delivery hasn't been confirmed yet
      // (e.g. before FCM credentials are active), wait briefly and fall back to local notification.
      if (!remotePushVerifiedRef.current) {
        setTimeout(() => {
          if (
            isAppStrictlyBackground() &&
            Date.now() >= resumeSuppressUntilRef.current &&
            !remotePushEventIdsRef.current.has(params.dedupeKey)
          ) {
            presentSocialNotificationImmediate({
              identifier: params.dedupeKey,
              title: params.title,
              body: params.body,
              data: params.data,
            });
          }
        }, 850);
      }
    },
    [],
  );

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

      maybeEmitBackgroundNotification({
        dedupeKey: key,
        createdAtIso: nudge.createdAt,
        fromCatchUp: options?.fromCatchUp,
        title: 'some1 · Dürtme',
        body: immediateText,
        data: {
          type: 'nudge',
          nudgeId: nudge.id,
          senderId: nudge.senderId,
          senderName: cachedName,
        },
      });

      if (Platform.OS !== 'web') {
        Vibration.vibrate(140);
      }

      showToast(immediateText, () => {
        setToastBanner(null);
        if (pathnameRef.current !== '/friends') {
          router.push('/friends');
        }
      });

      void markNudgeRead(nudge.id).catch(() => undefined);

      if (!friendNamesRef.current.has(nudge.senderId)) {
        void resolveFriendDisplayName(userId, nudge.senderId)
          .then((resolvedName) => {
            friendNamesRef.current.set(nudge.senderId, resolvedName);
            setToastBanner((prev) =>
              prev && prev.text === immediateText
                ? { ...prev, text: `${resolvedName} seni dürttü.` }
                : prev,
            );
          })
          .catch(() => undefined);
      }
    };

    const deliverInvite = (invite: ChatInviteEvent, options?: { fromCatchUp?: boolean }) => {
      const key = `invite:${invite.id}`;
      if (seenEventIdsRef.current.has(key)) return;
      seenEventIdsRef.current.add(key);

      const cachedName = friendNamesRef.current.get(invite.senderId) ?? 'Bir arkadaşın';

      maybeEmitBackgroundNotification({
        dedupeKey: key,
        createdAtIso: invite.createdAt,
        fromCatchUp: options?.fromCatchUp,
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

    // Global Realtime incoming messages listener (notifies when user is outside that chat or backgrounded)
    const messagesChannel = supabase
      .channel(`global-messages:${userId}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'messages' },
        (payload) => {
          const row = payload.new as {
            id?: string;
            conversation_id?: string;
            sender_id?: string;
            message_type?: 'text' | 'image' | 'voice';
            content?: string;
            media_path?: string | null;
            created_at?: string;
            deleted_at?: string | null;
          };
          if (!row?.id || !row.conversation_id || !row.sender_id) return;
          if (row.sender_id === userId || row.deleted_at) return;
          if (row.media_path && row.media_path.startsWith('drawing:')) return;

          const key = `msg:${row.id}`;
          if (seenEventIdsRef.current.has(key)) return;
          seenEventIdsRef.current.add(key);

          const isViewingThisChat =
            !isAppStrictlyBackground() &&
            pathnameRef.current === '/chat' &&
            getActiveChatConversationId() === row.conversation_id;

          if (isViewingThisChat) return;

          const isDirectFriend = friendNamesRef.current.has(row.sender_id);
          const senderName = friendNamesRef.current.get(row.sender_id) ?? 'some1';
          const preview =
            row.message_type === 'voice'
              ? `${senderName} sesli mesaj gönderdi.`
              : row.message_type === 'image'
                ? `${senderName} bir fotoğraf gönderdi.`
                : `${senderName}: ${(row.content ?? '').trim().slice(0, 68)}`;

          maybeEmitBackgroundNotification({
            dedupeKey: key,
            createdAtIso: row.created_at,
            title: 'some1',
            body: preview,
            data: {
              type: 'chat_message',
              messageId: row.id,
              conversationId: row.conversation_id,
              senderId: row.sender_id,
              senderName,
              mode: isDirectFriend ? 'direct' : 'random',
            },
          });

          if (!isAppStrictlyBackground()) {
            if (Platform.OS !== 'web') {
              Vibration.vibrate(110);
            }
            const convId = row.conversation_id;
            const partnerId = row.sender_id;
            showToast(preview, () => {
              setToastBanner(null);
              router.push({
                pathname: '/chat',
                params: {
                  conversationId: convId,
                  partnerId,
                  partner: senderName,
                  ...(isDirectFriend ? { mode: 'direct' } : {}),
                },
              });
            });
          }
        },
      )
      .subscribe();

    // Global Realtime friendship notifications (incoming friend request / accepted friend request)
    const friendshipsChannel = supabase
      .channel(`global-friendships:${userId}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'friendships', filter: `addressee_id=eq.${userId}` },
        (payload) => {
          const row = payload.new as {
            id?: string;
            requester_id?: string;
            status?: string;
            created_at?: string;
          };
          if (!row?.id || !row.requester_id || row.status !== 'pending') return;
          const key = `friend:${row.id}:friend_request`;
          if (seenEventIdsRef.current.has(key)) return;
          seenEventIdsRef.current.add(key);

          void resolveFriendDisplayName(userId, row.requester_id)
            .then((senderName) => {
              const body = `${senderName} seni arkadaş olarak eklemek istiyor.`;
              maybeEmitBackgroundNotification({
                dedupeKey: key,
                createdAtIso: row.created_at,
                title: 'some1 · Arkadaşlık İsteği',
                body,
                data: {
                  type: 'friend_request',
                  friendshipId: row.id,
                  senderId: row.requester_id!,
                  senderName,
                },
              });
              if (!isAppStrictlyBackground() && pathnameRef.current !== '/chat') {
                showToast(body);
              }
            })
            .catch(() => undefined);
        },
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'friendships', filter: `requester_id=eq.${userId}` },
        (payload) => {
          const row = payload.new as {
            id?: string;
            addressee_id?: string;
            status?: string;
            updated_at?: string;
          };
          if (!row?.id || !row.addressee_id || row.status !== 'accepted') return;
          const key = `friend:${row.id}:friend_accepted`;
          if (seenEventIdsRef.current.has(key)) return;
          seenEventIdsRef.current.add(key);

          warmFriendNamesCache();
          void resolveFriendDisplayName(userId, row.addressee_id)
            .then((senderName) => {
              const body = `${senderName} arkadaşlık isteğini kabul etti.`;
              maybeEmitBackgroundNotification({
                dedupeKey: key,
                createdAtIso: row.updated_at,
                title: 'some1 · Yeni Arkadaş',
                body,
                data: {
                  type: 'friend_accepted',
                  friendshipId: row.id,
                  senderId: row.addressee_id!,
                  senderName,
                },
              });
              if (!isAppStrictlyBackground() && pathnameRef.current !== '/chat') {
                showToast(body, () => {
                  setToastBanner(null);
                  router.push('/friends');
                });
              }
            })
            .catch(() => undefined);
        },
      )
      .subscribe();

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
      void supabase.removeChannel(messagesChannel);
      void supabase.removeChannel(friendshipsChannel);
    };
  }, [maybeEmitBackgroundNotification, showToast, userId]);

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
      {(inviteBanner || toastBanner) && (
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
          {toastBanner && (
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                if (toastBanner.onPress) {
                  toastBanner.onPress();
                } else {
                  setToastBanner(null);
                }
              }}
              style={styles.banner}
            >
              <Text style={styles.bannerGlyph}>✦</Text>
              <Text numberOfLines={2} style={styles.bannerText}>
                {toastBanner.text}
              </Text>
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
    maxWidth: 440,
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
    flexShrink: 1,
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
