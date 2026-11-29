import AsyncStorage from '@react-native-async-storage/async-storage';
import { router, useFocusEffect } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, AppState, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AppMark } from '@/components/anon/app-mark';
import { PrimaryButton } from '@/components/anon/primary-button';
import { AnonColors, AnonFont, AnonRadius, AnonSpacing } from '@/constants/anon-theme';
import {
  cancelRandomMatch,
  getCurrentRandomMatch,
  getOwnMatchQueueSnapshot,
  joinRandomMatch,
  subscribeToMatchQueue,
} from '@/lib/matching';
import { presentSocialNotificationImmediate } from '@/lib/notifications';
import { supabase } from '@/lib/supabase';
import { reportClientError } from '@/lib/telemetry';
import { useAuth } from '@/providers/auth-provider';
import { useSettings } from '@/providers/settings-provider';

const QUEUE_WINDOW_MS = 15 * 60 * 1000;

type MatchPhase = 'joining' | 'waiting' | 'matched' | 'cancelling' | 'error';
type ActiveMatch = { conversationId: string; partnerId: string; partnerName: string };

function getSearchStorageKey(userId: string): string {
  return `some1:matching_started_at:${userId}`;
}

function isAppForeground(): boolean {
  if (Platform.OS === 'web') {
    return typeof document === 'undefined' || document.visibilityState === 'visible';
  }
  return AppState.currentState === 'active';
}

function isAppStrictlyBackground(): boolean {
  if (Platform.OS === 'web') {
    return typeof document !== 'undefined' && document.visibilityState === 'hidden';
  }
  return AppState.currentState === 'background';
}

function getErrorText(error: unknown) {
  if (error instanceof Error) return error.message;
  if (
    typeof error === 'object' &&
    error !== null &&
    'message' in error &&
    typeof error.message === 'string'
  ) {
    return error.message;
  }
  return '';
}

function getMatchErrorMessage(error: unknown) {
  const message = getErrorText(error);
  const normalized = message.toLowerCase();
  if (normalized.includes('could not find the function') || normalized.includes('schema cache')) {
    return 'Eşleştirme servisi yeni güncellendi. Birkaç saniye bekleyip tekrar dene.';
  }
  if (normalized.includes('matchmaking request conflicted')) {
    return 'Aynı anda başka bir eşleşme oluştu. Birkaç saniye içinde tekrar dene.';
  }
  if (normalized.includes('permission denied')) {
    return `Eşleştirme izni reddedildi: ${message}`;
  }
  if (normalized.includes('authentication')) {
    return 'Anonim oturumun yenilenemedi. Ana ekrana dönüp tekrar dene.';
  }
  return message || 'some1 aranırken beklenmeyen bir hata oluştu.';
}

