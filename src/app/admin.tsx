import { router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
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
import { AnonColors, AnonFont, AnonRadius, AnonSpacing } from '@/constants/anon-theme';
import {
  changeAdminPasscode,
  clearCachedAdminToken,
  fetchAdminOverview,
  getCachedAdminToken,
  isAdminMigrationMissingError,
  loginAdmin,
  logoutAdmin,
  resolveAdminErrorLog,
  sendAdminTestPush,
  updateAdminReportStatus,
  type AdminErrorRow,
  type AdminOverviewPayload,
  type AdminReportRow,
} from '@/lib/admin';
import { extractErrorMessage, getRecentLocalErrors } from '@/lib/telemetry';
import { useAuth } from '@/providers/auth-provider';

type AdminTab = 'overview' | 'reports' | 'errors' | 'push';
type ErrorCategoryFilter = 'all' | AdminErrorRow['category'];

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
  const [isLoadingData, setIsLoadingData] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);

  const [reportFilter, setReportFilter] = useState<'open_only' | 'all'>('open_only');
  const [errorFilter, setErrorFilter] = useState<ErrorCategoryFilter>('all');
  const [showResolvedErrors, setShowResolvedErrors] = useState(false);
  const [busyItemId, setBusyItemId] = useState<string | null>(null);

  const [pushTestFeedback, setPushTestFeedback] = useState<string | null>(null);
  const [isSendingTestPush, setIsSendingTestPush] = useState(false);

  const [newPasscode, setNewPasscode] = useState('');
  const [isChangingPasscode, setIsChangingPasscode] = useState(false);
  const [passcodeFeedback, setPasscodeFeedback] = useState<string | null>(null);

  const localSessionErrors = getRecentLocalErrors();

  const loadDashboard = useCallback(
    async (tokenToUse?: string | null) => {
      const tok = tokenToUse ?? adminToken;
      if (!tok) return;
      setIsLoadingData(true);
      setDataError(null);
      try {
        const data = await fetchAdminOverview(tok);
        setOverview(data);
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
        setAuthError(
          'Phase 13 SQL migration henüz Supabase veritabanında çalıştırılmadı.',
        );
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
      void loadDashboard(adminToken);
    } catch (error) {
      setDataError(extractErrorMessage(error));
    } finally {
      setBusyItemId(null);
    }
  };

  const handleToggleErrorResolved = async (log: AdminErrorRow) => {
    if (!adminToken || busyItemId) return;
    const nextResolved = !log.resolved_at;
    setBusyItemId(log.id);
    try {
      await resolveAdminErrorLog(adminToken, log.id, nextResolved);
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
                value={passcode}
                onChangeText={setPasscode}
                placeholder="Admin geçiş anahtarı"
                placeholderTextColor={AnonColors.taupe}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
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
                  <Text style={styles.sectionLabel}>BU CİHAZDA YAKALANAN SON TANILAMA KAYITLARI</Text>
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
              style={({ pressed }) => [styles.outlinePill, pressed && styles.pressed]}
            >
              <Text style={styles.outlinePillText}>{isLoadingData ? '...' : 'Yenile'}</Text>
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
                id: 'errors',
                label: m?.unresolvedErrors ? `Hatalar (${m.unresolvedErrors})` : 'Hatalar & Eşleşme',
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
                style={[styles.tabBtn, active && styles.tabBtnActive]}
              >
                <Text style={[styles.tabBtnText, active && styles.tabBtnTextActive]}>
                  {tab.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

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
                  <View style={styles.kpiCard}>
                    <Text style={styles.kpiValue}>{m?.openReports ?? 0}</Text>
                    <Text style={styles.kpiLabel}>Açık Rapor</Text>
                  </View>
                  <View style={styles.kpiCard}>
                    <Text style={styles.kpiValue}>{m?.unresolvedErrors ?? 0}</Text>
                    <Text style={styles.kpiLabel}>Açık Hata</Text>
                  </View>
                  <View style={styles.kpiCard}>
                    <Text style={styles.kpiValue}>{m?.activeMatches ?? 0}</Text>
                    <Text style={styles.kpiLabel}>Aktif Eşleşme</Text>
                  </View>
                  <View style={styles.kpiCard}>
                    <Text style={styles.kpiValue}>{m?.waitingQueue ?? 0}</Text>
                    <Text style={styles.kpiLabel}>Kuyrukta Bekleyen</Text>
                  </View>
                  <View style={styles.kpiCard}>
                    <Text style={styles.kpiValue}>{m?.expiredMatches24h ?? 0}</Text>
                    <Text style={styles.kpiLabel}>Kopan Eşleşme (24s)</Text>
                  </View>
                  <View style={styles.kpiCard}>
                    <Text style={styles.kpiValue}>{m?.totalMatches24h ?? 0}</Text>
                    <Text style={styles.kpiLabel}>Toplam Eşleşme (24s)</Text>
                  </View>
                  <View style={styles.kpiCard}>
                    <Text style={styles.kpiValue}>{m?.pushTokensTotal ?? 0}</Text>
                    <Text style={styles.kpiLabel}>
                      Push Token ({m?.pushTokensAndroid ?? 0}A / {m?.pushTokensIos ?? 0}i)
                    </Text>
                  </View>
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
                    style={[
                      styles.filterChip,
                      reportFilter === 'open_only' && styles.filterChipActive,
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
                    style={[styles.filterChip, reportFilter === 'all' && styles.filterChipActive]}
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
                        Bildiren: {rep.reporter_nickname} → Bildirilen: {rep.reported_nickname} (Toplam{' '}
                        {rep.reported_total_reports} rapor, {rep.reported_total_blocks} engel)
                      </Text>

                      {Boolean(rep.description) && (
                        <View style={styles.quoteBox}>
                          <Text style={styles.quoteText}>{rep.description}</Text>
                        </View>
                      )}

                      <View style={styles.actionBtnRow}>
                        {(['reviewing', 'resolved', 'dismissed'] as AdminReportRow['status'][]).map(
                          (targetStatus) => {
                            const isCurrent = rep.status === targetStatus;
                            return (
                              <Pressable
                                key={targetStatus}
                                accessibilityRole="button"
                                disabled={isCurrent || busyItemId === rep.id}
                                onPress={() => void handleUpdateReport(rep.id, targetStatus)}
                                style={[
                                  styles.smallActionBtn,
                                  isCurrent && styles.smallActionBtnActive,
                                ]}
                              >
                                <Text
                                  style={[
                                    styles.smallActionText,
                                    isCurrent && styles.smallActionTextActive,
                                  ]}
                                >
                                  {formatReportStatusLabel(targetStatus)}
                                </Text>
                              </Pressable>
                            );
                          },
                        )}
                      </View>
                    </View>
                  ))
                )}
              </View>
            )}

            {activeTab === 'errors' && (
              <View style={styles.sectionStack}>
                <Text style={styles.sectionLabel}>HATA KATEGORİSİ FİLTRESİ</Text>
                <View style={styles.filterRow}>
                  {(
                    ['all', 'matchmaking', 'push', 'media', 'chat', 'system'] as ErrorCategoryFilter[]
                  ).map((cat) => {
                    const active = errorFilter === cat;
                    return (
                      <Pressable
                        key={cat}
                        accessibilityRole="button"
                        onPress={() => setErrorFilter(cat)}
                        style={[styles.filterChip, active && styles.filterChipActive]}
                      >
                        <Text style={[styles.filterChipText, active && styles.filterChipTextActive]}>
                          {formatCategoryLabel(cat)}
                        </Text>
                      </Pressable>
                    );
                  })}
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => setShowResolvedErrors((v) => !v)}
                    style={[styles.filterChip, showResolvedErrors && styles.filterChipActive]}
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
                          style={styles.smallActionBtn}
                        >
                          <Text style={styles.smallActionText}>
                            {err.resolved_at ? 'Yeniden aç' : 'Çözüldü işaretle'}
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
                          style={styles.smallActionBtn}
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
                    value={newPasscode}
                    onChangeText={setNewPasscode}
                    placeholder="Yeni geçiş anahtarı (en az 8 karakter)"
                    placeholderTextColor={AnonColors.taupe}
                    secureTextEntry
                    autoCapitalize="none"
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
  outlinePillText: { color: AnonColors.ink, fontFamily: AnonFont.sans, fontSize: 12, fontWeight: '700' },
  darkPill: {
    minHeight: 34,
    paddingHorizontal: 13,
    borderRadius: AnonRadius.pill,
    backgroundColor: AnonColors.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  darkPillText: { color: AnonColors.white, fontFamily: AnonFont.sans, fontSize: 12, fontWeight: '700' },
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
  loginTitle: { color: AnonColors.ink, fontFamily: AnonFont.display, fontSize: 28, lineHeight: 33 },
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
  alertBox: {
    padding: 12,
    borderRadius: AnonRadius.sm,
    backgroundColor: AnonColors.stoneSoft,
    borderWidth: 1,
    borderColor: AnonColors.taupeLight,
    gap: 4,
    marginTop: 4,
  },
  alertTitle: { color: AnonColors.ink, fontFamily: AnonFont.sans, fontSize: 12, fontWeight: '700' },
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
  tabBtnText: { color: AnonColors.ink, fontFamily: AnonFont.sans, fontSize: 12, fontWeight: '700' },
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
  kpiLabel: { color: AnonColors.mutedText, fontFamily: AnonFont.sans, fontSize: 11, fontWeight: '600' },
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
  filterChipText: { color: AnonColors.ink, fontFamily: AnonFont.sans, fontSize: 11, fontWeight: '700' },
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
  emptyText: { color: AnonColors.mutedText, fontFamily: AnonFont.sans, fontSize: 12, lineHeight: 18 },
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
  statusPillText: { color: AnonColors.ink, fontFamily: AnonFont.sans, fontSize: 10, fontWeight: '800' },
  statusPillTextUrgent: {
    color: AnonColors.white,
    fontFamily: AnonFont.sans,
    fontSize: 10,
    fontWeight: '800',
  },
  itemStrong: { color: AnonColors.ink, fontFamily: AnonFont.sans, fontSize: 13, fontWeight: '700' },
  itemTime: { color: AnonColors.taupe, fontFamily: AnonFont.sans, fontSize: 11 },
  itemSub: { color: AnonColors.mutedText, fontFamily: AnonFont.sans, fontSize: 12, lineHeight: 17 },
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
  smallActionBtn: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: AnonRadius.pill,
    borderWidth: 1,
    borderColor: AnonColors.taupeLight,
    backgroundColor: AnonColors.ivory,
  },
  smallActionBtnActive: { backgroundColor: AnonColors.ink, borderColor: AnonColors.ink },
  smallActionText: { color: AnonColors.ink, fontFamily: AnonFont.sans, fontSize: 11, fontWeight: '700' },
  smallActionTextActive: { color: AnonColors.white },
  feedbackText: { color: AnonColors.ink, fontFamily: AnonFont.sans, fontSize: 12, lineHeight: 18 },
  disabled: { opacity: 0.52 },
  pressed: { opacity: 0.74 },
});
