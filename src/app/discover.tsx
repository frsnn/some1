import { router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AppMark } from '@/components/anon/app-mark';
import { InterestChip } from '@/components/anon/interest-chip';
import { PrimaryButton } from '@/components/anon/primary-button';
import { AnonColors, AnonFont, AnonRadius, AnonSpacing } from '@/constants/anon-theme';
import { useProfile } from '@/providers/profile-provider';

const interests = ['Gece sohbeti', 'Müzik', 'Hayat', 'Kitaplar', 'Dizi & film', 'Şehir hayatı'];

export default function DiscoverScreen() {
  const { profile } = useProfile();
  const [selectedInterests, setSelectedInterests] = useState<string[]>(['Gece sohbeti', 'Müzik']);
  const toggleInterest = (interest: string) => {
    setSelectedInterests((current) => current.includes(interest) ? current.filter((item) => item !== interest) : [...current, interest]);
  };

  return (
    <View style={styles.screen}>
      <StatusBar style="dark" />
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.topbar}>
          <AppMark />
          <Pressable accessibilityRole="button" accessibilityLabel="Ayarları aç" hitSlop={12} onPress={() => router.push('/settings')} style={styles.settingsButton}><Text style={styles.settingsIcon}>⚙</Text></Pressable>
        </View>
        <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
          <Text style={styles.eyebrow}>SANA ÖZEL</Text>
          <Text style={styles.greeting}>Merhaba,</Text>
          <Text style={styles.nickname}>{profile?.nickname ?? 'Gece Parsı'}</Text>
          <Text style={styles.description}>İstersen bu geceyi paylaşabileceğin birini bulalım.</Text>

          <View style={styles.signalCard}>
            <View style={styles.signalHeader}>
              <View><Text style={styles.cardEyebrow}>ORTAM ŞU AN</Text><Text style={styles.cardTitle}>Sohbete açık</Text></View>
              <View style={styles.live}><View style={styles.liveDot} /><Text style={styles.liveText}>CANLI</Text></View>
            </View>
            <View style={styles.divider} />
            <View style={styles.signalStats}>
              <View><Text style={styles.statValue}>24</Text><Text style={styles.statLabel}>kişi bekliyor</Text></View>
              <View style={styles.statRule} />
              <View><Text style={styles.statValue}>~2 dk</Text><Text style={styles.statLabel}>ortalama eşleşme</Text></View>
            </View>
          </View>

          <View style={styles.interestSection}>
            <Text style={styles.sectionTitle}>Bu gece ne konuşmak istersin?</Text>
            <Text style={styles.sectionNote}>İlgi alanların daha iyi bir sohbet havası yakalamaya yardımcı olur.</Text>
            <View style={styles.chips}>{interests.map((interest) => <InterestChip key={interest} label={interest} selected={selectedInterests.includes(interest)} onPress={() => toggleInterest(interest)} />)}</View>
          </View>
        </ScrollView>
        <View style={styles.footer}>
          <PrimaryButton label="Sohbet alanına gir" onPress={() => router.push({ pathname: '/matching', params: { interests: selectedInterests.join('|') } })} />
          <Text style={styles.footerNote}>Yeni bir sohbet başlatılır; kimlik bilgilerin paylaşılmaz.</Text>
        </View>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: AnonColors.ivory },
  safeArea: { flex: 1, paddingHorizontal: AnonSpacing.lg, paddingTop: AnonSpacing.sm },
  topbar: { height: 42, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  settingsButton: { width: 36, height: 36, borderRadius: 18, borderWidth: 1, borderColor: AnonColors.taupeLight, alignItems: 'center', justifyContent: 'center' },
  settingsIcon: { color: AnonColors.charcoal, fontSize: 19, lineHeight: 21 },
  content: { paddingTop: AnonSpacing.xl, paddingBottom: AnonSpacing.lg },
  eyebrow: { color: AnonColors.burgundy, fontFamily: AnonFont.sans, fontSize: 10, fontWeight: '800', letterSpacing: 1.6, marginBottom: AnonSpacing.sm },
  greeting: { color: AnonColors.charcoal, fontFamily: AnonFont.display, fontSize: 34, lineHeight: 39 },
  nickname: { color: AnonColors.burgundy, fontFamily: AnonFont.display, fontSize: 34, lineHeight: 40 },
  description: { color: '#635B58', fontFamily: AnonFont.sans, fontSize: 15, lineHeight: 23, marginTop: AnonSpacing.md, maxWidth: 330 },
  signalCard: { backgroundColor: AnonColors.white, padding: AnonSpacing.lg, borderRadius: AnonRadius.md, marginTop: AnonSpacing.xl, borderWidth: 1, borderColor: AnonColors.line },
  signalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
  cardEyebrow: { color: AnonColors.taupe, fontFamily: AnonFont.sans, fontSize: 10, fontWeight: '800', letterSpacing: 1.25 },
  cardTitle: { color: AnonColors.charcoal, fontFamily: AnonFont.display, fontSize: 24, lineHeight: 30, marginTop: 3 },
  live: { backgroundColor: '#E8EFE9', paddingHorizontal: 9, paddingVertical: 6, borderRadius: AnonRadius.pill, flexDirection: 'row', alignItems: 'center', gap: 5 },
  liveDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: AnonColors.success },
  liveText: { color: AnonColors.success, fontFamily: AnonFont.sans, fontSize: 9, fontWeight: '800', letterSpacing: 0.8 },
  divider: { height: 1, backgroundColor: AnonColors.line, marginVertical: AnonSpacing.lg },
  signalStats: { flexDirection: 'row', alignItems: 'center', gap: AnonSpacing.lg },
  statValue: { color: AnonColors.charcoal, fontFamily: AnonFont.display, fontSize: 22 },
  statLabel: { color: AnonColors.taupe, fontFamily: AnonFont.sans, fontSize: 11, marginTop: 2 },
  statRule: { width: 1, height: 34, backgroundColor: AnonColors.line },
  interestSection: { marginTop: AnonSpacing.xl },
  sectionTitle: { color: AnonColors.charcoal, fontFamily: AnonFont.display, fontSize: 23, lineHeight: 29 },
  sectionNote: { color: '#756C66', fontFamily: AnonFont.sans, fontSize: 13, lineHeight: 19, marginTop: AnonSpacing.sm, maxWidth: 350 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: AnonSpacing.md },
  footer: { paddingVertical: AnonSpacing.md, borderTopWidth: 1, borderColor: AnonColors.line, gap: 9 },
  footerNote: { textAlign: 'center', color: AnonColors.taupe, fontFamily: AnonFont.sans, fontSize: 11 },
});