export default function MatchingScreen() {
  const { isLoading: isAuthLoading, user } = useAuth();
  const { settings } = useSettings();
  const userId = user?.id ?? null;

  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [phase, setPhase] = useState<MatchPhase | 'cancelled'>('joining');
  const [activeMatch, setActiveMatch] = useState<ActiveMatch | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [pulse] = useState(() => new Animated.Value(0));

  const isMountedRef = useRef(true);
  const hasJoinedRef = useRef(false);
  const matchNotificationsRef = useRef(settings.matchNotifications);
  const notifiedMatchRef = useRef(false);
  const navigatedToIntroRef = useRef(false);
  const searchStartedAtRef = useRef<number | null>(null);
  const resumeSuppressUntilRef = useRef<number>(0);

  useEffect(() => {
    matchNotificationsRef.current = settings.matchNotifications;
  }, [settings.matchNotifications]);

  useEffect(() => {
    isMountedRef.current = true;
    resumeSuppressUntilRef.current = Date.now() + 2000;
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active') {
        resumeSuppressUntilRef.current = Date.now() + 2500;
      }
    });
    return () => {
      isMountedRef.current = false;
      sub.remove();
    };
  }, []);

  const syncElapsedNow = useCallback(() => {
    if (searchStartedAtRef.current === null) return;
    const nextSecs = Math.max(0, Math.floor((Date.now() - searchStartedAtRef.current) / 1000));
    setElapsedSeconds(nextSecs);
  }, []);

  const clearPersistedSearchStart = useCallback(async () => {
    searchStartedAtRef.current = null;
    if (!userId) return;
    await AsyncStorage.removeItem(getSearchStorageKey(userId)).catch(() => undefined);
  }, [userId]);

  const enterDrawIntro = useCallback((match: ActiveMatch) => {
    if (navigatedToIntroRef.current || !isMountedRef.current) return;
    navigatedToIntroRef.current = true;
    router.replace({
      pathname: '/draw-intro',
      params: {
        conversationId: match.conversationId,
        partnerId: match.partnerId,
        partner: match.partnerName,
      },
    });
  }, []);

  const notifyMatchIfBackgrounded = useCallback((conversationId?: string) => {
    if (
      isAppStrictlyBackground() &&
      Date.now() >= resumeSuppressUntilRef.current &&
      matchNotificationsRef.current &&
      !notifiedMatchRef.current
    ) {
      notifiedMatchRef.current = true;
      presentSocialNotificationImmediate({
        identifier: conversationId ? `match:${conversationId}` : 'match:active',
        title: 'some1 · Eşleşme Bulundu',
        body: 'Bir some1 bulundu. Ortak tanışma sorusu seni bekliyor.',
        data: { type: 'match_found', conversationId },
      });
    }
  }, []);

  const resolveCurrentMatch = useCallback(async () => {
    const match = await getCurrentRandomMatch();
    if (!match || !isMountedRef.current) return null;

    notifyMatchIfBackgrounded(match.conversationId);
    void clearPersistedSearchStart();

    const { data, error } = await supabase
      .from('profiles')
      .select('nickname')
      .eq('id', match.partnerId)
      .maybeSingle();
    if (error) throw error;
    if (!isMountedRef.current) return null;

    const active = {
      conversationId: match.conversationId,
      partnerId: match.partnerId,
      partnerName: data?.nickname ?? 'some1',
    };
    setActiveMatch(active);
    setPhase('matched');
    return active;
  }, [clearPersistedSearchStart, notifyMatchIfBackgrounded]);

  // Automatically advance into synchronized /draw-intro as soon as matched AND foregrounded
  useEffect(() => {
    if (phase !== 'matched' || !activeMatch) return;

    let advanceTimer: ReturnType<typeof setTimeout> | null = null;
    const scheduleIfForeground = () => {
      if (!isAppForeground() || navigatedToIntroRef.current) return;
      if (advanceTimer) clearTimeout(advanceTimer);
      advanceTimer = setTimeout(() => {
        enterDrawIntro(activeMatch);
      }, 500);
    };

    scheduleIfForeground();

    const appSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') scheduleIfForeground();
    });

    const onVisibility = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        scheduleIfForeground();
      }
    };

    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibility);
    }

    return () => {
      if (advanceTimer) clearTimeout(advanceTimer);
      appSub.remove();
      if (Platform.OS === 'web' && typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibility);
      }
    };
  }, [activeMatch, enterDrawIntro, phase]);

  const beginMatching = useCallback(
    async (options?: { forceResetTimer?: boolean }) => {
      if (!userId) return;
      hasJoinedRef.current = false;
      notifiedMatchRef.current = false;
      navigatedToIntroRef.current = false;
      setPhase('joining');
      setErrorMessage(null);

      const storageKey = getSearchStorageKey(userId);
      const now = Date.now();
      let initialStartMs = now;

      if (!options?.forceResetTimer) {
        try {
          const [storedRaw, existingSnap] = await Promise.all([
            AsyncStorage.getItem(storageKey),
            getOwnMatchQueueSnapshot().catch(() => null),
          ]);
          const storedMs = storedRaw ? Number(storedRaw) : Number.NaN;
          if (
            existingSnap?.status === 'waiting' &&
            !Number.isNaN(storedMs) &&
            storedMs > 0 &&
            now - storedMs < QUEUE_WINDOW_MS
          ) {
            initialStartMs = storedMs;
          } else if (existingSnap?.status === 'waiting' && existingSnap.queuedAt) {
            const serverQueuedMs = new Date(existingSnap.queuedAt).getTime();
            if (
              !Number.isNaN(serverQueuedMs) &&
              now - serverQueuedMs >= 0 &&
              now - serverQueuedMs < QUEUE_WINDOW_MS
            ) {
              initialStartMs = serverQueuedMs;
            }
          }
        } catch {
          // Proceed with wall-clock Date.now()
        }
      }

      searchStartedAtRef.current = initialStartMs;
      setElapsedSeconds(Math.max(0, Math.floor((Date.now() - initialStartMs) / 1000)));
      await AsyncStorage.setItem(storageKey, String(initialStartMs)).catch(() => undefined);

      try {
        // If already waiting in queue from before an activity recreate, don't overwrite queued_at unnecessarily
        const preSnap = !options?.forceResetTimer
          ? await getOwnMatchQueueSnapshot().catch(() => null)
          : null;

        if (preSnap?.status === 'matched') {
          hasJoinedRef.current = true;
          if (await resolveCurrentMatch()) return;
        }

        let result;
        try {
          result = await joinRandomMatch([]);
        } catch (firstError) {
          if (!getErrorText(firstError).toLowerCase().includes('matchmaking request conflicted')) {
            throw firstError;
          }
          await new Promise((resolve) => setTimeout(resolve, 250));
          if (!isMountedRef.current) return;
          result = await joinRandomMatch([]);
        }
        if (!isMountedRef.current) return;
        hasJoinedRef.current = true;
        if (result.queue_status === 'matched') {
          if (!(await resolveCurrentMatch())) throw new Error('MATCH_NOT_AVAILABLE');
          return;
        }
        setPhase('waiting');
        syncElapsedNow();
      } catch (error) {
        if (!isMountedRef.current) return;
        hasJoinedRef.current = true;
        void clearPersistedSearchStart();
        reportClientError({
          category: 'matchmaking',
          operation: 'beginMatching',
          error,
        });
        setErrorMessage(getMatchErrorMessage(error));
        setPhase('error');
      }
    },
    [clearPersistedSearchStart, resolveCurrentMatch, syncElapsedNow, userId],
  );

  const reconcile = useCallback(async () => {
    if (!hasJoinedRef.current || !isMountedRef.current) return;
    syncElapsedNow();
    const active = await resolveCurrentMatch();
    if (active || !isMountedRef.current) return;
    const snap = await getOwnMatchQueueSnapshot();
    if (!isMountedRef.current) return;
    if (snap?.status === 'cancelled') {
      void clearPersistedSearchStart();
      setPhase('cancelled');
    } else if (snap?.status === 'waiting') {
      setPhase('waiting');
    }
  }, [clearPersistedSearchStart, resolveCurrentMatch, syncElapsedNow]);

  useEffect(() => {
    if (isAuthLoading || !userId) return;
    const unsubscribe = subscribeToMatchQueue(
      userId,
      (status) => {
        if (!isMountedRef.current) return;
        if (status === 'matched') {
          notifyMatchIfBackgrounded();
          void resolveCurrentMatch().catch((error) => {
            if (isMountedRef.current) {
              setErrorMessage(getMatchErrorMessage(error));
              setPhase('error');
            }
          });
        }
        if (status === 'cancelled' && hasJoinedRef.current) {
          void clearPersistedSearchStart();
          setPhase('cancelled');
        }
      },
      (status) => {
        if (status === 'SUBSCRIBED') {
          void reconcile().catch((error) => {
            if (isMountedRef.current) {
              setErrorMessage(getMatchErrorMessage(error));
              setPhase('error');
            }
          });
        }
      },
    );
    const task = setTimeout(() => {
      void beginMatching();
    }, 0);
    const appState = AppState.addEventListener('change', (nextState) => {
      syncElapsedNow();
      if (nextState === 'active') {
        void reconcile().catch((error) => {
          if (isMountedRef.current) {
            setErrorMessage(getMatchErrorMessage(error));
            setPhase('error');
          }
        });
      }
    });
    return () => {
      clearTimeout(task);
      appState.remove();
      unsubscribe();
    };
  }, [
    beginMatching,
    clearPersistedSearchStart,
    isAuthLoading,
    notifyMatchIfBackgrounded,
    reconcile,
    resolveCurrentMatch,
    syncElapsedNow,
    userId,
  ]);

  // Wall-clock-driven search timer + periodic queue reconciliation so minimizing never pauses search or timer
  useEffect(() => {
    if (phase !== 'waiting' && phase !== 'joining') return;
    if (searchStartedAtRef.current === null) {
      searchStartedAtRef.current = Date.now();
    }

    syncElapsedNow();
    const ticker = setInterval(syncElapsedNow, 250);
    const reconcileTimer =
      phase === 'waiting'
        ? setInterval(() => {
            if (isAppForeground()) {
              void reconcile().catch(() => undefined);
            }
          }, 4000)
        : null;

    const appSub = AppState.addEventListener('change', () => {
      syncElapsedNow();
    });
    const onVisibility = () => {
      syncElapsedNow();
    };
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibility);
    }

    return () => {
      clearInterval(ticker);
      if (reconcileTimer) clearInterval(reconcileTimer);
      appSub.remove();
      if (Platform.OS === 'web' && typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibility);
      }
    };
  }, [phase, reconcile, syncElapsedNow]);

  useFocusEffect(
    useCallback(() => {
      syncElapsedNow();
    }, [syncElapsedNow]),
  );

  useEffect(() => {
    if (phase !== 'joining' && phase !== 'waiting') return;
    const animation = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 1150, useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0, duration: 1150, useNativeDriver: true }),
      ]),
    );
    animation.start();
    return () => animation.stop();
  }, [phase, pulse]);

  const cancel = async () => {
    setPhase('cancelling');
    try {
      const status = await cancelRandomMatch();
      if (!isMountedRef.current) return;
      if (status === 'cancelled') {
        await clearPersistedSearchStart();
        router.replace('/discover');
      } else if (status === 'matched') {
        if (!(await resolveCurrentMatch())) throw new Error('MATCH_NOT_AVAILABLE');
      } else {
        setPhase('error');
      }
    } catch (error) {
      if (!isMountedRef.current) return;
      setErrorMessage(getMatchErrorMessage(error));
      setPhase('error');
    }
  };

  const elapsed = `${String(Math.floor(elapsedSeconds / 60)).padStart(2, '0')}:${String(elapsedSeconds % 60).padStart(2, '0')}`;
  const isMatched = phase === 'matched';
  const isSearching = phase === 'joining' || phase === 'waiting';
  const ringScale = pulse.interpolate({ inputRange: [0, 1], outputRange: [0.9, 1.18] });
  const ringOpacity = pulse.interpolate({ inputRange: [0, 1], outputRange: [0.42, 0] });

  const heroTitle = isMatched
    ? 'Bir some1 bulundu.'
    : phase === 'error' || phase === 'cancelled'
      ? 'Arama durduruldu.'
      : 'Senin için bir some1 arıyoruz.';

  const heroDescription = isMatched
    ? `Karşında ${activeMatch?.partnerName ?? 'bir some1'} var. Ortak tanışma sorusuna bağlanılıyor…`
    : phase === 'error'
      ? errorMessage ?? 'Şu an bağlantı kurulamadı; tekrar deneyebilirsin.'
      : phase === 'cancelled'
        ? 'İstediğin zaman yeniden bir some1 arayabilirsin.'
        : 'Aynı soruyu çizerek tanışacağın anonim bir karşılaşma bekleniyor.';

  const badgeText = isMatched
    ? 'ortak soruya geçiliyor'
    : isSearching
      ? `some1 aranıyor · ${elapsed}`
      : phase === 'cancelling'
        ? 'arama durduruluyor'
        : 'yeniden deneme gerekli';

  return (
    <View style={styles.screen}>
      <StatusBar style="dark" />
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.topbar}>
          <AppMark />
          <Text style={styles.statusLabel}>
            {isMatched ? 'SOME1 BULUNDU' : isSearching ? 'SOME1 ARANIYOR' : 'YENİDEN DENE'}
          </Text>
        </View>
        <View style={styles.content}>
          <View
            style={styles.visual}
            accessibilityLabel={isMatched ? 'some1 bulundu' : 'some1 aranıyor'}
          >
            {isSearching && (
              <Animated.View
                style={[styles.ring, { opacity: ringOpacity, transform: [{ scale: ringScale }] }]}
              />
            )}
            <View style={[styles.avatar, isMatched && styles.avatarFound]}>
              <Text style={[styles.avatarGlyph, isMatched && { color: AnonColors.white }]}>
                {isMatched ? '✦' : phase === 'error' ? '!' : '…'}
              </Text>
            </View>
          </View>
          <Text style={styles.title}>{heroTitle}</Text>
          <Text style={styles.description}>{heroDescription}</Text>
          <View style={styles.timerRow}>
            <View style={styles.timerDot} />
            <Text style={styles.timerText}>{badgeText}</Text>
          </View>
        </View>
        <View style={styles.footer}>
          {isMatched && activeMatch ? (
            <PrimaryButton
              label="Tanışma sorusuna geç"
              onPress={() => enterDrawIntro(activeMatch)}
            />
          ) : phase === 'error' || phase === 'cancelled' ? (
            <PrimaryButton
              label="Tekrar dene"
              onPress={() => void beginMatching({ forceResetTimer: true })}
            />
          ) : (
            <Pressable
              accessibilityRole="button"
              disabled={phase === 'joining' || phase === 'cancelling'}
              onPress={() => void cancel()}
              style={({ pressed }) => [
                styles.cancelButton,
                (phase === 'joining' || phase === 'cancelling') && styles.disabled,
                pressed && styles.pressed,
              ]}
            >
              <Text style={styles.cancelText}>Aramayı iptal et</Text>
            </Pressable>
          )}
          <Text style={styles.note}>
            {isMatched
              ? 'Soru ve çizim süresi ikinize de aynı anda açılacak.'
              : 'Uygulamayı alta alsan bile arama ve sayaç arka planda devam eder.'}
          </Text>
        </View>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: AnonColors.ivory },
  safeArea: {
    flex: 1,
    paddingHorizontal: AnonSpacing.lg,
    paddingTop: AnonSpacing.sm,
    paddingBottom: AnonSpacing.md,
  },
  topbar: { height: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  statusLabel: {
    color: AnonColors.taupe,
    fontFamily: AnonFont.sans,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.4,
  },
  content: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingBottom: AnonSpacing.lg },
  visual: {
    width: 192,
    height: 192,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: AnonSpacing.xl,
  },
  ring: {
    position: 'absolute',
    width: 158,
    height: 158,
    borderRadius: 79,
    borderWidth: 1,
    borderColor: AnonColors.ink,
  },
  avatar: {
    width: 122,
    height: 122,
    borderRadius: 61,
    backgroundColor: AnonColors.stoneSoft,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 8,
    borderColor: AnonColors.ivoryDeep,
  },
  avatarFound: { backgroundColor: AnonColors.ink, borderColor: '#D8D0C6' },
  avatarGlyph: { color: AnonColors.ink, fontFamily: AnonFont.display, fontSize: 42, marginTop: -8 },
  title: {
    color: AnonColors.ink,
    fontFamily: AnonFont.display,
    fontSize: 31,
    lineHeight: 38,
    textAlign: 'center',
    maxWidth: 320,
  },
  description: {
    color: AnonColors.mutedText,
    fontFamily: AnonFont.sans,
    fontSize: 14,
    lineHeight: 21,
    textAlign: 'center',
    maxWidth: 305,
    marginTop: AnonSpacing.md,
  },
  timerRow: {
    marginTop: AnonSpacing.lg,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    borderRadius: AnonRadius.pill,
    paddingHorizontal: 14,
    paddingVertical: 7,
    backgroundColor: AnonColors.ivoryDeep,
  },
  timerDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: AnonColors.ink },
  timerText: { color: AnonColors.ink, fontFamily: AnonFont.sans, fontSize: 12, fontWeight: '700' },
  footer: { gap: AnonSpacing.md },
  cancelButton: {
    minHeight: 58,
    borderRadius: AnonRadius.pill,
    borderWidth: 1,
    borderColor: AnonColors.taupeLight,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: AnonColors.white,
  },
  cancelText: { color: AnonColors.ink, fontFamily: AnonFont.sans, fontSize: 15, fontWeight: '700' },
  disabled: { opacity: 0.55 },
  pressed: { opacity: 0.72 },
  note: { textAlign: 'center', color: AnonColors.taupe, fontFamily: AnonFont.sans, fontSize: 11 },
});
