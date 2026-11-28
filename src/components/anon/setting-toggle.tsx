import { StyleSheet, Switch, Text, View } from 'react-native';

import { AnonColors, AnonFont } from '@/constants/anon-theme';

type SettingToggleProps = { label: string; description: string; value: boolean; onValueChange: (value: boolean) => void };

export function SettingToggle({ label, description, value, onValueChange }: SettingToggleProps) {
  return (
    <View style={styles.row}>
      <View style={styles.copy}>
        <Text style={styles.label}>{label}</Text>
        <Text style={styles.description}>{description}</Text>
      </View>
      <Switch
        accessibilityLabel={label}
        value={value}
        onValueChange={onValueChange}
        trackColor={{ false: '#D7CFC4', true: '#141312' }}
        thumbColor={AnonColors.white}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 18, paddingVertical: 15 },
  copy: { flex: 1, gap: 3 },
  label: { color: AnonColors.charcoal, fontFamily: AnonFont.sans, fontSize: 14, fontWeight: '700' },
  description: { color: AnonColors.mutedText, fontFamily: AnonFont.sans, fontSize: 12, lineHeight: 17 },
});
