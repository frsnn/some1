import { Platform } from 'react-native';

export const AnonColors = {
  ivory: '#F7F4EF',
  ivoryDeep: '#EDE7DF',
  ink: '#141312',
  inkSoft: '#2A2826',
  // Legacy aliases mapped to ink-black so every component shares the Hinge black & cream palette
  burgundy: '#141312',
  burgundyDark: '#2A2826',
  charcoal: '#161514',
  mutedText: '#66605A',
  taupe: '#8C847B',
  taupeLight: '#D7CFC4',
  line: '#E4DED5',
  white: '#FFFCF8',
  stoneSoft: '#EAE4DC',
  success: '#2E7D4F',
  away: '#C97A2B',
} as const;

export const AnonSpacing = { xs: 6, sm: 10, md: 16, lg: 24, xl: 32, xxl: 48 } as const;
export const AnonRadius = { sm: 14, md: 20, lg: 28, pill: 999 } as const;
export const AnonFont = {
  display: Platform.select({ ios: 'Georgia', android: 'serif', web: 'Georgia, serif' }),
  sans: Platform.select({ ios: 'System', android: 'sans-serif', web: 'system-ui, sans-serif' }),
};
