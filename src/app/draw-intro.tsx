import { router, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AppMark } from '@/components/anon/app-mark';
import { DrawingCanvas } from '@/components/anon/drawing-canvas';
import { AnonColors, AnonFont, AnonRadius, AnonSpacing } from '@/constants/anon-theme';
import {
  BRUSH_SIZES,
  DRAW_PALETTES,
  EMPTY_DRAWING,
  fetchConversationDrawings,
  getPromptForConversation,
  sendDrawingMessage,
  subscribeToMatchDrawings,
  upsertMatchDrawing,
  type CanvasTool,
  type DrawingData,
} from '@/lib/drawings';
import {
  leaveRandomMatch,
  refreshRandomMatchLease,
  subscribeToMatch,
  syncMatchIntro,
} from '@/lib/matching';
import { useAuth } from '@/providers/auth-provider';

const PROMPT_SECONDS = 5;
const DRAW_SECONDS = 45;
const PROMPT_DURATION_MS = PROMPT_SECONDS * 1000;
const DRAW_DURATION_MS = DRAW_SECONDS * 1000;
const TOTAL_INTRO_MS = PROMPT_DURATION_MS + DRAW_DURATION_MS;
const READY_UNLOCK_ELAPSED_SECONDS = 15; // Ready unlocks when 15s have elapsed (<= 30s left)

type IntroStage = 'waiting_partner' | 'prompt' | 'draw';

const TOOLS: { id: CanvasTool; label: string; icon: string }[] = [
  { id: 'pen', label: 'Kalem', icon: '✎' },
  { id: 'marker', label: 'Fırça', icon: '▮' },
  { id: 'spray', label: 'Sprey', icon: '∷' },
  { id: 'fill', label: 'Dolgu', icon: '▣' },
  { id: 'eraser', label: 'Silgi', icon: '⌫' },
];

