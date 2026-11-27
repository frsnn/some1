import { router, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Animated, AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AppMark } from '@/components/anon/app-mark';
import { InterestChip } from '@/components/anon/interest-chip';
import { PrimaryButton } from '@/components/anon/primary-button';
import { AnonColors, AnonFont, AnonRadius, AnonSpacing } from '@/constants/anon-theme';
import { cancelRandomMatch, getCurrentRandomMatch, getOwnMatchQueueStatus, joinRandomMatch, subscribeToMatchQueue } from '@/lib/matching';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/providers/auth-provider';

const fallbackInterests = ['Gece sohbeti', 'Müzik'];
type MatchPhase = 'joining' | 'waiting' | 'matched' | 'cancelling' | 'error';
type ActiveMatch = { conversationId: string; partnerName: string };

function getMatchErrorMessage(error: unknown) {
  const message = error instanceof Error
    ? error.message
    : typeof error === 'object' && error !== null && 'message' in error && typeof error.message === 'string'
      ? error.message
      : '';
  const normalized = message.toLowerCase();
  if (normalized.includes('could not find the function') || normalized.includes('schema cache')) return 'Eşleştirme servisi yeni güncellendi. Birkaç saniye bekleyip tekrar dene.';
  if (normalized.includes('permission denied')) return `Eşleştirme izni reddedildi: ${message}`;
  if (normalized.includes('authentication')) return 'Anonim oturumun yenilenemedi. Ana ekrana dönüp tekrar dene.';
  return message || 'Arama başlatılırken beklenmeyen bir hata oluştu.';
}

