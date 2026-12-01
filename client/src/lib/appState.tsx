import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, type CatalogResponse } from './api';

export interface AuthStatus { required: boolean; authenticated: boolean; problem: string | null }

interface AppState {
  data: CatalogResponse | null;
  error: string | null;
  auth: AuthStatus | null;
  refresh: () => Promise<void>;
}

const Ctx = createContext<AppState>({ data: null, error: null, auth: null, refresh: async () => {} });

export function AppStateProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<CatalogResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [auth, setAuth] = useState<AuthStatus | null>(null);

  const refresh = useCallback(async () => {
    try {
      const a = await api.get<AuthStatus>('/api/auth/status');
      setAuth(a);
      if (a.required && !a.authenticated) { setData(null); setError(null); return; }
      setData(await api.get<CatalogResponse>('/api/catalog'));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The server is not reachable.');
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);
  // Any API call answering "LOGIN_REQUIRED" (e.g. the 12-hour sign-in expired) shows the login page.
  useEffect(() => {
    const onAuth = () => setAuth((a) => ({ required: true, authenticated: false, problem: a?.problem ?? null }));
    window.addEventListener('auth-required', onAuth);
    return () => window.removeEventListener('auth-required', onAuth);
  }, []);

  return <Ctx.Provider value={{ data, error, auth, refresh }}>{children}</Ctx.Provider>;
}

export const useAppState = () => useContext(Ctx);
