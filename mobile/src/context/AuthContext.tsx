import React, { useState, useEffect, useCallback, useMemo, useRef, ReactNode } from 'react';
import { User, Session } from '@supabase/supabase-js';
import { supabase } from '../services/supabase.js';
import { UserProfileDTO, CompanyDTO } from '@ai-db/shared';
import {
  syncUserProfile,
  fetchUserProfile,
  claimCompanyWithCode,
  setCachedAuthToken,
  setCachedCompanyId,
} from '../services/api.js';
import { AuthContext } from './useAuth.js';
import { createDemoAuthObjects, isDemoMode } from '../demo/demoMode.js';

export const AuthProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const demoActive = isDemoMode();
  const demoAuth = useMemo(() => (demoActive ? createDemoAuthObjects() : null), [demoActive]);

  const [user, setUser] = useState<User | null>(() => demoAuth?.user ?? null);
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<UserProfileDTO | null>(() => demoAuth?.profile ?? null);
  const [company, setCompany] = useState<CompanyDTO | null>(() => demoAuth?.company ?? null);
  const [isLoading, setIsLoading] = useState(() => !demoActive);

  // Deduplica chamadas simultâneas ou repetidas de syncUserProfile (getSession + onAuthStateChange / signIn)
  const inFlightSyncRef = useRef<{ userId: string; promise: Promise<void> } | null>(null);
  const lastSyncedUserIdRef = useRef<string | null>(null);

  const loadUserData = useCallback(async (supabaseUser: User, force: boolean = false) => {
    if (!force && lastSyncedUserIdRef.current === supabaseUser.id) {
      return;
    }
    if (inFlightSyncRef.current?.userId === supabaseUser.id) {
      return inFlightSyncRef.current.promise;
    }

    const syncPromise = (async () => {
      try {
        const email = supabaseUser.email || '';
        const fullName = (supabaseUser.user_metadata?.full_name as string) || '';
        const res = await syncUserProfile(supabaseUser.id, email, fullName);
        setProfile(res.profile);
        setCompany(res.company);
        lastSyncedUserIdRef.current = supabaseUser.id;
      } catch (err) {
        console.error('Erro ao sincronizar perfil do usuário:', err);
      } finally {
        if (inFlightSyncRef.current?.userId === supabaseUser.id) {
          inFlightSyncRef.current = null;
        }
      }
    })();

    inFlightSyncRef.current = { userId: supabaseUser.id, promise: syncPromise };
    return syncPromise;
  }, []);

  const refreshProfile = useCallback(async () => {
    if (demoActive || !user) return;
    try {
      const res = await fetchUserProfile(user.id);
      setProfile(res.profile);
      setCompany(res.company);
    } catch (err) {
      console.error('Erro ao atualizar perfil:', err);
    }
  }, [demoActive, user]);

  useEffect(() => {
    if (demoActive) {
      setIsLoading(false);
      return;
    }

    // Timer de segurança para nunca travar tela em loading infinito
    const safetyTimer = setTimeout(() => {
      setIsLoading(false);
    }, 2500);

    // 1. Obter sessão inicial
    supabase.auth.getSession()
      .then(({ data: { session } }) => {
        setCachedAuthToken(session?.access_token ?? null);
        setSession(session);
        setUser(session?.user ?? null);
        if (session?.user) {
          loadUserData(session.user).finally(() => {
            clearTimeout(safetyTimer);
            setIsLoading(false);
          });
        } else {
          clearTimeout(safetyTimer);
          setIsLoading(false);
        }
      })
      .catch((err) => {
        console.warn('[AuthContext] Erro ao obter sessão inicial:', err);
        clearTimeout(safetyTimer);
        setIsLoading(false);
      });

    // 2. Escutar mudanças de estado de autenticação
    const { data: { subscription } } = supabase.auth.onAuthStateChange(async (event, newSession) => {
      setCachedAuthToken(newSession?.access_token ?? null);
      setSession(newSession);
      setUser(newSession?.user ?? null);

      if (newSession?.user) {
        await loadUserData(newSession.user, event === 'USER_UPDATED');
      } else {
        lastSyncedUserIdRef.current = null;
        setProfile(null);
        setCompany(null);
      }
      clearTimeout(safetyTimer);
      setIsLoading(false);
    });

    return () => {
      clearTimeout(safetyTimer);
      subscription.unsubscribe();
    };
  }, [demoActive, loadUserData]);

  const signIn = useCallback(async (email: string, password: string) => {
    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: email.trim().toLowerCase(),
        password,
      });

      if (error) return { error };
      setCachedAuthToken(data.session?.access_token ?? null);
      if (data.user) {
        await loadUserData(data.user);
      }
      return { error: null };
    } catch (err: any) {
      return { error: err };
    }
  }, [loadUserData]);

  const signUp = useCallback(async (email: string, password: string, fullName: string) => {
    try {
      const cleanEmail = email.trim().toLowerCase();
      const { data, error } = await supabase.auth.signUp({
        email: cleanEmail,
        password,
        options: {
          data: {
            full_name: fullName.trim(),
          },
        },
      });

      if (error) return { error, user: null };
      setCachedAuthToken(data.session?.access_token ?? null);
      if (data.user) {
        await loadUserData(data.user);
      }
      return { error: null, user: data.user };
    } catch (err: any) {
      return { error: err, user: null };
    }
  }, [loadUserData]);

  const sendPasswordReset = useCallback(async (email: string) => {
    try {
      const cleanEmail = email.trim().toLowerCase();
      const { error } = await supabase.auth.resetPasswordForEmail(cleanEmail, {
        redirectTo: typeof window !== 'undefined' ? `${window.location.origin}/reset-password` : undefined,
      });
      return { error };
    } catch (err: any) {
      return { error: err };
    }
  }, []);

  const signOut = useCallback(async () => {
    if (demoActive) {
      if (typeof window !== 'undefined') {
        window.location.assign('/');
      }
      return;
    }
    await supabase.auth.signOut();
    lastSyncedUserIdRef.current = null;
    setCachedAuthToken(null);
    setCachedCompanyId(null);
    setUser(null);
    setSession(null);
    setProfile(null);
    setCompany(null);
    try {
      localStorage.removeItem('ai_db_selected_company');
    } catch {
      // ignora em modo privado
    }
  }, [demoActive]);

  const claimCompany = useCallback(async (activationCode: string) => {
    if (!user) throw new Error('Usuário não autenticado.');
    const result = await claimCompanyWithCode(user.id, activationCode);
    setCompany(result.company);
    setProfile(result.profile);
    return { success: true, company: result.company };
  }, [user]);

  const isAdmin =
    !demoActive &&
    (profile?.role === 'admin' || user?.email?.toLowerCase() === 'felipealves13tga@hotmail.com');
  const hasCompany = Boolean(profile?.companyId || company?.id);

  const contextValue = useMemo(
    () => ({
      user,
      session,
      profile,
      company,
      isLoading,
      isAdmin,
      hasCompany,
      signIn,
      signUp,
      sendPasswordReset,
      signOut,
      claimCompany,
      refreshProfile,
    }),
    [
      user,
      session,
      profile,
      company,
      isLoading,
      isAdmin,
      hasCompany,
      signIn,
      signUp,
      sendPasswordReset,
      signOut,
      claimCompany,
      refreshProfile,
    ]
  );

  return (
    <AuthContext.Provider value={contextValue}>
      {children}
    </AuthContext.Provider>
  );
};
