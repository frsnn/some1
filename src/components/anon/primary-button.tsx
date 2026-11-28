import { Pressable, StyleSheet, Text, ViewStyle } from 'react-native';

import { AnonColors, AnonFont, AnonRadius } from '@/constants/anon-theme';

type PrimaryButtonProps = { label: string; onPress: () => void; style?: ViewStyle; disabled?: boolean };

export function PrimaryButton({ label, onPress, style, disabled = false }: PrimaryButtonProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.button, style, disabled && styles.disabled, pressed && styles.pressed]}
    >
      <Text style={styles.label}>{label}</Text>
      <Text style={styles.arrow}>→</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: 58,
    borderRadius: AnonRadius.pill,
    backgroundColor: AnonColors.ink,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    paddingHorizontal: 24,
  },
  pressed: { backgroundColor: AnonColors.inkSoft, transform: [{ scale: 0.988 }] },
  disabled: { backgroundColor: '#C5BEB5' },
  label: { color: AnonColors.white, fontFamily: AnonFont.sans, fontSize: 15, fontWeight: '700', letterSpacing: 0.2 },
  arrow: { position: 'absolute', right: 23, color: AnonColors.white, fontSize: 20, lineHeight: 22 },
});
