import { router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AppMark } from '@/components/anon/app-mark';
import { SettingToggle } from '@/components/anon/setting-toggle';
import { AnonColors, AnonFont, AnonRadius, AnonSpacing } from '@/constants/anon-theme';
import { useProfile } from '@/providers/profile-provider';

export default function SettingsScreen() {
  const { error: profileError, isLoading: isProfileLoading, profile, retry: retryProfile } = useProfile();
  const [showActiveStatus, setShowActiveStatus] = useState(true);
  const [discoveryEnabled, setDiscoveryEnabled] = useState(true);
  const [matchNotifications, setMatchNotifications] = useState(true);
  const [safetyNotifications, setSafetyNotifications] = useState(true);

  return (
    <View style={styles.screen}>
      <StatusBar style="dark" />
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.topbar}>
          <AppMark />
          <Pressable accessibilityRole="button" accessibilityLabel="Keşfete dön" hitSlop={12} onPress={() => router.back()} style={styles.backButton}><Text style={styles.backIcon}>←</Text></Pressable>
        </View>
        <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
          <Text style={styles.eyebrow}>ALANIN</Text>
          <Text style={styles.title}>Ayarlar</Text>
          <Text style={styles.intro}>Buradaki her şey yalnızca bu anonim alanın için.</Text>

          <Text style={styles.sectionLabel}>ANONİM KİMLİK</Text>
          <View style={styles.identityCard}>
            <View style={styles.identityAvatar}><Text style={styles.identityAvatarText}>{profile?.nickname.charAt(0).toLocaleUpperCase('tr-TR') ?? 'G'}</Text></View>
            <View style={styles.identityCopy}><Text style={styles.identityName}>{profile?.nickname ?? 'Gece Parsı'}</Text><Text style={styles.identityHint}>Otomatik oluşturuldu · yalnızca burada görünür</Text></View>
            <Pressable accessibilityRole="button" disabled={isProfileLoading} onPress={() => void retryProfile()} style={({ pressed }) => [styles.changeButton, pressed && styles.pressed]}><Text style={styles.changeText}>{isProfileLoading ? '...' : 'Yenile'}</Text></Pressable>
          </View>
          {profileError && <Pressable accessibilityRole="button" onPress={() => void retryProfile()} style={styles.profileRetry}><Text style={styles.profileRetryText}>Profil bilgileri yenilenemedi · Tekrar dene</Text></Pressable>}

          <Text style={styles.sectionLabel}>GİZLİLİK</Text>
          <View style={styles.groupCard}>
            <SettingToggle label="Aktif durumum" description="Sohbete açık olduğunu eşleşme ekranında göster." value={showActiveStatus} onValueChange={setShowActiveStatus} />
            <View style={styles.divider} />
            <SettingToggle label="Keşfedilebilir ol" description="Yeni anonim sohbet önerileri al." value={discoveryEnabled} onValueChange={setDiscoveryEnabled} />
          </View>

          <Text style={styles.sectionLabel}>BİLDİRİMLER</Text>
          <View style={styles.groupCard}>
            <SettingToggle label="Yeni eşleşme" description="Sohbete hazır biri olduğunda haber ver." value={matchNotifications} onValueChange={setMatchNotifications} />
            <View style={styles.divider} />
            <SettingToggle label="Güvenlik duyuruları" description="Topluluk ve güvenlik güncellemeleri." value={safetyNotifications} onValueChange={setSafetyNotifications} />
          </View>

          <Text style={styles.sectionLabel}>GÜVENLİK</Text>
          <View style={styles.groupCard}>
            <Pressable accessibilityRole="button" onPress={() => undefined} style={({ pressed }) => [styles.linkRow, pressed && styles.pressed]}><View><Text style={styles.linkTitle}>Engellediğin kişiler</Text><Text style={styles.linkDescription}>Şu an engellenen kimse yok</Text></View><Text style={styles.chevron}>›</Text></Pressable>
            <View style={styles.divider} />
            <Pressable accessibilityRole="button" onPress={() => undefined} style={({ pressed }) => [styles.linkRow, pressed && styles.pressed]}><View><Text style={styles.linkTitle}>Bir durumu bildir</Text><Text style={styles.linkDescription}>Rahatsız edici davranış için güvenli yardım</Text></View><Text style={styles.chevron}>›</Text></Pressable>
          </View>
          <View style={styles.safetyNote}><Text style={styles.safetyMark}>✦</Text><Text style={styles.safetyText}>Kendini güvende hissetmediğin her anda sohbeti sonlandırabilir, kişiyi engelleyebilir veya bildirebilirsin.</Text></View>
        </ScrollView>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: AnonColors.ivory },
  safeArea: { flex: 1, paddingHorizontal: AnonSpacing.lg, paddingTop: AnonSpacing.sm },
  topbar: { height: 42, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  backButton: { width: 36, height: 36, borderRadius: 18, borderWidth: 1, borderColor: AnonColors.taupeLight, alignItems: 'center', justifyContent: 'center' },
  backIcon: { color: AnonColors.charcoal, fontSize: 21, lineHeight: 23 },
  content: { paddingTop: AnonSpacing.xl, paddingBottom: AnonSpacing.xxl },
  eyebrow: { color: AnonColors.burgundy, fontFamily: AnonFont.sans, fontSize: 10, fontWeight: '800', letterSpacing: 1.5 },
  title: { color: AnonColors.charcoal, fontFamily: AnonFont.display, fontSize: 35, lineHeight: 41, marginTop: 5 },
  intro: { color: '#706762', fontFamily: AnonFont.sans, fontSize: 14, lineHeight: 21, marginTop: AnonSpacing.sm, maxWidth: 300 },
  sectionLabel: { color: AnonColors.taupe, fontFamily: AnonFont.sans, fontSize: 10, fontWeight: '800', letterSpacing: 1.4, marginTop: AnonSpacing.xl, marginBottom: 9 },
  identityCard: { minHeight: 90, padding: AnonSpacing.md, borderRadius: AnonRadius.md, backgroundColor: '#F0E5DD', flexDirection: 'row', alignItems: 'center', gap: 12 },
  identityAvatar: { width: 43, height: 43, borderRadius: 22, backgroundColor: AnonColors.burgundy, alignItems: 'center', justifyContent: 'center' },
  identityAvatarText: { color: AnonColors.white, fontFamily: AnonFont.display, fontSize: 22 },
  identityCopy: { flex: 1 },
  identityName: { color: AnonColors.charcoal, fontFamily: AnonFont.display, fontSize: 20 },
  identityHint: { color: '#776C65', fontFamily: AnonFont.sans, fontSize: 11, lineHeight: 15, marginTop: 3 },
  changeButton: { borderWidth: 1, borderColor: '#CDAFB1', borderRadius: AnonRadius.pill, paddingHorizontal: 11, paddingVertical: 7 },
  changeText: { color: AnonColors.burgundy, fontFamily: AnonFont.sans, fontSize: 11, fontWeight: '800' },
  profileRetry: { alignSelf: 'flex-start', marginTop: 8 },
  profileRetryText: { color: AnonColors.burgundy, fontFamily: AnonFont.sans, fontSize: 11, fontWeight: '700' },
  groupCard: { paddingHorizontal: AnonSpacing.md, borderRadius: AnonRadius.md, backgroundColor: AnonColors.white, borderWidth: 1, borderColor: AnonColors.line },
  divider: { height: 1, backgroundColor: AnonColors.line },
  linkRow: { minHeight: 68, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 16 },
  linkTitle: { color: AnonColors.charcoal, fontFamily: AnonFont.sans, fontSize: 14, fontWeight: '700' },
  linkDescription: { color: '#766D67', fontFamily: AnonFont.sans, fontSize: 12, lineHeight: 17, marginTop: 3 },
  chevron: { color: AnonColors.burgundy, fontSize: 25, lineHeight: 25 },
  pressed: { opacity: 0.66 },
  safetyNote: { flexDirection: 'row', gap: 9, backgroundColor: '#F1E3E5', padding: AnonSpacing.md, borderRadius: AnonRadius.sm, marginTop: AnonSpacing.md },
  safetyMark: { color: AnonColors.burgundy, fontSize: 14 },
  safetyText: { flex: 1, color: '#704855', fontFamily: AnonFont.sans, fontSize: 12, lineHeight: 18 },
});
