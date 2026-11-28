import { router } from 'expo-router';
import { Pressable, StyleSheet, Text } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { AnonColors, AnonFont, AnonRadius } from '@/constants/anon-theme';

type BackButtonProps = {
  accessibilityLabel?: string;
  label?: string;
  onPress?: () => void;
};

export function BackButton({
  accessibilityLabel = 'Geri dön',
  label = 'Geri',
  onPress,
}: BackButtonProps) {
  const handlePress = () => {
    if (onPress) {
      onPress();
      return;
    }
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/discover');
    }
  };

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      hitSlop={10}
      onPress={handlePress}
      style={({ pressed }) => [styles.button, pressed && styles.pressed]}
    >
      <Svg width={15} height={15} viewBox="0 0 16 16" fill="none">
        <Path
          d="M12.75 8H3.25M3.25 8L7.25 4M3.25 8L7.25 12"
          stroke={AnonColors.ink}
          strokeWidth={1.85}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </Svg>
      <Text style={styles.label}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    height: 36,
    paddingHorizontal: 13,
    borderRadius: AnonRadius.pill,
    borderWidth: 1,
    borderColor: AnonColors.taupeLight,
    backgroundColor: AnonColors.white,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  label: {
    color: AnonColors.ink,
    fontFamily: AnonFont.sans,
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.1,
  },
  pressed: {
    opacity: 0.72,
    backgroundColor: AnonColors.stoneSoft,
  },
});
