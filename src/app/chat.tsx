import { router, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useState } from 'react';
import { AppState, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AnonColors, AnonFont, AnonRadius, AnonSpacing } from '@/constants/anon-theme';
import { getRandomMatchState, leaveRandomMatch, refreshRandomMatchLease, subscribeToMatch } from '@/lib/matching';
import { useAuth } from '@/providers/auth-provider';

type Message = { id: string; text: string; fromMe: boolean; time: string };

const initialMessages: Message[] = [
  { id: '1', text: 'Selam. Bu gece buraya gelmene ne sebep oldu?', fromMe: false, time: '00:12' },
  { id: '2', text: 'Biraz rastlantıya ihtiyacım vardı sanırım. Sen?', fromMe: true, time: '00:13' },
  { id: '3', text: 'Ben de. Tanımadığın biriyle konuşmak bazen daha kolay geliyor.', fromMe: false, time: '00:13' },
];

export default function ChatScreen() {
  const { conversationId, partner } = useLocalSearchParams<{ conversationId?: string; partner?: string }>();
  const { user } = useAuth();
  const [messages, setMessages] = useState<Message[]>(initialMessages);
  const [draft, setDraft] = useState('');
  const [isRecording, setIsRecording] = useState(false);
  const [attachmentReady, setAttachmentReady] = useState(false);
  const [isLeaving, setIsLeaving] = useState(false);
  const [leaveError, setLeaveError] = useState(false);
  const [endedMessage, setEndedMessage] = useState<string | null>(null);
  const reconcile = useCallback(async () => { if (!conversationId) return; const state = await getRandomMatchState(conversationId); if (state && state.status !== 'active') setEndedMessage(state.endedReason === 'left' && state.endedByUserId !== user?.id ? 'Diğer kişi sohbetten ayrıldı.' : 'Bu sohbet sona erdi.'); }, [conversationId, user?.id]);
  useEffect(() => { if (!conversationId) return; const unsubscribe = subscribeToMatch(conversationId, (state) => { if (state.status !== 'active') setEndedMessage(state.endedReason === 'left' && state.endedByUserId !== user?.id ? 'Diğer kişi sohbetten ayrıldı.' : 'Bu sohbet sona erdi.'); }, (status) => { if (status === 'SUBSCRIBED') void reconcile(); }); const heartbeat = () => { void refreshRandomMatchLease(conversationId).then((status) => { if (status !== 'active') void reconcile(); }).catch(() => undefined); }; heartbeat(); const timer = setInterval(heartbeat, 120000); const appState = AppState.addEventListener('change', (next) => { if (next === 'active') { heartbeat(); void reconcile(); } }); return () => { clearInterval(timer); appState.remove(); unsubscribe(); }; }, [conversationId, reconcile, user?.id]);

  const sendMessage = () => {
    const text = draft.trim();
    if (!text) return;
    setMessages((current) => [...current, { id: String(Date.now()), text, fromMe: true, time: 'şimdi' }]);
    setDraft('');
  };

  const exitConversation = async () => {
    if (!conversationId) {
      router.replace('/discover');
      return;
    }

    setIsLeaving(true);
    setLeaveError(false);
    try {
      await leaveRandomMatch(conversationId);
      router.replace('/discover');
    } catch {
      setLeaveError(true);
      setIsLeaving(false);
    }
  };

  return (
    <View style={styles.screen}>
      <StatusBar style="dark" />
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.header}>
          <View style={styles.partnerBlock}>
            <View style={styles.avatar}><Text style={styles.avatarText}>A</Text></View>
            <View><Text style={styles.partnerName}>{partner ?? 'Ay Işığı'}</Text><View style={styles.onlineRow}><View style={styles.onlineDot} /><Text style={styles.onlineText}>şimdi burada</Text></View></View>
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel="Sohbetten çık" disabled={isLeaving} onPress={() => void exitConversation()} hitSlop={10} style={[styles.exitButton, isLeaving && styles.exitButtonDisabled]}><Text style={styles.exitText}>{isLeaving ? '...' : 'Çık'}</Text></Pressable>
        </View>
        <View style={styles.anonymousNote}><Text style={styles.noteIcon}>✦</Text><Text style={styles.noteText}>Bu sohbet iki taraf için de anonimdir.</Text></View>
        {(leaveError || endedMessage) && <Pressable accessibilityRole="button" onPress={() => router.replace('/discover')} style={styles.leaveError}><Text style={styles.leaveErrorText}>{endedMessage ?? 'Sohbet sonlandırılamadı · Tekrar dene'}</Text></Pressable>}
        <KeyboardAvoidingView style={styles.chatArea} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView contentContainerStyle={styles.messages} showsVerticalScrollIndicator={false}>
            <Text style={styles.timeDivider}>BUGÜN · 00:12</Text>
            {messages.map((message) => (
              <View key={message.id} style={[styles.messageRow, message.fromMe && styles.ownMessageRow]}>
                <View style={[styles.bubble, message.fromMe ? styles.ownBubble : styles.partnerBubble]}><Text style={[styles.messageText, message.fromMe && styles.ownMessageText]}>{message.text}</Text><Text style={[styles.messageTime, message.fromMe && styles.ownMessageTime]}>{message.time}</Text></View>
              </View>
            ))}
            {attachmentReady && <View style={[styles.messageRow, styles.ownMessageRow]}><View style={[styles.bubble, styles.ownBubble, styles.photoBubble]}><Text style={styles.photoGlyph}>▧</Text><Text style={styles.ownMessageText}>Fotoğraf eklendi</Text><Text style={styles.ownMessageTime}>şimdi</Text></View></View>}
            {isRecording && <View style={styles.recordingHint}><View style={styles.recordingDot} /><Text style={styles.recordingText}>Sesli not kayda hazır · demo</Text></View>}
          </ScrollView>
          <View style={styles.composer}>
            <Pressable accessibilityRole="button" accessibilityLabel="Fotoğraf ekle" onPress={() => setAttachmentReady((value) => !value)} style={({ pressed }) => [styles.roundControl, attachmentReady && styles.controlActive, pressed && styles.pressed]}><Text style={styles.controlIcon}>＋</Text></Pressable>
            <View style={styles.inputWrap}><TextInput accessibilityLabel="Mesajın" value={draft} onChangeText={setDraft} placeholder="Bir şey söyle..." placeholderTextColor={AnonColors.taupe} style={styles.input} multiline maxLength={500} /><Pressable accessibilityRole="button" accessibilityLabel="Mesajı gönder" onPress={sendMessage} style={({ pressed }) => [styles.sendButton, !draft.trim() && styles.sendButtonMuted, pressed && styles.pressed]}><Text style={styles.sendIcon}>↑</Text></Pressable></View>
            <Pressable accessibilityRole="button" accessibilityLabel={isRecording ? 'Ses kaydını durdur' : 'Sesli not kaydet'} onPress={() => setIsRecording((value) => !value)} style={({ pressed }) => [styles.roundControl, isRecording && styles.recordingControl, pressed && styles.pressed]}><Text style={[styles.controlIcon, isRecording && styles.recordingIcon]}>{isRecording ? '■' : '◉'}</Text></Pressable>
          </View>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: AnonColors.ivory },
  safeArea: { flex: 1, paddingHorizontal: AnonSpacing.md, paddingTop: AnonSpacing.sm },
  header: { height: 62, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderBottomWidth: 1, borderColor: AnonColors.line, paddingHorizontal: AnonSpacing.xs },
  partnerBlock: { flexDirection: 'row', alignItems: 'center', gap: 11 },
  avatar: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#E5C7CD', alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: AnonColors.burgundy, fontFamily: AnonFont.display, fontSize: 21 },
  partnerName: { color: AnonColors.charcoal, fontFamily: AnonFont.display, fontSize: 19, lineHeight: 21 },
  onlineRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 2 },
  onlineDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: AnonColors.success },
  onlineText: { color: AnonColors.success, fontFamily: AnonFont.sans, fontSize: 11, fontWeight: '700' },
  exitButton: { minHeight: 34, paddingHorizontal: 13, borderRadius: AnonRadius.pill, borderWidth: 1, borderColor: AnonColors.taupeLight, justifyContent: 'center' },
  exitText: { color: AnonColors.burgundy, fontFamily: AnonFont.sans, fontSize: 12, fontWeight: '800' },
  exitButtonDisabled: { opacity: 0.55 },
  anonymousNote: { alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 5, paddingVertical: 8, paddingHorizontal: 12, backgroundColor: '#EEE8E0', borderRadius: AnonRadius.pill, marginTop: AnonSpacing.sm },
  noteIcon: { color: AnonColors.burgundy, fontSize: 10 },
  noteText: { color: '#706661', fontFamily: AnonFont.sans, fontSize: 10 },
  leaveError: { alignSelf: 'center', marginTop: 7, paddingHorizontal: 12, paddingVertical: 7, borderRadius: AnonRadius.pill, backgroundColor: '#F1E3E5' },
  leaveErrorText: { color: AnonColors.burgundy, fontFamily: AnonFont.sans, fontSize: 11, fontWeight: '700' },
  chatArea: { flex: 1 },
  messages: { paddingVertical: AnonSpacing.md, gap: 10, flexGrow: 1, justifyContent: 'flex-end' },
  timeDivider: { alignSelf: 'center', color: AnonColors.taupe, fontFamily: AnonFont.sans, fontSize: 10, letterSpacing: 0.65, marginBottom: AnonSpacing.sm },
  messageRow: { alignItems: 'flex-start' },
  ownMessageRow: { alignItems: 'flex-end' },
  bubble: { maxWidth: '82%', paddingHorizontal: 14, paddingTop: 11, paddingBottom: 7, borderRadius: AnonRadius.md },
  partnerBubble: { backgroundColor: AnonColors.white, borderWidth: 1, borderColor: AnonColors.line, borderBottomLeftRadius: 5 },
  ownBubble: { backgroundColor: AnonColors.burgundy, borderBottomRightRadius: 5 },
  messageText: { color: AnonColors.charcoal, fontFamily: AnonFont.sans, fontSize: 14, lineHeight: 20 },
  ownMessageText: { color: AnonColors.white },
  messageTime: { color: AnonColors.taupe, fontFamily: AnonFont.sans, fontSize: 9, marginTop: 4, alignSelf: 'flex-end' },
  ownMessageTime: { color: '#E7C8CF' },
  photoBubble: { minWidth: 142, gap: 4 },
  photoGlyph: { color: '#F4D9DF', fontSize: 20 },
  recordingHint: { alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#F1E3E5', borderRadius: AnonRadius.pill, paddingHorizontal: 12, paddingVertical: 7, marginTop: AnonSpacing.sm },
  recordingDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: AnonColors.burgundy },
  recordingText: { color: AnonColors.burgundy, fontFamily: AnonFont.sans, fontSize: 11, fontWeight: '700' },
  composer: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, borderTopWidth: 1, borderColor: AnonColors.line, paddingTop: 10, paddingBottom: 10 },
  roundControl: { width: 39, height: 39, borderRadius: 20, borderWidth: 1, borderColor: AnonColors.taupeLight, alignItems: 'center', justifyContent: 'center', backgroundColor: AnonColors.white },
  controlActive: { backgroundColor: '#F1E3E5', borderColor: '#D3AAB4' },
  recordingControl: { backgroundColor: AnonColors.burgundy, borderColor: AnonColors.burgundy },
  controlIcon: { color: AnonColors.burgundy, fontSize: 20, lineHeight: 22 },
  recordingIcon: { color: AnonColors.white },
  inputWrap: { flex: 1, minHeight: 42, maxHeight: 96, flexDirection: 'row', alignItems: 'flex-end', borderWidth: 1, borderColor: AnonColors.taupeLight, borderRadius: 22, backgroundColor: AnonColors.white, paddingLeft: 14, paddingRight: 4 },
  input: { flex: 1, color: AnonColors.charcoal, fontFamily: AnonFont.sans, fontSize: 14, lineHeight: 19, paddingVertical: 10, maxHeight: 82 },
  sendButton: { width: 34, height: 34, marginBottom: 3, borderRadius: 17, backgroundColor: AnonColors.burgundy, alignItems: 'center', justifyContent: 'center' },
  sendButtonMuted: { backgroundColor: '#C6B8AE' },
  sendIcon: { color: AnonColors.white, fontSize: 20, lineHeight: 21, fontWeight: '700' },
  pressed: { opacity: 0.74 },
});
