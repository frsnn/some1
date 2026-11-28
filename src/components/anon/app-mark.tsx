import { StyleSheet, Text, View } from 'react-native';

import { AnonColors, AnonFont } from '@/constants/anon-theme';

export function AppMark() {
  return (
    <View accessibilityLabel="some1" style={styles.container}>
      <Text style={styles.wordmark}>some1</Text>
      <View style={styles.dot} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  wordmark: {
    color: AnonColors.ink,
    fontFamily: AnonFont.display,
    fontSize: 22,
    fontWeight: '700',
    letterSpacing: -0.5,
  },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: AnonColors.ink, marginTop: 4 },
});
