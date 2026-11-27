import { router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AppMark } from '@/components/anon/app-mark';
import { PrimaryButton } from '@/components/anon/primary-button';
import { AnonColors, AnonFont, AnonRadius, AnonSpacing } from '@/constants/anon-theme';
import { useAuth } from '@/providers/auth-provider';

export default function WelcomeScreen() {
  const { error, isLoading, retry } = useAuth();

  return (
    <View style={styles.screen}>
      <StatusBar style="dark" />
      <SafeAreaView style={styles.safeArea}>
        <AppMark />
        <View style={styles.hero}>
          <View style={styles.art}>
            <View style={[styles.orb, styles.orbOne]} />
            <View style={[styles.orb, styles.orbTwo]} />
            <View style={styles.artCard}>
              <Text style={styles.artEyebrow}>BU AN SENİN</Text>
              <Text style={styles.artTitle}>İsmin yok.{"\n"}Yer açılıyor.</Text>
              <View style={styles.artLine} />
              <Text style={styles.artCaption}>Sadece sen, bir yabancı ve iyi bir sohbet.</Text>
            </View>
          </View>
          <View style={styles.copy}>
            <Text style={styles.kicker}>KİMLİKSİZ SOHBET</Text>
            <Text style={styles.title}>Bazen en iyi{`\n`}sohbetler, hiç{`\n`}tanışmadan başlar.</Text>
            <Text style={styles.subtitle}>ANON seni rastgele biriyle buluşturur. Profil yok, beklenti yok — yalnızca o an.</Text>
          </View>
        </View>
        <View style={styles.footer}>
          {error ? (
            <View style={styles.authError}>
              <Text style={styles.authErrorText}>{error}</Text>
              <Pressable accessibilityRole="button" disabled={isLoading} onPress={() => void retry()} style={({ pressed }) => [styles.retryButton, isLoading && styles.retryDisabled, pressed && styles.retryPressed]}><Text style={styles.retryText}>{isLoading ? 'Deneniyor…' : 'Tekrar dene'}</Text></Pressable>
            </View>
          ) : (
            <PrimaryButton label={isLoading ? 'Alan hazırlanıyor' : 'Bir sohbete yaklaş'} disabled={isLoading} onPress={() => router.push('/discover')} />
          )}
          <Text style={styles.note}>{isLoading ? 'Güvenli ve anonim alanın hazırlanıyor.' : 'Devam ederek topluluk ilkelerimizi kabul etmiş olursun.'}</Text>
        </View>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: AnonColors.ivory },
  safeArea: { flex: 1, paddingHorizontal: AnonSpacing.lg, paddingTop: AnonSpacing.sm, paddingBottom: AnonSpacing.md, justifyContent: 'space-between' },
  hero: { flex: 1, justifyContent: 'center', paddingTop: AnonSpacing.lg },
  art: { height: 278, marginBottom: AnonSpacing.xl, justifyContent: 'center', alignItems: 'center' },
  orb: { position: 'absolute', borderRadius: 999 },
  orbOne: { width: 250, height: 250, backgroundColor: '#E7D6D0', top: 3, left: 8 },
  orbTwo: { width: 174, height: 174, backgroundColor: '#CDAFB1', bottom: 2, right: 4 },
  artCard: { width: '83%', minHeight: 200, borderRadius: AnonRadius.lg, backgroundColor: AnonColors.burgundy, padding: AnonSpacing.lg, justifyContent: 'space-between', shadowColor: '#4B1726', shadowOpacity: 0.16, shadowRadius: 16, elevation: 4 },
  artEyebrow: { color: '#EBCFD3', fontFamily: AnonFont.sans, fontSize: 10, fontWeight: '800', letterSpacing: 1.5 },
  artTitle: { color: AnonColors.white, fontFamily: AnonFont.display, fontSize: 30, lineHeight: 34 },
  artLine: { width: 36, height: 1, backgroundColor: '#D8A6AF' },
  artCaption: { color: '#F0DDE0', fontFamily: AnonFont.sans, fontSize: 12, lineHeight: 17, maxWidth: 190 },
  copy: { gap: AnonSpacing.md },
  kicker: { color: AnonColors.burgundy, fontFamily: AnonFont.sans, fontSize: 11, fontWeight: '800', letterSpacing: 1.7 },
  title: { color: AnonColors.charcoal, fontFamily: AnonFont.display, fontSize: 38, lineHeight: 43, letterSpacing: -0.7 },
  subtitle: { color: '#635B58', fontFamily: AnonFont.sans, fontSize: 15, lineHeight: 23, maxWidth: 360 },
  footer: { gap: AnonSpacing.md, paddingTop: AnonSpacing.lg },
  authError: { borderWidth: 1, borderColor: '#D4AEB7', borderRadius: AnonRadius.md, backgroundColor: '#F2E3E6', padding: AnonSpacing.md, gap: AnonSpacing.sm },
  authErrorText: { color: '#713C4B', fontFamily: AnonFont.sans, fontSize: 13, lineHeight: 19 },
  retryButton: { alignSelf: 'flex-start', borderRadius: AnonRadius.pill, backgroundColor: AnonColors.burgundy, paddingHorizontal: 14, paddingVertical: 9 },
  retryPressed: { opacity: 0.75 },
  retryDisabled: { opacity: 0.55 },
  retryText: { color: AnonColors.white, fontFamily: AnonFont.sans, fontSize: 12, fontWeight: '800' },
  note: { color: AnonColors.taupe, fontFamily: AnonFont.sans, fontSize: 11, lineHeight: 16, textAlign: 'center', paddingHorizontal: AnonSpacing.md },
});
