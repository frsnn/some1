import type { Session, User } from '@supabase/supabase-js';
import { AppState, Platform } from 'react-native';
import { createContext, PropsWithChildren, useCallback, useContext, useEffect, useMemo, useState } from 'react';

import { supabase, supabaseConfigurationError } from '@/lib/supabase';

type AuthContextValue = {
  session: Session | null;
  user: User | null;
  isLoading: boolean;
  error: string | null;
  retry: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

function getErrorMessage(error: unknown) {
  const message = error instanceof Error ? error.message : '';
  const normalized = message.toLowerCase();

  if (normalized.includes('anonymous') && (normalized.includes('disabled') || normalized.includes('not enabled'))) {
    return 'Anonim giriş Supabase projesinde etkin değil. Dashboard → Authentication → Providers → Anonymous bölümünden Anonymous sign-ins seçeneğini aç.';
  }
  if (normalized.includes('invalid api key') || normalized.includes('apikey')) {
    return 'Supabase publishable key geçersiz. .env.local içindeki EXPO_PUBLIC_SUPABASE_KEY değerini kontrol et.';
  }
  if (normalized.includes('network') || normalized.includes('fetch')) {
    return 'Supabase bağlantısına ulaşılamadı. İnternet bağlantını ve EXPO_PUBLIC_SUPABASE_URL değerini kontrol et.';
  }
  return message || 'Bağlantı kurulurken beklenmeyen bir hata oluştu.';
}

export function AuthProvider({ children }: PropsWithChildren) {
  const [session, setSession] = useState<Session | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const initializeSession = useCallback(async () => {
    setIsLoading(true);
    setError(null);

    if (supabaseConfigurationError) {
      setSession(null);
      setError(supabaseConfigurationError);
      setIsLoading(false);
      return;
    }

    try {
      const { data, error: sessionError } = await supabase.auth.getSession();
      if (sessionError) throw sessionError;

      if (data.session) {
        await supabase.realtime.setAuth(data.session.access_token);
        setSession(data.session);
        return;
      }

      const { data: anonymousData, error: anonymousError } = await supabase.auth.signInAnonymously();
      if (anonymousError) throw anonymousError;
      if (!anonymousData.session) throw new Error('Anonim oturum oluşturulamadı.');

      await supabase.realtime.setAuth(anonymousData.session.access_token);
      setSession(anonymousData.session);
    } catch (authError) {
      setSession(null);
      setError(getErrorMessage(authError));
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    const initialization = setTimeout(() => {
      void initializeSession();
    }, 0);
    const { data: authListener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      void supabase.realtime
        .setAuth(nextSession?.access_token ?? null)
        .finally(() => {
          setSession(nextSession);
        });
    });

    return () => {
      clearTimeout(initialization);
      authListener.subscription.unsubscribe();
    };
  }, [initializeSession]);

  useEffect(() => {
    if (Platform.OS === 'web') return;

    supabase.auth.startAutoRefresh();
    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        supabase.auth.startAutoRefresh();
      } else {
        supabase.auth.stopAutoRefresh();
      }
    });

    return () => {
      subscription.remove();
      supabase.auth.stopAutoRefresh();
    };
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({ session, user: session?.user ?? null, isLoading, error, retry: initializeSession }),
    [error, initializeSession, isLoading, session],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within an AuthProvider.');
  return context;
}