export default function MatchingScreen() {
  const { interests } = useLocalSearchParams<{ interests?: string }>();
  const { isLoading: isAuthLoading, user } = useAuth();
  const selectedInterests = useMemo(() => interests?.split('|').filter(Boolean) ?? fallbackInterests, [interests]);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [phase, setPhase] = useState<MatchPhase | 'cancelled'>('joining');
  const [activeMatch, setActiveMatch] = useState<ActiveMatch | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [pulse] = useState(() => new Animated.Value(0));

  const resolveCurrentMatch = useCallback(async () => {
    const match = await getCurrentRandomMatch();
    if (!match) return null;

    const { data, error } = await supabase.from('profiles').select('nickname').eq('id', match.partnerId).maybeSingle();
    if (error) throw error;

    const active = { conversationId: match.conversationId, partnerName: data?.nickname ?? 'Bir yabancı' };
    setActiveMatch(active);
    setPhase('matched');
    return active;
  }, []);

  const beginMatching = useCallback(async () => {
    setPhase('joining');
    setElapsedSeconds(0);
    setErrorMessage(null);
    try {
      const result = await joinRandomMatch(selectedInterests);
      if (result.queue_status === 'matched') {
        if (!await resolveCurrentMatch()) throw new Error('MATCH_NOT_AVAILABLE');
        return;
      }
      setPhase('waiting');
    } catch (error) {
      setErrorMessage(getMatchErrorMessage(error));
      setPhase('error');
    }
  }, [resolveCurrentMatch, selectedInterests]);

  const reconcile = useCallback(async () => {
    const active = await resolveCurrentMatch();
    if (active) {
      router.replace({ pathname: '/chat', params: { conversationId: active.conversationId, partner: active.partnerName } });
      return;
    }
    const queueStatus = await getOwnMatchQueueStatus();
    if (queueStatus === 'cancelled') setPhase('cancelled');
    else if (queueStatus === 'waiting') setPhase('waiting');
  }, [resolveCurrentMatch]);

  useEffect(() => {
    if (isAuthLoading || !user) return;
    const unsubscribe = subscribeToMatchQueue(user.id, (status) => {
      if (status === 'matched') void resolveCurrentMatch().catch(() => setPhase('error'));
      if (status === 'cancelled') setPhase('cancelled');
    }, (status) => { if (status === 'SUBSCRIBED') void reconcile().catch((error) => { setErrorMessage(getMatchErrorMessage(error)); setPhase('error'); }); });
    const task = setTimeout(() => { void beginMatching(); }, 0);
    const appState = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') void reconcile().catch((error) => { setErrorMessage(getMatchErrorMessage(error)); setPhase('error'); });
    });
    return () => { clearTimeout(task); appState.remove(); unsubscribe(); };
  }, [beginMatching, isAuthLoading, reconcile, resolveCurrentMatch, user]);

  useEffect(() => {
    if (phase !== 'waiting') return;
    const ticker = setInterval(() => setElapsedSeconds((seconds) => seconds + 1), 1000);
    return () => clearInterval(ticker);
  }, [phase]);

  useEffect(() => {
    if (phase !== 'joining' && phase !== 'waiting') return;
    const animation = Animated.loop(Animated.sequence([
      Animated.timing(pulse, { toValue: 1, duration: 1150, useNativeDriver: true }),
      Animated.timing(pulse, { toValue: 0, duration: 1150, useNativeDriver: true }),
    ]));
    animation.start();
    return () => animation.stop();
  }, [phase, pulse]);

  const cancel = async () => {
    setPhase('cancelling');
    try { const status = await cancelRandomMatch(); if (status === 'cancelled') router.replace('/discover'); else if (status === 'matched') { if (!await resolveCurrentMatch()) throw new Error('MATCH_NOT_AVAILABLE'); } else setPhase('error'); } catch (error) { setErrorMessage(getMatchErrorMessage(error)); setPhase('error'); }
  };

  const elapsed = `00:${String(elapsedSeconds).padStart(2, '0')}`;
  const isMatched = phase === 'matched';
  const isSearching = phase === 'joining' || phase === 'waiting';
  const ringScale = pulse.interpolate({ inputRange: [0, 1], outputRange: [0.9, 1.18] });
  const ringOpacity = pulse.interpolate({ inputRange: [0, 1], outputRange: [0.42, 0] });

  return (
    <View style={styles.screen}>
      <StatusBar style="dark" />
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.topbar}><AppMark /><Text style={styles.statusLabel}>{isMatched ? 'UYUM BULUNDU' : isSearching ? 'ARANIYOR' : 'TEKRAR DENE'}</Text></View>
        <View style={styles.content}>
          <View style={styles.visual} accessibilityLabel={isMatched ? 'Eşleşme bulundu' : 'Eşleşme aranıyor'}>
            {isSearching && <Animated.View style={[styles.ring, { opacity: ringOpacity, transform: [{ scale: ringScale }] }]} />}
            <View style={[styles.avatar, isMatched && styles.avatarFound]}><Text style={styles.avatarGlyph}>{isMatched ? '✦' : phase === 'error' ? '!' : '…'}</Text></View>
          </View>
          <Text style={styles.title}>{isMatched ? 'Bir sohbet kapısı açıldı.' : phase === 'error' || phase === 'cancelled' ? 'Arama durdu.' : 'Sana uygun bir ses arıyoruz.'}</Text>
          <Text style={styles.description}>{isMatched ? `Karşında ${activeMatch?.partnerName ?? 'bir yabancı'} var. İlk cümle için yer hazır.` : phase === 'error' ? errorMessage ?? 'Arama sona erdi; yeniden deneyebilirsin.' : phase === 'cancelled' ? 'Arama sona erdi; yeniden deneyebilirsin.' : 'Ortak bir merak, doğru bir başlangıç için bazen yeterlidir.'}</Text>
          <View style={styles.timerRow}><View style={styles.timerDot} /><Text style={styles.timerText}>{isMatched ? 'eşleşme hazır' : phase === 'waiting' ? `${elapsed} geçti` : phase === 'cancelling' ? 'arama durduruluyor' : phase === 'error' ? 'yeniden deneme gerekli' : 'arama hazırlanıyor'}</Text></View>
          <View style={styles.interestArea}><Text style={styles.sectionEyebrow}>SOHBETİN İZLERİ</Text><View style={styles.chips}>{selectedInterests.map((interest) => <InterestChip key={interest} label={interest} selected onPress={() => undefined} />)}</View></View>
        </View>
        <View style={styles.footer}>
          {isMatched && activeMatch ? <PrimaryButton label="Sohbete başla" onPress={() => router.replace({ pathname: '/chat', params: { conversationId: activeMatch.conversationId, partner: activeMatch.partnerName } })} /> : phase === 'error' || phase === 'cancelled' ? <PrimaryButton label="Tekrar dene" onPress={() => void beginMatching()} /> : <Pressable accessibilityRole="button" disabled={phase === 'joining' || phase === 'cancelling'} onPress={() => void cancel()} style={({ pressed }) => [styles.cancelButton, (phase === 'joining' || phase === 'cancelling') && styles.disabled, pressed && styles.pressed]}><Text style={styles.cancelText}>Aramayı iptal et</Text></Pressable>}
          <Text style={styles.note}>{isMatched ? 'Karşılıklı olarak kimliğiniz gizli kalır.' : 'İstediğin an aramayı durdurabilirsin.'}</Text>
        </View>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: AnonColors.ivory }, safeArea: { flex: 1, paddingHorizontal: AnonSpacing.lg, paddingTop: AnonSpacing.sm, paddingBottom: AnonSpacing.md }, topbar: { height: 42, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }, statusLabel: { color: AnonColors.burgundy, fontFamily: AnonFont.sans, fontSize: 10, fontWeight: '800', letterSpacing: 1.4 }, content: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingBottom: AnonSpacing.lg }, visual: { width: 192, height: 192, alignItems: 'center', justifyContent: 'center', marginBottom: AnonSpacing.xl }, ring: { position: 'absolute', width: 158, height: 158, borderRadius: 79, borderWidth: 1, borderColor: AnonColors.burgundy }, avatar: { width: 122, height: 122, borderRadius: 61, backgroundColor: '#E5D3CC', alignItems: 'center', justifyContent: 'center', borderWidth: 8, borderColor: '#F0E5DC' }, avatarFound: { backgroundColor: '#E5C7CD', borderColor: '#F2E1E4' }, avatarGlyph: { color: AnonColors.burgundy, fontFamily: AnonFont.display, fontSize: 42, marginTop: -8 }, title: { color: AnonColors.charcoal, fontFamily: AnonFont.display, fontSize: 31, lineHeight: 38, textAlign: 'center', maxWidth: 320 }, description: { color: '#6E6661', fontFamily: AnonFont.sans, fontSize: 14, lineHeight: 21, textAlign: 'center', maxWidth: 295, marginTop: AnonSpacing.md }, timerRow: { marginTop: AnonSpacing.lg, flexDirection: 'row', alignItems: 'center', gap: 7, borderRadius: AnonRadius.pill, paddingHorizontal: 12, paddingVertical: 7, backgroundColor: '#EEE8E0' }, timerDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: AnonColors.burgundy }, timerText: { color: AnonColors.burgundy, fontFamily: AnonFont.sans, fontSize: 12, fontWeight: '700' }, interestArea: { alignSelf: 'stretch', marginTop: AnonSpacing.xxl, paddingTop: AnonSpacing.lg, borderTopWidth: 1, borderColor: AnonColors.line }, sectionEyebrow: { color: AnonColors.taupe, fontFamily: AnonFont.sans, fontSize: 10, letterSpacing: 1.35, fontWeight: '800', marginBottom: AnonSpacing.sm }, chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 }, footer: { gap: AnonSpacing.md }, cancelButton: { minHeight: 58, borderRadius: AnonRadius.pill, borderWidth: 1, borderColor: AnonColors.taupeLight, alignItems: 'center', justifyContent: 'center', backgroundColor: AnonColors.white }, cancelText: { color: AnonColors.charcoal, fontFamily: AnonFont.sans, fontSize: 15, fontWeight: '700' }, disabled: { opacity: 0.55 }, pressed: { opacity: 0.72 }, note: { textAlign: 'center', color: AnonColors.taupe, fontFamily: AnonFont.sans, fontSize: 11 },
});