export default function DrawIntroScreen() {
  const { conversationId, partnerId, partner } = useLocalSearchParams<{
    conversationId?: string;
    partnerId?: string;
    partner?: string;
  }>();
  const { user } = useAuth();
  const userId = user?.id ?? null;

  const prompt = useMemo(
    () =>
      conversationId
        ? getPromptForConversation(conversationId)
        : 'Seni en iyi anlatan tek bir nesne ne olurdu?',
    [conversationId],
  );

  // Server-anchored start timestamp in local Date.now() coordinates (`null` until both users arrive)
  const [localIntroStartMs, setLocalIntroStartMs] = useState<number | null>(null);
  const [stage, setStage] = useState<IntroStage>('waiting_partner');
  const [promptSecondsLeft, setPromptSecondsLeft] = useState(PROMPT_SECONDS);
  const [drawSecondsLeft, setDrawSecondsLeft] = useState(DRAW_SECONDS);

  // Canvas & tool state with undo/redo history
  const [history, setHistory] = useState<DrawingData[]>([EMPTY_DRAWING]);
  const [historyIndex, setHistoryIndex] = useState(0);
  const [tool, setTool] = useState<CanvasTool>('pen');
  const [paletteIndex, setPaletteIndex] = useState(0);
  const [color, setColor] = useState<string>(DRAW_PALETTES[0].colors[0]);
  const [brushSize, setBrushSize] = useState<number>(BRUSH_SIZES[1].value);

  // Ready & sync state
  const [isSelfReady, setIsSelfReady] = useState(false);
  const [isSelfSubmitted, setIsSelfSubmitted] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isPartnerReady, setIsPartnerReady] = useState(false);
  const [partnerLeft, setPartnerLeft] = useState(false);
  const [isLeavingWait, setIsLeavingWait] = useState(false);
  const [postZeroGraceDone, setPostZeroGraceDone] = useState(false);

  const currentDrawing = history[historyIndex] ?? EMPTY_DRAWING;
  const drawingRef = useRef<DrawingData>(currentDrawing);
  const submittedRef = useRef(false);
  const navigatedRef = useRef(false);
  const introStartAnchoredRef = useRef(false);

  useEffect(() => {
    drawingRef.current = currentDrawing;
  }, [currentDrawing]);

  const partnerName = partner ?? 'some1';
  const elapsedDrawSeconds = DRAW_SECONDS - drawSecondsLeft;
  const isReadyUnlocked = elapsedDrawSeconds >= READY_UNLOCK_ELAPSED_SECONDS;
  const activePalette = DRAW_PALETTES[paletteIndex];

  const navigateToChat = useCallback(() => {
    if (navigatedRef.current) return;
    navigatedRef.current = true;
    router.replace({
      pathname: '/chat',
      params: {
        conversationId: conversationId ?? '',
        partnerId: partnerId ?? '',
        partner: partnerName,
      },
    });
  }, [conversationId, partnerId, partnerName]);

  const submitDrawing = useCallback(async () => {
    if (submittedRef.current || !conversationId || !userId) return;
    submittedRef.current = true;
    setIsSubmitting(true);
    setIsSelfReady(true);
    try {
      const saved = await upsertMatchDrawing({
        conversationId,
        userId,
        prompt,
        drawingData: drawingRef.current,
        isReady: true,
      });
      await sendDrawingMessage({
        conversationId,
        senderId: userId,
        drawingId: saved.id,
        prompt,
      });
      setIsSelfSubmitted(true);
    } catch {
      submittedRef.current = false;
      setIsSelfReady(false);
    } finally {
      setIsSubmitting(false);
    }
  }, [conversationId, prompt, userId]);

  // Synchronize dual-arrival gate with PostgreSQL server clock
  const syncIntroClock = useCallback(async () => {
    if (!conversationId || !userId || introStartAnchoredRef.current) return;

    try {
      const res = await syncMatchIntro(conversationId);
      if (res.status !== 'active') {
        setPartnerLeft(true);
        return;
      }
      if (res.bothPresent && res.introStartedAt && !introStartAnchoredRef.current) {
        introStartAnchoredRef.current = true;
        const anchoredStart = Date.now() - res.elapsedMs;
        setLocalIntroStartMs(anchoredStart);
        if (res.elapsedMs < PROMPT_DURATION_MS) {
          setStage('prompt');
          setPromptSecondsLeft(Math.max(1, Math.ceil((PROMPT_DURATION_MS - res.elapsedMs) / 1000)));
        } else {
          setStage('draw');
          const remMs = Math.max(0, TOTAL_INTRO_MS - res.elapsedMs);
          setDrawSecondsLeft(Math.ceil(remMs / 1000));
        }
      }
    } catch {
      // Next poll or Realtime event will retry
    }
  }, [conversationId, userId]);

  // Subscribe to match updates (instant dual-arrival trigger & partner leave) + drawings ready state
  useEffect(() => {
    if (!conversationId || !userId) return;

    const syncExistingDrawings = () => {
      void fetchConversationDrawings(conversationId)
        .then((rows) => {
          const partnerRow = rows.find((row) => row.userId !== userId);
          if (partnerRow?.isReady) setIsPartnerReady(true);
        })
        .catch(() => undefined);
    };

    const initTask = setTimeout(() => {
      void syncIntroClock();
      syncExistingDrawings();
    }, 0);

    const pollWaitTimer = setInterval(() => {
      if (!introStartAnchoredRef.current) {
        void syncIntroClock();
      }
    }, 1200);

    const unsubscribeDrawings = subscribeToMatchDrawings(
      conversationId,
      (row) => {
        if (row.userId !== userId && row.isReady) {
          setIsPartnerReady(true);
        }
      },
      (status) => {
        if (status === 'SUBSCRIBED') syncExistingDrawings();
      },
    );

    const unsubscribeMatch = subscribeToMatch(
      conversationId,
      (state) => {
        if (state.status !== 'active') {
          setPartnerLeft(true);
          return;
        }
        if (state.introStartedAt && !introStartAnchoredRef.current) {
          void syncIntroClock();
        }
      },
      (status) => {
        if (status === 'SUBSCRIBED') void syncIntroClock();
      },
    );

    const appSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        void syncIntroClock();
        syncExistingDrawings();
      }
    });

    const onVisibility = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        void syncIntroClock();
        syncExistingDrawings();
      }
    };

    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibility);
    }

    void refreshRandomMatchLease(conversationId).catch(() => undefined);

    return () => {
      clearTimeout(initTask);
      clearInterval(pollWaitTimer);
      appSub.remove();
      if (Platform.OS === 'web' && typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibility);
      }
      unsubscribeDrawings();
      unsubscribeMatch();
    };
  }, [conversationId, syncIntroClock, userId]);

  // Single wall-clock-driven ticker derived from shared server intro_started_at
  useEffect(() => {
    if (localIntroStartMs === null) return;

    const updateFromClock = () => {
      const elapsedMs = Math.max(0, Date.now() - localIntroStartMs);
      if (elapsedMs < PROMPT_DURATION_MS) {
        setStage('prompt');
        setPromptSecondsLeft(Math.max(1, Math.ceil((PROMPT_DURATION_MS - elapsedMs) / 1000)));
      } else {
        setStage('draw');
        const remainingDrawMs = Math.max(0, TOTAL_INTRO_MS - elapsedMs);
        setDrawSecondsLeft(Math.ceil(remainingDrawMs / 1000));
      }
    };

    updateFromClock();
    const ticker = setInterval(updateFromClock, 200);
    const appSub = AppState.addEventListener('change', () => {
      updateFromClock();
    });
    const onVisibility = () => {
      updateFromClock();
    };
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibility);
    }

    return () => {
      clearInterval(ticker);
      appSub.remove();
      if (Platform.OS === 'web' && typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibility);
      }
    };
  }, [localIntroStartMs]);

  // Auto-submit when shared 45s timer hits 0
  useEffect(() => {
    if (stage !== 'draw' || drawSecondsLeft > 0) return;

    const submitTask = setTimeout(() => {
      void submitDrawing();
    }, 0);

    // Give partner's upload up to 2.5s to finish so both enter /chat at the same instant
    const graceTask = setTimeout(() => {
      setPostZeroGraceDone(true);
    }, 2500);

    return () => {
      clearTimeout(submitTask);
      clearTimeout(graceTask);
    };
  }, [drawSecondsLeft, stage, submitDrawing]);

  // Synchronized chat entry: transition as soon as BOTH drawings are submitted (or grace expires after 0s)
  useEffect(() => {
    if (stage !== 'draw' || !isSelfSubmitted) return;
    if (isPartnerReady || postZeroGraceDone) {
      const timer = setTimeout(navigateToChat, 250);
      return () => clearTimeout(timer);
    }
  }, [isPartnerReady, isSelfSubmitted, navigateToChat, postZeroGraceDone, stage]);

  const handleLeaveWhileWaiting = async () => {
    if (isLeavingWait) return;
    setIsLeavingWait(true);
    try {
      if (conversationId && !partnerLeft) {
        await leaveRandomMatch(conversationId);
      }
    } catch {
      // Navigate back regardless
    } finally {
      router.replace('/discover');
    }
  };

  const pushDrawing = (next: DrawingData) => {
    setHistory((prev) => {
      const sliced = prev.slice(0, historyIndex + 1);
      const updated = [...sliced, next];
      if (updated.length > 40) {
        const trimmed = updated.slice(updated.length - 40);
        setHistoryIndex(trimmed.length - 1);
        return trimmed;
      }
      setHistoryIndex(updated.length - 1);
      return updated;
    });
  };

  const handleUndo = () => {
    if (historyIndex > 0) setHistoryIndex((idx) => idx - 1);
  };

  const handleRedo = () => {
    if (historyIndex < history.length - 1) setHistoryIndex((idx) => idx + 1);
  };

  const handleClear = () => {
    if (currentDrawing.strokes.length === 0 && currentDrawing.bg === EMPTY_DRAWING.bg) return;
    pushDrawing(EMPTY_DRAWING);
  };

  // Phase 0: Dual-arrival synchronization gate (neither sees the prompt until both are present)
  if (stage === 'waiting_partner') {
    return (
      <View style={styles.screen}>
        <StatusBar style="dark" />
        <SafeAreaView style={styles.promptSafeArea}>
          <View style={styles.topbar}>
            <AppMark />
            <Text style={styles.phaseTag}>EŞZAMANLI BAŞLANGIÇ</Text>
          </View>

          <View style={styles.promptCenter}>
            <View style={styles.promptCard}>
              <Text style={styles.promptEyebrow}>İKİ TARAF EŞİTLENİYOR</Text>
              <Text style={styles.promptTitle}>
                {partnerLeft ? 'Karşı taraf ayrıldı.' : `${partnerName} bağlanıyor…`}
              </Text>
              <View style={styles.promptRule} />
              <Text style={styles.promptHint}>
                {partnerLeft
                  ? 'Bu karşılaşma başlamadan sona erdi. Yeni bir some1 arayabilirsin.'
                  : 'Tanışma sorusu ve 45 saniyelik çizim süresi ikinize de tam olarak aynı anda açılacak.'}
              </Text>
            </View>

            {!partnerLeft && (
              <View style={styles.promptCountdownPill}>
                <View style={styles.promptCountdownDot} />
                <Text style={styles.promptCountdownText}>karşı taraf bekleniyor</Text>
              </View>
            )}
          </View>

          <Pressable
            accessibilityRole="button"
            disabled={isLeavingWait}
            onPress={() => void handleLeaveWhileWaiting()}
            style={({ pressed }) => [styles.waitCancelBtn, pressed && styles.pressed]}
          >
            <Text style={styles.waitCancelText}>
              {partnerLeft ? 'Keşfete dön' : isLeavingWait ? '...' : 'Vazgeç ve ayrıl'}
            </Text>
          </Pressable>
        </SafeAreaView>
      </View>
    );
  }

  // Phase 1: Synchronized 5-second prompt reveal
  if (stage === 'prompt') {
    return (
      <View style={styles.screen}>
        <StatusBar style="dark" />
        <SafeAreaView style={styles.promptSafeArea}>
          <View style={styles.topbar}>
            <AppMark />
            <Text style={styles.phaseTag}>TANIŞMA SORUSU</Text>
          </View>

          <View style={styles.promptCenter}>
            <View style={styles.promptCard}>
              <Text style={styles.promptEyebrow}>İKİNİZE DE AYNI ANDA</Text>
              <Text style={styles.promptTitle}>{prompt}</Text>
              <View style={styles.promptRule} />
              <Text style={styles.promptHint}>
                Cevabını kelime kullanmadan, yalnızca çizerek {partnerName} ile paylaşacaksın.
              </Text>
            </View>

            <View style={styles.promptCountdownPill}>
              <View style={styles.promptCountdownDot} />
              <Text style={styles.promptCountdownText}>
                {promptSecondsLeft} sn içinde tuval açılıyor
              </Text>
            </View>
          </View>
        </SafeAreaView>
      </View>
    );
  }

  // Phase 2: Synchronized 45-second interactive drawing canvas
  return (
    <View style={styles.screen}>
      <StatusBar style="dark" />
      <SafeAreaView style={styles.drawSafeArea}>
        {/* Top bar: Countdown + Partner Ready Indicator + Hazır Button */}
        <View style={styles.drawHeader}>
          <View style={[styles.timerPill, drawSecondsLeft <= 10 && styles.timerPillUrgent]}>
            <Text style={[styles.timerValue, drawSecondsLeft <= 10 && styles.timerValueUrgent]}>
              {String(drawSecondsLeft).padStart(2, '0')}s
            </Text>
          </View>

          <View style={[styles.partnerPill, isPartnerReady && styles.partnerPillReady]}>
            <View style={[styles.partnerDot, isPartnerReady && styles.partnerDotReady]} />
            <Text
              numberOfLines={1}
              style={[styles.partnerStatusText, isPartnerReady && styles.partnerStatusTextReady]}
            >
              {isPartnerReady ? `${partnerName} hazır` : `${partnerName} çiziyor`}
            </Text>
          </View>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Çizimi tamamla ve hazır ol"
            disabled={!isReadyUnlocked || isSelfReady || isSubmitting}
            onPress={() => void submitDrawing()}
            style={({ pressed }) => [
              styles.readyButton,
              isReadyUnlocked && !isSelfReady && styles.readyButtonActive,
              isSelfReady && styles.readyButtonDone,
              pressed && isReadyUnlocked && !isSelfReady && styles.pressed,
            ]}
          >
            <Text
              style={[
                styles.readyButtonText,
                (isReadyUnlocked || isSelfReady) && styles.readyButtonTextActive,
              ]}
            >
              {isSelfReady ? 'Hazırsın ✓' : 'Hazır'}
            </Text>
          </Pressable>
        </View>

        {partnerLeft && (
          <Pressable
            accessibilityRole="button"
            onPress={() => router.replace('/discover')}
            style={styles.leftBanner}
          >
            <Text style={styles.leftBannerText}>Diğer kişi ayrıldı · Keşfete dön</Text>
          </Pressable>
        )}

        {/* Compact prompt reminder */}
        <View style={styles.miniPrompt}>
          <Text style={styles.miniPromptText} numberOfLines={2}>
            {prompt}
          </Text>
        </View>

        {/* Full-bleed Drawing Canvas */}
        <View style={styles.canvasFrame}>
          <DrawingCanvas
            value={currentDrawing}
            tool={tool}
            color={color}
            brushSize={brushSize}
            disabled={isSelfReady || drawSecondsLeft === 0}
            onChange={pushDrawing}
          />
          {isSelfReady && (
            <View style={styles.readyOverlay}>
              <View style={styles.readyOverlayCard}>
                <Text style={styles.readyOverlayTitle}>Çizimin hazır ✦</Text>
                <Text style={styles.readyOverlaySub}>
                  {isPartnerReady
                    ? 'Aynı anda sohbete bağlanılıyor…'
                    : `${partnerName} bitirdiğinde aynı anda sohbete geçeceksiniz.`}
                </Text>
              </View>
            </View>
          )}
        </View>

        {/* Gartic-style tool dock */}
        <View style={[styles.dock, isSelfReady && styles.dockDisabled]}>
          {/* Row 1: Brush Tools + Undo/Redo/Clear */}
          <View style={styles.dockRow}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.toolsRow}>
              {TOOLS.map((item) => {
                const active = tool === item.id;
                return (
                  <Pressable
                    key={item.id}
                    accessibilityRole="button"
                    accessibilityLabel={item.label}
                    disabled={isSelfReady}
                    onPress={() => setTool(item.id)}
                    style={[styles.toolChip, active && styles.toolChipActive]}
                  >
                    <Text style={[styles.toolIcon, active && styles.toolTextActive]}>{item.icon}</Text>
                    <Text style={[styles.toolLabel, active && styles.toolTextActive]}>{item.label}</Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            <View style={styles.historyActions}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Geri al"
                disabled={isSelfReady || historyIndex <= 0}
                onPress={handleUndo}
                style={[styles.miniAction, historyIndex <= 0 && styles.miniActionDisabled]}
              >
                <Text style={styles.miniActionText}>↩</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="İleri al"
                disabled={isSelfReady || historyIndex >= history.length - 1}
                onPress={handleRedo}
                style={[styles.miniAction, historyIndex >= history.length - 1 && styles.miniActionDisabled]}
              >
                <Text style={styles.miniActionText}>↪</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Temizle"
                disabled={isSelfReady}
                onPress={handleClear}
                style={styles.miniAction}
              >
                <Text style={styles.miniActionText}>✕</Text>
              </Pressable>
            </View>
          </View>

          {/* Row 2: Brush sizes + Palette tabs */}
          <View style={styles.dockRow}>
            <View style={styles.sizesRow}>
              {BRUSH_SIZES.map((item) => {
                const active = brushSize === item.value;
                return (
                  <Pressable
                    key={item.id}
                    accessibilityRole="button"
                    accessibilityLabel={`Boyut ${item.label}`}
                    disabled={isSelfReady}
                    onPress={() => setBrushSize(item.value)}
                    style={[styles.sizeBtn, active && styles.sizeBtnActive]}
                  >
                    <View
                      style={{
                        width: item.dot,
                        height: item.dot,
                        borderRadius: item.dot / 2,
                        backgroundColor: active ? AnonColors.white : AnonColors.charcoal,
                      }}
                    />
                  </Pressable>
                );
              })}
            </View>

            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.paletteTabs}>
              {DRAW_PALETTES.map((pal, idx) => {
                const active = idx === paletteIndex;
                return (
                  <Pressable
                    key={pal.id}
                    accessibilityRole="button"
                    disabled={isSelfReady}
                    onPress={() => setPaletteIndex(idx)}
                    style={[styles.paletteTab, active && styles.paletteTabActive]}
                  >
                    <Text style={[styles.paletteTabText, active && styles.paletteTabTextActive]}>
                      {pal.label}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>

          {/* Row 3: Color Swatches */}
          <View style={styles.swatchesRow}>
            {activePalette.colors.map((swatch) => {
              const selected = color === swatch && tool !== 'eraser';
              return (
                <Pressable
                  key={swatch}
                  accessibilityRole="button"
                  accessibilityLabel={`Renk ${swatch}`}
                  disabled={isSelfReady}
                  onPress={() => {
                    setColor(swatch);
                    if (tool === 'eraser') setTool('pen');
                  }}
                  style={[styles.swatchWrap, selected && styles.swatchWrapSelected]}
                >
                  <View style={[styles.swatch, { backgroundColor: swatch }]} />
                </Pressable>
              );
            })}
          </View>
        </View>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: AnonColors.ivory },

  // Phase 0 & 1: Waiting / Prompt reveal
  promptSafeArea: {
    flex: 1,
    paddingHorizontal: AnonSpacing.lg,
    paddingTop: AnonSpacing.sm,
    paddingBottom: AnonSpacing.lg,
  },
  topbar: { height: 42, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  phaseTag: {
    color: AnonColors.burgundy,
    fontFamily: AnonFont.sans,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.4,
  },
  promptCenter: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: AnonSpacing.lg },
  promptCard: {
    width: '100%',
    maxWidth: 380,
    backgroundColor: AnonColors.white,
    borderRadius: AnonRadius.lg,
    borderWidth: 1,
    borderColor: AnonColors.line,
    padding: AnonSpacing.xl,
    alignItems: 'center',
    gap: AnonSpacing.md,
    shadowColor: '#000000',
    shadowOpacity: 0.06,
    shadowRadius: 16,
    elevation: 3,
  },
  promptEyebrow: {
    color: AnonColors.taupe,
    fontFamily: AnonFont.sans,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.6,
  },
  promptTitle: {
    color: AnonColors.charcoal,
    fontFamily: AnonFont.display,
    fontSize: 28,
    lineHeight: 36,
    textAlign: 'center',
  },
  promptRule: { width: 42, height: 1, backgroundColor: AnonColors.taupeLight },
  promptHint: {
    color: '#6F6661',
    fontFamily: AnonFont.sans,
    fontSize: 13,
    lineHeight: 20,
    textAlign: 'center',
  },
  promptCountdownPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: AnonRadius.pill,
    backgroundColor: '#EEE8E0',
  },
  promptCountdownDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: AnonColors.burgundy },
  promptCountdownText: {
    color: AnonColors.burgundy,
    fontFamily: AnonFont.sans,
    fontSize: 13,
    fontWeight: '700',
  },
  waitCancelBtn: {
    minHeight: 50,
    borderRadius: AnonRadius.pill,
    borderWidth: 1,
    borderColor: AnonColors.taupeLight,
    backgroundColor: AnonColors.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  waitCancelText: {
    color: AnonColors.ink,
    fontFamily: AnonFont.sans,
    fontSize: 14,
    fontWeight: '700',
  },

  // Phase 2: Drawing screen
  drawSafeArea: {
    flex: 1,
    paddingHorizontal: AnonSpacing.md,
    paddingTop: AnonSpacing.xs,
    paddingBottom: AnonSpacing.sm,
    gap: 8,
  },
  drawHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    minHeight: 42,
  },
  timerPill: {
    minWidth: 54,
    height: 36,
    paddingHorizontal: 12,
    borderRadius: AnonRadius.pill,
    backgroundColor: AnonColors.white,
    borderWidth: 1,
    borderColor: AnonColors.line,
    alignItems: 'center',
    justifyContent: 'center',
  },
  timerPillUrgent: { backgroundColor: AnonColors.ink, borderColor: AnonColors.ink },
  timerValue: { color: AnonColors.charcoal, fontFamily: AnonFont.sans, fontSize: 14, fontWeight: '800' },
  timerValueUrgent: { color: AnonColors.white },

  partnerPill: {
    flex: 1,
    height: 34,
    paddingHorizontal: 10,
    borderRadius: AnonRadius.pill,
    backgroundColor: '#EEE8E0',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  partnerPillReady: { backgroundColor: '#E3F0E6' },
  partnerDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: AnonColors.taupe },
  partnerDotReady: { backgroundColor: '#2E7D4F' },
  partnerStatusText: {
    color: '#6E6661',
    fontFamily: AnonFont.sans,
    fontSize: 11,
    fontWeight: '700',
    flexShrink: 1,
  },
  partnerStatusTextReady: { color: '#2E7D4F' },

  readyButton: {
    minWidth: 84,
    height: 36,
    paddingHorizontal: 14,
    borderRadius: AnonRadius.pill,
    backgroundColor: '#CFCAC4',
    alignItems: 'center',
    justifyContent: 'center',
  },
  readyButtonActive: {
    backgroundColor: '#2E7D4F',
  },
  readyButtonDone: {
    backgroundColor: '#3B6E4E',
  },
  readyButtonText: {
    color: '#75706B',
    fontFamily: AnonFont.sans,
    fontSize: 12,
    fontWeight: '800',
  },
  readyButtonTextActive: {
    color: AnonColors.white,
  },

  leftBanner: {
    alignSelf: 'center',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: AnonRadius.pill,
    backgroundColor: AnonColors.stoneSoft,
  },
  leftBannerText: { color: AnonColors.ink, fontFamily: AnonFont.sans, fontSize: 11, fontWeight: '700' },

  miniPrompt: {
    backgroundColor: '#EFE9E1',
    borderRadius: AnonRadius.sm,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  miniPromptText: {
    color: AnonColors.charcoal,
    fontFamily: AnonFont.display,
    fontSize: 15,
    lineHeight: 20,
    textAlign: 'center',
  },

  canvasFrame: {
    flex: 1,
    width: '100%',
    maxWidth: 460,
    alignSelf: 'center',
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: AnonRadius.md,
    borderWidth: 1,
    borderColor: AnonColors.line,
    backgroundColor: AnonColors.white,
    overflow: 'hidden',
    position: 'relative',
  },
  readyOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: 'rgba(247, 244, 239, 0.72)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: AnonSpacing.lg,
  },
  readyOverlayCard: {
    backgroundColor: AnonColors.white,
    borderRadius: AnonRadius.md,
    borderWidth: 1,
    borderColor: AnonColors.line,
    paddingHorizontal: 22,
    paddingVertical: 16,
    alignItems: 'center',
    gap: 4,
  },
  readyOverlayTitle: { color: '#2E7D4F', fontFamily: AnonFont.display, fontSize: 20 },
  readyOverlaySub: { color: '#6E6661', fontFamily: AnonFont.sans, fontSize: 12, textAlign: 'center' },

  // Tool dock
  dock: {
    width: '100%',
    maxWidth: 460,
    alignSelf: 'center',
    backgroundColor: AnonColors.white,
    borderRadius: AnonRadius.md,
    borderWidth: 1,
    borderColor: AnonColors.line,
    padding: 10,
    gap: 9,
  },
  dockDisabled: { opacity: 0.55 },
  dockRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  toolsRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  toolChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: AnonRadius.pill,
    borderWidth: 1,
    borderColor: AnonColors.line,
    backgroundColor: AnonColors.ivory,
  },
  toolChipActive: { backgroundColor: AnonColors.burgundy, borderColor: AnonColors.burgundy },
  toolIcon: { color: AnonColors.charcoal, fontSize: 12 },
  toolLabel: { color: AnonColors.charcoal, fontFamily: AnonFont.sans, fontSize: 11, fontWeight: '700' },
  toolTextActive: { color: AnonColors.white },

  historyActions: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  miniAction: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 1,
    borderColor: AnonColors.line,
    backgroundColor: AnonColors.ivory,
    alignItems: 'center',
    justifyContent: 'center',
  },
  miniActionDisabled: { opacity: 0.35 },
  miniActionText: { color: AnonColors.charcoal, fontSize: 13, fontWeight: '700' },

  sizesRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  sizeBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 1,
    borderColor: AnonColors.line,
    backgroundColor: AnonColors.ivory,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sizeBtnActive: { backgroundColor: AnonColors.charcoal, borderColor: AnonColors.charcoal },

  paletteTabs: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  paletteTab: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: AnonRadius.pill,
    backgroundColor: AnonColors.ivory,
  },
  paletteTabActive: { backgroundColor: AnonColors.ink },
  paletteTabText: { color: AnonColors.taupe, fontFamily: AnonFont.sans, fontSize: 10, fontWeight: '800' },
  paletteTabTextActive: { color: AnonColors.white },

  swatchesRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 4 },
  swatchWrap: {
    width: 30,
    height: 30,
    borderRadius: 15,
    padding: 2,
    borderWidth: 2,
    borderColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
  },
  swatchWrapSelected: { borderColor: AnonColors.burgundy },
  swatch: {
    width: '100%',
    height: '100%',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(38, 35, 38, 0.14)',
  },
  pressed: { opacity: 0.78 },
});
