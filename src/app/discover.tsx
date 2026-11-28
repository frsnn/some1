import { router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Circle, Path } from 'react-native-svg';

import { AppMark } from '@/components/anon/app-mark';
import { PrimaryButton } from '@/components/anon/primary-button';
import { AnonColors, AnonFont, AnonRadius, AnonSpacing } from '@/constants/anon-theme';
import { useProfile } from '@/providers/profile-provider';

export default function DiscoverScreen() {
  const { profile } = useProfile();
  const handleName = profile?.nickname ?? 'some104829';

  return (
    <View style={styles.screen}>
      <StatusBar style="dark" />
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.topbar}>
          <AppMark />
          <View style={styles.topActions}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Arkadaşlar"
              hitSlop={10}
              onPress={() => router.push('/friends')}
              style={({ pressed }) => [styles.friendsButton, pressed && styles.pressed]}
            >
              <Text style={styles.friendsButtonText}>Arkadaşlar</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Ayarları aç"
              hitSlop={12}
              onPress={() => router.push('/settings')}
              style={({ pressed }) => [styles.settingsButton, pressed && styles.pressed]}
            >
              <Svg width={17} height={17} viewBox="0 0 20 20" fill="none">
                <Path
                  d="M3.5 6H16.5M3.5 14H16.5"
                  stroke={AnonColors.ink}
                  strokeWidth={1.75}
                  strokeLinecap="round"
                />
                <Circle cx={7.5} cy={6} r={2.25} fill={AnonColors.white} stroke={AnonColors.ink} strokeWidth={1.75} />
                <Circle cx={12.5} cy={14} r={2.25} fill={AnonColors.white} stroke={AnonColors.ink} strokeWidth={1.75} />
              </Svg>
            </Pressable>
          </View>
        </View>

        <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
          <View style={styles.greetingBlock}>
            <Text style={styles.eyebrow}>SENİN ALANIN</Text>
            <Text style={styles.greeting}>Merhaba,</Text>
            <Text style={styles.nickname}>{handleName}</Text>
          </View>

          {/* Editorial Ink Encounter Card */}
          <View style={styles.encounterCard}>
            <View style={styles.encounterTop}>
              <Text style={styles.encounterEyebrow}>BİRE BİR KARŞILAŞMA</Text>
              <View style={styles.encounterDot} />
            </View>
            <Text style={styles.encounterTitle}>
              Tanımadığın biriyle aynı soruda buluş.
            </Text>
            <View style={styles.encounterRule} />
            <Text style={styles.encounterBody}>
              Eşleştiğinizde 5 saniye boyunca tek bir soru görürsünüz. Ardından 45 saniyelik çizimleriniz sohbetin ilk mesajı olur.
            </Text>
          </View>

          {/* Secondary Editorial Friends Card */}
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push('/friends')}
            style={({ pressed }) => [styles.friendsCard, pressed && styles.pressed]}
          >
            <View style={styles.friendsCardCopy}>
              <Text style={styles.friendsCardEyebrow}>BAĞLANTILARIN</Text>
              <Text style={styles.friendsCardTitle}>Arkadaş listesi</Text>
              <Text style={styles.friendsCardNote}>
                Sadece sende görünen isimler ver, dürt veya kaldığınız yerden konuşmaya devam et.
              </Text>
            </View>
            <Text style={styles.friendsCardArrow}>›</Text>
          </Pressable>
        </ScrollView>

        <View style={styles.footer}>
          <PrimaryButton label="Eşleşmeyi başlat" onPress={() => router.push('/matching')} />
          <Text style={styles.footerNote}>Kimlik bilgilerin paylaşılmaz; istediğin an ayrılabilirsin.</Text>
        </View>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: AnonColors.ivory },
  safeArea: { flex: 1, paddingHorizontal: AnonSpacing.lg, paddingTop: AnonSpacing.sm },
  topbar: { height: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  topActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  friendsButton: {
    height: 36,
    paddingHorizontal: 14,
    borderRadius: AnonRadius.pill,
    borderWidth: 1,
    borderColor: AnonColors.taupeLight,
    backgroundColor: AnonColors.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  friendsButtonText: { color: AnonColors.ink, fontFamily: AnonFont.sans, fontSize: 12, fontWeight: '700' },
  settingsButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: AnonColors.taupeLight,
    backgroundColor: AnonColors.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  content: { paddingTop: AnonSpacing.xl, paddingBottom: AnonSpacing.lg, gap: AnonSpacing.lg },
  greetingBlock: { gap: 2 },
  eyebrow: {
    color: AnonColors.taupe,
    fontFamily: AnonFont.sans,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.6,
    marginBottom: 6,
  },
  greeting: { color: AnonColors.mutedText, fontFamily: AnonFont.display, fontSize: 28, lineHeight: 34 },
  nickname: { color: AnonColors.ink, fontFamily: AnonFont.display, fontSize: 36, lineHeight: 42, letterSpacing: -0.5 },

  encounterCard: {
    backgroundColor: AnonColors.ink,
    borderRadius: AnonRadius.lg,
    padding: AnonSpacing.lg,
    gap: AnonSpacing.md,
  },
  encounterTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  encounterEyebrow: {
    color: '#A8A096',
    fontFamily: AnonFont.sans,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.5,
  },
  encounterDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: AnonColors.ivory },
  encounterTitle: {
    color: AnonColors.white,
    fontFamily: AnonFont.display,
    fontSize: 28,
    lineHeight: 34,
    letterSpacing: -0.3,
  },
  encounterRule: { width: 40, height: 1, backgroundColor: '#3D3A37' },
  encounterBody: {
    color: '#CCC5BC',
    fontFamily: AnonFont.sans,
    fontSize: 13,
    lineHeight: 20,
  },

  friendsCard: {
    backgroundColor: AnonColors.white,
    borderRadius: AnonRadius.md,
    borderWidth: 1,
    borderColor: AnonColors.line,
    padding: AnonSpacing.lg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: AnonSpacing.md,
  },
  friendsCardCopy: { flex: 1, gap: 4 },
  friendsCardEyebrow: {
    color: AnonColors.taupe,
    fontFamily: AnonFont.sans,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.4,
  },
  friendsCardTitle: { color: AnonColors.ink, fontFamily: AnonFont.display, fontSize: 21, lineHeight: 26 },
  friendsCardNote: { color: AnonColors.mutedText, fontFamily: AnonFont.sans, fontSize: 12, lineHeight: 18 },
  friendsCardArrow: { color: AnonColors.ink, fontSize: 26, lineHeight: 28 },

  footer: { paddingVertical: AnonSpacing.md, borderTopWidth: 1, borderColor: AnonColors.line, gap: 9 },
  footerNote: { textAlign: 'center', color: AnonColors.taupe, fontFamily: AnonFont.sans, fontSize: 11 },
  pressed: { opacity: 0.76 },
});
