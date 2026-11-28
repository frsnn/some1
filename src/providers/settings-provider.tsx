import { createContext, PropsWithChildren, useCallback, useContext, useEffect, useMemo, useState } from 'react';

import {
  DEFAULT_USER_SETTINGS,
  fetchBlockedUsers,
  fetchUserSettings,
  updateUserSettings,
  type UserSettings,
} from '@/lib/safety';
import { useAuth } from '@/providers/auth-provider';

type SettingsContextValue = {
  settings: UserSettings;
  isLoading: boolean;
  blockedCount: number;
  updateSetting: <K extends keyof UserSettings>(key: K, value: UserSettings[K]) => Promise<void>;
  refreshBlockedCount: () => Promise<void>;
};

const SettingsContext = createContext<SettingsContextValue | undefined>(undefined);

export function SettingsProvider({ children }: PropsWithChildren) {
  const { isLoading: isAuthLoading, user } = useAuth();
  const userId = user?.id ?? null;

  const [settings, setSettings] = useState<UserSettings>(DEFAULT_USER_SETTINGS);
  const [isLoading, setIsLoading] = useState(true);
  const [blockedCount, setBlockedCount] = useState(0);

  const refreshBlockedCount = useCallback(async () => {
    if (!userId) {
      setBlockedCount(0);
      return;
    }
    try {
      const blocked = await fetchBlockedUsers();
      setBlockedCount(blocked.length);
    } catch {
      // Keep last known count
    }
  }, [userId]);

  useEffect(() => {
    if (isAuthLoading) return;
    if (!userId) {
      const resetTask = setTimeout(() => {
        setSettings(DEFAULT_USER_SETTINGS);
        setBlockedCount(0);
        setIsLoading(false);
      }, 0);
      return () => clearTimeout(resetTask);
    }

    let active = true;
    const loadTask = setTimeout(() => {
      setIsLoading(true);
      Promise.all([fetchUserSettings(userId), fetchBlockedUsers()])
        .then(([loadedSettings, blocked]) => {
          if (!active) return;
          setSettings(loadedSettings);
          setBlockedCount(blocked.length);
        })
        .catch(() => undefined)
        .finally(() => {
          if (active) setIsLoading(false);
        });
    }, 0);

    return () => {
      active = false;
      clearTimeout(loadTask);
    };
  }, [isAuthLoading, userId]);

  const updateSetting = useCallback(
    async <K extends keyof UserSettings>(key: K, value: UserSettings[K]) => {
      if (!userId) return;
      const previous = settings[key];
      setSettings((current) => ({ ...current, [key]: value }));
      try {
        const saved = await updateUserSettings(userId, { [key]: value });
        setSettings(saved);
      } catch {
        setSettings((current) => ({ ...current, [key]: previous }));
      }
    },
    [settings, userId],
  );

  const value = useMemo<SettingsContextValue>(
    () => ({
      settings,
      isLoading,
      blockedCount,
      updateSetting,
      refreshBlockedCount,
    }),
    [blockedCount, isLoading, refreshBlockedCount, settings, updateSetting],
  );

  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}

export function useSettings() {
  const context = useContext(SettingsContext);
  if (!context) throw new Error('useSettings must be used within a SettingsProvider.');
  return context;
}
