import { StyleSheet, Text, View } from 'react-native';

import { AnonColors, AnonFont } from '@/constants/anon-theme';

export function AppMark() {
  return <View accessibilityLabel="ANON" style={styles.container}><View style={styles.dot} /><Text style={styles.wordmark}>ANON</Text></View>;
}

const styles = StyleSheet.create({
  container: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: AnonColors.burgundy },
  wordmark: { color: AnonColors.charcoal, fontFamily: AnonFont.sans, fontSize: 14, fontWeight: '800', letterSpacing: 3.2 },
});
