import { createContext, PropsWithChildren, useCallback, useContext, useEffect, useMemo, useState } from 'react';

import { supabase } from '@/lib/supabase';
import { useAuth } from '@/providers/auth-provider';

export type Profile = {
  id: string;
  nickname: string;
  avatarUrl: string | null;
  status: 'online' | 'offline' | 'away';
  lastSeen: string | null;
  createdAt: string;
  updatedAt: string;
};

type ProfileRow = {
  id: string;
  nickname: string;
  avatar_url: string | null;
  status: Profile['status'];
  last_seen: string | null;
  created_at: string;
  updated_at: string;
};

type ProfileContextValue = {
  profile: Profile | null;
  isLoading: boolean;
  error: string | null;
  retry: () => Promise<void>;
};

const ProfileContext = createContext<ProfileContextValue | undefined>(undefined);
const profileColumns = 'id, nickname, avatar_url, status, last_seen, created_at, updated_at';
const adjectives = ['Gece', 'Sessiz', 'Uzak', 'Derin', 'Kırık', 'Yalın', 'Gölge', 'Mavi'];
const nouns = ['Parsı', 'Martısı', 'Yıldızı', 'Rüzgârı', 'Dalgası', 'Kedisi', 'Sokağı', 'Bulutu'];

function toProfile(row: ProfileRow): Profile {
  return {
    id: row.id,
    nickname: row.nickname,
    avatarUrl: row.avatar_url,
    status: row.status,
    lastSeen: row.last_seen,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function generateNickname() {
  const adjective = adjectives[Math.floor(Math.random() * adjectives.length)];
  const noun = nouns[Math.floor(Math.random() * nouns.length)];
  return `${adjective} ${noun}`;
}

function waitForProfileTrigger() {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, 250);
  });
}

export function ProfileProvider({ children }: PropsWithChildren) {
  const { isLoading: isAuthLoading, user } = useAuth();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchProfile = useCallback(async (userId: string) => {
    const { data, error: profileError } = await supabase
      .from('profiles')
      .select(profileColumns)
      .eq('id', userId)
      .maybeSingle();

    if (profileError) throw profileError;
    return data as ProfileRow | null;
  }, []);

  const refresh = useCallback(async () => {
    const userId = user?.id;
    if (!userId) {
      setProfile(null);
      setError(null);
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    setError(null);

    try {
      let row = await fetchProfile(userId);

      // Profiles are provisioned by the auth.users trigger. A short retry handles
      // the rare case where a freshly-created anonymous session reaches the client first.
      if (!row) {
        await waitForProfileTrigger();
        row = await fetchProfile(userId);
      }

      if (!row) {
        throw new Error('PROFILE_NOT_PROVISIONED');
      }

      if (!row.nickname.trim()) {
        const nickname = generateNickname();
        const { data: updatedRow, error: updateError } = await supabase
          .from('profiles')
          .update({ nickname })
          .eq('id', userId)
          .eq('nickname', row.nickname)
          .select(profileColumns)
          .maybeSingle();

        if (updateError) throw updateError;
        row = updatedRow as ProfileRow | null;

        if (!row) {
          row = await fetchProfile(userId);
        }
      }

      if (!row) throw new Error('PROFILE_NOT_PROVISIONED');
      setProfile(toProfile(row));
    } catch {
      setProfile(null);
      setError('Profil bilgilerine şu anda ulaşılamıyor. Lütfen tekrar dene.');
    } finally {
      setIsLoading(false);
    }
  }, [fetchProfile, user?.id]);

  useEffect(() => {
    const task = setTimeout(() => {
      if (isAuthLoading) return;
      void refresh();
    }, 0);

    return () => clearTimeout(task);
  }, [isAuthLoading, refresh]);

  const value = useMemo<ProfileContextValue>(
    () => ({ profile, isLoading: isAuthLoading || isLoading, error, retry: refresh }),
    [error, isAuthLoading, isLoading, profile, refresh],
  );

  return <ProfileContext.Provider value={value}>{children}</ProfileContext.Provider>;
}

export function useProfile() {
  const context = useContext(ProfileContext);
  if (!context) throw new Error('useProfile must be used within a ProfileProvider.');
  return context;
}
