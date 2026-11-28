import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';
import { Platform } from 'react-native';

const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL;
const supabasePublishableKey = process.env.EXPO_PUBLIC_SUPABASE_KEY;

export const supabaseConfigurationError =
  !supabaseUrl || !supabasePublishableKey
    ? 'Supabase bağlantı ayarları eksik. EXPO_PUBLIC_SUPABASE_URL ve EXPO_PUBLIC_SUPABASE_KEY değerlerini kontrol et.'
    : null;

export const supabase = createClient(
  supabaseUrl ?? 'https://missing-supabase-url.invalid',
  supabasePublishableKey ?? 'missing-supabase-publishable-key',
  {
    auth: {
      ...(Platform.OS !== 'web' ? { storage: AsyncStorage } : {}),
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: false,
    },
    realtime: {
      ...(Platform.OS === 'web' ? { worker: true } : {}),
      heartbeatIntervalMs: 15000,
    },
  },
);
