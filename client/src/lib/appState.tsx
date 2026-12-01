import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, type CatalogResponse } from './api';

interface AppState {
  data: CatalogResponse | null;
  error: string | null;
  refresh: () => Promise<void>;
}

const Ctx = createContext<AppState>({ data: null, error: null, refresh: async () => {} });

export function AppStateProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<CatalogResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const refresh = useCallback(async () => {
    try { setData(await api.get<CatalogResponse>('/api/catalog')); setError(null); }
    catch (e) { setError(e instanceof Error ? e.message : 'The local server is not reachable.'); }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  return <Ctx.Provider value={{ data, error, refresh }}>{children}</Ctx.Provider>;
}

export const useAppState = () => useContext(Ctx);
