import { router, useFocusEffect } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useRef, useState } from 'react';
import {
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AppMark } from '@/components/anon/app-mark';
import { BackButton } from '@/components/anon/back-button';
import { SettingToggle } from '@/components/anon/setting-toggle';
import { AnonColors, AnonFont, AnonRadius, AnonSpacing } from '@/constants/anon-theme';
import { presentSocialNotificationImmediate } from '@/lib/notifications';
import {
  fetchMyReports,
  fetchRecentContacts,
  REPORT_REASONS,
  submitUserReport,
  type RecentContactItem,
  type UserReportItem,
} from '@/lib/safety';
import { useAuth } from '@/providers/auth-provider';
import { useProfile } from '@/providers/profile-provider';
import { useSettings } from '@/providers/settings-provider';

function formatReportStatus(status: UserReportItem['status']) {
  if (status === 'reviewing') return 'İnceleniyor';
  if (status === 'resolved') return 'Çözüldü';
  if (status === 'dismissed') return 'Kapatıldı';
  return 'İncelemede';
}

export default function SettingsScreen() {
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const { error: profileError, profile, retry: retryProfile } = useProfile();
  const { blockedCount, refreshBlockedCount, settings, updateSetting } = useSettings();

  const [showReportModal, setShowReportModal] = useState(false);
  const [recentContacts, setRecentContacts] = useState<RecentContactItem[]>([]);
  const [myReports, setMyReports] = useState<UserReportItem[]>([]);
  const [isLoadingReportData, setIsLoadingReportData] = useState(false);
  const [selectedContact, setSelectedContact] = useState<RecentContactItem | null>(null);
  const [selectedReason, setSelectedReason] = useState<string>(REPORT_REASONS[0]);
  const [reportDescription, setReportDescription] = useState('');
  const [isSubmittingReport, setIsSubmittingReport] = useState(false);
  const [reportFeedback, setReportFeedback] = useState<string | null>(null);
  const [reportError, setReportError] = useState<string | null>(null);

  const secretTapCountRef = useRef(0);
  const secretLastTapMsRef = useRef(0);

  const handleIdentityAvatarTap = () => {
    const now = Date.now();
    if (now - secretLastTapMsRef.current > 650) {
      secretTapCountRef.current = 1;
    } else {
      secretTapCountRef.current += 1;
    }
    secretLastTapMsRef.current = now;

    if (secretTapCountRef.current >= 7) {
      secretTapCountRef.current = 0;
      secretLastTapMsRef.current = 0;
      router.push('/admin');
    }
  };

  useFocusEffect(
    useCallback(() => {
      void refreshBlockedCount();
    }, [refreshBlockedCount]),
  );

  const openReportModal = () => {
    setShowReportModal(true);
    setReportFeedback(null);
    setReportError(null);
    setReportDescription('');
    setSelectedReason(REPORT_REASONS[0]);

    if (!userId) return;
    setIsLoadingReportData(true);
    void Promise.all([fetchRecentContacts(), fetchMyReports(userId)])
      .then(([contacts, reports]) => {
        setRecentContacts(contacts);
        setSelectedContact(contacts[0] ?? null);
        setMyReports(reports);
      })
      .catch(() => {
        setReportError('Görüşme geçmişi şu anda yüklenemedi.');
      })
      .finally(() => {
        setIsLoadingReportData(false);
      });
  };

  const handleSubmitReport = async () => {
    if (!userId || !selectedContact || !selectedReason || isSubmittingReport) return;
    setIsSubmittingReport(true);
    setReportError(null);
    setReportFeedback(null);
    try {
      await submitUserReport({
        reportedUserId: selectedContact.contactId,
        conversationId: selectedContact.conversationId,
        reason: selectedReason,
        description: reportDescription,
      });
      setReportDescription('');
      setReportFeedback('✦ Bildirimin moderatör ekibine güvenli şekilde iletildi.');
      if (settings.safetyNotifications) {
        presentSocialNotificationImmediate({
          title: 'some1 · Güvenlik',
          body: 'Bildirimin moderatör incelemesine alındı.',
          data: { type: 'safety' },
        });
      }
      const updatedReports = await fetchMyReports(userId);
      setMyReports(updatedReports);
    } catch {
      setReportError('Bildirim gönderilemedi. Lütfen tekrar dene.');
    } finally {
      setIsSubmittingReport(false);
    }
  };

  const blockedSubtitle =
    blockedCount === 0 ? 'Şu an engellenen kimse yok' : `${blockedCount} kişi engellendi`;

  return (
    <View style={styles.screen}>
      <StatusBar style="dark" />
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.topbar}>
          <AppMark />
          <BackButton accessibilityLabel="Keşfete dön" />
        </View>
        <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
          <Text style={styles.eyebrow}>ALANIN</Text>
          <Text style={styles.title}>Ayarlar</Text>
          <Text style={styles.intro}>Buradaki her şey yalnızca bu anonim alanın için.</Text>

          <Text style={styles.sectionLabel}>ANONİM KİMLİK</Text>
          <View style={styles.identityCard}>
            <Pressable onPress={handleIdentityAvatarTap} style={styles.identityAvatar}>
              <Text style={styles.identityAvatarText}>
                {profile?.nickname.charAt(0).toLocaleUpperCase('tr-TR') ?? 'S'}
              </Text>
            </Pressable>
            <View style={styles.identityCopy}>
              <Text style={styles.identityName}>{profile?.nickname ?? 'some104829'}</Text>
              <Text style={styles.identityHint}>Otomatik oluşturuldu · kalıcı anonim kimliğin</Text>
            </View>
          </View>
          {profileError && (
            <Pressable
              accessibilityRole="button"
              onPress={() => void retryProfile()}
              style={styles.profileRetry}
            >
              <Text style={styles.profileRetryText}>Profil bilgileri yüklenemedi · Tekrar dene</Text>
            </Pressable>
          )}

          <Text style={styles.sectionLabel}>GİZLİLİK</Text>
          <View style={styles.groupCard}>
            <SettingToggle
              label="Aktif durumum"
              description="Çevrimiçi ve sohbetteki aktiflik durumunu diğer kişilere göster."
              value={settings.showActiveStatus}
              onValueChange={(value) => void updateSetting('showActiveStatus', value)}
            />
          </View>

          <Text style={styles.sectionLabel}>BİLDİRİMLER</Text>
          <View style={styles.groupCard}>
            <SettingToggle
              label="Yeni eşleşme"
              description="Eşleşme ararken uygulamayı alta aldığında eşleşme bulunursa haber ver."
              value={settings.matchNotifications}
              onValueChange={(value) => void updateSetting('matchNotifications', value)}
            />
            <View style={styles.divider} />
            <SettingToggle
              label="Güvenlik duyuruları"
              description="Bildirim incelemeleri ve topluluk güvenliği güncellemeleri."
              value={settings.safetyNotifications}
              onValueChange={(value) => void updateSetting('safetyNotifications', value)}
            />
          </View>

          <Text style={styles.sectionLabel}>GÜVENLİK</Text>
          <View style={styles.groupCard}>
            <Pressable
              accessibilityRole="button"
              onPress={() => router.push('/blocked-users')}
              style={({ pressed }) => [styles.linkRow, pressed && styles.pressed]}
            >
              <View style={styles.linkCopy}>
                <Text style={styles.linkTitle}>Engellediğin kişiler</Text>
                <Text style={styles.linkDescription}>{blockedSubtitle}</Text>
              </View>
              <Text style={styles.chevron}>›</Text>
            </Pressable>
            <View style={styles.divider} />
            <Pressable
              accessibilityRole="button"
              onPress={openReportModal}
              style={({ pressed }) => [styles.linkRow, pressed && styles.pressed]}
            >
              <View style={styles.linkCopy}>
                <Text style={styles.linkTitle}>Bir durumu bildir</Text>
                <Text style={styles.linkDescription}>Rahatsız edici davranış için moderatör desteği</Text>
              </View>
              <Text style={styles.chevron}>›</Text>
            </Pressable>
          </View>

          <View style={styles.safetyNote}>
            <Text style={styles.safetyMark}>✦</Text>
            <Text style={styles.safetyText}>
              Kendini güvende hissetmediğin her anda sohbeti sonlandırabilir, kişiyi engelleyebilir veya moderatörlere bildirebilirsin.
            </Text>
          </View>
        </ScrollView>
      </SafeAreaView>

      {/* Report Modal */}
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
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <View style={styles.modalHeaderCopy}>
                <Text style={styles.modalEyebrow}>GÜVENLİK MERKEZİ</Text>
                <Text style={styles.modalTitle}>Moderatörlere bildir</Text>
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
              contentContainerStyle={styles.modalScrollContent}
            >
              {isLoadingReportData ? (
                <Text style={styles.helperText}>Son görüşmelerin yükleniyor…</Text>
              ) : recentContacts.length === 0 ? (
                <View style={styles.emptyReportBox}>
                  <Text style={styles.helperText}>
                    Henüz bildirilebilecek bir görüşme geçmişin bulunmuyor. Aktif bir sohbette sağ üstteki Bildir butonundan da anında bildirim gönderebilirsin.
                  </Text>
                </View>
              ) : (
                <>
                  <Text style={styles.fieldLabel}>KİŞİ SEÇ</Text>
                  <View style={styles.chipWrap}>
                    {recentContacts.map((contact) => {
                      const active = selectedContact?.contactId === contact.contactId;
                      return (
                        <Pressable
                          key={contact.contactId}
                          accessibilityRole="button"
                          onPress={() => setSelectedContact(contact)}
                          style={[styles.chip, active && styles.chipActive]}
                        >
                          <Text style={[styles.chipText, active && styles.chipTextActive]}>
                            {contact.nickname}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>

                  <Text style={styles.fieldLabel}>BİLDİRME SEBEBİ</Text>
                  <View style={styles.chipWrap}>
                    {REPORT_REASONS.map((reason) => {
                      const active = selectedReason === reason;
                      return (
                        <Pressable
                          key={reason}
                          accessibilityRole="button"
                          onPress={() => setSelectedReason(reason)}
                          style={[styles.chip, active && styles.chipActive]}
                        >
                          <Text style={[styles.chipText, active && styles.chipTextActive]}>
                            {reason}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>

                  <Text style={styles.fieldLabel}>AÇIKLAMA YAZ (İSTEĞE BAĞLI)</Text>
                  <TextInput
                    value={reportDescription}
                    onChangeText={setReportDescription}
                    placeholder="Ne yaşandığını kısaca yazabilirsin..."
                    placeholderTextColor={AnonColors.taupe}
                    multiline
                    maxLength={500}
                    style={styles.reportInput}
                  />

                  {reportError && <Text style={styles.errorFeedback}>{reportError}</Text>}
                  {reportFeedback && <Text style={styles.successFeedback}>{reportFeedback}</Text>}

                  <Pressable
                    accessibilityRole="button"
                    disabled={isSubmittingReport || !selectedContact}
                    onPress={() => void handleSubmitReport()}
                    style={({ pressed }) => [
                      styles.submitBtn,
                      (isSubmittingReport || !selectedContact) && styles.disabled,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text style={styles.submitBtnText}>
                      {isSubmittingReport ? 'Gönderiliyor…' : 'Moderatörlere gönder'}
                    </Text>
                  </Pressable>
                </>
              )}

              {myReports.length > 0 && (
                <View style={styles.pastReportsSection}>
                  <Text style={styles.fieldLabel}>SON BİLDİRİMLERİN</Text>
                  {myReports.slice(0, 3).map((rep) => (
                    <View key={rep.id} style={styles.pastReportRow}>
                      <View style={styles.pastReportCopy}>
                        <Text numberOfLines={1} style={styles.pastReportReason}>
                          {rep.reason}
                        </Text>
                        {Boolean(rep.description) && (
                          <Text numberOfLines={1} style={styles.pastReportDesc}>
                            {rep.description}
                          </Text>
                        )}
                      </View>
                      <View style={styles.statusBadge}>
                        <Text style={styles.statusBadgeText}>{formatReportStatus(rep.status)}</Text>
                      </View>
                    </View>
                  ))}
                </View>
              )}
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: AnonColors.ivory },
  safeArea: { flex: 1, paddingHorizontal: AnonSpacing.lg, paddingTop: AnonSpacing.sm },
  topbar: { height: 42, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  content: { paddingTop: AnonSpacing.xl, paddingBottom: AnonSpacing.xxl },
  eyebrow: {
    color: AnonColors.burgundy,
    fontFamily: AnonFont.sans,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.5,
  },
  title: { color: AnonColors.charcoal, fontFamily: AnonFont.display, fontSize: 35, lineHeight: 41, marginTop: 5 },
  intro: { color: '#706762', fontFamily: AnonFont.sans, fontSize: 14, lineHeight: 21, marginTop: AnonSpacing.sm, maxWidth: 300 },
  sectionLabel: {
    color: AnonColors.taupe,
    fontFamily: AnonFont.sans,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.4,
    marginTop: AnonSpacing.xl,
    marginBottom: 9,
  },
  identityCard: {
    minHeight: 86,
    padding: AnonSpacing.md,
    borderRadius: AnonRadius.md,
    backgroundColor: AnonColors.stoneSoft,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderWidth: 1,
    borderColor: AnonColors.line,
  },
  identityAvatar: {
    width: 43,
    height: 43,
    borderRadius: 22,
    backgroundColor: AnonColors.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  identityAvatarText: { color: AnonColors.white, fontFamily: AnonFont.display, fontSize: 21 },
  identityCopy: { flex: 1 },
  identityName: { color: AnonColors.ink, fontFamily: AnonFont.display, fontSize: 20 },
  identityHint: { color: AnonColors.mutedText, fontFamily: AnonFont.sans, fontSize: 11, lineHeight: 15, marginTop: 3 },
  profileRetry: { alignSelf: 'flex-start', marginTop: 8 },
  profileRetryText: { color: AnonColors.ink, fontFamily: AnonFont.sans, fontSize: 11, fontWeight: '700' },
  groupCard: {
    paddingHorizontal: AnonSpacing.md,
    borderRadius: AnonRadius.md,
    backgroundColor: AnonColors.white,
    borderWidth: 1,
    borderColor: AnonColors.line,
  },
  divider: { height: 1, backgroundColor: AnonColors.line },
  linkRow: { minHeight: 68, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 16 },
  linkCopy: { flex: 1 },
  linkTitle: { color: AnonColors.ink, fontFamily: AnonFont.sans, fontSize: 14, fontWeight: '700' },
  linkDescription: { color: AnonColors.mutedText, fontFamily: AnonFont.sans, fontSize: 12, lineHeight: 17, marginTop: 3 },
  chevron: { color: AnonColors.ink, fontSize: 25, lineHeight: 25 },
  pressed: { opacity: 0.66 },
  disabled: { opacity: 0.55 },
  safetyNote: {
    flexDirection: 'row',
    gap: 9,
    backgroundColor: AnonColors.ivoryDeep,
    borderWidth: 1,
    borderColor: AnonColors.line,
    padding: AnonSpacing.md,
    borderRadius: AnonRadius.sm,
    marginTop: AnonSpacing.md,
  },
  safetyMark: { color: AnonColors.ink, fontSize: 14 },
  safetyText: { flex: 1, color: AnonColors.mutedText, fontFamily: AnonFont.sans, fontSize: 12, lineHeight: 18 },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(20, 19, 18, 0.72)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: AnonSpacing.md,
  },
  modalDismissLayer: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  modalCard: {
    width: '100%',
    maxWidth: 420,
    maxHeight: '86%',
    backgroundColor: AnonColors.ivory,
    borderRadius: AnonRadius.lg,
    padding: AnonSpacing.lg,
    borderWidth: 1,
    borderColor: AnonColors.line,
    zIndex: 1,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 12,
    marginBottom: AnonSpacing.sm,
  },
  modalHeaderCopy: { flex: 1, gap: 3 },
  modalEyebrow: {
    color: AnonColors.taupe,
    fontFamily: AnonFont.sans,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.4,
  },
  modalTitle: { color: AnonColors.ink, fontFamily: AnonFont.display, fontSize: 24, lineHeight: 29 },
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
  modalCloseText: { color: AnonColors.ink, fontSize: 14, fontWeight: '700' },
  modalScrollContent: { gap: 12, paddingTop: 4, paddingBottom: 6 },
  emptyReportBox: {
    padding: AnonSpacing.md,
    borderRadius: AnonRadius.md,
    backgroundColor: AnonColors.white,
    borderWidth: 1,
    borderColor: AnonColors.line,
  },
  helperText: { color: AnonColors.mutedText, fontFamily: AnonFont.sans, fontSize: 13, lineHeight: 19 },
  fieldLabel: {
    color: AnonColors.taupe,
    fontFamily: AnonFont.sans,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.3,
    marginTop: 4,
  },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: AnonRadius.pill,
    borderWidth: 1,
    borderColor: AnonColors.taupeLight,
    backgroundColor: AnonColors.white,
  },
  chipActive: { backgroundColor: AnonColors.ink, borderColor: AnonColors.ink },
  chipText: { color: AnonColors.ink, fontFamily: AnonFont.sans, fontSize: 12, fontWeight: '700' },
  chipTextActive: { color: AnonColors.white },
  reportInput: {
    minHeight: 84,
    borderRadius: AnonRadius.sm,
    borderWidth: 1,
    borderColor: AnonColors.taupeLight,
    backgroundColor: AnonColors.white,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: AnonColors.ink,
    fontFamily: AnonFont.sans,
    fontSize: 13,
    lineHeight: 19,
    textAlignVertical: 'top',
  },
  errorFeedback: { color: AnonColors.ink, fontFamily: AnonFont.sans, fontSize: 12, fontWeight: '700' },
  successFeedback: { color: AnonColors.success, fontFamily: AnonFont.sans, fontSize: 12, fontWeight: '700' },
  submitBtn: {
    minHeight: 46,
    borderRadius: AnonRadius.pill,
    backgroundColor: AnonColors.ink,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
  submitBtnText: { color: AnonColors.white, fontFamily: AnonFont.sans, fontSize: 14, fontWeight: '700' },
  pastReportsSection: {
    marginTop: 8,
    paddingTop: 12,
    borderTopWidth: 1,
    borderColor: AnonColors.line,
    gap: 8,
  },
  pastReportRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    padding: 10,
    borderRadius: AnonRadius.sm,
    backgroundColor: AnonColors.white,
    borderWidth: 1,
    borderColor: AnonColors.line,
  },
  pastReportCopy: { flex: 1, minWidth: 0, gap: 2 },
  pastReportReason: { color: AnonColors.ink, fontFamily: AnonFont.sans, fontSize: 12, fontWeight: '700' },
  pastReportDesc: { color: AnonColors.mutedText, fontFamily: AnonFont.sans, fontSize: 11 },
  statusBadge: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: AnonRadius.pill,
    backgroundColor: AnonColors.stoneSoft,
  },
  statusBadgeText: { color: AnonColors.ink, fontFamily: AnonFont.sans, fontSize: 10, fontWeight: '800' },
});
