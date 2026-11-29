import { Stack } from 'expo-router';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { BanGate } from '@/components/anon/ban-gate';
import { AnonColors } from '@/constants/anon-theme';
import { AuthProvider } from '@/providers/auth-provider';
import { PresenceProvider } from '@/providers/presence-provider';
import { ProfileProvider } from '@/providers/profile-provider';
import { SettingsProvider } from '@/providers/settings-provider';

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <KeyboardProvider>
        <AuthProvider>
          <ProfileProvider>
            <SettingsProvider>
              <PresenceProvider>
                <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: AnonColors.ivory } }}>
                  <Stack.Screen name="index" />
                  <Stack.Screen name="discover" />
                  <Stack.Screen name="matching" />
                  <Stack.Screen name="draw-intro" />
                  <Stack.Screen name="chat" />
                  <Stack.Screen name="friends" />
                  <Stack.Screen name="settings" />
                  <Stack.Screen name="blocked-users" />
                  <Stack.Screen name="admin" />
                </Stack>
                <BanGate />
              </PresenceProvider>
            </SettingsProvider>
          </ProfileProvider>
        </AuthProvider>
      </KeyboardProvider>
    </SafeAreaProvider>
  );
}
