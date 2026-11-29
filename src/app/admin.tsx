import { Image } from 'expo-image';
import { router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useState } from 'react';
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
import { ChatImageBubble } from '@/components/anon/chat-image-bubble';
import { DrawingPreview } from '@/components/anon/drawing-preview';
import { VoiceMessageBubble } from '@/components/anon/voice-message-bubble';
import { AnonColors, AnonFont, AnonRadius, AnonSpacing } from '@/constants/anon-theme';
import {
  banAdminUser,
  changeAdminPasscode,
  clearCachedAdminToken,
  fetchAdminConversationDetails,
  fetchAdminOverview,
  fetchAdminWaitingQueueDiagnostics,
  getCachedAdminToken,
  isAdminMigrationMissingError,
  loginAdmin,
  logoutAdmin,
  resolveAdminErrorLog,
  sendAdminTestPush,
  unbanAdminUser,
  updateAdminReportStatus,
  type AdminBanRow,
  type AdminConversationDetails,
  type AdminErrorRow,
  type AdminOverviewPayload,
  type AdminReportRow,
  type AdminWaitingQueueItem,
} from '@/lib/admin';
import { extractDrawingId } from '@/lib/drawings';
import { extractStoragePath } from '@/lib/messages';
import { extractErrorMessage, getRecentLocalErrors } from '@/lib/telemetry';
import { useAuth } from '@/providers/auth-provider';

type AdminTab = 'overview' | 'reports' | 'bans' | 'errors' | 'push';
type ErrorCategoryFilter = 'all' | AdminErrorRow['category'];

const BAN_DURATION_OPTIONS: { label: string; hours: number | null }[] = [
  { label: '1 Saat', hours: 1 },
  { label: '6 Saat', hours: 6 },
  { label: '24 Saat', hours: 24 },
  { label: '3 Gün', hours: 72 },
  { label: '7 Gün', hours: 168 },
  { label: '30 Gün', hours: 720 },
  { label: 'Süresiz (Kalıcı)', hours: null },
];

const ALL_REPORT_STATUSES: AdminReportRow['status'][] = [
  'open',
  'reviewing',
  'resolved',
  'dismissed',
];

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const day = String(d.getDate()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const hours = String(d.getHours()).padStart(2, '0');
  const mins = String(d.getMinutes()).padStart(2, '0');
  return `${day}.${month} ${hours}:${mins}`;
}

