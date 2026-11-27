import { Pressable, StyleSheet, Text } from 'react-native';

import { AnonColors, AnonFont, AnonRadius } from '@/constants/anon-theme';

type InterestChipProps = { label: string; selected: boolean; onPress: () => void };

export function InterestChip({ label, selected, onPress }: InterestChipProps) {
  return <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: selected }} onPress={onPress} style={[styles.chip, selected && styles.selected]}><Text style={[styles.label, selected && styles.selectedLabel]}>{selected ? '✓  ' : ''}{label}</Text></Pressable>;
}

const styles = StyleSheet.create({
  chip: { minHeight: 42, paddingHorizontal: 14, justifyContent: 'center', borderRadius: AnonRadius.pill, borderWidth: 1, borderColor: AnonColors.taupeLight, backgroundColor: AnonColors.white },
  selected: { borderColor: AnonColors.burgundy, backgroundColor: '#F2E4E8' },
  label: { color: AnonColors.charcoal, fontFamily: AnonFont.sans, fontSize: 13, fontWeight: '600' },
  selectedLabel: { color: AnonColors.burgundy },
});
