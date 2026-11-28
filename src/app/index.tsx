import { router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AppMark } from '@/components/anon/app-mark';
import { PrimaryButton } from '@/components/anon/primary-button';
import { AnonColors, AnonFont, AnonRadius, AnonSpacing } from '@/constants/anon-theme';
import { useAuth } from '@/providers/auth-provider';
import { usePresence } from '@/providers/presence-provider';
import { useProfile } from '@/providers/profile-provider';

const RITUAL_STEPS = [
  { step: '01', title: 'Aynı soru', detail: 'Eşleştiğiniz an ikinize de tek cümlelik aynı soru açılır.' },
  { step: '02', title: '45 saniye çizim', detail: 'Kelime kullanmadan cevabını tuvalde çizerek anlatırsın.' },
  { step: '03', title: 'Gerçek sohbet', detail: 'Çizimler ilk mesaj olarak düşer, bire bir sohbet başlar.' },
] as const;

export default function WelcomeScreen() {
  const { error, isLoading, retry } = useAuth();
  const { onlineCount } = usePresence();
  const { profile } = useProfile();

  return (
    <View style={styles.screen}>
      <StatusBar style="dark" />
      <SafeAreaView style={styles.safeArea}>
        {/* Top bar with brand mark + live active user indicator */}
        <View style={styles.topbar}>
          <AppMark />
          <View style={styles.livePill}>
            <View style={styles.liveDot} />
            <Text style={styles.liveCountText}>{onlineCount} aktif kullanıcı</Text>
          </View>
        </View>

        {/* Editorial Hero */}
        <View style={styles.hero}>
          <View style={styles.copy}>
            <Text style={styles.kicker}>PROFİLSİZ · ÖNYARGISIZ</Text>
            <Text style={styles.title}>
              Kelimelerden önce{'\n'}bir çizgiyle tanış.
            </Text>
            <Text style={styles.subtitle}>
              some1 seni rastgele biriyle buluşturur. Vitrin yok, takipçi yok — yalnızca paylaşılan bir an.
            </Text>
          </View>

          {/* Hinge-inspired crisp editorial card */}
          <View style={styles.ritualCard}>
            {RITUAL_STEPS.map((item, idx) => (
              <View key={item.step}>
                {idx > 0 && <View style={styles.divider} />}
                <View style={styles.ritualRow}>
                  <Text style={styles.stepNum}>{item.step}</Text>
                  <View style={styles.ritualBody}>
                    <Text style={styles.ritualTitle}>{item.title}</Text>
                    <Text style={styles.ritualDetail}>{item.detail}</Text>
                  </View>
                </View>
              </View>
            ))}

            <View style={styles.cardFooter}>
              <View style={styles.identityWrap}>
                <Text style={styles.identityLabel}>ANONİM KİMLİĞİN</Text>
                <Text style={styles.identityValue}>{profile?.nickname ?? 'hazırlanıyor…'}</Text>
              </View>
              <View style={styles.pulseBadge}>
                <View style={styles.liveDot} />
                <Text style={styles.pulseBadgeText}>Şu an açık</Text>
              </View>
            </View>
          </View>
        </View>

        {/* Footer CTA */}
        <View style={styles.footer}>
          {error ? (
            <View style={styles.authError}>
              <Text style={styles.authErrorText}>{error}</Text>
              <Pressable
                accessibilityRole="button"
                disabled={isLoading}
                onPress={() => void retry()}
                style={({ pressed }) => [
                  styles.retryButton,
                  isLoading && styles.retryDisabled,
                  pressed && styles.retryPressed,
                ]}
              >
                <Text style={styles.retryText}>{isLoading ? 'Deneniyor…' : 'Tekrar dene'}</Text>
              </Pressable>
            </View>
          ) : (
            <PrimaryButton
              label={isLoading ? 'Alan hazırlanıyor' : 'Devam et'}
              disabled={isLoading}
              onPress={() => router.push('/discover')}
            />
          )}
          <Text style={styles.note}>
            {isLoading
              ? 'Anonim oturumun hazırlanıyor.'
              : 'Devam ederek topluluk ilkelerimizi kabul etmiş olursun.'}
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
    justifyContent: 'space-between',
  },
  topbar: {
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  livePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: AnonRadius.pill,
    backgroundColor: AnonColors.white,
    borderWidth: 1,
    borderColor: AnonColors.line,
  },
  liveDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: AnonColors.success },
  liveCountText: {
    color: AnonColors.ink,
    fontFamily: AnonFont.sans,
    fontSize: 12,
    fontWeight: '700',
  },
  hero: { flex: 1, justifyContent: 'center', gap: AnonSpacing.xl },
  copy: { gap: 12 },
  kicker: {
    color: AnonColors.taupe,
    fontFamily: AnonFont.sans,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.8,
  },
  title: {
    color: AnonColors.ink,
    fontFamily: AnonFont.display,
    fontSize: 36,
    lineHeight: 42,
    letterSpacing: -0.6,
  },
  subtitle: {
    color: AnonColors.mutedText,
    fontFamily: AnonFont.sans,
    fontSize: 15,
    lineHeight: 22,
    maxWidth: 360,
  },
  ritualCard: {
    backgroundColor: AnonColors.white,
    borderRadius: AnonRadius.md,
    borderWidth: 1,
    borderColor: AnonColors.line,
    paddingHorizontal: AnonSpacing.md,
    paddingTop: AnonSpacing.sm,
    paddingBottom: AnonSpacing.md,
  },
  divider: { height: 1, backgroundColor: AnonColors.line },
  ritualRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 14,
    paddingVertical: 13,
  },
  stepNum: {
    color: AnonColors.taupe,
    fontFamily: AnonFont.display,
    fontSize: 15,
    lineHeight: 20,
    minWidth: 22,
  },
  ritualBody: { flex: 1, gap: 2 },
  ritualTitle: {
    color: AnonColors.ink,
    fontFamily: AnonFont.sans,
    fontSize: 14,
    fontWeight: '700',
  },
  ritualDetail: {
    color: AnonColors.mutedText,
    fontFamily: AnonFont.sans,
    fontSize: 12,
    lineHeight: 17,
  },
  cardFooter: {
    marginTop: 6,
    paddingTop: 12,
    borderTopWidth: 1,
    borderColor: AnonColors.line,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  identityWrap: { gap: 2 },
  identityLabel: {
    color: AnonColors.taupe,
    fontFamily: AnonFont.sans,
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 1.3,
  },
  identityValue: {
    color: AnonColors.ink,
    fontFamily: AnonFont.display,
    fontSize: 17,
  },
  pulseBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: AnonRadius.pill,
    backgroundColor: AnonColors.ivory,
  },
  pulseBadgeText: {
    color: AnonColors.mutedText,
    fontFamily: AnonFont.sans,
    fontSize: 11,
    fontWeight: '600',
  },
  footer: { gap: AnonSpacing.sm, paddingTop: AnonSpacing.md },
  authError: {
    borderWidth: 1,
    borderColor: AnonColors.taupeLight,
    borderRadius: AnonRadius.md,
    backgroundColor: AnonColors.ivoryDeep,
    padding: AnonSpacing.md,
    gap: AnonSpacing.sm,
  },
  authErrorText: { color: AnonColors.ink, fontFamily: AnonFont.sans, fontSize: 13, lineHeight: 19 },
  retryButton: {
    alignSelf: 'flex-start',
    borderRadius: AnonRadius.pill,
    backgroundColor: AnonColors.ink,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  retryPressed: { opacity: 0.75 },
  retryDisabled: { opacity: 0.55 },
  retryText: { color: AnonColors.white, fontFamily: AnonFont.sans, fontSize: 12, fontWeight: '800' },
  note: {
    color: AnonColors.taupe,
    fontFamily: AnonFont.sans,
    fontSize: 11,
    lineHeight: 16,
    textAlign: 'center',
    paddingHorizontal: AnonSpacing.md,
  },
});
