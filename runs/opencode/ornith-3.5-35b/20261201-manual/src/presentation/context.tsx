import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { loadAll, type LoadedData } from '../infrastructure/dataLoader';

interface AppContextValue {
  data: LoadedData | null;
  isLoading: boolean;
}

const AppContext = createContext<AppContextValue>({ data: null, isLoading: true });

export function AppProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<LoadedData | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    loadAll()
      .then((loaded) => {
        if (cancelled) return;
        setData(loaded);
        setIsLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <AppContext.Provider value={{ data, isLoading }}>
      {children}
    </AppContext.Provider>
  );
}

export function useAppContext(): AppContextValue {
  return useContext(AppContext);
}

/** Theme persisted in localStorage and applied via [data-theme]. */
export function useTheme() {
  const [theme, setThemeState] = useState<string>(() =>
    localStorage.getItem('qnc-theme') ?? 'dark',
  );

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('qnc-theme', theme);
  }, [theme]);

  const toggle = () => setThemeState((t) => (t === 'dark' ? 'light' : 'dark'));
  return { theme, isDark: theme === 'dark', toggle };
}
