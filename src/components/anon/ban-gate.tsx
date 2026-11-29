import { router, usePathname } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Modal, Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import { AppMark } from '@/components/anon/app-mark';
import { AnonColors, AnonFont, AnonRadius, AnonSpacing } from '@/constants/anon-theme';
import { fetchMyBanStatus, type UserBanStatus } from '@/lib/admin';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/providers/auth-provider';

function formatBanDateTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const day = String(d.getDate()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const year = d.getFullYear();
  const hours = String(d.getHours()).padStart(2, '0');
  const mins = String(d.getMinutes()).padStart(2, '0');
  return `${day}.${month}.${year} ${hours}:${mins}`;
}

function formatRemainingCountdown(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const days = Math.floor(safe / 86400);
  const hours = Math.floor((safe % 86400) / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;

  if (days > 0) {
    return `${days} gün ${hours} sa ${minutes} dk`;
  }
  if (hours > 0) {
    return `${hours} sa ${minutes} dk ${seconds} sn`;
  }
  return `${minutes} dk ${String(seconds).padStart(2, '0')} sn`;
}

export function BanGate() {
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const pathname = usePathname();
  const pathnameRef = useRef(pathname);

  const [banStatus, setBanStatus] = useState<UserBanStatus | null>(null);
  const [countdownSeconds, setCountdownSeconds] = useState<number | null>(null);
  const [isChecking, setIsChecking] = useState(false);
  const [checkNote, setCheckNote] = useState<string | null>(null);
  const expiryAnchorMsRef = useRef<number | null>(null);

  useEffect(() => {
    pathnameRef.current = pathname;
  }, [pathname]);

  const syncBanState = useCallback(
    async (manual = false) => {
      if (!userId) {
        setBanStatus(null);
        setCountdownSeconds(null);
        expiryAnchorMsRef.current = null;
        return;
      }

      if (manual) {
        setIsChecking(true);
        setCheckNote(null);
      }

      try {
        const status = await fetchMyBanStatus();
        if (!status.isBanned) {
          setBanStatus(null);
          setCountdownSeconds(null);
          expiryAnchorMsRef.current = null;
          setCheckNote(null);
          return;
        }

        setBanStatus(status);
        if (!status.isPermanent && status.remainingSeconds !== null) {
          expiryAnchorMsRef.current = Date.now() + status.remainingSeconds * 1000;
          setCountdownSeconds(status.remainingSeconds);
        } else {
          expiryAnchorMsRef.current = null;
          setCountdownSeconds(null);
        }

        // Kick out of active chat / matchmaking / draw screens immediately upon ban
        const currentPath = pathnameRef.current;
        if (
          currentPath !== '/' &&
          currentPath !== '/admin' &&
          (currentPath === '/chat' || currentPath === '/matching' || currentPath === '/draw-intro')
        ) {
          router.replace('/');
        }

        if (manual) {
          setCheckNote('Kısıtlama halen devam ediyor.');
        }
      } catch {
        if (manual) {
          setCheckNote('Bağlantı kontrol edilemedi. Birazdan tekrar dene.');
        }
      } finally {
        if (manual) {
          setIsChecking(false);
        }
      }
    },
    [userId],
  );

  // Initial check + Realtime user_bans listener + AppState foreground check
  useEffect(() => {
    if (!userId) return;

    const initTimer = setTimeout(() => {
      void syncBanState(false);
    }, 0);

    const channel = supabase
      .channel(`user-ban:${userId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'user_bans',
          filter: `user_id=eq.${userId}`,
        },
        () => {
          void syncBanState(false);
        },
      )
      .subscribe();

    const appSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        void syncBanState(false);
      }
    });

    const onVisibility = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        void syncBanState(false);
      }
    };

    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibility);
    }

    return () => {
      clearTimeout(initTimer);
      appSub.remove();
      if (Platform.OS === 'web' && typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibility);
      }
      void supabase.removeChannel(channel);
    };
  }, [syncBanState, userId]);

  // Live countdown ticker for timed bans; automatically re-verifies with server when reaching 0
  useEffect(() => {
    if (!banStatus?.isBanned || banStatus.isPermanent || expiryAnchorMsRef.current === null) {
      return;
    }

    const tick = () => {
      if (expiryAnchorMsRef.current === null) return;
      const rem = Math.max(0, Math.ceil((expiryAnchorMsRef.current - Date.now()) / 1000));
      setCountdownSeconds(rem);
      if (rem <= 0) {
        expiryAnchorMsRef.current = null;
        void syncBanState(false);
      }
    };

    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [banStatus?.isBanned, banStatus?.isPermanent, syncBanState]);

  const shouldShowModal = Boolean(banStatus?.isBanned) && pathname !== '/admin';

  if (!shouldShowModal || !banStatus) {
    return null;
  }

  const expiryFormatted = formatBanDateTime(banStatus.expiresAt);

  return (
    <Modal
      visible
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={() => {
        // Non-dismissible while banned
      }}
    >
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <View style={styles.brandRow}>
            <AppMark />
            <View style={styles.lockPill}>
              <Text style={styles.lockPillText}>ERİŞİM KISITLANDI</Text>
            </View>
          </View>

          <Text style={styles.title}>
            {banStatus.isPermanent
              ? 'Hesabının erişimi kalıcı olarak durduruldu.'
              : 'Hesabın geçici olarak askıya alındı.'}
          </Text>

          <Text style={styles.subtitle}>
            Moderasyon incelemesi sonucunda topluluk güvenliği ilkeleri gereği some1 kullanımın kısıtlandı. Bu süre boyunca eşleşme başlatamaz ve mesaj gönderemezsin.
          </Text>

          <View style={styles.detailsBox}>
            <View style={styles.detailRow}>
              <Text style={styles.detailLabel}>BİLDİRİLEN SEBEP</Text>
              <Text style={styles.detailValue}>{banStatus.reason}</Text>
            </View>

            <View style={styles.divider} />

            <View style={styles.detailRow}>
              <Text style={styles.detailLabel}>KISITLAMA SÜRESİ</Text>
              <Text style={styles.detailStrong}>
                {banStatus.isPermanent
                  ? 'Süresiz (Kalıcı Ban)'
                  : countdownSeconds !== null
                    ? `Kalan süre: ${formatRemainingCountdown(countdownSeconds)}`
                    : 'Süreli kısıtlama'}
              </Text>
              {!banStatus.isPermanent && Boolean(expiryFormatted) && (
                <Text style={styles.detailMeta}>Bitiş tarihi: {expiryFormatted}</Text>
              )}
            </View>
          </View>

          {checkNote && <Text style={styles.noteText}>{checkNote}</Text>}

          <Pressable
            accessibilityRole="button"
            disabled={isChecking}
            onPress={() => void syncBanState(true)}
            style={({ pressed }) => [
              styles.checkBtn,
              isChecking && styles.disabled,
              pressed && styles.pressed,
            ]}
          >
            <Text style={styles.checkBtnText}>
              {isChecking ? 'Kontrol ediliyor…' : 'Durumu tekrar kontrol et'}
            </Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(20, 19, 18, 0.86)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: AnonSpacing.lg,
  },
  card: {
    width: '100%',
    maxWidth: 400,
    backgroundColor: AnonColors.ivory,
    borderRadius: AnonRadius.lg,
    borderWidth: 1,
    borderColor: AnonColors.line,
    padding: AnonSpacing.lg,
    gap: 14,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  lockPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: AnonRadius.pill,
    backgroundColor: AnonColors.ink,
  },
  lockPillText: {
    color: AnonColors.white,
    fontFamily: AnonFont.sans,
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 1.2,
  },
  title: {
    color: AnonColors.ink,
    fontFamily: AnonFont.display,
    fontSize: 26,
    lineHeight: 32,
  },
  subtitle: {
    color: AnonColors.mutedText,
    fontFamily: AnonFont.sans,
    fontSize: 13,
    lineHeight: 20,
  },
  detailsBox: {
    backgroundColor: AnonColors.white,
    borderRadius: AnonRadius.md,
    borderWidth: 1,
    borderColor: AnonColors.line,
    padding: AnonSpacing.md,
    gap: 10,
  },
  detailRow: {
    gap: 4,
  },
  detailLabel: {
    color: AnonColors.taupe,
    fontFamily: AnonFont.sans,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.3,
  },
  detailValue: {
    color: AnonColors.ink,
    fontFamily: AnonFont.sans,
    fontSize: 14,
    fontWeight: '600',
    lineHeight: 20,
  },
  detailStrong: {
    color: AnonColors.ink,
    fontFamily: AnonFont.sans,
    fontSize: 15,
    fontWeight: '800',
  },
  detailMeta: {
    color: AnonColors.mutedText,
    fontFamily: AnonFont.sans,
    fontSize: 12,
  },
  divider: {
    height: 1,
    backgroundColor: AnonColors.line,
  },
  noteText: {
    color: AnonColors.mutedText,
    fontFamily: AnonFont.sans,
    fontSize: 12,
    textAlign: 'center',
    fontWeight: '600',
  },
  checkBtn: {
    minHeight: 48,
    borderRadius: AnonRadius.pill,
    backgroundColor: AnonColors.ink,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  checkBtnText: {
    color: AnonColors.white,
    fontFamily: AnonFont.sans,
    fontSize: 14,
    fontWeight: '700',
  },
  disabled: {
    opacity: 0.55,
  },
  pressed: {
    opacity: 0.76,
  },
});
