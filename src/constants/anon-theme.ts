import { Platform } from 'react-native';

export const AnonColors = {
  ivory: '#F7F4EF', ivoryDeep: '#EEE8E0', burgundy: '#8C3048', burgundyDark: '#6F2037',
  charcoal: '#262326', taupe: '#A49388', taupeLight: '#DED4C9', line: '#E4DDD5',
  white: '#FFFCF8', success: '#55715F',
} as const;

export const AnonSpacing = { xs: 6, sm: 10, md: 16, lg: 24, xl: 32, xxl: 48 } as const;
export const AnonRadius = { sm: 14, md: 20, lg: 28, pill: 999 } as const;
export const AnonFont = {
  display: Platform.select({ ios: 'Georgia', android: 'serif', web: 'Georgia, serif' }),
  sans: Platform.select({ ios: 'System', android: 'sans-serif', web: 'system-ui, sans-serif' }),
};