function formatMessageClock(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function formatReportStatusLabel(status: AdminReportRow['status']): string {
  if (status === 'open') return 'Açık';
  if (status === 'reviewing') return 'İnceleniyor';
  if (status === 'resolved') return 'Çözüldü';
  return 'Kapatıldı';
}

function formatCategoryLabel(category: ErrorCategoryFilter): string {
  if (category === 'all') return 'Tümü';
  if (category === 'matchmaking') return 'Eşleşme';
  if (category === 'push') return 'Bildirim / Push';
  if (category === 'media') return 'Medya / Ses';
  if (category === 'chat') return 'Sohbet';
  if (category === 'auth') return 'Oturum';
  return 'Sistem';
}

export default function AdminScreen() {
  const { isLoading: isAuthLoading, user } = useAuth();

  const [adminToken, setAdminToken] = useState<string | null>(() => getCachedAdminToken());
  const [passcode, setPasscode] = useState('');
  const [isAuthenticating, setIsAuthenticating] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [migrationMissing, setMigrationMissing] = useState(false);

  const [activeTab, setActiveTab] = useState<AdminTab>('overview');
  const [overview, setOverview] = useState<AdminOverviewPayload | null>(null);
  const [waitingQueueList, setWaitingQueueList] = useState<AdminWaitingQueueItem[]>([]);
  const [isLoadingData, setIsLoadingData] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);
  const [actionToast, setActionToast] = useState<string | null>(null);

  const [reportFilter, setReportFilter] = useState<'open_only' | 'all'>('open_only');
  const [errorFilter, setErrorFilter] = useState<ErrorCategoryFilter>('all');
  const [showResolvedErrors, setShowResolvedErrors] = useState(false);
  const [busyItemId, setBusyItemId] = useState<string | null>(null);

  // Conversation Inspector Modal state
  const [inspectTarget, setInspectTarget] = useState<{
    conversationId: string;
    report?: AdminReportRow;
    title: string;
  } | null>(null);
  const [inspectDetails, setInspectDetails] = useState<AdminConversationDetails | null>(null);
  const [isLoadingInspect, setIsLoadingInspect] = useState(false);
  const [inspectError, setInspectError] = useState<string | null>(null);
  const [expandedPhotoUrl, setExpandedPhotoUrl] = useState<string | null>(null);

  // Ban User Modal state
  const [banModalTarget, setBanModalTarget] = useState<{
    userId: string;
    nickname: string;
    defaultReason: string;
    reportId?: string | null;
  } | null>(null);
  const [selectedBanHours, setSelectedBanHours] = useState<number | null>(24);
  const [banReasonDraft, setBanReasonDraft] = useState('');
  const [isApplyingBan, setIsApplyingBan] = useState(false);
  const [banModalError, setBanModalError] = useState<string | null>(null);

  const [pushTestFeedback, setPushTestFeedback] = useState<string | null>(null);
  const [isSendingTestPush, setIsSendingTestPush] = useState(false);

  const [newPasscode, setNewPasscode] = useState('');
  const [isChangingPasscode, setIsChangingPasscode] = useState(false);
  const [passcodeFeedback, setPasscodeFeedback] = useState<string | null>(null);

  const localSessionErrors = getRecentLocalErrors();

  const flashToast = useCallback((text: string) => {
    setActionToast(text);
    setTimeout(() => {
      setActionToast((prev) => (prev === text ? null : prev));
    }, 3200);
  }, []);

  const loadDashboard = useCallback(
    async (tokenToUse?: string | null) => {
      const tok = tokenToUse ?? adminToken;
      if (!tok) return;
      setIsLoadingData(true);
      setDataError(null);
      try {
        const [data, queueDiag] = await Promise.all([
          fetchAdminOverview(tok),
          fetchAdminWaitingQueueDiagnostics(tok).catch(() => []),
        ]);
        setOverview(data);
        setWaitingQueueList(queueDiag);
      } catch (error) {
        const msg = extractErrorMessage(error);
        if (msg.includes('ADMIN_UNAUTHORIZED')) {
          clearCachedAdminToken();
          setAdminToken(null);
          setOverview(null);
          setAuthError('Admin oturumunun süresi doldu. Yeniden giriş yap.');
        } else {
          setDataError(msg || 'Yönetim verileri yüklenemedi.');
        }
      } finally {
        setIsLoadingData(false);
      }
    },
    [adminToken],
  );

  useEffect(() => {
    if (!adminToken) return;
    const task = setTimeout(() => {
      void loadDashboard(adminToken);
    }, 0);
    return () => clearTimeout(task);
  }, [adminToken, loadDashboard]);

  const handleLogin = async () => {
    const trimmed = passcode.trim();
    if (!trimmed || isAuthenticating || isAuthLoading || !user) return;
    setIsAuthenticating(true);
    setAuthError(null);
    setMigrationMissing(false);
    try {
      const { token } = await loginAdmin(trimmed);
      setPasscode('');
      setAdminToken(token);
    } catch (error) {
      const msg = extractErrorMessage(error);
      if (isAdminMigrationMissingError(error)) {
        setMigrationMissing(true);
        setAuthError('Phase 13 SQL migration henüz Supabase veritabanında çalıştırılmadı.');
      } else if (msg.includes('ADMIN_RATE_LIMITED')) {
        setAuthError('Çok fazla hatalı deneme yapıldı. 10 dakika sonra tekrar dene.');
      } else if (msg.includes('ADMIN_INVALID_CREDENTIALS')) {
        setAuthError('Admin geçiş anahtarı hatalı.');
      } else {
        setAuthError(msg || 'Giriş yapılamadı.');
      }
    } finally {
      setIsAuthenticating(false);
    }
  };

  const handleLogout = async () => {
    const tok = adminToken;
    setAdminToken(null);
    setOverview(null);
    await logoutAdmin(tok);
    router.replace('/discover');
  };

  const handleUpdateReport = async (
    reportId: string,
    status: AdminReportRow['status'],
  ) => {
    if (!adminToken || busyItemId) return;
    setBusyItemId(reportId);
    setDataError(null);
    try {
      await updateAdminReportStatus(adminToken, reportId, status);
      setOverview((prev) =>
        prev
          ? {
              ...prev,
              reports: prev.reports.map((r) => (r.id === reportId ? { ...r, status } : r)),
            }
          : prev,
      );
      setInspectTarget((prev) =>
        prev && prev.report?.id === reportId
          ? { ...prev, report: { ...prev.report, status } }
          : prev,
      );
      flashToast(`✦ Rapor durumu güncellendi: ${formatReportStatusLabel(status)}`);
      void loadDashboard(adminToken);
    } catch (error) {
      setDataError(extractErrorMessage(error));
    } finally {
      setBusyItemId(null);
    }
  };

  const handleInspectConversation = async (params: {
    conversationId: string;
    report?: AdminReportRow;
    title: string;
  }) => {
    if (!adminToken) return;
    setInspectTarget(params);
    setInspectDetails(null);
    setInspectError(null);
    setIsLoadingInspect(true);
    try {
      const details = await fetchAdminConversationDetails(adminToken, params.conversationId);
      setInspectDetails(details);
    } catch (error) {
      const msg = extractErrorMessage(error);
      if (msg.toLowerCase().includes('could not find the function') || msg.toLowerCase().includes('schema cache')) {
        setInspectError(
          'Sohbet inceleme özelliği için Supabase SQL Editor üzerinden supabase/migrations/20261129030000_phase_14_admin_chat_inspector.sql dosyasını çalıştırın.',
        );
      } else {
        setInspectError(msg || 'Sohbet geçmişi yüklenemedi.');
      }
    } finally {
      setIsLoadingInspect(false);
    }
  };

  const handleToggleErrorResolved = async (log: AdminErrorRow) => {
    if (!adminToken || busyItemId) return;
    const nextResolved = !log.resolved_at;
    setBusyItemId(log.id);
    setDataError(null);
    try {
      await resolveAdminErrorLog(adminToken, log.id, nextResolved);
      flashToast(nextResolved ? '✦ Hata çözüldü olarak işaretlendi.' : 'Hata yeniden açıldı.');
      void loadDashboard(adminToken);
    } catch (error) {
      setDataError(extractErrorMessage(error));
    } finally {
      setBusyItemId(null);
    }
  };

  const handleTestPush = async (targetUserId?: string) => {
    if (!adminToken || isSendingTestPush) return;
    setIsSendingTestPush(true);
    setPushTestFeedback(null);
    try {
      const sentCount = await sendAdminTestPush(adminToken, targetUserId ?? null);
      if (sentCount === 0) {
        setPushTestFeedback(
          'Bu kullanıcı için kayıtlı Expo Push Token bulunamadı. Fiziksel cihazda bildirim izni verilmiş ve FCM (google-services.json) tanımlanmış olmalıdır.',
        );
      } else {
        setPushTestFeedback(
          `✦ ${sentCount} cihaz tokenına test bildirimi gönderildi. Yanıt durumunu birkaç saniye içinde yenileyerek aşağıdan kontrol edebilirsin.`,
        );
        setTimeout(() => {
          void loadDashboard(adminToken);
        }, 1800);
      }
    } catch (error) {
      setPushTestFeedback(`Hata: ${extractErrorMessage(error)}`);
    } finally {
      setIsSendingTestPush(false);
    }
  };

  const handlePasscodeChange = async () => {
    if (!adminToken || isChangingPasscode) return;
    const clean = newPasscode.trim();
    if (clean.length < 8) {
      setPasscodeFeedback('Yeni geçiş anahtarı en az 8 karakter olmalıdır.');
      return;
    }
    setIsChangingPasscode(true);
    setPasscodeFeedback(null);
    try {
      await changeAdminPasscode(adminToken, clean);
      setNewPasscode('');
      setPasscodeFeedback('✦ Admin geçiş anahtarı güvenli şekilde güncellendi.');
    } catch (error) {
      setPasscodeFeedback(`Güncellenemedi: ${extractErrorMessage(error)}`);
    } finally {
      setIsChangingPasscode(false);
    }
  };

  const openBanModal = (params: {
    userId: string;
    nickname: string;
    defaultReason?: string;
    reportId?: string | null;
  }) => {
    const initialReason = params.defaultReason?.trim() || 'Topluluk kuralları ihlali';
    setBanModalTarget({
      userId: params.userId,
      nickname: params.nickname,
      defaultReason: initialReason,
      reportId: params.reportId ?? null,
    });
    setSelectedBanHours(24);
    setBanReasonDraft(initialReason);
    setBanModalError(null);
  };

  const handleApplyBan = async () => {
    if (!adminToken || !banModalTarget || isApplyingBan) return;
    setIsApplyingBan(true);
    setBanModalError(null);
    try {
      await banAdminUser({
        token: adminToken,
        targetUserId: banModalTarget.userId,
        durationHours: selectedBanHours,
        reason: banReasonDraft.trim() || banModalTarget.defaultReason,
        reportId: banModalTarget.reportId ?? null,
      });
      const targetName = banModalTarget.nickname;
      const durationLabel =
        BAN_DURATION_OPTIONS.find((opt) => opt.hours === selectedBanHours)?.label ?? 'Kalıcı';
      setBanModalTarget(null);
      flashToast(`✦ ${targetName} kullanıcısı banlandı (${durationLabel}).`);
      void loadDashboard(adminToken);
    } catch (error) {
      const msg = extractErrorMessage(error);
      if (msg.includes('CANNOT_BAN_SELF')) {
        setBanModalError('Kendi aktif admin oturumunu banlayamazsın.');
      } else {
        setBanModalError(msg || 'Ban işlemi uygulanamadı.');
      }
    } finally {
      setIsApplyingBan(false);
    }
  };

  const handleUnbanUser = async (targetUserId: string, nickname: string) => {
    if (!adminToken || busyItemId) return;
    setBusyItemId(`unban:${targetUserId}`);
    setDataError(null);
    try {
      await unbanAdminUser(adminToken, targetUserId);
      flashToast(`✦ ${nickname} kullanıcısının banı kaldırıldı.`);
      void loadDashboard(adminToken);
    } catch (error) {
      setDataError(extractErrorMessage(error));
    } finally {
      setBusyItemId(null);
    }
  };

  const filteredReports = useMemo(() => {
    const list = overview?.reports ?? [];
    if (reportFilter === 'all') return list;
    return list.filter((r) => r.status === 'open' || r.status === 'reviewing');
  }, [overview?.reports, reportFilter]);

  const filteredErrors = useMemo(() => {
    const list = overview?.errors ?? [];
    return list.filter((err) => {
      if (!showResolvedErrors && err.resolved_at) return false;
      if (errorFilter !== 'all' && err.category !== errorFilter) return false;
      return true;
    });
  }, [errorFilter, overview?.errors, showResolvedErrors]);

  const drawingsMap = useMemo(() => {
    const map: Record<string, AdminConversationDetails['drawings'][number]> = {};
    for (const d of inspectDetails?.drawings ?? []) {
      map[d.id] = d;
    }
    return map;
  }, [inspectDetails?.drawings]);

  // --- AUTH GATE ---
  if (!adminToken) {
    return (
      <KeyboardAvoidingView
        style={styles.screen}
        behavior={Platform.OS === 'web' ? undefined : 'padding'}
      >
        <StatusBar style="dark" />
        <SafeAreaView style={styles.safeArea}>
          <View style={styles.topbar}>
            <AppMark />
            <Pressable
              accessibilityRole="button"
              onPress={() => router.replace('/discover')}
              style={({ pressed }) => [styles.outlinePill, pressed && styles.pressed]}
            >
              <Text style={styles.outlinePillText}>Uygulamaya dön</Text>
            </Pressable>
          </View>

          <ScrollView
            contentContainerStyle={styles.loginContainer}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            <View style={styles.loginCard}>
              <Text style={styles.eyebrow}>GİZLİ YÖNETİM KONSOLU</Text>
              <Text style={styles.loginTitle}>Operasyon & Moderasyon</Text>
              <Text style={styles.loginSubtitle}>
                Bu giriş ekranı normal kullanıcılara görünmez. Kullanıcı bildirimlerini, eşleşme kuyruğu hatalarını ve sistem günlüklerini incelemek için admin anahtarını gir.
              </Text>

              <TextInput
                nativeID="admin-login-passcode"
                value={passcode}
                onChangeText={setPasscode}
                placeholder="Admin geçiş anahtarı"
                placeholderTextColor={AnonColors.taupe}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="current-password"
                onSubmitEditing={() => void handleLogin()}
                style={styles.passcodeInput}
              />

              {authError && (
                <View style={styles.alertBox}>
                  <Text style={styles.alertTitle}>{authError}</Text>
                  {migrationMissing && (
                    <Text style={styles.alertDetail}>
                      Supabase Dashboard → SQL Editor içinde{' '}
                      supabase/migrations/20261129000000_phase_13_admin_telemetry_and_push_fixes.sql{' '}
                      dosyasını çalıştırdıktan sonra giriş yapabilirsin.
                    </Text>
                  )}
                </View>
              )}

              <Pressable
                accessibilityRole="button"
                disabled={isAuthenticating || isAuthLoading || !passcode.trim()}
                onPress={() => void handleLogin()}
                style={({ pressed }) => [
                  styles.primaryBtn,
                  (isAuthenticating || isAuthLoading || !passcode.trim()) && styles.disabled,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={styles.primaryBtnText}>
                  {isAuthenticating ? 'Doğrulanıyor…' : 'Panele giriş yap'}
                </Text>
              </Pressable>

              {localSessionErrors.length > 0 && (
                <View style={styles.localBufferSection}>
                  <Text style={styles.sectionLabel}>
                    BU CİHAZDA YAKALANAN SON TANILAMA KAYITLARI
                  </Text>
                  {localSessionErrors.slice(0, 5).map((item) => (
                    <View key={item.id} style={styles.miniLogRow}>
                      <Text style={styles.miniLogMeta}>
                        {item.category.toUpperCase()} · {item.operation}
                      </Text>
                      <Text style={styles.miniLogMsg}>{item.message}</Text>
                    </View>
                  ))}
                </View>
              )}
            </View>
          </ScrollView>
        </SafeAreaView>
      </KeyboardAvoidingView>
    );
  }

  const m = overview?.metrics;

  // --- AUTHENTICATED DASHBOARD ---
  return (
    <View style={styles.screen}>
      <StatusBar style="dark" />
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.topbar}>
          <View style={styles.topbarLeft}>
            <AppMark />
            <View style={styles.adminBadge}>
              <Text style={styles.adminBadgeText}>ADMIN</Text>
            </View>
          </View>
          <View style={styles.topbarActions}>
            <Pressable
              accessibilityRole="button"
              disabled={isLoadingData}
              onPress={() => void loadDashboard(adminToken)}
              style={({ pressed }) => [
                styles.outlinePill,
                isLoadingData && styles.disabled,
                pressed && styles.pressed,
              ]}
            >
              <Text style={styles.outlinePillText}>{isLoadingData ? 'Yükleniyor…' : 'Yenile'}</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => void handleLogout()}
              style={({ pressed }) => [styles.darkPill, pressed && styles.pressed]}
            >
              <Text style={styles.darkPillText}>Çıkış</Text>
            </Pressable>
          </View>
        </View>

        {/* Navigation Tabs */}
        <View style={styles.tabBar}>
          {(
            [
              { id: 'overview', label: 'Özet' },
              {
                id: 'reports',
                label: m?.openReports ? `Bildirimler (${m.openReports})` : 'Bildirimler',
              },
              {
                id: 'bans',
                label: m?.activeBans ? `Banlılar (${m.activeBans})` : 'Banlılar',
              },
              {
                id: 'errors',
                label: m?.unresolvedErrors
                  ? `Hatalar (${m.unresolvedErrors})`
                  : 'Hatalar & Eşleşme',
              },
              { id: 'push', label: 'Push & Ayar' },
            ] as { id: AdminTab; label: string }[]
          ).map((tab) => {
            const active = activeTab === tab.id;
            return (
              <Pressable
                key={tab.id}
                accessibilityRole="button"
                onPress={() => setActiveTab(tab.id)}
                style={({ pressed }) => [
                  styles.tabBtn,
                  active && styles.tabBtnActive,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={[styles.tabBtnText, active && styles.tabBtnTextActive]}>
                  {tab.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {actionToast && (
          <View style={styles.toastBox}>
            <Text style={styles.toastText}>{actionToast}</Text>
          </View>
        )}

        {dataError && (
          <View style={styles.alertBox}>
            <Text style={styles.alertTitle}>{dataError}</Text>
          </View>
        )}

        <KeyboardAvoidingView
          style={styles.flex}
          behavior={Platform.OS === 'web' ? undefined : 'padding'}
        >
          <ScrollView
            contentContainerStyle={styles.dashboardContent}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            {activeTab === 'overview' && (
              <View style={styles.sectionStack}>
                <Text style={styles.sectionLabel}>CANLI SİSTEM METRİKLERİ</Text>
                <View style={styles.kpiGrid}>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => setActiveTab('reports')}
                    style={({ pressed }) => [styles.kpiCard, pressed && styles.pressed]}
                  >
                    <Text style={styles.kpiValue}>{m?.openReports ?? 0}</Text>
                    <Text style={styles.kpiLabel}>Açık Rapor →</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => setActiveTab('bans')}
                    style={({ pressed }) => [styles.kpiCard, pressed && styles.pressed]}
                  >
                    <Text style={styles.kpiValue}>{m?.activeBans ?? 0}</Text>
                    <Text style={styles.kpiLabel}>Aktif Ban →</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => setActiveTab('errors')}
                    style={({ pressed }) => [styles.kpiCard, pressed && styles.pressed]}
                  >
                    <Text style={styles.kpiValue}>{m?.unresolvedErrors ?? 0}</Text>
                    <Text style={styles.kpiLabel}>Açık Hata →</Text>
                  </Pressable>
                  <View style={styles.kpiCard}>
                    <Text style={styles.kpiValue}>{m?.activeMatches ?? 0}</Text>
                    <Text style={styles.kpiLabel}>Aktif Eşleşme</Text>
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => setActiveTab('errors')}
                    style={({ pressed }) => [styles.kpiCard, pressed && styles.pressed]}
                  >
                    <Text style={styles.kpiValue}>{m?.waitingQueue ?? 0}</Text>
                    <Text style={styles.kpiLabel}>Kuyrukta Bekleyen →</Text>
                  </Pressable>
                  <View style={styles.kpiCard}>
                    <Text style={styles.kpiValue}>{m?.expiredMatches24h ?? 0}</Text>
                    <Text style={styles.kpiLabel}>Kopan Eşleşme (24s)</Text>
                  </View>
                  <View style={styles.kpiCard}>
                    <Text style={styles.kpiValue}>{m?.totalMatches24h ?? 0}</Text>
                    <Text style={styles.kpiLabel}>Toplam Eşleşme (24s)</Text>
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => setActiveTab('push')}
                    style={({ pressed }) => [styles.kpiCard, pressed && styles.pressed]}
                  >
                    <Text style={styles.kpiValue}>{m?.pushTokensTotal ?? 0}</Text>
                    <Text style={styles.kpiLabel}>
                      Push Token ({m?.pushTokensAndroid ?? 0}A / {m?.pushTokensIos ?? 0}i) →
                    </Text>
                  </Pressable>
                  <View style={styles.kpiCard}>
                    <Text style={styles.kpiValue}>{m?.totalUsers ?? 0}</Text>
                    <Text style={styles.kpiLabel}>Toplam Kullanıcı</Text>
                  </View>
                </View>

                <Text style={styles.sectionLabel}>SON MODERASYON & GÜVENLİK HAREKETLERİ</Text>
                {(overview?.moderationEvents ?? []).length === 0 ? (
                  <View style={styles.emptyCard}>
                    <Text style={styles.emptyText}>Henüz moderasyon kaydı bulunmuyor.</Text>
                  </View>
                ) : (
                  (overview?.moderationEvents ?? []).slice(0, 15).map((ev) => (
                    <View key={ev.id} style={styles.itemCard}>
                      <View style={styles.itemHeaderRow}>
                        <Text style={styles.itemStrong}>{ev.event_type}</Text>
                        <Text style={styles.itemTime}>{formatDateTime(ev.created_at)}</Text>
                      </View>
                      <Text style={styles.itemSub}>Kullanıcı: {ev.nickname}</Text>
                    </View>
                  ))
                )}
              </View>
            )}

            {activeTab === 'reports' && (
              <View style={styles.sectionStack}>
                <View style={styles.filterRow}>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => setReportFilter('open_only')}
                    style={({ pressed }) => [
                      styles.filterChip,
                      reportFilter === 'open_only' && styles.filterChipActive,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text
                      style={[
                        styles.filterChipText,
                        reportFilter === 'open_only' && styles.filterChipTextActive,
                      ]}
                    >
                      Açık / İncelenenler
                    </Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => setReportFilter('all')}
                    style={({ pressed }) => [
                      styles.filterChip,
                      reportFilter === 'all' && styles.filterChipActive,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text
                      style={[
                        styles.filterChipText,
                        reportFilter === 'all' && styles.filterChipTextActive,
                      ]}
                    >
                      Tüm Bildirimler ({overview?.reports.length ?? 0})
                    </Text>
                  </Pressable>
                </View>

                {filteredReports.length === 0 ? (
                  <View style={styles.emptyCard}>
                    <Text style={styles.emptyTitle}>İncelenecek kullanıcı bildirimi yok.</Text>
                    <Text style={styles.emptyText}>
                      Kullanıcıların sohbet veya ayarlar içinden gönderdiği tüm şikayetler burada listelenir.
                    </Text>
                  </View>
                ) : (
                  filteredReports.map((rep) => (
                    <View key={rep.id} style={styles.itemCard}>
                      <View style={styles.itemHeaderRow}>
                        <View style={styles.badgeRow}>
                          <View
                            style={[
                              styles.statusPill,
                              (rep.status === 'open' || rep.status === 'reviewing') &&
                                styles.statusPillUrgent,
                            ]}
                          >
                            <Text
                              style={[
                                styles.statusPillText,
                                (rep.status === 'open' || rep.status === 'reviewing') &&
                                  styles.statusPillTextUrgent,
                              ]}
                            >
                              {formatReportStatusLabel(rep.status)}
                            </Text>
                          </View>
                          <Text style={styles.itemStrong}>{rep.reason}</Text>
                        </View>
                        <Text style={styles.itemTime}>{formatDateTime(rep.created_at)}</Text>
                      </View>

                      <Text style={styles.itemSub}>
                        Bildiren: {rep.reporter_nickname} → Bildirilen: {rep.reported_nickname}{' '}
                        (Toplam {rep.reported_total_reports} rapor, {rep.reported_total_blocks}{' '}
                        engel)
                        {rep.reported_is_banned
                          ? rep.reported_ban_expires_at
                            ? ` · [BANLI: ${formatDateTime(rep.reported_ban_expires_at)}'e kadar]`
                            : ' · [KALICI BANLI]'
                          : ''}
                      </Text>

                      {Boolean(rep.description) && (
                        <View style={styles.quoteBox}>
                          <Text style={styles.quoteText}>{rep.description}</Text>
                        </View>
                      )}

                      <View style={styles.actionBtnRow}>
                        {rep.conversation_id && (
                          <Pressable
                            accessibilityRole="button"
                            onPress={() =>
                              void handleInspectConversation({
                                conversationId: rep.conversation_id!,
                                report: rep,
                                title: `${rep.reporter_nickname} ↔ ${rep.reported_nickname}`,
                              })
                            }
                            style={({ pressed }) => [styles.inspectBtn, pressed && styles.pressed]}
                          >
                            <Text style={styles.inspectBtnText}>Sohbeti İncele</Text>
                          </Pressable>
                        )}

                        <Pressable
                          accessibilityRole="button"
                          onPress={() =>
                            openBanModal({
                              userId: rep.reported_user_id,
                              nickname: rep.reported_nickname,
                              defaultReason: rep.reason,
                              reportId: rep.id,
                            })
                          }
                          style={({ pressed }) => [styles.banBtn, pressed && styles.pressed]}
                        >
                          <Text style={styles.banBtnText}>
                            {rep.reported_is_banned ? 'Banı Güncelle' : 'Kullanıcıyı Banla'}
                          </Text>
                        </Pressable>

                        {rep.reported_is_banned && (
                          <Pressable
                            accessibilityRole="button"
                            disabled={busyItemId === `unban:${rep.reported_user_id}`}
                            onPress={() =>
                              void handleUnbanUser(rep.reported_user_id, rep.reported_nickname)
                            }
                            style={({ pressed }) => [styles.smallActionBtn, pressed && styles.pressed]}
                          >
                            <Text style={styles.smallActionText}>Banı Kaldır</Text>
                          </Pressable>
                        )}

                        {ALL_REPORT_STATUSES.map((targetStatus) => {
                          const isCurrent = rep.status === targetStatus;
                          const isBusy = busyItemId === rep.id;
                          return (
                            <Pressable
                              key={targetStatus}
                              accessibilityRole="button"
                              disabled={isCurrent || isBusy}
                              onPress={() => void handleUpdateReport(rep.id, targetStatus)}
                              style={({ pressed }) => [
                                styles.smallActionBtn,
                                isCurrent && styles.smallActionBtnActive,
                                isBusy && !isCurrent && styles.disabled,
                                pressed && !isCurrent && styles.pressed,
                              ]}
                            >
                              <Text
                                style={[
                                  styles.smallActionText,
                                  isCurrent && styles.smallActionTextActive,
                                ]}
                              >
                                {isBusy && !isCurrent
                                  ? '…'
                                  : formatReportStatusLabel(targetStatus)}
                              </Text>
                            </Pressable>
                          );
                        })}
                      </View>
                    </View>
                  ))
                )}
              </View>
            )}

            {activeTab === 'bans' && (
              <View style={styles.sectionStack}>
                <Text style={styles.sectionLabel}>
                  AKTİF VE GEÇMİŞ KULLANICI BANLARI ({(overview?.bans ?? []).length})
                </Text>
                {(overview?.bans ?? []).length === 0 ? (
                  <View style={styles.emptyCard}>
                    <Text style={styles.emptyTitle}>Henüz banlanan kullanıcı yok.</Text>
                    <Text style={styles.emptyText}>
                      Bildirimler veya Sohbet İnceleme ekranından süreli veya kalıcı ban uyguladığında burada listelenir.
                    </Text>
                  </View>
                ) : (
                  (overview?.bans ?? ([] as AdminBanRow[])).map((b) => (
                    <View key={b.user_id} style={styles.itemCard}>
                      <View style={styles.itemHeaderRow}>
                        <View style={styles.badgeRow}>
                          <View style={[styles.statusPill, b.is_active && styles.statusPillUrgent]}>
                            <Text
                              style={[
                                styles.statusPillText,
                                b.is_active && styles.statusPillTextUrgent,
                              ]}
                            >
                              {b.is_active
                                ? b.expires_at
                                  ? 'SÜRELİ BAN'
                                  : 'KALICI BAN'
                                : 'SONA ERDİ / KALDIRILDI'}
                            </Text>
                          </View>
                          <Text style={styles.itemStrong}>{b.nickname}</Text>
                        </View>
                        <Text style={styles.itemTime}>{formatDateTime(b.banned_at)}</Text>
                      </View>

                      <Text style={styles.itemSub}>Sebep: {b.reason}</Text>
                      <Text style={styles.itemSub}>
                        {b.expires_at
                          ? `Bitiş: ${formatDateTime(b.expires_at)}`
                          : 'Bitiş: Süresiz (Kalıcı)'}
                        {b.revoked_at ? ` · Kaldırıldı: ${formatDateTime(b.revoked_at)}` : ''}
                      </Text>

                      <View style={styles.actionBtnRow}>
                        {b.is_active && (
                          <Pressable
                            accessibilityRole="button"
                            disabled={busyItemId === `unban:${b.user_id}`}
                            onPress={() => void handleUnbanUser(b.user_id, b.nickname)}
                            style={({ pressed }) => [styles.inspectBtn, pressed && styles.pressed]}
                          >
                            <Text style={styles.inspectBtnText}>
                              {busyItemId === `unban:${b.user_id}` ? '…' : 'Banı Kaldır'}
                            </Text>
                          </Pressable>
                        )}
                        <Pressable
                          accessibilityRole="button"
                          onPress={() =>
                            openBanModal({
                              userId: b.user_id,
                              nickname: b.nickname,
                              defaultReason: b.reason,
                            })
                          }
                          style={({ pressed }) => [styles.smallActionBtn, pressed && styles.pressed]}
                        >
                          <Text style={styles.smallActionText}>
                            {b.is_active ? 'Süreyi / Sebebi Değiştir' : 'Yeniden Banla'}
                          </Text>
                        </Pressable>
                      </View>
                    </View>
                  ))
                )}
              </View>
            )}

            {activeTab === 'errors' && (
              <View style={styles.sectionStack}>
                {/* Live Waiting Queue Diagnostics */}
                <Text style={styles.sectionLabel}>
                  CANLI EŞLEŞME KUYRUĞU ({m?.waitingQueue ?? 0})
                </Text>
                {waitingQueueList.length === 0 ? (
                  <View style={styles.emptyCard}>
                    <Text style={styles.emptyText}>
                      {(m?.waitingQueue ?? 0) > 0
                        ? `Kuyrukta ${m?.waitingQueue} kişi bekliyor. Detaylı eşleşmeme analizi için Phase 14 SQL dosyasını çalıştırın.`
                        : 'Şu an eşleşme kuyruğunda bekleyen kullanıcı yok.'}
                    </Text>
                  </View>
                ) : (
                  waitingQueueList.map((q) => {
                    const reasons: string[] = [];
                    if (q.blocked_by_24h_cooldown) reasons.push('Son 24 saatte eşleştiler');
                    if (q.blocked_by_report) reasons.push('Aralarında rapor kaydı var');
                    if (q.blocked_by_user_block) reasons.push('Aralarında engelleme var');
                    return (
                      <View key={q.user_id} style={styles.itemCard}>
                        <View style={styles.itemHeaderRow}>
                          <Text style={styles.itemStrong}>{q.nickname}</Text>
                          <Text style={styles.itemTime}>
                            Kuyruğa giriş: {formatDateTime(q.queued_at)}
                          </Text>
                        </View>
                        <Text style={styles.itemSub}>
                          {reasons.length > 0
                            ? `Eşleşmeme sebebi: ${reasons.join(' · ')}`
                            : 'Uygun yeni eşleşme adayı bekleniyor.'}
                        </Text>
                      </View>
                    );
                  })
                )}

                <Text style={styles.sectionLabel}>HATA KATEGORİSİ FİLTRESİ</Text>
                <View style={styles.filterRow}>
                  {(
                    [
                      'all',
                      'matchmaking',
                      'push',
                      'media',
                      'chat',
                      'system',
                    ] as ErrorCategoryFilter[]
                  ).map((cat) => {
                    const active = errorFilter === cat;
                    return (
                      <Pressable
                        key={cat}
                        accessibilityRole="button"
                        onPress={() => setErrorFilter(cat)}
                        style={({ pressed }) => [
                          styles.filterChip,
                          active && styles.filterChipActive,
                          pressed && styles.pressed,
                        ]}
                      >
                        <Text
                          style={[styles.filterChipText, active && styles.filterChipTextActive]}
                        >
                          {formatCategoryLabel(cat)}
                        </Text>
                      </Pressable>
                    );
                  })}
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => setShowResolvedErrors((v) => !v)}
                    style={({ pressed }) => [
                      styles.filterChip,
                      showResolvedErrors && styles.filterChipActive,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text
                      style={[
                        styles.filterChipText,
                        showResolvedErrors && styles.filterChipTextActive,
                      ]}
                    >
                      Çözülenleri göster
                    </Text>
                  </Pressable>
                </View>

                {filteredErrors.length === 0 ? (
                  <View style={styles.emptyCard}>
                    <Text style={styles.emptyTitle}>Kayıtlı açık hata bulunmuyor.</Text>
                    <Text style={styles.emptyText}>
                      Eşleşme RPC hataları, push token sorunları ve medya yükleme hataları oluştuğunda otomatik olarak buraya düşer.
                    </Text>
                  </View>
                ) : (
                  filteredErrors.map((err) => (
                    <View key={err.id} style={styles.itemCard}>
                      <View style={styles.itemHeaderRow}>
                        <View style={styles.badgeRow}>
                          <View style={styles.statusPillUrgent}>
                            <Text style={styles.statusPillTextUrgent}>
                              {err.category.toUpperCase()} · {err.platform.toUpperCase()}
                            </Text>
                          </View>
                          <Text style={styles.itemStrong}>{err.operation}</Text>
                        </View>
                        <Text style={styles.itemTime}>{formatDateTime(err.created_at)}</Text>
                      </View>

                      <Text style={styles.errorBodyText}>{err.message}</Text>
                      <Text style={styles.itemSub}>Kullanıcı: {err.user_nickname}</Text>

                      <View style={styles.actionBtnRow}>
                        <Pressable
                          accessibilityRole="button"
                          disabled={busyItemId === err.id}
                          onPress={() => void handleToggleErrorResolved(err)}
                          style={({ pressed }) => [
                            styles.smallActionBtn,
                            busyItemId === err.id && styles.disabled,
                            pressed && styles.pressed,
                          ]}
                        >
                          <Text style={styles.smallActionText}>
                            {busyItemId === err.id
                              ? '…'
                              : err.resolved_at
                                ? 'Yeniden aç'
                                : 'Çözüldü işaretle'}
                          </Text>
                        </Pressable>
                      </View>
                    </View>
                  ))
                )}

                <Text style={styles.sectionLabel}>SON EŞLEŞMELER & SÜRE AŞIMI DURUMLARI</Text>
                {(overview?.matches ?? []).length === 0 ? (
                  <View style={styles.emptyCard}>
                    <Text style={styles.emptyText}>Henüz eşleşme kaydı bulunmuyor.</Text>
                  </View>
                ) : (
                  (overview?.matches ?? []).slice(0, 20).map((match) => (
                    <View key={match.id} style={styles.itemCard}>
                      <View style={styles.itemHeaderRow}>
                        <Text style={styles.itemStrong}>
                          {match.user_one_nickname} ↔ {match.user_two_nickname}
                        </Text>
                        <Text style={styles.itemTime}>{formatDateTime(match.created_at)}</Text>
                      </View>
                      <Text style={styles.itemSub}>
                        Durum: {match.status}
                        {match.ended_reason ? ` (${match.ended_reason})` : ''} · Çizim senkronu:{' '}
                        {match.intro_started_at ? 'Başladı' : 'Bekleniyor / Başlamadı'}
                      </Text>
                      <View style={styles.actionBtnRow}>
                        <Pressable
                          accessibilityRole="button"
                          onPress={() =>
                            void handleInspectConversation({
                              conversationId: match.conversation_id,
                              title: `${match.user_one_nickname} ↔ ${match.user_two_nickname}`,
                            })
                          }
                          style={({ pressed }) => [styles.smallActionBtn, pressed && styles.pressed]}
                        >
                          <Text style={styles.smallActionText}>Sohbeti İncele</Text>
                        </Pressable>
                      </View>
                    </View>
                  ))
                )}
              </View>
            )}

            {activeTab === 'push' && (
              <View style={styles.sectionStack}>
                <View style={styles.itemCard}>
                  <Text style={styles.eyebrow}>KAPALI UYGULAMA BİLDİRİM TANILAMA</Text>
                  <Text style={styles.itemStrong}>
                    Kayıtlı Push Cihazları: {m?.pushTokensTotal ?? 0} ({m?.pushTokensAndroid ?? 0}{' '}
                    Android · {m?.pushTokensIos ?? 0} iOS)
                  </Text>
                  <Text style={styles.itemSub}>
                    Android telefonlarda uygulama tamamen kapalıyken bildirim düşmesi için APK/AAB derlemesinde Firebase google-services.json dosyasının bulunması ve EAS Credentials üzerinde FCM V1 Service Account anahtarının tanımlı olması gerekir.
                  </Text>

                  <Pressable
                    accessibilityRole="button"
                    disabled={isSendingTestPush}
                    onPress={() => void handleTestPush()}
                    style={({ pressed }) => [
                      styles.primaryBtn,
                      isSendingTestPush && styles.disabled,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text style={styles.primaryBtnText}>
                      {isSendingTestPush ? 'Gönderiliyor…' : 'Bu hesaba test push bildirimi gönder'}
                    </Text>
                  </Pressable>

                  {pushTestFeedback && <Text style={styles.feedbackText}>{pushTestFeedback}</Text>}
                </View>

                <Text style={styles.sectionLabel}>KAYITLI CİHAZ TOKENLARI</Text>
                {(overview?.pushTokens ?? []).length === 0 ? (
                  <View style={styles.emptyCard}>
                    <Text style={styles.emptyText}>
                      Henüz veritabanına kayıtlı Expo Push Token yok.
                    </Text>
                  </View>
                ) : (
                  (overview?.pushTokens ?? []).map((tok) => (
                    <View key={`${tok.user_id}-${tok.token_prefix}`} style={styles.itemCard}>
                      <View style={styles.itemHeaderRow}>
                        <Text style={styles.itemStrong}>
                          {tok.nickname} · {tok.platform.toUpperCase()}
                        </Text>
                        <Pressable
                          accessibilityRole="button"
                          onPress={() => void handleTestPush(tok.user_id)}
                          style={({ pressed }) => [styles.smallActionBtn, pressed && styles.pressed]}
                        >
                          <Text style={styles.smallActionText}>Test gönder</Text>
                        </Pressable>
                      </View>
                      <Text style={styles.itemSub}>
                        {tok.token_prefix}… · Güncelleme: {formatDateTime(tok.updated_at)}
                      </Text>
                    </View>
                  ))
                )}

                <Text style={styles.sectionLabel}>SON EXPO PUSH GÖNDERİM YANITLARI (PG_NET)</Text>
                {(overview?.pushLogs ?? []).length === 0 ? (
                  <View style={styles.emptyCard}>
                    <Text style={styles.emptyText}>Henüz push gönderim kaydı yok.</Text>
                  </View>
                ) : (
                  (overview?.pushLogs ?? []).map((log) => (
                    <View key={log.id} style={styles.itemCard}>
                      <View style={styles.itemHeaderRow}>
                        <Text style={styles.itemStrong}>
                          {log.event_type} → {log.recipient_nickname}
                        </Text>
                        <Text style={styles.itemTime}>
                          HTTP {log.http_status ?? '…'} · {formatDateTime(log.created_at)}
                        </Text>
                      </View>
                      {Boolean(log.error_message) && (
                        <Text style={styles.errorBodyText}>{log.error_message}</Text>
                      )}
                      {Boolean(log.response_preview) && (
                        <Text numberOfLines={3} style={styles.itemSub}>
                          {log.response_preview}
                        </Text>
                      )}
                    </View>
                  ))
                )}

                <Text style={styles.sectionLabel}>ADMİN GEÇİŞ ANAHTARINI DEĞİŞTİR</Text>
                <View style={styles.itemCard}>
                  <TextInput
                    nativeID="admin-new-passcode"
                    value={newPasscode}
                    onChangeText={setNewPasscode}
                    placeholder="Yeni geçiş anahtarı (en az 8 karakter)"
                    placeholderTextColor={AnonColors.taupe}
                    secureTextEntry
                    autoCapitalize="none"
                    autoCorrect={false}
                    autoComplete="off"
                    textContentType="none"
                    style={styles.passcodeInput}
                  />
                  <Pressable
                    accessibilityRole="button"
                    disabled={isChangingPasscode || newPasscode.trim().length < 8}
                    onPress={() => void handlePasscodeChange()}
                    style={({ pressed }) => [
                      styles.primaryBtn,
                      (isChangingPasscode || newPasscode.trim().length < 8) && styles.disabled,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text style={styles.primaryBtnText}>
                      {isChangingPasscode ? 'Güncelleniyor…' : 'Şifreyi güncelle'}
                    </Text>
                  </Pressable>
                  {passcodeFeedback && <Text style={styles.feedbackText}>{passcodeFeedback}</Text>}
                </View>
              </View>
            )}
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>

      {/* Conversation Transcript & Drawings Inspector Modal */}
      <Modal
        visible={Boolean(inspectTarget)}
        transparent
        animationType="fade"
        onRequestClose={() => setInspectTarget(null)}
      >
        <View style={styles.modalBackdrop}>
          <Pressable
            accessibilityLabel="Kapat"
            onPress={() => setInspectTarget(null)}
            style={styles.modalDismissLayer}
          />
          {inspectTarget && (
            <View style={styles.inspectModalCard}>
              <View style={styles.inspectHeader}>
                <View style={styles.inspectHeaderCopy}>
                  <Text style={styles.eyebrow}>SOHBET İNCELEME</Text>
                  <Text numberOfLines={1} style={styles.inspectTitle}>
                    {inspectTarget.title}
                  </Text>
                  {inspectTarget.report && (
                    <Text style={styles.itemSub}>
                      Sebep: {inspectTarget.report.reason}
                      {inspectTarget.report.description
                        ? ` · "${inspectTarget.report.description}"`
                        : ''}
                    </Text>
                  )}
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Kapat"
                  onPress={() => setInspectTarget(null)}
                  style={({ pressed }) => [styles.modalCloseBtn, pressed && styles.pressed]}
                >
                  <Text style={styles.modalCloseText}>✕</Text>
                </Pressable>
              </View>

              {inspectTarget.report && (
                <View style={styles.inspectReportBar}>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() =>
                      openBanModal({
                        userId: inspectTarget.report!.reported_user_id,
                        nickname: inspectTarget.report!.reported_nickname,
                        defaultReason: inspectTarget.report!.reason,
                        reportId: inspectTarget.report!.id,
                      })
                    }
                    style={({ pressed }) => [styles.banBtn, pressed && styles.pressed]}
                  >
                    <Text style={styles.banBtnText}>
                      {inspectTarget.report.reported_nickname} Kişisini Banla
                    </Text>
                  </Pressable>
                  {ALL_REPORT_STATUSES.map((st) => {
                    const currentRep = inspectTarget.report!;
                    const active = currentRep.status === st;
                    return (
                      <Pressable
                        key={st}
                        accessibilityRole="button"
                        disabled={active || busyItemId === currentRep.id}
                        onPress={() => void handleUpdateReport(currentRep.id, st)}
                        style={({ pressed }) => [
                          styles.smallActionBtn,
                          active && styles.smallActionBtnActive,
                          pressed && !active && styles.pressed,
                        ]}
                      >
                        <Text
                          style={[
                            styles.smallActionText,
                            active && styles.smallActionTextActive,
                          ]}
                        >
                          {formatReportStatusLabel(st)}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              )}

              <ScrollView
                style={styles.inspectScroll}
                contentContainerStyle={styles.inspectBody}
                showsVerticalScrollIndicator={false}
              >
                {isLoadingInspect ? (
                  <Text style={styles.itemSub}>Sohbet geçmişi ve çizimler yükleniyor…</Text>
                ) : inspectError ? (
                  <View style={styles.alertBox}>
                    <Text style={styles.alertTitle}>{inspectError}</Text>
                  </View>
                ) : !inspectDetails ? null : (
                  <>
                    {/* Drawings summary if any were not embedded in messages */}
                    {inspectDetails.drawings.length > 0 && (
                      <View style={styles.inspectSection}>
                        <Text style={styles.sectionLabel}>
                          TANIŞMA ÇİZİMLERİ ({inspectDetails.drawings.length})
                        </Text>
                        {inspectDetails.drawings.map((d) => {
                          const isReported =
                            inspectTarget.report?.reported_user_id === d.user_id;
                          return (
                            <View key={d.id} style={styles.inspectDrawingCard}>
                              <View style={styles.itemHeaderRow}>
                                <Text style={styles.itemStrong}>
                                  {d.user_nickname}
                                  {isReported ? ' (Bildirilen)' : ''}
                                </Text>
                                <Text style={styles.itemTime}>
                                  {formatMessageClock(d.created_at)}
                                </Text>
                              </View>
                              <Text style={styles.itemSub}>{d.prompt}</Text>
                              <View style={styles.inspectDrawingWrap}>
                                <DrawingPreview data={d.drawing_data} />
                              </View>
                            </View>
                          );
                        })}
                      </View>
                    )}

                    <Text style={styles.sectionLabel}>
                      MESAJ GEÇMİŞİ ({inspectDetails.messages.length})
                    </Text>

                    {inspectDetails.messages.length === 0 ? (
                      <Text style={styles.itemSub}>Bu sohbette henüz mesaj bulunmuyor.</Text>
                    ) : (
                      inspectDetails.messages.map((msg) => {
                        const isReportedSender =
                          inspectTarget.report?.reported_user_id === msg.sender_id;
                        const isReporterSender =
                          inspectTarget.report?.reporter_id === msg.sender_id;
                        const drawingId =
                          msg.message_type === 'image' ? extractDrawingId(msg.media_path) : null;
                        const storagePath = extractStoragePath(msg.media_path);
                        const timeLabel = formatMessageClock(msg.created_at);

                        return (
                          <View
                            key={msg.id}
                            style={[
                              styles.transcriptItem,
                              isReportedSender && styles.transcriptItemReported,
                            ]}
                          >
                            <View style={styles.itemHeaderRow}>
                              <Text style={styles.itemStrong}>
                                {msg.sender_nickname}
                                {isReportedSender
                                  ? ' · BİLDİRİLEN'
                                  : isReporterSender
                                    ? ' · BİLDİREN'
                                    : ''}
                                {msg.deleted_at ? ' · [SİLİNMİŞ]' : ''}
                              </Text>
                              <Text style={styles.itemTime}>{timeLabel}</Text>
                            </View>

                            {drawingId && drawingsMap[drawingId] ? (
                              <Text style={styles.itemSub}>
                                [Tanışma Çizimi] {drawingsMap[drawingId].prompt}
                              </Text>
                            ) : msg.message_type === 'image' && storagePath ? (
                              <ChatImageBubble
                                storagePath={storagePath}
                                fromMe={false}
                                timeLabel={timeLabel}
                                onExpand={(url) => setExpandedPhotoUrl(url)}
                              />
                            ) : msg.message_type === 'voice' && storagePath ? (
                              <VoiceMessageBubble
                                storagePath={storagePath}
                                durationFallback={msg.content}
                                fromMe={false}
                                timeLabel={timeLabel}
                              />
                            ) : (
                              <Text style={styles.transcriptBody}>{msg.content}</Text>
                            )}
                          </View>
                        );
                      })
                    )}
                  </>
                )}
              </ScrollView>
            </View>
          )}
        </View>
      </Modal>

      {/* Ban User Modal (Timed & Permanent Ban) */}
      <Modal
        visible={Boolean(banModalTarget)}
        transparent
        animationType="fade"
        onRequestClose={() => setBanModalTarget(null)}
      >
        <KeyboardAvoidingView
          style={styles.modalBackdrop}
          behavior={Platform.OS === 'web' ? undefined : 'padding'}
        >
          <Pressable
            accessibilityLabel="Kapat"
            onPress={() => setBanModalTarget(null)}
            style={styles.modalDismissLayer}
          />
          {banModalTarget && (
            <View style={styles.banModalCard}>
              <View style={styles.inspectHeader}>
                <View style={styles.inspectHeaderCopy}>
                  <Text style={styles.eyebrow}>YAPTIRIM UYGULA</Text>
                  <Text style={styles.inspectTitle}>{banModalTarget.nickname} kişisini banla</Text>
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Kapat"
                  onPress={() => setBanModalTarget(null)}
                  style={({ pressed }) => [styles.modalCloseBtn, pressed && styles.pressed]}
                >
                  <Text style={styles.modalCloseText}>✕</Text>
                </Pressable>
              </View>

              <Text style={styles.itemSub}>
                Banlanan kullanıcının aktif eşleşmesi sonlandırılır ve uygulamaya girdiğinde ban sebebini/süresini gösteren kilit ekranıyla karşılaşır.
              </Text>

              <Text style={styles.sectionLabel}>BAN SÜRESİ SEÇ</Text>
              <View style={styles.filterRow}>
                {BAN_DURATION_OPTIONS.map((opt) => {
                  const active = selectedBanHours === opt.hours;
                  return (
                    <Pressable
                      key={opt.label}
                      accessibilityRole="button"
                      onPress={() => setSelectedBanHours(opt.hours)}
                      style={({ pressed }) => [
                        styles.filterChip,
                        active && styles.filterChipActive,
                        pressed && styles.pressed,
                      ]}
                    >
                      <Text
                        style={[styles.filterChipText, active && styles.filterChipTextActive]}
                      >
                        {opt.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <Text style={styles.sectionLabel}>KULLANICIYA GÖSTERİLECEK SEBEP</Text>
              <TextInput
                value={banReasonDraft}
                onChangeText={setBanReasonDraft}
                placeholder="Örn: Uygunsuz çizim veya topluluk kuralları ihlali"
                placeholderTextColor={AnonColors.taupe}
                multiline
                maxLength={300}
                style={styles.banReasonInput}
              />

              {banModalError && <Text style={styles.errorBodyText}>{banModalError}</Text>}

              <View style={styles.banModalActions}>
                <Pressable
                  accessibilityRole="button"
                  disabled={isApplyingBan}
                  onPress={() => setBanModalTarget(null)}
                  style={({ pressed }) => [styles.outlinePill, styles.flexBtn, pressed && styles.pressed]}
                >
                  <Text style={styles.outlinePillText}>Vazgeç</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  disabled={isApplyingBan}
                  onPress={() => void handleApplyBan()}
                  style={({ pressed }) => [
                    styles.primaryBtn,
                    styles.flexBtn,
                    isApplyingBan && styles.disabled,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={styles.primaryBtnText}>
                    {isApplyingBan ? 'Uygulanıyor…' : 'Banı Uygula'}
                  </Text>
                </Pressable>
              </View>
            </View>
          )}
        </KeyboardAvoidingView>
      </Modal>

      {/* Full-screen Photo Preview inside Admin Inspector */}
      <Modal
        visible={Boolean(expandedPhotoUrl)}
        transparent
        animationType="fade"
        onRequestClose={() => setExpandedPhotoUrl(null)}
      >
        <View style={styles.modalBackdrop}>
          <Pressable
            accessibilityLabel="Kapat"
            onPress={() => setExpandedPhotoUrl(null)}
            style={styles.modalDismissLayer}
          />
          {expandedPhotoUrl && (
            <View style={styles.photoModalCard}>
              <View style={styles.inspectHeader}>
                <Text style={styles.eyebrow}>RAPORLANAN FOTOĞRAF</Text>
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
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: AnonColors.ivory },
  flex: { flex: 1 },
  safeArea: { flex: 1, paddingHorizontal: AnonSpacing.lg, paddingTop: AnonSpacing.sm },
  topbar: {
    height: 46,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  topbarLeft: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  topbarActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  adminBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: AnonRadius.pill,
    backgroundColor: AnonColors.ink,
  },
  adminBadgeText: {
    color: AnonColors.white,
    fontFamily: AnonFont.sans,
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 1.2,
  },
  outlinePill: {
    minHeight: 34,
    paddingHorizontal: 13,
    borderRadius: AnonRadius.pill,
    borderWidth: 1,
    borderColor: AnonColors.taupeLight,
    backgroundColor: AnonColors.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  outlinePillText: {
    color: AnonColors.ink,
    fontFamily: AnonFont.sans,
    fontSize: 12,
    fontWeight: '700',
  },
  darkPill: {
    minHeight: 34,
    paddingHorizontal: 13,
    borderRadius: AnonRadius.pill,
    backgroundColor: AnonColors.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  darkPillText: {
    color: AnonColors.white,
    fontFamily: AnonFont.sans,
    fontSize: 12,
    fontWeight: '700',
  },
  loginContainer: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingVertical: AnonSpacing.xl,
  },
  loginCard: {
    width: '100%',
    maxWidth: 440,
    backgroundColor: AnonColors.white,
    borderRadius: AnonRadius.lg,
    borderWidth: 1,
    borderColor: AnonColors.line,
    padding: AnonSpacing.lg,
    gap: 12,
  },
  eyebrow: {
    color: AnonColors.taupe,
    fontFamily: AnonFont.sans,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.4,
  },
  loginTitle: {
    color: AnonColors.ink,
    fontFamily: AnonFont.display,
    fontSize: 28,
    lineHeight: 33,
  },
  loginSubtitle: {
    color: AnonColors.mutedText,
    fontFamily: AnonFont.sans,
    fontSize: 13,
    lineHeight: 19,
  },
  passcodeInput: {
    minHeight: 46,
    borderRadius: AnonRadius.sm,
    borderWidth: 1,
    borderColor: AnonColors.taupeLight,
    backgroundColor: AnonColors.ivory,
    paddingHorizontal: 14,
    color: AnonColors.ink,
    fontFamily: AnonFont.sans,
    fontSize: 14,
  },
  primaryBtn: {
    minHeight: 46,
    borderRadius: AnonRadius.pill,
    backgroundColor: AnonColors.ink,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  primaryBtnText: {
    color: AnonColors.white,
    fontFamily: AnonFont.sans,
    fontSize: 13,
    fontWeight: '700',
  },
  toastBox: {
    marginTop: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: AnonRadius.sm,
    backgroundColor: AnonColors.ink,
  },
  toastText: {
    color: AnonColors.white,
    fontFamily: AnonFont.sans,
    fontSize: 12,
    fontWeight: '700',
  },
  alertBox: {
    padding: 12,
    borderRadius: AnonRadius.sm,
    backgroundColor: AnonColors.stoneSoft,
    borderWidth: 1,
    borderColor: AnonColors.taupeLight,
    gap: 4,
    marginTop: 8,
  },
  alertTitle: {
    color: AnonColors.ink,
    fontFamily: AnonFont.sans,
    fontSize: 12,
    fontWeight: '700',
  },
  alertDetail: {
    color: AnonColors.mutedText,
    fontFamily: AnonFont.sans,
    fontSize: 11,
    lineHeight: 16,
  },
  localBufferSection: {
    marginTop: 8,
    paddingTop: 12,
    borderTopWidth: 1,
    borderColor: AnonColors.line,
    gap: 6,
  },
  miniLogRow: {
    padding: 9,
    borderRadius: AnonRadius.sm,
    backgroundColor: AnonColors.ivory,
    gap: 2,
  },
  miniLogMeta: {
    color: AnonColors.taupe,
    fontFamily: AnonFont.sans,
    fontSize: 10,
    fontWeight: '800',
  },
  miniLogMsg: { color: AnonColors.ink, fontFamily: AnonFont.sans, fontSize: 11 },
  tabBar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: AnonSpacing.sm,
    paddingBottom: AnonSpacing.sm,
    borderBottomWidth: 1,
    borderColor: AnonColors.line,
  },
  tabBtn: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: AnonRadius.pill,
    borderWidth: 1,
    borderColor: AnonColors.taupeLight,
    backgroundColor: AnonColors.white,
  },
  tabBtnActive: { backgroundColor: AnonColors.ink, borderColor: AnonColors.ink },
  tabBtnText: {
    color: AnonColors.ink,
    fontFamily: AnonFont.sans,
    fontSize: 12,
    fontWeight: '700',
  },
  tabBtnTextActive: { color: AnonColors.white },
  dashboardContent: { paddingTop: AnonSpacing.md, paddingBottom: AnonSpacing.xxl },
  sectionStack: { gap: 10 },
  sectionLabel: {
    color: AnonColors.taupe,
    fontFamily: AnonFont.sans,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.4,
    marginTop: 8,
  },
  kpiGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  kpiCard: {
    minWidth: 145,
    flexGrow: 1,
    flexBasis: '46%',
    backgroundColor: AnonColors.white,
    borderRadius: AnonRadius.md,
    borderWidth: 1,
    borderColor: AnonColors.line,
    padding: 13,
    gap: 4,
  },
  kpiValue: { color: AnonColors.ink, fontFamily: AnonFont.display, fontSize: 26, lineHeight: 30 },
  kpiLabel: {
    color: AnonColors.mutedText,
    fontFamily: AnonFont.sans,
    fontSize: 11,
    fontWeight: '600',
  },
  filterRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  filterChip: {
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: AnonRadius.pill,
    borderWidth: 1,
    borderColor: AnonColors.taupeLight,
    backgroundColor: AnonColors.white,
  },
  filterChipActive: { backgroundColor: AnonColors.ink, borderColor: AnonColors.ink },
  filterChipText: {
    color: AnonColors.ink,
    fontFamily: AnonFont.sans,
    fontSize: 11,
    fontWeight: '700',
  },
  filterChipTextActive: { color: AnonColors.white },
  emptyCard: {
    padding: AnonSpacing.lg,
    borderRadius: AnonRadius.md,
    backgroundColor: AnonColors.white,
    borderWidth: 1,
    borderColor: AnonColors.line,
    gap: 5,
  },
  emptyTitle: { color: AnonColors.ink, fontFamily: AnonFont.display, fontSize: 18 },
  emptyText: {
    color: AnonColors.mutedText,
    fontFamily: AnonFont.sans,
    fontSize: 12,
    lineHeight: 18,
  },
  itemCard: {
    backgroundColor: AnonColors.white,
    borderRadius: AnonRadius.md,
    borderWidth: 1,
    borderColor: AnonColors.line,
    padding: AnonSpacing.md,
    gap: 8,
  },
  itemHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    flexWrap: 'wrap',
  },
  badgeRow: { flexDirection: 'row', alignItems: 'center', gap: 7, flexWrap: 'wrap', flex: 1 },
  statusPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: AnonRadius.pill,
    backgroundColor: AnonColors.stoneSoft,
  },
  statusPillUrgent: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: AnonRadius.pill,
    backgroundColor: AnonColors.ink,
  },
  statusPillText: {
    color: AnonColors.ink,
    fontFamily: AnonFont.sans,
    fontSize: 10,
    fontWeight: '800',
  },
  statusPillTextUrgent: {
    color: AnonColors.white,
    fontFamily: AnonFont.sans,
    fontSize: 10,
    fontWeight: '800',
  },
  itemStrong: { color: AnonColors.ink, fontFamily: AnonFont.sans, fontSize: 13, fontWeight: '700' },
  itemTime: { color: AnonColors.taupe, fontFamily: AnonFont.sans, fontSize: 11 },
  itemSub: {
    color: AnonColors.mutedText,
    fontFamily: AnonFont.sans,
    fontSize: 12,
    lineHeight: 17,
  },
  errorBodyText: { color: '#8C2F2B', fontFamily: AnonFont.sans, fontSize: 12, lineHeight: 18 },
  quoteBox: {
    padding: 10,
    borderRadius: AnonRadius.sm,
    backgroundColor: AnonColors.ivory,
    borderWidth: 1,
    borderColor: AnonColors.line,
  },
  quoteText: { color: AnonColors.ink, fontFamily: AnonFont.sans, fontSize: 12, lineHeight: 18 },
  actionBtnRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, marginTop: 2 },
  inspectBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: AnonRadius.pill,
    backgroundColor: AnonColors.ink,
  },
  inspectBtnText: {
    color: AnonColors.white,
    fontFamily: AnonFont.sans,
    fontSize: 11,
    fontWeight: '800',
  },
  banBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: AnonRadius.pill,
    backgroundColor: '#7A2724',
  },
  banBtnText: {
    color: AnonColors.white,
    fontFamily: AnonFont.sans,
    fontSize: 11,
    fontWeight: '800',
  },
  banModalCard: {
    width: '100%',
    maxWidth: 440,
    backgroundColor: AnonColors.ivory,
    borderRadius: AnonRadius.lg,
    padding: AnonSpacing.lg,
    gap: 10,
    borderWidth: 1,
    borderColor: AnonColors.line,
    zIndex: 2,
  },
  banReasonInput: {
    minHeight: 74,
    borderRadius: AnonRadius.sm,
    borderWidth: 1,
    borderColor: AnonColors.taupeLight,
    backgroundColor: AnonColors.white,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: AnonColors.ink,
    fontFamily: AnonFont.sans,
    fontSize: 13,
    lineHeight: 18,
    textAlignVertical: 'top',
  },
  banModalActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 6,
  },
  flexBtn: {
    flex: 1,
    minHeight: 44,
  },
  smallActionBtn: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: AnonRadius.pill,
    borderWidth: 1,
    borderColor: AnonColors.taupeLight,
    backgroundColor: AnonColors.ivory,
  },
  smallActionBtnActive: { backgroundColor: AnonColors.ink, borderColor: AnonColors.ink },
  smallActionText: {
    color: AnonColors.ink,
    fontFamily: AnonFont.sans,
    fontSize: 11,
    fontWeight: '700',
  },
  smallActionTextActive: { color: AnonColors.white },
  feedbackText: { color: AnonColors.ink, fontFamily: AnonFont.sans, fontSize: 12, lineHeight: 18 },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(20, 19, 18, 0.72)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: AnonSpacing.md,
  },
  modalDismissLayer: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  inspectModalCard: {
    width: '100%',
    maxWidth: 560,
    maxHeight: '88%',
    backgroundColor: AnonColors.ivory,
    borderRadius: AnonRadius.lg,
    padding: AnonSpacing.lg,
    gap: 10,
    borderWidth: 1,
    borderColor: AnonColors.line,
    zIndex: 1,
  },
  inspectHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
  },
  inspectHeaderCopy: { flex: 1, gap: 3 },
  inspectTitle: {
    color: AnonColors.ink,
    fontFamily: AnonFont.display,
    fontSize: 22,
    lineHeight: 26,
  },
  inspectReportBar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    paddingBottom: 8,
    borderBottomWidth: 1,
    borderColor: AnonColors.line,
  },
  inspectScroll: { flexGrow: 0 },
  inspectBody: { gap: 10, paddingBottom: 10 },
  inspectSection: { gap: 8 },
  inspectDrawingCard: {
    backgroundColor: AnonColors.white,
    borderRadius: AnonRadius.md,
    borderWidth: 1,
    borderColor: AnonColors.line,
    padding: 10,
    gap: 6,
  },
  inspectDrawingWrap: {
    width: '100%',
    maxHeight: 240,
    borderRadius: AnonRadius.sm,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: AnonColors.line,
  },
  transcriptItem: {
    backgroundColor: AnonColors.white,
    borderRadius: AnonRadius.md,
    borderWidth: 1,
    borderColor: AnonColors.line,
    padding: 11,
    gap: 6,
  },
  transcriptItemReported: {
    borderColor: AnonColors.ink,
    backgroundColor: '#FAF6F0',
  },
  transcriptBody: {
    color: AnonColors.charcoal,
    fontFamily: AnonFont.sans,
    fontSize: 13,
    lineHeight: 19,
  },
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
  photoModalCard: {
    width: '100%',
    maxWidth: 460,
    backgroundColor: AnonColors.ivory,
    borderRadius: AnonRadius.lg,
    padding: AnonSpacing.md,
    gap: 10,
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
  disabled: { opacity: 0.52 },
  pressed: { opacity: 0.72 },
});
