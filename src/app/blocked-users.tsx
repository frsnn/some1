import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AppMark } from '@/components/anon/app-mark';
import { BackButton } from '@/components/anon/back-button';
import { AnonColors, AnonFont, AnonRadius, AnonSpacing } from '@/constants/anon-theme';
import { fetchBlockedUsers, unblockUser, type BlockedUserItem } from '@/lib/safety';
import { useSettings } from '@/providers/settings-provider';

function formatBlockedDate(isoDate: string) {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return '';
  const day = String(date.getDate()).padStart(2, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const year = date.getFullYear();
  return `${day}.${month}.${year}`;
}

export default function BlockedUsersScreen() {
  const { refreshBlockedCount } = useSettings();
  const [blockedUsers, setBlockedUsers] = useState<BlockedUserItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [unblockingId, setUnblockingId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const loadBlockedUsers = useCallback(async () => {
    setIsLoading(true);
    setErrorMessage(null);
    try {
      const list = await fetchBlockedUsers();
      setBlockedUsers(list);
      void refreshBlockedCount();
    } catch {
      setErrorMessage('Engellenen kişiler şu anda yüklenemedi.');
    } finally {
      setIsLoading(false);
    }
  }, [refreshBlockedCount]);

  useEffect(() => {
    const task = setTimeout(() => {
      void loadBlockedUsers();
    }, 0);
    return () => clearTimeout(task);
  }, [loadBlockedUsers]);

  const handleUnblock = async (item: BlockedUserItem) => {
    if (unblockingId) return;
    setUnblockingId(item.blockedId);
    setErrorMessage(null);
    try {
      await unblockUser(item.blockedId);
      setBlockedUsers((current) => current.filter((row) => row.blockedId !== item.blockedId));
      await refreshBlockedCount();
    } catch {
      setErrorMessage('Engel kaldırılamadı. Tekrar dene.');
    } finally {
      setUnblockingId(null);
    }
  };

  return (
    <View style={styles.screen}>
      <StatusBar style="dark" />
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.topbar}>
          <AppMark />
          <BackButton accessibilityLabel="Ayarlara dön" />
        </View>

        <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
          <Text style={styles.eyebrow}>GÜVENLİK</Text>
          <Text style={styles.title}>Engellediğin kişiler</Text>
          <Text style={styles.intro}>
            Engellediğin kişiler seninle tekrar eşleşemez, arkadaşlık isteği veya mesaj gönderemez.
          </Text>

          {errorMessage && (
            <Pressable
              accessibilityRole="button"
              onPress={() => void loadBlockedUsers()}
              style={styles.errorBanner}
            >
              <Text style={styles.errorText}>{errorMessage} · Tekrar dene</Text>
            </Pressable>
          )}

          {isLoading ? (
            <View style={styles.emptyCard}>
              <Text style={styles.emptyText}>Engellenen kişiler yükleniyor…</Text>
            </View>
          ) : blockedUsers.length === 0 ? (
            <View style={styles.emptyCard}>
              <Text style={styles.emptyTitle}>Engellediğin kimse yok.</Text>
              <Text style={styles.emptyText}>
                Bir sohbette sağ üstteki Bildir butonundan istemediğin kişileri anında engelleyebilirsin.
              </Text>
            </View>
          ) : (
            <View style={styles.list}>
              {blockedUsers.map((item) => {
                const initial = item.nickname.charAt(0).toLocaleUpperCase('tr-TR') || 'S';
                const isBusy = unblockingId === item.blockedId;
                const dateLabel = formatBlockedDate(item.blockedAt);

                return (
                  <View key={item.blockedId} style={styles.card}>
                    <View style={styles.avatar}>
                      <Text style={styles.avatarText}>{initial}</Text>
                    </View>
                    <View style={styles.cardInfo}>
                      <Text numberOfLines={1} style={styles.nickname}>
                        {item.nickname}
                      </Text>
                      <Text style={styles.metaText}>
                        {dateLabel ? `${dateLabel} tarihinde engellendi` : 'Engellendi'}
                      </Text>
                    </View>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`${item.nickname} engelini kaldır`}
                      disabled={Boolean(unblockingId)}
                      onPress={() => void handleUnblock(item)}
                      style={({ pressed }) => [
                        styles.unblockBtn,
                        isBusy && styles.disabled,
                        pressed && styles.pressed,
                      ]}
                    >
                      <Text style={styles.unblockText}>{isBusy ? '...' : 'Engeli kaldır'}</Text>
                    </Pressable>
                  </View>
                );
              })}
            </View>
          )}
        </ScrollView>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: AnonColors.ivory },
  safeArea: { flex: 1, paddingHorizontal: AnonSpacing.lg, paddingTop: AnonSpacing.sm },
  topbar: { height: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  content: { paddingTop: AnonSpacing.xl, paddingBottom: AnonSpacing.xxl },
  eyebrow: {
    color: AnonColors.taupe,
    fontFamily: AnonFont.sans,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.5,
  },
  title: {
    color: AnonColors.ink,
    fontFamily: AnonFont.display,
    fontSize: 34,
    lineHeight: 40,
    marginTop: 5,
  },
  intro: {
    color: AnonColors.mutedText,
    fontFamily: AnonFont.sans,
    fontSize: 14,
    lineHeight: 21,
    marginTop: AnonSpacing.sm,
    maxWidth: 340,
  },
  errorBanner: {
    marginTop: AnonSpacing.md,
    padding: AnonSpacing.sm,
    borderRadius: AnonRadius.sm,
    backgroundColor: AnonColors.stoneSoft,
    borderWidth: 1,
    borderColor: AnonColors.taupeLight,
  },
  errorText: { color: AnonColors.ink, fontFamily: AnonFont.sans, fontSize: 12, fontWeight: '700' },
  emptyCard: {
    marginTop: AnonSpacing.xl,
    padding: AnonSpacing.lg,
    borderRadius: AnonRadius.md,
    backgroundColor: AnonColors.white,
    borderWidth: 1,
    borderColor: AnonColors.line,
    gap: 6,
  },
  emptyTitle: { color: AnonColors.ink, fontFamily: AnonFont.display, fontSize: 20 },
  emptyText: { color: AnonColors.mutedText, fontFamily: AnonFont.sans, fontSize: 13, lineHeight: 20 },
  list: { marginTop: AnonSpacing.xl, gap: 12 },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: AnonColors.white,
    borderRadius: AnonRadius.md,
    borderWidth: 1,
    borderColor: AnonColors.line,
    padding: AnonSpacing.md,
  },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: AnonColors.stoneSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { color: AnonColors.ink, fontFamily: AnonFont.display, fontSize: 19 },
  cardInfo: { flex: 1, minWidth: 0, gap: 2 },
  nickname: { color: AnonColors.ink, fontFamily: AnonFont.display, fontSize: 19, lineHeight: 23 },
  metaText: { color: AnonColors.taupe, fontFamily: AnonFont.sans, fontSize: 11 },
  unblockBtn: {
    minHeight: 38,
    paddingHorizontal: 14,
    borderRadius: AnonRadius.pill,
    borderWidth: 1,
    borderColor: AnonColors.taupeLight,
    backgroundColor: AnonColors.ivory,
    alignItems: 'center',
    justifyContent: 'center',
  },
  unblockText: { color: AnonColors.ink, fontFamily: AnonFont.sans, fontSize: 12, fontWeight: '800' },
  disabled: { opacity: 0.55 },
  pressed: { opacity: 0.72 },
});
