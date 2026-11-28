import { router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AppMark } from '@/components/anon/app-mark';
import { BackButton } from '@/components/anon/back-button';
import { AnonColors, AnonFont, AnonRadius, AnonSpacing } from '@/constants/anon-theme';
import {
  fetchAcceptedFriends,
  isNudgeOnCooldown,
  saveFriendAlias,
  sendNudge,
  startFriendChatInvite,
  type FriendItem,
} from '@/lib/friends';
import { useAuth } from '@/providers/auth-provider';
import { usePresence, type PresenceStatus } from '@/providers/presence-provider';

function getPresenceMeta(status: PresenceStatus) {
  if (status === 'online') return { label: 'çevrimiçi', dot: styles.dotOnline, text: styles.statusOnline };
  if (status === 'away') return { label: 'dışarıda', dot: styles.dotAway, text: styles.statusAway };
  return { label: 'çevrimdışı', dot: styles.dotOffline, text: styles.statusOffline };
}

export default function FriendsScreen() {
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const { getUserPresence } = usePresence();

  const [friends, setFriends] = useState<FriendItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [editingFriendId, setEditingFriendId] = useState<string | null>(null);
  const [aliasDraft, setAliasDraft] = useState('');
  const [isSavingAlias, setIsSavingAlias] = useState(false);
  const [nudgingId, setNudgingId] = useState<string | null>(null);
  const [invitingFriendId, setInvitingFriendId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);

  const loadFriends = useCallback(async () => {
    if (!userId) {
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    setErrorMessage(null);
    try {
      const list = await fetchAcceptedFriends(userId);
      setFriends(list);
      setNowMs(Date.now());
    } catch {
      setErrorMessage('Arkadaş listesi şu anda yüklenemedi.');
    } finally {
      setIsLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    const task = setTimeout(() => {
      void loadFriends();
    }, 0);
    return () => clearTimeout(task);
  }, [loadFriends]);

  const startEditing = (friend: FriendItem) => {
    setEditingFriendId(friend.friendId);
    setAliasDraft(friend.customName ?? friend.originalNickname);
  };

  const handleSaveAlias = async (friend: FriendItem) => {
    if (!userId || isSavingAlias) return;
    setIsSavingAlias(true);
    setErrorMessage(null);
    try {
      const nextCustom = await saveFriendAlias(userId, friend.friendId, aliasDraft);
      setFriends((current) =>
        current.map((item) =>
          item.friendId === friend.friendId
            ? {
                ...item,
                customName: nextCustom,
                displayName: nextCustom ?? item.originalNickname,
              }
            : item,
        ),
      );
      setEditingFriendId(null);
    } catch {
      setErrorMessage('İsim güncellenemedi. Tekrar dene.');
    } finally {
      setIsSavingAlias(false);
    }
  };

  const handleNudge = async (friend: FriendItem) => {
    if (!userId || nudgingId || isNudgeOnCooldown(friend.lastNudgedAt, nowMs)) return;
    setNudgingId(friend.friendId);
    setErrorMessage(null);
    try {
      const created = await sendNudge(userId, friend.friendId);
      const ts = created.createdAt || new Date().toISOString();
      setNowMs(Date.now());
      setFriends((current) =>
        current.map((item) =>
          item.friendId === friend.friendId ? { ...item, lastNudgedAt: ts } : item,
        ),
      );
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error ?? '');
      if (msg.includes('NUDGE_COOLDOWN_ACTIVE')) {
        void loadFriends();
      } else {
        setErrorMessage('Dürtme gönderilemedi. Tekrar dene.');
      }
    } finally {
      setNudgingId(null);
    }
  };

  const handleStartChat = async (friend: FriendItem) => {
    if (!userId || invitingFriendId) return;
    setInvitingFriendId(friend.friendId);
    setErrorMessage(null);
    try {
      const { conversationId } = await startFriendChatInvite(friend.friendId);
      router.push({
        pathname: '/chat',
        params: {
          conversationId,
          partnerId: friend.friendId,
          partner: friend.displayName,
          mode: 'direct',
        },
      });
    } catch {
      setErrorMessage('Sohbet isteği gönderilemedi. Tekrar dene.');
    } finally {
      setInvitingFriendId(null);
    }
  };

  return (
    <View style={styles.screen}>
      <StatusBar style="dark" />
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.topbar}>
          <AppMark />
          <BackButton accessibilityLabel="Geri dön" />
        </View>

        <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'web' ? undefined : 'padding'} automaticOffset>
          <ScrollView
            contentContainerStyle={styles.content}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            <Text style={styles.eyebrow}>BAĞLANTILAR</Text>
            <Text style={styles.title}>Arkadaşlar</Text>
            <Text style={styles.intro}>
              Sadece senin görebileceğin özel isimler verebilir, sohbet başlatabilir veya saatte bir kez dürtebilirsin.
            </Text>

            {errorMessage && (
              <Pressable
                accessibilityRole="button"
                onPress={() => void loadFriends()}
                style={styles.errorBanner}
              >
                <Text style={styles.errorText}>{errorMessage}</Text>
              </Pressable>
            )}

            {isLoading ? (
              <View style={styles.emptyCard}>
                <Text style={styles.emptyText}>Arkadaşların yükleniyor…</Text>
              </View>
            ) : friends.length === 0 ? (
              <View style={styles.emptyCard}>
                <Text style={styles.emptyTitle}>Henüz arkadaşın yok.</Text>
                <Text style={styles.emptyText}>
                  Bir sohbetteyken üstteki ＋ simgesine dokunarak arkadaşlık isteği gönderebilirsin.
                </Text>
              </View>
            ) : (
              <View style={styles.list}>
                {friends.map((friend) => {
                  const presence = getPresenceMeta(getUserPresence(friend.friendId));
                  const isEditing = editingFriendId === friend.friendId;
                  const isNudged = isNudgeOnCooldown(friend.lastNudgedAt, nowMs);
                  const isNudgingNow = nudgingId === friend.friendId;
                  const initial = friend.displayName.charAt(0).toLocaleUpperCase('tr-TR') || 'S';

                  return (
                    <View key={friend.friendshipId} style={styles.card}>
                      {/* Row 1: Avatar + Full-width Name/Status + Edit icon */}
                      <View style={styles.cardHeader}>
                        <View style={styles.avatarWrap}>
                          <View style={styles.avatar}>
                            <Text style={styles.avatarText}>{initial}</Text>
                          </View>
                          <View style={[styles.avatarDot, presence.dot]} />
                        </View>

                        <View style={styles.cardInfo}>
                          <Text numberOfLines={1} ellipsizeMode="tail" style={styles.friendName}>
                            {friend.displayName}
                          </Text>
                          <View style={styles.statusRow}>
                            <Text style={[styles.statusText, presence.text]}>{presence.label}</Text>
                            {friend.customName && (
                              <Text numberOfLines={1} style={styles.originalName}>
                                · {friend.originalNickname}
                              </Text>
                            )}
                          </View>
                        </View>

                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel="İsmi düzenle"
                          hitSlop={8}
                          onPress={() => (isEditing ? setEditingFriendId(null) : startEditing(friend))}
                          style={({ pressed }) => [styles.editIconBtn, pressed && styles.pressed]}
                        >
                          <Text style={styles.editIcon}>✎</Text>
                        </Pressable>
                      </View>

                      {/* Row 2: Mobile-friendly full-width action buttons */}
                      <View style={styles.cardActionsRow}>
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`${friend.displayName} ile sohbet başlat`}
                          disabled={invitingFriendId === friend.friendId}
                          onPress={() => void handleStartChat(friend)}
                          style={({ pressed }) => [styles.chatBtn, pressed && styles.pressed]}
                        >
                          <Text style={styles.chatBtnText}>
                            {invitingFriendId === friend.friendId ? '...' : 'Sohbet isteği'}
                          </Text>
                        </Pressable>

                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`${friend.displayName} kişisini dürt`}
                          disabled={isNudged || isNudgingNow}
                          onPress={() => void handleNudge(friend)}
                          style={({ pressed }) => [
                            styles.nudgeBtn,
                            isNudged && styles.nudgeBtnDone,
                            pressed && !isNudged && styles.pressed,
                          ]}
                        >
                          <Text style={[styles.nudgeText, isNudged && styles.nudgeTextDone]}>
                            {isNudgingNow ? '...' : isNudged ? 'Dürtüldü' : 'Dürt'}
                          </Text>
                        </Pressable>
                      </View>

                      {isEditing && (
                        <View style={styles.editArea}>
                          <Text style={styles.editHint}>Sadece sende görünecek isim (boş bırakırsan sıfırlanır)</Text>
                          <TextInput
                            value={aliasDraft}
                            onChangeText={setAliasDraft}
                            placeholder={friend.originalNickname}
                            placeholderTextColor={AnonColors.taupe}
                            maxLength={32}
                            style={styles.editInput}
                          />
                          <View style={styles.editButtons}>
                            <Pressable
                              accessibilityRole="button"
                              disabled={isSavingAlias}
                              onPress={() => void handleSaveAlias(friend)}
                              style={({ pressed }) => [styles.saveBtn, pressed && styles.pressed]}
                            >
                              <Text style={styles.saveBtnText}>{isSavingAlias ? '...' : 'Kaydet'}</Text>
                            </Pressable>
                            <Pressable
                              accessibilityRole="button"
                              onPress={() => setEditingFriendId(null)}
                              style={({ pressed }) => [styles.cancelBtn, pressed && styles.pressed]}
                            >
                              <Text style={styles.cancelBtnText}>Vazgeç</Text>
                            </Pressable>
                          </View>
                        </View>
                      )}
                    </View>
                  );
                })}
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
  topbar: { height: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  content: { paddingTop: AnonSpacing.xl, paddingBottom: AnonSpacing.xxl },
  eyebrow: { color: AnonColors.taupe, fontFamily: AnonFont.sans, fontSize: 10, fontWeight: '800', letterSpacing: 1.5 },
  title: { color: AnonColors.ink, fontFamily: AnonFont.display, fontSize: 35, lineHeight: 41, marginTop: 5 },
  intro: { color: AnonColors.mutedText, fontFamily: AnonFont.sans, fontSize: 14, lineHeight: 21, marginTop: AnonSpacing.sm, maxWidth: 340 },
  errorBanner: { marginTop: AnonSpacing.md, padding: AnonSpacing.sm, borderRadius: AnonRadius.sm, backgroundColor: AnonColors.stoneSoft, borderWidth: 1, borderColor: AnonColors.taupeLight },
  errorText: { color: AnonColors.ink, fontFamily: AnonFont.sans, fontSize: 12, fontWeight: '700' },
  emptyCard: { marginTop: AnonSpacing.xl, padding: AnonSpacing.lg, borderRadius: AnonRadius.md, backgroundColor: AnonColors.white, borderWidth: 1, borderColor: AnonColors.line, gap: 6 },
  emptyTitle: { color: AnonColors.ink, fontFamily: AnonFont.display, fontSize: 20 },
  emptyText: { color: AnonColors.mutedText, fontFamily: AnonFont.sans, fontSize: 13, lineHeight: 20 },
  list: { marginTop: AnonSpacing.xl, gap: 12 },
  card: { backgroundColor: AnonColors.white, borderRadius: AnonRadius.md, borderWidth: 1, borderColor: AnonColors.line, padding: AnonSpacing.md, gap: 12 },
  cardHeader: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  avatarWrap: { position: 'relative' },
  avatar: { width: 46, height: 46, borderRadius: 23, backgroundColor: AnonColors.stoneSoft, alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: AnonColors.ink, fontFamily: AnonFont.display, fontSize: 20 },
  avatarDot: { position: 'absolute', right: 0, bottom: 0, width: 12, height: 12, borderRadius: 6, borderWidth: 2, borderColor: AnonColors.white },
  dotOnline: { backgroundColor: AnonColors.success },
  dotAway: { backgroundColor: AnonColors.away },
  dotOffline: { backgroundColor: AnonColors.taupe },
  cardInfo: { flex: 1, minWidth: 0, gap: 3 },
  friendName: { color: AnonColors.ink, fontFamily: AnonFont.display, fontSize: 20, lineHeight: 24 },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  statusText: { fontFamily: AnonFont.sans, fontSize: 12, fontWeight: '700' },
  statusOnline: { color: AnonColors.success },
  statusAway: { color: AnonColors.away },
  statusOffline: { color: AnonColors.taupe },
  originalName: { flexShrink: 1, color: AnonColors.taupe, fontFamily: AnonFont.sans, fontSize: 12 },
  editIconBtn: { width: 36, height: 36, borderRadius: 18, borderWidth: 1, borderColor: AnonColors.taupeLight, backgroundColor: AnonColors.ivory, alignItems: 'center', justifyContent: 'center' },
  editIcon: { color: AnonColors.ink, fontSize: 15 },
  cardActionsRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 2 },
  chatBtn: { flex: 1, minHeight: 40, paddingHorizontal: 12, borderRadius: AnonRadius.pill, borderWidth: 1, borderColor: AnonColors.taupeLight, backgroundColor: AnonColors.ivory, alignItems: 'center', justifyContent: 'center' },
  chatBtnText: { color: AnonColors.ink, fontFamily: AnonFont.sans, fontSize: 13, fontWeight: '700' },
  nudgeBtn: { flex: 1, minHeight: 40, paddingHorizontal: 12, borderRadius: AnonRadius.pill, backgroundColor: AnonColors.ink, alignItems: 'center', justifyContent: 'center' },
  nudgeBtnDone: { backgroundColor: AnonColors.stoneSoft, borderWidth: 1, borderColor: AnonColors.line },
  nudgeText: { color: AnonColors.white, fontFamily: AnonFont.sans, fontSize: 13, fontWeight: '700' },
  nudgeTextDone: { color: AnonColors.taupe },
  editArea: { borderTopWidth: 1, borderColor: AnonColors.line, paddingTop: 12, gap: 8 },
  editHint: { color: AnonColors.taupe, fontFamily: AnonFont.sans, fontSize: 11 },
  editInput: { minHeight: 42, borderWidth: 1, borderColor: AnonColors.taupeLight, borderRadius: AnonRadius.sm, backgroundColor: AnonColors.ivory, paddingHorizontal: 12, color: AnonColors.ink, fontFamily: AnonFont.sans, fontSize: 14 },
  editButtons: { flexDirection: 'row', gap: 8 },
  saveBtn: { flex: 1, minHeight: 38, borderRadius: AnonRadius.pill, backgroundColor: AnonColors.ink, alignItems: 'center', justifyContent: 'center' },
  saveBtnText: { color: AnonColors.white, fontFamily: AnonFont.sans, fontSize: 12, fontWeight: '700' },
  cancelBtn: { flex: 1, minHeight: 38, borderRadius: AnonRadius.pill, borderWidth: 1, borderColor: AnonColors.taupeLight, alignItems: 'center', justifyContent: 'center' },
  cancelBtnText: { color: AnonColors.ink, fontFamily: AnonFont.sans, fontSize: 12, fontWeight: '700' },
  pressed: { opacity: 0.72 },
});
