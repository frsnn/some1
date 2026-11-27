import { Stack } from 'expo-router';

import { AnonColors } from '@/constants/anon-theme';
import { AuthProvider } from '@/providers/auth-provider';
import { ProfileProvider } from '@/providers/profile-provider';

export default function RootLayout() {
  return (
    <AuthProvider>
      <ProfileProvider>
        <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: AnonColors.ivory } }}>
          <Stack.Screen name="index" />
          <Stack.Screen name="discover" />
          <Stack.Screen name="matching" />
          <Stack.Screen name="chat" />
          <Stack.Screen name="settings" />
        </Stack>
      </ProfileProvider>
    </AuthProvider>
  );
}
