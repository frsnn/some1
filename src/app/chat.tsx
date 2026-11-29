import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
} from 'expo-audio';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { router, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import {
  AppState,
  BackHandler,
  Keyboard,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
} from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { ChatImageBubble } from '@/components/anon/chat-image-bubble';
import { DrawingPreview } from '@/components/anon/drawing-preview';
import { VoiceMessageBubble } from '@/components/anon/voice-message-bubble';
import { AnonColors, AnonFont, AnonRadius, AnonSpacing } from '@/constants/anon-theme';
import {
  extractDrawingId,
  fetchConversationDrawings,
  subscribeToMatchDrawings,
  type MatchDrawing,
} from '@/lib/drawings';
import {
  getFriendshipBetween,
  respondToFriendRequest,
  sendFriendRequest,
  subscribeToFriendship,
  type Friendship,
} from '@/lib/friends';
import {
  getCurrentRandomMatch,
  getRandomMatchState,
  leaveRandomMatch,
  refreshRandomMatchLease,
  subscribeToMatch,
  type MatchState,
} from '@/lib/matching';
import {
  extractStoragePath,
  fetchConversationMessages,
  formatAudioDuration,
  sendTextMessage,
  subscribeToConversationMessages,
  uploadAndSendImageMessage,
  uploadAndSendVoiceMessage,
  type ChatMessage,
} from '@/lib/messages';
import {
  presentSocialNotificationImmediate,
  setActiveChatConversationId,
} from '@/lib/notifications';
import { blockUser, REPORT_REASONS, submitUserReport } from '@/lib/safety';
import { supabase } from '@/lib/supabase';
import { reportClientError } from '@/lib/telemetry';
import { useAuth } from '@/providers/auth-provider';
import { useSettings } from '@/providers/settings-provider';

const MAX_VOICE_SECONDS = 120;

type PartnerPresence = 'connecting' | 'active' | 'away' | 'hidden' | 'left';
type ConversationPresenceMeta = { user_id?: string; state?: 'active' | 'away' | 'hidden' };

type TimelineItem =
  | { kind: 'message'; sortKey: string; message: ChatMessage }
  | { kind: 'friendship'; sortKey: string; friendship: Friendship };

function formatMessageTime(isoDate: string) {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return '';
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

function mergeMessage(current: ChatMessage[], incoming: ChatMessage): ChatMessage[] {
  if (incoming.deletedAt) {
    return current.filter((item) => item.id !== incoming.id);
  }
  if (current.some((item) => item.id === incoming.id)) {
    return current.map((item) => (item.id === incoming.id ? incoming : item));
  }
  return [...current, incoming].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export default function ChatScreen() {
  const { conversationId, partnerId: partnerIdParam, partner, mode } = useLocalSearchParams<{
    conversationId?: string;
    partnerId?: string;
    partner?: string;
    mode?: string;
  }>();
  const isDirectMode = mode === 'direct';
  const insets = useSafeAreaInsets();
  const { session, user } = useAuth();
  const { refreshBlockedCount, settings } = useSettings();
  const userId = user?.id ?? null;
  const accessTokenRef = useRef<string | null>(session?.access_token ?? null);
  const showActiveStatusRef = useRef<boolean>(settings.showActiveStatus);
  const conversationChannelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const scrollViewRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const partnerEverPresentRef = useRef(false);

  const audioRecorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const recordingStartedAtRef = useRef<number | null>(null);
  const isStoppingVoiceRef = useRef(false);

  useEffect(() => {
    accessTokenRef.current = session?.access_token ?? null;
  }, [session?.access_token]);

  useEffect(() => {
    setActiveChatConversationId(conversationId ?? null);
    return () => {
      setActiveChatConversationId(null);
    };
  }, [conversationId]);

  useEffect(() => {
    showActiveStatusRef.current = settings.showActiveStatus;
    const ch = conversationChannelRef.current;
    if (!ch || !userId) return;
    const isHidden =
      (Platform.OS !== 'web' && AppState.currentState !== 'active') ||
      (Platform.OS === 'web' && typeof document !== 'undefined' && document.visibilityState === 'hidden');
    const nextState: 'active' | 'away' | 'hidden' = !settings.showActiveStatus
      ? 'hidden'
      : isHidden
        ? 'away'
        : 'active';
    void ch.track({ user_id: userId, state: nextState }).catch(() => undefined);
  }, [settings.showActiveStatus, userId]);

  const [resolvedPartnerId, setResolvedPartnerId] = useState<string | null>(partnerIdParam ?? null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [isLoadingMessages, setIsLoadingMessages] = useState(Boolean(conversationId));
  const [draft, setDraft] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);

  // Media (camera + gallery) & Voice message state
  const [showMediaSheet, setShowMediaSheet] = useState(false);
  const [uploadingKind, setUploadingKind] = useState<'image' | 'voice' | null>(null);
  const [isRecordingVoice, setIsRecordingVoice] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [expandedPhotoUrl, setExpandedPhotoUrl] = useState<string | null>(null);

  const [isLeaving, setIsLeaving] = useState(false);
  const [leaveError, setLeaveError] = useState(false);
  const [matchState, setMatchState] = useState<MatchState | null>(null);
  const [partnerPresence, setPartnerPresence] = useState<PartnerPresence>('connecting');
  const [isPartnerTyping, setIsPartnerTyping] = useState(false);

  const partnerTypingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const selfTypingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTypingSentAtRef = useRef<number>(0);
  const isSelfTypingRef = useRef<boolean>(false);

  // Friendship state for in-chat friend request flow (random mode only)
  const [friendship, setFriendship] = useState<Friendship | null>(null);
  const [isFriendBusy, setIsFriendBusy] = useState(false);

  // Drawings map + full-screen lightbox modal state
  const [drawingsById, setDrawingsById] = useState<Record<string, MatchDrawing>>({});
  const [expandedDrawing, setExpandedDrawing] = useState<{ drawing: MatchDrawing; fromMe: boolean } | null>(null);
  const [isKeyboardOpen, setIsKeyboardOpen] = useState(false);
  const [showExitConfirm, setShowExitConfirm] = useState(false);

  // Moderation & Safety state (Report + Block modals)
  const [showReportModal, setShowReportModal] = useState(false);
  const [selectedReportReason, setSelectedReportReason] = useState<string>(REPORT_REASONS[0]);
  const [reportDescription, setReportDescription] = useState('');
  const [isSubmittingReport, setIsSubmittingReport] = useState(false);
  const [reportSuccess, setReportSuccess] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);
  const [showBlockConfirm, setShowBlockConfirm] = useState(false);
  const [isBlocking, setIsBlocking] = useState(false);

  useEffect(() => {
    if (Platform.OS === 'web') return;

    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';

    const showSub = Keyboard.addListener(showEvent, () => {
      setIsKeyboardOpen(true);
      setTimeout(() => {
        scrollViewRef.current?.scrollToEnd({ animated: true });
      }, 80);
    });
    const hideSub = Keyboard.addListener(hideEvent, () => {
      setIsKeyboardOpen(false);
    });

    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  const isMatchEnded = !isDirectMode && matchState !== null && matchState.status !== 'active';
  const partnerLeftByMatch =
    isMatchEnded && matchState.endedReason === 'left' && matchState.endedByUserId !== userId;
  const isEnded = isMatchEnded;
  const isMediaBusy = uploadingKind !== null;

  const endedMessage = !isEnded
    ? null
    : partnerLeftByMatch
      ? 'Diğer kişi sohbetten ayrıldı.'
      : 'Bu sohbet sona erdi.';

  const presenceVisual = (() => {
    if (isPartnerTyping && !isEnded) {
      return { label: 'yazıyor...', dotStyle: styles.onlineDot, textStyle: styles.typingHeaderText };
    }
    if (isDirectMode) {
      if (partnerPresence === 'active') {
        return { label: 'şimdi burada', dotStyle: styles.onlineDot, textStyle: styles.onlineText };
      }
      if (partnerPresence === 'away') {
        return { label: 'dışarıda', dotStyle: styles.awayDot, textStyle: styles.awayText };
      }
      if (partnerPresence === 'hidden') {
        return { label: 'durum gizli', dotStyle: styles.offlineDot, textStyle: styles.offlineText };
      }
      return { label: 'sohbette değil', dotStyle: styles.offlineDot, textStyle: styles.offlineText };
    }
    if (partnerLeftByMatch) {
      return { label: 'sohbetten ayrıldı', dotStyle: styles.offlineDot, textStyle: styles.offlineText };
    }
    if (isMatchEnded) {
      return { label: 'sohbet sona erdi', dotStyle: styles.offlineDot, textStyle: styles.offlineText };
    }
    if (partnerPresence === 'hidden') {
      return { label: 'durum gizli', dotStyle: styles.offlineDot, textStyle: styles.offlineText };
    }
    if (partnerPresence === 'away' || partnerPresence === 'left') {
      return { label: 'dışarıda', dotStyle: styles.awayDot, textStyle: styles.awayText };
    }
    return { label: 'şimdi burada', dotStyle: styles.onlineDot, textStyle: styles.onlineText };
  })();

  const loadDrawings = useCallback(async () => {
    if (!conversationId) return;
    try {
      const rows = await fetchConversationDrawings(conversationId);
      setDrawingsById((prev) => {
        const next = { ...prev };
        for (const row of rows) next[row.id] = row;
        return next;
      });
    } catch {
      // Keep current drawings map
    }
  }, [conversationId]);

  const loadMessages = useCallback(async () => {
    if (!conversationId) {
      setIsLoadingMessages(false);
      return;
    }
    try {
      const rows = await fetchConversationMessages(conversationId);
      setMessages(rows);
    } catch {
      // Keep current messages; next reconcile or send will surface errors.
    } finally {
      setIsLoadingMessages(false);
    }
  }, [conversationId]);

  const reconcileMatch = useCallback(async () => {
    if (!conversationId || isDirectMode) return;
    const state = await getRandomMatchState(conversationId);
    if (state) setMatchState(state);
  }, [conversationId, isDirectMode]);

  // Recover pending camera/gallery result on Android if MainActivity was recreated during capture
  useEffect(() => {
    if (Platform.OS !== 'android' || !conversationId || !userId) return;
    let active = true;
    void ImagePicker.getPendingResultAsync()
      .then((pending) => {
        if (!active || !pending || 'code' in pending || pending.canceled || !pending.assets?.[0]) {
          return;
        }
        const asset = pending.assets[0];
        setUploadingKind('image');
        setSendError(null);
        void uploadAndSendImageMessage({
          conversationId,
          senderId: userId,
          uri: asset.uri,
          mimeType: asset.mimeType,
          base64: asset.base64,
        })
          .then((inserted) => {
            if (active) setMessages((current) => mergeMessage(current, inserted));
          })
          .catch(() => {
            if (active) setSendError('Fotoğraf gönderilemedi. Tekrar dene.');
          })
          .finally(() => {
            if (active) setUploadingKind(null);
          });
      })
      .catch(() => undefined);

    return () => {
      active = false;
    };
  }, [conversationId, userId]);

  // Resolve partnerId if not passed via route params (random mode)
  useEffect(() => {
    if (resolvedPartnerId || !conversationId || isDirectMode) return;
    let active = true;
    void getCurrentRandomMatch()
      .then((match) => {
        if (active && match && match.conversationId === conversationId) {
          setResolvedPartnerId(match.partnerId);
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [conversationId, isDirectMode, resolvedPartnerId]);

  // Load & subscribe to messages (and match lifecycle for random chats)
  useEffect(() => {
    if (!conversationId) return;

    const initialLoad = setTimeout(() => {
      void loadMessages();
      void loadDrawings();
      if (!isDirectMode) void reconcileMatch();
    }, 0);

    const unsubscribeMatch = isDirectMode
      ? () => undefined
      : subscribeToMatch(
          conversationId,
          (state) => {
            setMatchState(state);
          },
          (status) => {
            if (status === 'SUBSCRIBED') void reconcileMatch();
          },
        );

    const unsubscribeMessages = subscribeToConversationMessages(
      conversationId,
      (incoming) => {
        if (incoming.senderId !== userId) {
          setIsPartnerTyping(false);
          if (partnerTypingTimeoutRef.current) clearTimeout(partnerTypingTimeoutRef.current);
        }
        setMessages((current) => mergeMessage(current, incoming));
      },
      (updated) => {
        setMessages((current) => mergeMessage(current, updated));
      },
      (status) => {
        if (status === 'SUBSCRIBED') void loadMessages();
      },
    );

    const unsubscribeDrawings = subscribeToMatchDrawings(
      conversationId,
      (drawing) => {
        setDrawingsById((prev) => ({ ...prev, [drawing.id]: drawing }));
      },
      (status) => {
        if (status === 'SUBSCRIBED') void loadDrawings();
      },
    );

    const heartbeat = () => {
      if (isDirectMode) return;
      void refreshRandomMatchLease(conversationId)
        .then((status) => {
          if (status !== 'active') void reconcileMatch();
        })
        .catch(() => undefined);
    };
    heartbeat();
    const timer = isDirectMode ? null : setInterval(heartbeat, 120000);
    const appState = AppState.addEventListener('change', (next) => {
      if (next === 'active') {
        heartbeat();
        if (!isDirectMode) void reconcileMatch();
        void loadMessages();
        void loadDrawings();
      }
    });

    return () => {
      clearTimeout(initialLoad);
      if (timer) clearInterval(timer);
      appState.remove();
      unsubscribeMatch();
      unsubscribeMessages();
      unsubscribeDrawings();
    };
  }, [conversationId, isDirectMode, loadDrawings, loadMessages, reconcileMatch, userId]);

  // Conversation-scoped Realtime Presence (active / away "dışarıda" / closed-app "sohbetten ayrıldı")
  useEffect(() => {
    if (!conversationId || !userId) return;

    partnerEverPresentRef.current = false;

    const channel = supabase.channel(`presence:conversation:${conversationId}`, {
      config: { presence: { key: userId } },
    });
    conversationChannelRef.current = channel;

    const syncPartnerPresence = () => {
      const state = channel.presenceState<ConversationPresenceMeta>();
      const partnerEntry = Object.entries(state).find(([key]) => key !== userId);
      if (partnerEntry && partnerEntry[1].length > 0) {
        partnerEverPresentRef.current = true;
        const allHidden = partnerEntry[1].every((meta) => meta.state === 'hidden');
        if (allHidden) {
          setPartnerPresence('hidden');
        } else {
          const isPartnerActive = partnerEntry[1].some((meta) => meta.state === 'active' || !meta.state);
          setPartnerPresence(isPartnerActive ? 'active' : 'away');
        }
      } else if (partnerEverPresentRef.current || isDirectMode) {
        setPartnerPresence('left');
      }
    };

    const trackSelf = (state: 'active' | 'away') => {
      const effectiveState: 'active' | 'away' | 'hidden' = showActiveStatusRef.current ? state : 'hidden';
      void channel.track({ user_id: userId, state: effectiveState }).catch(() => undefined);
    };

    channel
      .on('presence', { event: 'sync' }, syncPartnerPresence)
      .on('presence', { event: 'join' }, syncPartnerPresence)
      .on('presence', { event: 'leave' }, syncPartnerPresence)
      .on('broadcast', { event: 'typing' }, ({ payload }) => {
        const data = payload as { user_id?: string; is_typing?: boolean } | undefined;
        if (!data?.user_id || data.user_id === userId) return;
        if (partnerTypingTimeoutRef.current) clearTimeout(partnerTypingTimeoutRef.current);
        if (data.is_typing) {
          setIsPartnerTyping(true);
          partnerTypingTimeoutRef.current = setTimeout(() => {
            setIsPartnerTyping(false);
          }, 3500);
        } else {
          setIsPartnerTyping(false);
        }
      })
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          const isHidden =
            Platform.OS === 'web' && typeof document !== 'undefined' && document.visibilityState === 'hidden';
          trackSelf(isHidden ? 'away' : 'active');
        }
      });

    const appStateSub = AppState.addEventListener('change', (nextState) => {
      trackSelf(nextState === 'active' ? 'active' : 'away');
    });

    const handleVisibility = () => {
      if (typeof document === 'undefined') return;
      const isVisible = document.visibilityState === 'visible';
      trackSelf(isVisible ? 'active' : 'away');
      if (isVisible) {
        if (!isDirectMode) void reconcileMatch();
        void loadMessages();
        void loadDrawings();
      }
    };

    let tabUnloading = false;
    const handleTabClose = () => {
      if (tabUnloading) return;
      tabUnloading = true;
      void channel.untrack();
      if (isDirectMode) return;
      const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
      const key = process.env.EXPO_PUBLIC_SUPABASE_KEY;
      const token = accessTokenRef.current;
      if (url && key && token) {
        try {
          void fetch(`${url}/rest/v1/rpc/leave_random_match`, {
            method: 'POST',
            keepalive: true,
            headers: {
              'Content-Type': 'application/json',
              apikey: key,
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ p_conversation_id: conversationId }),
          });
        } catch {
          // Best-effort keepalive match close on tab unload
        }
      }
    };

    if (Platform.OS === 'web' && typeof document !== 'undefined' && typeof window !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibility);
      window.addEventListener('pagehide', handleTabClose);
      window.addEventListener('beforeunload', handleTabClose);
    }

    return () => {
      conversationChannelRef.current = null;
      if (partnerTypingTimeoutRef.current) clearTimeout(partnerTypingTimeoutRef.current);
      if (selfTypingTimeoutRef.current) clearTimeout(selfTypingTimeoutRef.current);
      isSelfTypingRef.current = false;
      appStateSub.remove();
      if (Platform.OS === 'web' && typeof document !== 'undefined' && typeof window !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibility);
        window.removeEventListener('pagehide', handleTabClose);
        window.removeEventListener('beforeunload', handleTabClose);
      }
      void channel.untrack();
      void supabase.removeChannel(channel);
    };
  }, [conversationId, isDirectMode, loadDrawings, loadMessages, reconcileMatch, userId]);

  // Load & subscribe to friendship state (random mode only)
  useEffect(() => {
    if (isDirectMode || !userId || !resolvedPartnerId) return;

    const loadFriendship = () => {
      void getFriendshipBetween(userId, resolvedPartnerId)
        .then((row) => setFriendship(row))
        .catch(() => undefined);
    };

    const task = setTimeout(loadFriendship, 0);
    const unsubscribe = subscribeToFriendship(
      userId,
      resolvedPartnerId,
      (next) => setFriendship(next),
      (status) => {
        if (status === 'SUBSCRIBED') loadFriendship();
      },
    );

    return () => {
      clearTimeout(task);
      unsubscribe();
    };
  }, [isDirectMode, resolvedPartnerId, userId]);

  // Merge messages and friendship card chronologically so the card scrolls up naturally as new messages arrive
  const timeline = useMemo<TimelineItem[]>(() => {
    const items: TimelineItem[] = messages.map((message) => ({
      kind: 'message',
      sortKey: message.createdAt,
      message,
    }));
    if (!isDirectMode && friendship) {
      items.push({
        kind: 'friendship',
        sortKey: friendship.status === 'pending' ? friendship.createdAt : friendship.updatedAt,
      friendship,
      });
    }
    return items.sort((a, b) => a.sortKey.localeCompare(b.sortKey));
  }, [friendship, isDirectMode, messages]);

  useEffect(() => {
    if (timeline.length > 0 || isPartnerTyping) {
      scrollViewRef.current?.scrollToEnd({ animated: true });
    }
  }, [isPartnerTyping, timeline.length]);

  const broadcastTyping = useCallback(
    (isTyping: boolean) => {
      const ch = conversationChannelRef.current;
      if (!ch || !userId) return;
      void ch
        .send({
          type: 'broadcast',
          event: 'typing',
          payload: { user_id: userId, is_typing: isTyping },
        })
        .catch(() => undefined);
    },
    [userId],
  );

  const stopSelfTyping = useCallback(() => {
    if (selfTypingTimeoutRef.current) {
      clearTimeout(selfTypingTimeoutRef.current);
      selfTypingTimeoutRef.current = null;
    }
    if (isSelfTypingRef.current) {
      isSelfTypingRef.current = false;
      broadcastTyping(false);
    }
  }, [broadcastTyping]);

  const handleDraftChange = useCallback(
    (nextText: string) => {
      setDraft(nextText);
      if (isEnded) {
        stopSelfTyping();
        return;
      }
      if (nextText.trim().length > 0) {
        const now = Date.now();
        if (!isSelfTypingRef.current || now - lastTypingSentAtRef.current >= 1200) {
          isSelfTypingRef.current = true;
          lastTypingSentAtRef.current = now;
          broadcastTyping(true);
        }
        if (selfTypingTimeoutRef.current) clearTimeout(selfTypingTimeoutRef.current);
        selfTypingTimeoutRef.current = setTimeout(() => {
          isSelfTypingRef.current = false;
          broadcastTyping(false);
        }, 2400);
      } else {
        stopSelfTyping();
      }
    },
    [broadcastTyping, isEnded, stopSelfTyping],
  );

  const sendMessage = async () => {
    const text = draft.trim();
    if (!text || !conversationId || !userId || isSending || isMediaBusy || isEnded) return;

    stopSelfTyping();
    setIsSending(true);
    setSendError(null);
    setDraft('');
    try {
      const inserted = await sendTextMessage(conversationId, userId, text);
      setMessages((current) => mergeMessage(current, inserted));
    } catch {
      setDraft(text);
      setSendError('Mesaj gönderilemedi. Bağlantını kontrol edip tekrar dene.');
    } finally {
      setIsSending(false);
    }
  };

  // Photo picker (Gallery or Camera)
  const handlePickMedia = async (source: 'camera' | 'gallery') => {
    setShowMediaSheet(false);
    if (!conversationId || !userId || isEnded || isMediaBusy) return;

    setSendError(null);
    try {
      if (Platform.OS !== 'web') {
        if (source === 'camera') {
          const perm = await ImagePicker.requestCameraPermissionsAsync();
          if (!perm.granted) {
            setSendError('Fotoğraf çekebilmek için kamera iznine izin vermen gerekiyor.');
            return;
          }
        } else {
          const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
          if (!perm.granted) {
            setSendError('Görsel seçebilmek için fotoğraf galerisi iznine izin vermen gerekiyor.');
            return;
          }
        }
      }

      const pickerOptions: ImagePicker.ImagePickerOptions = {
        mediaTypes: ['images'],
        quality: 0.82,
      };

      const result =
        source === 'camera'
          ? await ImagePicker.launchCameraAsync(pickerOptions)
          : await ImagePicker.launchImageLibraryAsync(pickerOptions);

      if (result.canceled || !result.assets?.[0]) {
        return;
      }

      const asset = result.assets[0];
      setUploadingKind('image');
      const inserted = await uploadAndSendImageMessage({
        conversationId,
        senderId: userId,
        uri: asset.uri,
        mimeType: asset.mimeType,
        base64: asset.base64,
      });
      setMessages((current) => mergeMessage(current, inserted));
    } catch (error) {
      reportClientError({
        category: 'media',
        operation: source === 'camera' ? 'pickCameraImage' : 'pickGalleryImage',
        error,
        metadata: { conversationId },
      });
      setSendError('Fotoğraf gönderilemedi. Lütfen tekrar dene.');
    } finally {
      setUploadingKind(null);
    }
  };

  // Voice recording start / cancel / finish & send
  const startVoiceRecording = async () => {
    if (!conversationId || !userId || isEnded || isMediaBusy || isRecordingVoice) return;

    Keyboard.dismiss();
    setSendError(null);
    try {
      const perm = await requestRecordingPermissionsAsync();
      if (!perm.granted) {
        setSendError('Sesli mesaj gönderebilmek için mikrofon erişimine izin vermen gerekiyor.');
        return;
      }

      await setAudioModeAsync({
        allowsRecording: true,
        playsInSilentMode: true,
      });

      await audioRecorder.prepareToRecordAsync();
      audioRecorder.record();

      recordingStartedAtRef.current = Date.now();
      setRecordingSeconds(0);
      setIsRecordingVoice(true);
    } catch (error) {
      reportClientError({
        category: 'media',
        operation: 'startVoiceRecording',
        error,
        metadata: { conversationId },
      });
      setIsRecordingVoice(false);
      recordingStartedAtRef.current = null;
      setSendError('Ses kaydı başlatılamadı. Mikrofon bağlantısını kontrol et.');
    }
  };

  const cancelVoiceRecording = useCallback(async () => {
    if (isStoppingVoiceRef.current) return;
    isStoppingVoiceRef.current = true;
    recordingStartedAtRef.current = null;
    setIsRecordingVoice(false);
    setRecordingSeconds(0);
    try {
      if (audioRecorder.isRecording) {
        await audioRecorder.stop();
      }
      await setAudioModeAsync({
        allowsRecording: false,
        playsInSilentMode: true,
      });
    } catch {
      // Ignore cleanup errors when discarding recording
    } finally {
      isStoppingVoiceRef.current = false;
    }
  }, [audioRecorder]);

  const finishAndSendVoiceRecording = useCallback(async () => {
    if (!conversationId || !userId || isStoppingVoiceRef.current) return;
    isStoppingVoiceRef.current = true;

    const startedMs = recordingStartedAtRef.current ?? Date.now();
    const durationSec = Math.max(1, Math.round((Date.now() - startedMs) / 1000));
    recordingStartedAtRef.current = null;
    setIsRecordingVoice(false);
    setRecordingSeconds(0);
    setSendError(null);

    try {
      await audioRecorder.stop();
      await setAudioModeAsync({
        allowsRecording: false,
        playsInSilentMode: true,
      }).catch(() => undefined);

      const recordedUri = audioRecorder.uri ?? audioRecorder.getStatus().url;
      if (!recordedUri) {
        throw new Error('VOICE_RECORDING_URI_MISSING');
      }

      setUploadingKind('voice');
      const inserted = await uploadAndSendVoiceMessage({
        conversationId,
        senderId: userId,
        uri: recordedUri,
        durationSeconds: durationSec,
      });
      setMessages((current) => mergeMessage(current, inserted));
    } catch (error) {
      reportClientError({
        category: 'media',
        operation: 'finishAndSendVoiceRecording',
        error,
        metadata: { conversationId, durationSec },
      });
      setSendError('Sesli mesaj gönderilemedi. Tekrar dene.');
    } finally {
      setUploadingKind(null);
      isStoppingVoiceRef.current = false;
    }
  }, [audioRecorder, conversationId, userId]);

  // Wall-clock voice recording timer + auto-finish at 2:00 max
  useEffect(() => {
    if (!isRecordingVoice) return;

    const tick = () => {
      if (recordingStartedAtRef.current === null) return;
      const secs = Math.max(0, Math.floor((Date.now() - recordingStartedAtRef.current) / 1000));
      setRecordingSeconds(secs);
      if (secs >= MAX_VOICE_SECONDS) {
        void finishAndSendVoiceRecording();
      }
    };

    tick();
    const timer = setInterval(tick, 250);
    return () => clearInterval(timer);
  }, [finishAndSendVoiceRecording, isRecordingVoice]);

  // Cancel active recording automatically if match ends while recording
  useEffect(() => {
    if (isEnded && isRecordingVoice) {
      void cancelVoiceRecording();
    }
  }, [cancelVoiceRecording, isEnded, isRecordingVoice]);

  const handleInputKeyPress: NonNullable<TextInputProps['onKeyPress']> = (event) => {
    if (Platform.OS !== 'web') return;
    const webNative = event.nativeEvent as { key?: string; shiftKey?: boolean };
    if (webNative.key === 'Enter' && !webNative.shiftKey) {
      event.preventDefault();
      void sendMessage();
    }
  };

  const handleRequestFriend = async () => {
    if (!userId || !resolvedPartnerId || isFriendBusy || friendship) return;
    setIsFriendBusy(true);
    try {
      const created = await sendFriendRequest(userId, resolvedPartnerId);
      setFriendship(created);
    } catch {
      setSendError('Arkadaşlık isteği gönderilemedi.');
    } finally {
      setIsFriendBusy(false);
    }
  };

  const handleRespondFriend = async (decision: 'accepted' | 'rejected') => {
    if (!friendship || isFriendBusy) return;
    setIsFriendBusy(true);
    try {
      const updated = await respondToFriendRequest(friendship.id, decision);
      setFriendship(updated);
    } catch {
      setSendError('İstek yanıtlanamadı. Tekrar dene.');
    } finally {
      setIsFriendBusy(false);
    }
  };

  const exitConversation = async () => {
    setShowExitConfirm(false);
    if (isRecordingVoice) {
      await cancelVoiceRecording();
    }
    if (isDirectMode) {
      router.replace('/friends');
      return;
    }

    if (!conversationId || isMatchEnded) {
      router.replace('/discover');
      return;
    }

    setIsLeaving(true);
    setLeaveError(false);
    try {
      await leaveRandomMatch(conversationId);
      router.replace('/discover');
    } catch {
      setLeaveError(true);
      setIsLeaving(false);
    }
  };

  const requestExitConversation = useCallback(() => {
    if (isDirectMode || isEnded) {
      if (isDirectMode) router.replace('/friends');
      else router.replace('/discover');
      return;
    }
    Keyboard.dismiss();
    setShowExitConfirm(true);
  }, [isDirectMode, isEnded]);

  const openReportMenu = () => {
    Keyboard.dismiss();
    setReportSuccess(false);
    setReportError(null);
    setShowReportModal(true);
  };

  const handleSubmitChatReport = async () => {
    if (!resolvedPartnerId || !selectedReportReason || isSubmittingReport) return;
    setIsSubmittingReport(true);
    setReportError(null);
    try {
      await submitUserReport({
        reportedUserId: resolvedPartnerId,
        conversationId,
        reason: selectedReportReason,
        description: reportDescription,
      });
      setReportSuccess(true);
      setReportDescription('');
      if (settings.safetyNotifications) {
        presentSocialNotificationImmediate({
          title: 'some1 · Güvenlik',
          body: 'Bildirimin moderatör incelemesine alındı.',
          data: { type: 'safety' },
        });
      }
    } catch {
      setReportError('Bildirim gönderilemedi. Tekrar dene.');
    } finally {
      setIsSubmittingReport(false);
    }
  };

  const requestBlockFromReport = () => {
    setShowReportModal(false);
    setShowBlockConfirm(true);
  };

  const handleConfirmBlock = async () => {
    if (!resolvedPartnerId || isBlocking) return;
    setIsBlocking(true);
    setSendError(null);
    try {
      await blockUser(resolvedPartnerId, conversationId);
      void refreshBlockedCount();
      setShowBlockConfirm(false);
      router.replace(isDirectMode ? '/friends' : '/discover');
    } catch {
      setShowBlockConfirm(false);
      setSendError('Kişi engellenemedi. Lütfen tekrar dene.');
    } finally {
      setIsBlocking(false);
    }
  };

  // Intercept Android hardware back button during active random chat so users don't leave accidentally
  useEffect(() => {
    if (Platform.OS !== 'android' || isDirectMode || isEnded) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setShowExitConfirm(true);
      return true;
    });
    return () => sub.remove();
  }, [isDirectMode, isEnded]);

  const partnerDisplayName = partner ?? 'Bir yabancı';
  const partnerInitial = partnerDisplayName.charAt(0).toLocaleUpperCase('tr-TR') || 'A';
  const canRequestFriend = !isDirectMode && Boolean(resolvedPartnerId) && !friendship && !isEnded;

  return (
    <KeyboardAvoidingView
      style={styles.screen}
      behavior={Platform.OS === 'web' ? undefined : 'padding'}
    >
      <StatusBar style="dark" />
      <SafeAreaView edges={['top', 'left', 'right']} style={styles.safeArea}>
        <View style={styles.header}>
          <View style={styles.partnerBlock}>
            <View style={styles.avatar}>
              <Text style={styles.avatarText}>{partnerInitial}</Text>
            </View>
            <View style={styles.partnerMeta}>
              <Text numberOfLines={1} ellipsizeMode="tail" style={styles.partnerName}>
                {partnerDisplayName}
              </Text>
              <View style={styles.onlineRow}>
                <View style={[styles.onlineDot, presenceVisual.dotStyle]} />
                <Text numberOfLines={1} style={[styles.onlineText, presenceVisual.textStyle]}>
                  {presenceVisual.label}
                </Text>
              </View>
            </View>
          </View>
          <View style={styles.headerActions}>
            {!isDirectMode && resolvedPartnerId && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  friendship?.status === 'accepted'
                    ? 'Arkadaşsınız'
                    : friendship?.status === 'pending'
                      ? 'Arkadaşlık isteği bekliyor'
                      : 'Arkadaş ekle'
                }
                disabled={!canRequestFriend || isFriendBusy}
                onPress={() => void handleRequestFriend()}
                hitSlop={8}
                style={({ pressed }) => [
                  styles.friendButton,
                  friendship?.status === 'accepted' && styles.friendButtonAccepted,
                  (!canRequestFriend || isFriendBusy) && styles.friendButtonMuted,
                  pressed && styles.pressed,
                ]}
              >
                <Text
                  style={[
                    styles.friendButtonText,
                    friendship?.status === 'accepted' && styles.friendButtonAcceptedText,
                  ]}
                >
                  {friendship?.status === 'accepted'
                    ? '✓'
                    : friendship?.status === 'pending'
                      ? '…'
                      : '＋'}
                </Text>
              </Pressable>
            )}
            {resolvedPartnerId && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Bildir veya engelle"
                onPress={openReportMenu}
                hitSlop={8}
                style={({ pressed }) => [styles.reportHeaderBtn, pressed && styles.pressed]}
              >
                <Text style={styles.reportHeaderText}>Bildir</Text>
              </Pressable>
            )}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                isDirectMode ? 'Arkadaşlara dön' : isEnded ? 'Keşfete dön' : 'Sohbetten çık'
              }
              disabled={isLeaving}
              onPress={requestExitConversation}
              hitSlop={10}
              style={[styles.exitButton, isLeaving && styles.exitButtonDisabled]}
            >
              <Text style={styles.exitText}>
                {isLeaving ? '...' : isDirectMode || isEnded ? 'Dön' : 'Çık'}
              </Text>
            </Pressable>
          </View>
        </View>
        <View style={styles.anonymousNote}>
          <Text style={styles.noteIcon}>✦</Text>
          <Text style={styles.noteText}>
            {isDirectMode
              ? 'Arkadaş sohbeti · önceki mesajlarınız saklanır.'
              : 'Bu sohbet iki taraf için de anonimdir.'}
          </Text>
        </View>
        {(leaveError || endedMessage) && (
          <Pressable
            accessibilityRole="button"
            onPress={() => router.replace('/discover')}
            style={styles.leaveError}
          >
            <Text style={styles.leaveErrorText}>
              {endedMessage
                ? `${endedMessage} · Keşfete dön`
                : 'Sohbet sonlandırılamadı · Tekrar dene'}
            </Text>
          </Pressable>
        )}
        {sendError && !endedMessage && (
          <Pressable
            accessibilityRole="button"
            onPress={() => setSendError(null)}
            style={styles.leaveError}
          >
            <Text style={styles.leaveErrorText}>{sendError}</Text>
          </Pressable>
        )}
        <View style={styles.chatArea}>
          <ScrollView
            ref={scrollViewRef}
            contentContainerStyle={styles.messages}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            onContentSizeChange={() => scrollViewRef.current?.scrollToEnd({ animated: false })}
          >
            {timeline.length === 0 && !isLoadingMessages && (
              <View style={styles.emptyState}>
                <Text style={styles.emptyTitle}>Sohbet kapısı açıldı.</Text>
                <Text style={styles.emptySubtitle}>
                  İlk mesajı, fotoğrafı veya sesli mesajı göndererek sohbeti başlatabilirsin.
                </Text>
              </View>
            )}
            {timeline.map((item) => {
              if (item.kind === 'message') {
                const { message } = item;
                const fromMe = message.senderId === userId;
                const timeLabel = formatMessageTime(message.createdAt);

                if (message.messageType === 'image') {
                  const drawingId = extractDrawingId(message.mediaPath);
                  const drawing = drawingId ? drawingsById[drawingId] : null;

                  if (drawing) {
                    return (
                      <View
                        key={message.id}
                        style={[styles.messageRow, fromMe && styles.ownMessageRow]}
                      >
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel="Çizimi büyük görüntüle"
                          onPress={() => setExpandedDrawing({ drawing, fromMe })}
                          style={({ pressed }) => [
                            styles.drawingBubble,
                            fromMe ? styles.ownBubble : styles.partnerBubble,
                            pressed && styles.pressed,
                          ]}
                        >
                          <Text
                            numberOfLines={2}
                            style={[
                              styles.drawingPromptCaption,
                              fromMe && styles.ownDrawingCaption,
                            ]}
                          >
                            {drawing.prompt}
                          </Text>
                          <View style={styles.drawingThumbWrap}>
                            <DrawingPreview data={drawing.drawingData} />
                          </View>
                          <View style={styles.drawingFooterRow}>
                            <Text style={[styles.drawingTapHint, fromMe && styles.ownMessageTime]}>
                              Büyütmek için dokun
                            </Text>
                            <Text style={[styles.messageTime, fromMe && styles.ownMessageTime]}>
                              {timeLabel}
                            </Text>
                          </View>
                        </Pressable>
                      </View>
                    );
                  }

                  const storageImagePath = extractStoragePath(message.mediaPath);
                  if (storageImagePath) {
                    return (
                      <View
                        key={message.id}
                        style={[styles.messageRow, fromMe && styles.ownMessageRow]}
                      >
                        <ChatImageBubble
                          storagePath={storageImagePath}
                          fromMe={fromMe}
                          timeLabel={timeLabel}
                          onExpand={(url) => setExpandedPhotoUrl(url)}
                        />
                      </View>
                    );
                  }
                }

                if (message.messageType === 'voice') {
                  const storageVoicePath = extractStoragePath(message.mediaPath);
                  if (storageVoicePath) {
                    return (
                      <View
                        key={message.id}
                        style={[styles.messageRow, fromMe && styles.ownMessageRow]}
                      >
                        <VoiceMessageBubble
                          storagePath={storageVoicePath}
                          durationFallback={message.content}
                          fromMe={fromMe}
                          timeLabel={timeLabel}
                        />
                      </View>
                    );
                  }
                }

                return (
                  <View key={message.id} style={[styles.messageRow, fromMe && styles.ownMessageRow]}>
                    <View style={[styles.bubble, fromMe ? styles.ownBubble : styles.partnerBubble]}>
                      <Text style={[styles.messageText, fromMe && styles.ownMessageText]}>
                        {message.content}
                      </Text>
                      <Text style={[styles.messageTime, fromMe && styles.ownMessageTime]}>
                        {timeLabel}
                      </Text>
                    </View>
                  </View>
                );
              }

              const f = item.friendship;
              return (
                <View key={`friendship-${f.id}`} style={styles.friendCardWrap}>
                  <View style={styles.friendCard}>
                    <Text style={styles.friendCardEyebrow}>ARKADAŞLIK İSTEĞİ</Text>
                    {f.status === 'pending' && f.requesterId === userId && (
                      <Text style={styles.friendCardBody}>
                        {partnerDisplayName} için arkadaşlık isteği gönderdin. Onay bekleniyor.
                      </Text>
                    )}
                    {f.status === 'pending' && f.addresseeId === userId && (
                      <>
                        <Text style={styles.friendCardBody}>
                          {partnerDisplayName} seni arkadaş olarak eklemek istiyor.
                        </Text>
                        <View style={styles.friendCardActions}>
                          <Pressable
                            accessibilityRole="button"
                            disabled={isFriendBusy}
                            onPress={() => void handleRespondFriend('accepted')}
                            style={({ pressed }) => [styles.friendAcceptBtn, pressed && styles.pressed]}
                          >
                            <Text style={styles.friendAcceptText}>Kabul et</Text>
                          </Pressable>
                          <Pressable
                            accessibilityRole="button"
                            disabled={isFriendBusy}
                            onPress={() => void handleRespondFriend('rejected')}
                            style={({ pressed }) => [styles.friendRejectBtn, pressed && styles.pressed]}
                          >
                            <Text style={styles.friendRejectText}>Reddet</Text>
                          </Pressable>
                        </View>
                      </>
                    )}
                    {f.status === 'accepted' && (
                      <Text style={styles.friendCardBody}>
                        ✦ Artık arkadaşsınız. Ana menüdeki Arkadaşlar bölümünden görebilirsin.
                      </Text>
                    )}
                    {f.status === 'rejected' && (
                      <Text style={styles.friendCardBody}>Arkadaşlık isteği kabul edilmedi.</Text>
                    )}
                  </View>
                </View>
              );
            })}

            {isPartnerTyping && !isEnded && (
              <View style={styles.messageRow}>
                <View style={[styles.bubble, styles.partnerBubble, styles.typingBubble]}>
                  <View style={styles.typingDot} />
                  <Text style={styles.typingBubbleText}>{partnerDisplayName} yazıyor...</Text>
                </View>
              </View>
            )}

            {uploadingKind && (
              <View style={styles.recordingHint}>
                <View style={styles.recordingDot} />
                <Text style={styles.recordingText}>
                  {uploadingKind === 'image'
                    ? 'Fotoğraf gönderiliyor…'
                    : 'Sesli mesaj gönderiliyor…'}
                </Text>
              </View>
            )}
          </ScrollView>

          <View
            style={[
              styles.composer,
              { paddingBottom: isKeyboardOpen ? 10 : Math.max(insets.bottom, 10) },
            ]}
          >
            {isRecordingVoice ? (
              <View style={styles.voiceComposerRow}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Ses kaydını iptal et"
                  onPress={() => void cancelVoiceRecording()}
                  style={({ pressed }) => [styles.voiceCancelBtn, pressed && styles.pressed]}
                >
                  <Text style={styles.voiceCancelText}>İptal</Text>
                </Pressable>

                <View style={styles.voiceStatusPill}>
                  <View style={styles.voiceLiveDot} />
                  <Text style={styles.voiceTimerText}>
                    Ses kaydediliyor · {formatAudioDuration(recordingSeconds)}
                  </Text>
                </View>

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Sesli mesajı gönder"
                  onPress={() => void finishAndSendVoiceRecording()}
                  style={({ pressed }) => [styles.voiceSendBtn, pressed && styles.pressed]}
                >
                  <Text style={styles.sendIcon}>↑</Text>
                </Pressable>
              </View>
            ) : (
              <>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Fotoğraf gönder"
                  disabled={isEnded || isMediaBusy}
                  onPress={() => {
                    Keyboard.dismiss();
                    setShowMediaSheet(true);
                  }}
                  style={({ pressed }) => [
                    styles.roundControl,
                    (isEnded || isMediaBusy) && styles.exitButtonDisabled,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={styles.controlIcon}>＋</Text>
                </Pressable>
                <View style={[styles.inputWrap, isEnded && styles.inputWrapDisabled]}>
                  <TextInput
                    accessibilityLabel="Mesajın"
                    editable={!isEnded}
                    value={draft}
                    onChangeText={handleDraftChange}
                    onBlur={stopSelfTyping}
                    onKeyPress={handleInputKeyPress}
                    placeholder={isEnded ? 'Bu sohbet sona erdi' : 'Bir şey söyle...'}
                    placeholderTextColor={AnonColors.taupe}
                    style={styles.input}
                    multiline
                    maxLength={500}
                  />
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Mesajı gönder"
                    disabled={isEnded || isSending || isMediaBusy || !draft.trim()}
                    onPress={() => void sendMessage()}
                    style={({ pressed }) => [
                      styles.sendButton,
                      (!draft.trim() || isEnded || isSending || isMediaBusy) && styles.sendButtonMuted,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text style={styles.sendIcon}>↑</Text>
                  </Pressable>
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Sesli mesaj kaydet"
                  disabled={isEnded || isMediaBusy}
                  onPress={() => void startVoiceRecording()}
                  style={({ pressed }) => [
                    styles.roundControl,
                    (isEnded || isMediaBusy) && styles.exitButtonDisabled,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={styles.controlIcon}>◉</Text>
                </Pressable>
              </>
            )}
          </View>
        </View>
      </SafeAreaView>

      {/* Camera / Gallery Media Picker Modal */}
      <Modal
        visible={showMediaSheet}
        transparent
        animationType="fade"
        onRequestClose={() => setShowMediaSheet(false)}
      >
        <View style={styles.modalBackdrop}>
          <Pressable
            accessibilityLabel="Kapat"
            onPress={() => setShowMediaSheet(false)}
            style={styles.modalDismissLayer}
          />
          <View style={styles.mediaSheetCard}>
            <Text style={styles.confirmEyebrow}>MEDYA GÖNDER</Text>
            <Text style={styles.confirmTitle}>Fotoğraf paylaş</Text>
            <Text style={styles.confirmBody}>
              Kamerayla yeni bir fotoğraf çekebilir veya galerinden bir görsel seçip gönderebilirsin.
            </Text>

            <View style={styles.mediaSheetOptions}>
              <Pressable
                accessibilityRole="button"
                onPress={() => void handlePickMedia('camera')}
                style={({ pressed }) => [styles.mediaOptionBtn, pressed && styles.pressed]}
              >
                <View style={styles.mediaOptionBadge}>
                  <Text style={styles.mediaOptionGlyph}>◎</Text>
                </View>
                <View style={styles.mediaOptionCopy}>
                  <Text style={styles.mediaOptionTitle}>Kamerayla fotoğraf çek</Text>
                  <Text style={styles.mediaOptionSubtitle}>Anlık fotoğraf çek ve gönder</Text>
                </View>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                onPress={() => void handlePickMedia('gallery')}
                style={({ pressed }) => [styles.mediaOptionBtn, pressed && styles.pressed]}
              >
                <View style={styles.mediaOptionBadge}>
                  <Text style={styles.mediaOptionGlyph}>▧</Text>
                </View>
                <View style={styles.mediaOptionCopy}>
                  <Text style={styles.mediaOptionTitle}>Galeriden görsel seç</Text>
                  <Text style={styles.mediaOptionSubtitle}>Fotoğraf arşivinden bir görsel paylaş</Text>
                </View>
              </Pressable>
            </View>

            <Pressable
              accessibilityRole="button"
              onPress={() => setShowMediaSheet(false)}
              style={({ pressed }) => [styles.mediaSheetCancelBtn, pressed && styles.pressed]}
            >
              <Text style={styles.confirmCancelText}>Vazgeç</Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      {/* Full-screen Photo Lightbox Modal */}
      <Modal
        visible={Boolean(expandedPhotoUrl)}
        transparent
        animationType="fade"
        onRequestClose={() => setExpandedPhotoUrl(null)}
      >
        <View style={styles.modalBackdrop}>
          <Pressable
            accessibilityLabel="Fotoğrafı kapat"
            onPress={() => setExpandedPhotoUrl(null)}
            style={styles.modalDismissLayer}
          />
          {expandedPhotoUrl && (
            <View style={styles.photoModalCard}>
              <View style={styles.modalHeader}>
                <Text style={styles.modalAuthor}>FOTOĞRAF ÖNİZLEME</Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Kapat"
                  onPress={() => setExpandedPhotoUrl(null)}
                  style={styles.modalCloseBtn}
                >
                  <Text style={styles.modalCloseText}>✕</Text>
                </Pressable>
              </View>
              <View style={styles.photoModalFrame}>
                <Image
                  source={{ uri: expandedPhotoUrl }}
                  style={styles.photoModalImage}
                  contentFit="contain"
                />
              </View>
            </View>
          )}
        </View>
      </Modal>

      {/* Report & Block Modal */}
      <Modal
        visible={showReportModal}
        transparent
        animationType="fade"
        onRequestClose={() => setShowReportModal(false)}
      >
        <KeyboardAvoidingView
          style={styles.modalBackdrop}
          behavior={Platform.OS === 'web' ? undefined : 'padding'}
        >
          <Pressable
            accessibilityLabel="Kapat"
            onPress={() => setShowReportModal(false)}
            style={styles.modalDismissLayer}
          />
          <View style={styles.reportModalCard}>
            <View style={styles.modalHeader}>
              <View style={styles.modalHeaderCopy}>
                <Text style={styles.confirmEyebrow}>GÜVENLİK & MODERASYON</Text>
                <Text style={styles.confirmTitle}>Moderatörlere bildir</Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Kapat"
                onPress={() => setShowReportModal(false)}
                style={styles.modalCloseBtn}
              >
                <Text style={styles.modalCloseText}>✕</Text>
              </Pressable>
            </View>

            <ScrollView
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={styles.reportModalBody}
            >
              <Text style={styles.confirmBody}>
                {partnerDisplayName} ile ilgili bildirme sebebini seçebilir ve detay yazabilirsin.
              </Text>

              <Text style={styles.reportFieldLabel}>SEBEP SEÇ</Text>
              <View style={styles.reportChipWrap}>
                {REPORT_REASONS.map((reason) => {
                  const active = selectedReportReason === reason;
                  return (
                    <Pressable
                      key={reason}
                      accessibilityRole="button"
                      onPress={() => {
                        setSelectedReportReason(reason);
                        setReportSuccess(false);
                      }}
                      style={[styles.reportChip, active && styles.reportChipActive]}
                    >
                      <Text style={[styles.reportChipText, active && styles.reportChipTextActive]}>
                        {reason}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <Text style={styles.reportFieldLabel}>DETAY YAZ (İSTEĞE BAĞLI)</Text>
              <TextInput
                value={reportDescription}
                onChangeText={(val) => {
                  setReportDescription(val);
                  if (reportSuccess) setReportSuccess(false);
                }}
                placeholder="Ne yaşandığını moderatörlere kısaca anlat..."
                placeholderTextColor={AnonColors.taupe}
                multiline
                maxLength={500}
                style={styles.reportInput}
              />

              {reportError && <Text style={styles.reportErrorText}>{reportError}</Text>}
              {reportSuccess && (
                <Text style={styles.reportSuccessText}>
                  ✦ Bildirimin moderatörlere iletildi. İstersen bu kişiyi aşağıdan engelleyebilirsin.
                </Text>
              )}

              <Pressable
                accessibilityRole="button"
                disabled={isSubmittingReport || !selectedReportReason}
                onPress={() => void handleSubmitChatReport()}
                style={({ pressed }) => [
                  styles.confirmLeaveBtn,
                  styles.reportSubmitBtn,
                  isSubmittingReport && styles.exitButtonDisabled,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={styles.confirmLeaveText}>
                  {isSubmittingReport ? 'Gönderiliyor…' : 'Moderatörlere bildir'}
                </Text>
              </Pressable>

              <View style={styles.reportDivider} />

              <Pressable
                accessibilityRole="button"
                onPress={requestBlockFromReport}
                style={({ pressed }) => [styles.blockActionBtn, pressed && styles.pressed]}
              >
                <Text style={styles.blockActionText}>Bu kişiyi engelle</Text>
              </Pressable>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Block confirmation modal */}
      <Modal
        visible={showBlockConfirm}
        transparent
        animationType="fade"
        onRequestClose={() => setShowBlockConfirm(false)}
      >
        <View style={styles.modalBackdrop}>
          <Pressable
            accessibilityLabel="Vazgeç"
            onPress={() => setShowBlockConfirm(false)}
            style={styles.modalDismissLayer}
          />
          <View style={styles.confirmCard}>
            <Text style={styles.confirmEyebrow}>KİŞİYİ ENGELLE</Text>
            <Text style={styles.confirmTitle}>
              {partnerDisplayName} kişisini engellemek istediğine emin misin?
            </Text>
            <Text style={styles.confirmBody}>
              Engellediğinde bu kişiyle bir daha eşleşmezsin, mesajlaşamazsın ve bu sohbet sonlandırılır.
            </Text>
            <View style={styles.confirmActions}>
              <Pressable
                accessibilityRole="button"
                disabled={isBlocking}
                onPress={() => setShowBlockConfirm(false)}
                style={({ pressed }) => [styles.confirmCancelBtn, pressed && styles.pressed]}
              >
                <Text style={styles.confirmCancelText}>Vazgeç</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={isBlocking}
                onPress={() => void handleConfirmBlock()}
                style={({ pressed }) => [styles.confirmLeaveBtn, pressed && styles.pressed]}
              >
                <Text style={styles.confirmLeaveText}>{isBlocking ? '...' : 'Evet, engelle'}</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {/* Exit confirmation modal */}
      <Modal
        visible={showExitConfirm}
        transparent
        animationType="fade"
        onRequestClose={() => setShowExitConfirm(false)}
      >
        <View style={styles.modalBackdrop}>
          <Pressable
            accessibilityLabel="Vazgeç"
            onPress={() => setShowExitConfirm(false)}
            style={styles.modalDismissLayer}
          />
          <View style={styles.confirmCard}>
            <Text style={styles.confirmEyebrow}>SOHBETİ SONLANDIR</Text>
            <Text style={styles.confirmTitle}>Sohbetten ayrılmak istiyor musun?</Text>
            <Text style={styles.confirmBody}>
              Ayrıldığında bu anonim karşılaşma iki taraf için de kalıcı olarak kapanır.
            </Text>
            <View style={styles.confirmActions}>
              <Pressable
                accessibilityRole="button"
                disabled={isLeaving}
                onPress={() => setShowExitConfirm(false)}
                style={({ pressed }) => [styles.confirmCancelBtn, pressed && styles.pressed]}
              >
                <Text style={styles.confirmCancelText}>Vazgeç</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={isLeaving}
                onPress={() => void exitConversation()}
                style={({ pressed }) => [styles.confirmLeaveBtn, pressed && styles.pressed]}
              >
                <Text style={styles.confirmLeaveText}>{isLeaving ? '...' : 'Evet, ayrıl'}</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {/* Full-screen drawing lightbox modal */}
      <Modal
        visible={Boolean(expandedDrawing)}
        transparent
        animationType="fade"
        onRequestClose={() => setExpandedDrawing(null)}
      >
        <View style={styles.modalBackdrop}>
          <Pressable
            accessibilityLabel="Çizim önizlemesini kapat"
            onPress={() => setExpandedDrawing(null)}
            style={styles.modalDismissLayer}
          />
          {expandedDrawing && (
            <View style={styles.modalCard}>
              <View style={styles.modalHeader}>
                <View style={styles.modalHeaderCopy}>
                  <Text style={styles.modalAuthor}>
                    {expandedDrawing.fromMe
                      ? 'SENİN ÇİZİMİN'
                      : `${partnerDisplayName.toLocaleUpperCase('tr-TR')} ÇİZİMİ`}
                  </Text>
                  <Text style={styles.modalPrompt}>{expandedDrawing.drawing.prompt}</Text>
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Kapat"
                  onPress={() => setExpandedDrawing(null)}
                  style={styles.modalCloseBtn}
                >
                  <Text style={styles.modalCloseText}>✕</Text>
                </Pressable>
              </View>
              <View style={styles.modalCanvasWrap}>
                <DrawingPreview data={expandedDrawing.drawing.drawingData} />
              </View>
            </View>
          )}
        </View>
      </Modal>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: AnonColors.ivory },
  safeArea: { flex: 1, paddingHorizontal: AnonSpacing.md, paddingTop: AnonSpacing.sm },
  header: {
    height: 62,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomWidth: 1,
    borderColor: AnonColors.line,
    paddingHorizontal: AnonSpacing.xs,
    gap: 8,
  },
  partnerBlock: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 11 },
  partnerMeta: { flex: 1, minWidth: 0 },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  avatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: AnonColors.stoneSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { color: AnonColors.ink, fontFamily: AnonFont.display, fontSize: 20 },
  partnerName: { color: AnonColors.ink, fontFamily: AnonFont.display, fontSize: 19, lineHeight: 21 },
  onlineRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 2 },
  onlineDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: AnonColors.success },
  awayDot: { backgroundColor: AnonColors.away },
  offlineDot: { backgroundColor: AnonColors.taupe },
  onlineText: { color: AnonColors.success, fontFamily: AnonFont.sans, fontSize: 11, fontWeight: '700' },
  typingHeaderText: { color: AnonColors.ink, fontFamily: AnonFont.sans, fontSize: 11, fontWeight: '800' },
  awayText: { color: AnonColors.away },
  offlineText: { color: AnonColors.taupe },
  friendButton: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 1,
    borderColor: AnonColors.taupeLight,
    backgroundColor: AnonColors.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  friendButtonAccepted: { backgroundColor: '#E8EFE9', borderColor: '#C5D8C9' },
  friendButtonMuted: { opacity: 0.65 },
  friendButtonText: {
    color: AnonColors.ink,
    fontFamily: AnonFont.sans,
    fontSize: 16,
    fontWeight: '800',
    lineHeight: 18,
  },
  friendButtonAcceptedText: { color: AnonColors.success, fontSize: 14 },
  reportHeaderBtn: {
    minHeight: 34,
    paddingHorizontal: 11,
    borderRadius: AnonRadius.pill,
    borderWidth: 1,
    borderColor: AnonColors.taupeLight,
    backgroundColor: AnonColors.ivoryDeep,
    justifyContent: 'center',
  },
  reportHeaderText: { color: AnonColors.ink, fontFamily: AnonFont.sans, fontSize: 11, fontWeight: '800' },
  exitButton: {
    minHeight: 34,
    paddingHorizontal: 13,
    borderRadius: AnonRadius.pill,
    borderWidth: 1,
    borderColor: AnonColors.taupeLight,
    backgroundColor: AnonColors.white,
    justifyContent: 'center',
  },
  exitText: { color: AnonColors.ink, fontFamily: AnonFont.sans, fontSize: 12, fontWeight: '800' },
  exitButtonDisabled: { opacity: 0.55 },
  anonymousNote: {
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingVertical: 8,
    paddingHorizontal: 12,
    backgroundColor: AnonColors.ivoryDeep,
    borderRadius: AnonRadius.pill,
    marginTop: AnonSpacing.sm,
  },
  noteIcon: { color: AnonColors.ink, fontSize: 10 },
  noteText: { color: AnonColors.mutedText, fontFamily: AnonFont.sans, fontSize: 10 },
  leaveError: {
    alignSelf: 'center',
    marginTop: 7,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: AnonRadius.pill,
    backgroundColor: AnonColors.stoneSoft,
    borderWidth: 1,
    borderColor: AnonColors.taupeLight,
  },
  leaveErrorText: { color: AnonColors.ink, fontFamily: AnonFont.sans, fontSize: 11, fontWeight: '700' },
  chatArea: { flex: 1 },
  messages: { paddingVertical: AnonSpacing.md, gap: 10, flexGrow: 1, justifyContent: 'flex-end' },
  emptyState: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: AnonSpacing.xl,
    paddingHorizontal: AnonSpacing.lg,
    gap: 6,
  },
  emptyTitle: { color: AnonColors.charcoal, fontFamily: AnonFont.display, fontSize: 20 },
  emptySubtitle: {
    color: AnonColors.taupe,
    fontFamily: AnonFont.sans,
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 19,
  },
  messageRow: { alignItems: 'flex-start' },
  ownMessageRow: { alignItems: 'flex-end' },
  bubble: {
    maxWidth: '82%',
    paddingHorizontal: 14,
    paddingTop: 11,
    paddingBottom: 7,
    borderRadius: AnonRadius.md,
  },
  partnerBubble: {
    backgroundColor: AnonColors.white,
    borderWidth: 1,
    borderColor: AnonColors.line,
    borderBottomLeftRadius: 5,
  },
  typingBubble: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingVertical: 9,
  },
  typingDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: AnonColors.success },
  typingBubbleText: {
    color: AnonColors.mutedText,
    fontFamily: AnonFont.sans,
    fontSize: 12,
    fontWeight: '700',
  },
  ownBubble: { backgroundColor: AnonColors.burgundy, borderBottomRightRadius: 5 },
  messageText: { color: AnonColors.charcoal, fontFamily: AnonFont.sans, fontSize: 14, lineHeight: 20 },
  ownMessageText: { color: AnonColors.white },
  messageTime: {
    color: AnonColors.taupe,
    fontFamily: AnonFont.sans,
    fontSize: 9,
    marginTop: 4,
    alignSelf: 'flex-end',
  },
  ownMessageTime: { color: '#A8A29B' },
  friendCardWrap: { alignItems: 'center', marginVertical: 4 },
  friendCard: {
    width: '92%',
    backgroundColor: AnonColors.white,
    borderWidth: 1,
    borderColor: AnonColors.taupeLight,
    borderRadius: AnonRadius.md,
    padding: AnonSpacing.md,
    gap: 10,
  },
  friendCardEyebrow: {
    color: AnonColors.taupe,
    fontFamily: AnonFont.sans,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.3,
  },
  friendCardBody: { color: AnonColors.ink, fontFamily: AnonFont.sans, fontSize: 13, lineHeight: 19 },
  friendCardActions: { flexDirection: 'row', gap: 10, marginTop: 2 },
  friendAcceptBtn: {
    flex: 1,
    minHeight: 38,
    borderRadius: AnonRadius.pill,
    backgroundColor: AnonColors.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  friendAcceptText: { color: AnonColors.white, fontFamily: AnonFont.sans, fontSize: 13, fontWeight: '700' },
  friendRejectBtn: {
    flex: 1,
    minHeight: 38,
    borderRadius: AnonRadius.pill,
    borderWidth: 1,
    borderColor: AnonColors.taupeLight,
    backgroundColor: AnonColors.ivory,
    alignItems: 'center',
    justifyContent: 'center',
  },
  friendRejectText: { color: AnonColors.ink, fontFamily: AnonFont.sans, fontSize: 13, fontWeight: '700' },
  recordingHint: {
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: AnonColors.stoneSoft,
    borderRadius: AnonRadius.pill,
    paddingHorizontal: 12,
    paddingVertical: 7,
    marginTop: AnonSpacing.sm,
  },
  recordingDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: AnonColors.ink },
  recordingText: { color: AnonColors.ink, fontFamily: AnonFont.sans, fontSize: 11, fontWeight: '700' },
  composer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
    borderTopWidth: 1,
    borderColor: AnonColors.line,
    paddingTop: 10,
    paddingBottom: 10,
  },
  roundControl: {
    width: 39,
    height: 39,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: AnonColors.taupeLight,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: AnonColors.white,
  },
  controlIcon: { color: AnonColors.burgundy, fontSize: 20, lineHeight: 22 },
  inputWrap: {
    flex: 1,
    minHeight: 42,
    maxHeight: 96,
    flexDirection: 'row',
    alignItems: 'flex-end',
    borderWidth: 1,
    borderColor: AnonColors.taupeLight,
    borderRadius: 22,
    backgroundColor: AnonColors.white,
    paddingLeft: 14,
    paddingRight: 4,
  },
  inputWrapDisabled: { backgroundColor: '#F1ECE5' },
  input: {
    flex: 1,
    color: AnonColors.charcoal,
    fontFamily: AnonFont.sans,
    fontSize: 14,
    lineHeight: 19,
    paddingVertical: 10,
    maxHeight: 82,
  },
  sendButton: {
    width: 34,
    height: 34,
    marginBottom: 3,
    borderRadius: 17,
    backgroundColor: AnonColors.burgundy,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendButtonMuted: { backgroundColor: '#C6B8AE' },
  sendIcon: { color: AnonColors.white, fontSize: 20, lineHeight: 21, fontWeight: '700' },
  voiceComposerRow: {
    flex: 1,
    minHeight: 42,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  voiceCancelBtn: {
    minHeight: 39,
    paddingHorizontal: 14,
    borderRadius: AnonRadius.pill,
    borderWidth: 1,
    borderColor: AnonColors.taupeLight,
    backgroundColor: AnonColors.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  voiceCancelText: { color: AnonColors.ink, fontFamily: AnonFont.sans, fontSize: 12, fontWeight: '700' },
  voiceStatusPill: {
    flex: 1,
    minHeight: 39,
    borderRadius: AnonRadius.pill,
    borderWidth: 1,
    borderColor: AnonColors.taupeLight,
    backgroundColor: AnonColors.white,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  voiceLiveDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#B5403A' },
  voiceTimerText: { color: AnonColors.ink, fontFamily: AnonFont.sans, fontSize: 13, fontWeight: '700' },
  voiceSendBtn: {
    width: 39,
    height: 39,
    borderRadius: 20,
    backgroundColor: AnonColors.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  mediaSheetCard: {
    width: '100%',
    maxWidth: 380,
    backgroundColor: AnonColors.ivory,
    borderRadius: AnonRadius.lg,
    padding: AnonSpacing.lg,
    gap: 12,
    borderWidth: 1,
    borderColor: AnonColors.line,
    zIndex: 1,
  },
  mediaSheetOptions: { gap: 9, marginTop: 2 },
  mediaOptionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 13,
    borderRadius: AnonRadius.md,
    borderWidth: 1,
    borderColor: AnonColors.taupeLight,
    backgroundColor: AnonColors.white,
  },
  mediaOptionBadge: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: AnonColors.stoneSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  mediaOptionGlyph: { color: AnonColors.ink, fontSize: 18, fontWeight: '700' },
  mediaOptionCopy: { flex: 1, gap: 2 },
  mediaOptionTitle: { color: AnonColors.ink, fontFamily: AnonFont.sans, fontSize: 14, fontWeight: '700' },
  mediaOptionSubtitle: { color: AnonColors.mutedText, fontFamily: AnonFont.sans, fontSize: 12 },
  mediaSheetCancelBtn: {
    minHeight: 44,
    borderRadius: AnonRadius.pill,
    borderWidth: 1,
    borderColor: AnonColors.taupeLight,
    backgroundColor: AnonColors.white,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  photoModalCard: {
    width: '100%',
    maxWidth: 440,
    backgroundColor: AnonColors.ivory,
    borderRadius: AnonRadius.lg,
    padding: AnonSpacing.md,
    gap: AnonSpacing.sm,
    borderWidth: 1,
    borderColor: AnonColors.line,
    zIndex: 1,
  },
  photoModalFrame: {
    width: '100%',
    height: 420,
    borderRadius: AnonRadius.md,
    overflow: 'hidden',
    backgroundColor: AnonColors.ink,
  },
  photoModalImage: { width: '100%', height: '100%' },
  drawingBubble: { width: 236, padding: 10, borderRadius: AnonRadius.md, gap: 7 },
  drawingPromptCaption: {
    color: AnonColors.charcoal,
    fontFamily: AnonFont.display,
    fontSize: 12,
    lineHeight: 16,
  },
  ownDrawingCaption: { color: AnonColors.white },
  drawingThumbWrap: {
    width: '100%',
    maxHeight: 340,
    borderRadius: AnonRadius.sm,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(38, 35, 38, 0.1)',
  },
  drawingFooterRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  drawingTapHint: { color: AnonColors.taupe, fontFamily: AnonFont.sans, fontSize: 10, fontWeight: '600' },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(26, 22, 24, 0.72)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: AnonSpacing.lg,
  },
  modalDismissLayer: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  modalCard: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: AnonColors.ivory,
    borderRadius: AnonRadius.lg,
    padding: AnonSpacing.md,
    gap: AnonSpacing.md,
    borderWidth: 1,
    borderColor: AnonColors.line,
    zIndex: 1,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  modalHeaderCopy: { flex: 1, gap: 3 },
  modalAuthor: {
    color: AnonColors.burgundy,
    fontFamily: AnonFont.sans,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.4,
  },
  modalPrompt: { color: AnonColors.charcoal, fontFamily: AnonFont.display, fontSize: 17, lineHeight: 22 },
  modalCloseBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: AnonColors.taupeLight,
    backgroundColor: AnonColors.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalCloseText: { color: AnonColors.charcoal, fontSize: 14, fontWeight: '700' },
  modalCanvasWrap: {
    width: '100%',
    maxHeight: 480,
    borderRadius: AnonRadius.md,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: AnonColors.line,
  },
  confirmCard: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: AnonColors.ivory,
    borderRadius: AnonRadius.lg,
    padding: AnonSpacing.lg,
    gap: 10,
    borderWidth: 1,
    borderColor: AnonColors.line,
    zIndex: 1,
  },
  confirmEyebrow: {
    color: AnonColors.taupe,
    fontFamily: AnonFont.sans,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.5,
  },
  confirmTitle: { color: AnonColors.ink, fontFamily: AnonFont.display, fontSize: 22, lineHeight: 28 },
  confirmBody: { color: AnonColors.mutedText, fontFamily: AnonFont.sans, fontSize: 13, lineHeight: 19 },
  confirmActions: { flexDirection: 'row', gap: 10, marginTop: 6 },
  confirmCancelBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: AnonRadius.pill,
    borderWidth: 1,
    borderColor: AnonColors.taupeLight,
    backgroundColor: AnonColors.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmCancelText: { color: AnonColors.ink, fontFamily: AnonFont.sans, fontSize: 13, fontWeight: '700' },
  confirmLeaveBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: AnonRadius.pill,
    backgroundColor: AnonColors.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmLeaveText: { color: AnonColors.white, fontFamily: AnonFont.sans, fontSize: 13, fontWeight: '700' },
  reportModalCard: {
    width: '100%',
    maxWidth: 400,
    maxHeight: '86%',
    backgroundColor: AnonColors.ivory,
    borderRadius: AnonRadius.lg,
    padding: AnonSpacing.lg,
    gap: 10,
    borderWidth: 1,
    borderColor: AnonColors.line,
    zIndex: 1,
  },
  reportModalBody: { gap: 10, paddingBottom: 4 },
  reportFieldLabel: {
    color: AnonColors.taupe,
    fontFamily: AnonFont.sans,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.3,
    marginTop: 4,
  },
  reportChipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  reportChip: {
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: AnonRadius.pill,
    borderWidth: 1,
    borderColor: AnonColors.taupeLight,
    backgroundColor: AnonColors.white,
  },
  reportChipActive: { backgroundColor: AnonColors.ink, borderColor: AnonColors.ink },
  reportChipText: { color: AnonColors.ink, fontFamily: AnonFont.sans, fontSize: 12, fontWeight: '700' },
  reportChipTextActive: { color: AnonColors.white },
  reportInput: {
    minHeight: 78,
    borderRadius: AnonRadius.sm,
    borderWidth: 1,
    borderColor: AnonColors.taupeLight,
    backgroundColor: AnonColors.white,
    paddingHorizontal: 12,
    paddingVertical: 9,
    color: AnonColors.ink,
    fontFamily: AnonFont.sans,
    fontSize: 13,
    lineHeight: 18,
    textAlignVertical: 'top',
  },
  reportErrorText: { color: AnonColors.ink, fontFamily: AnonFont.sans, fontSize: 12, fontWeight: '700' },
  reportSuccessText: {
    color: AnonColors.success,
    fontFamily: AnonFont.sans,
    fontSize: 12,
    fontWeight: '700',
    lineHeight: 18,
  },
  reportSubmitBtn: { flex: 0, minHeight: 46, marginTop: 4 },
  reportDivider: { height: 1, backgroundColor: AnonColors.line, marginVertical: 4 },
  blockActionBtn: {
    minHeight: 44,
    borderRadius: AnonRadius.pill,
    borderWidth: 1,
    borderColor: AnonColors.ink,
    backgroundColor: AnonColors.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  blockActionText: { color: AnonColors.ink, fontFamily: AnonFont.sans, fontSize: 13, fontWeight: '800' },
  pressed: { opacity: 0.74 },
});
