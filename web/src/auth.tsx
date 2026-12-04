import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import type { User } from '../../shared/types';
import { api } from './api';

interface AuthState {
  user: User | null;
  loading: boolean;
  login(email: string, password: string): Promise<User>;
  signup(b: { email: string; name: string; password: string; role: 'candidate' | 'company' }): Promise<User | { checkEmail: string }>;
  logout(): Promise<void>;
  refresh(): Promise<void>;
}

const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    api.me().then((r) => alive && setUser(r.user)).catch(() => undefined).finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const r = await api.login({ email, password });
    setUser(r.user);
    return r.user;
  }, []);
  const signup = useCallback(async (b: Parameters<typeof api.signup>[0]) => {
    const r = await api.signup(b);
    // with email configured the server never says whether the address was new: it asks the person to confirm by email
    if (!r.user) return { checkEmail: r.message ?? 'Check your email to finish creating your account.' };
    setUser(r.user);
    return r.user;
  }, []);
  const logout = useCallback(async () => {
    await api.logout().catch(() => undefined);
    setUser(null);
  }, []);

  const refresh = useCallback(async () => {
    const r = await api.me().catch(() => ({ user: null }));
    setUser(r.user);
  }, []);

  const value = useMemo(() => ({ user, loading, login, signup, logout, refresh }), [user, loading, login, signup, logout, refresh]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth outside AuthProvider');
  return v;
}
