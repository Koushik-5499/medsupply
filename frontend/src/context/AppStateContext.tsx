import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import type { ScenarioId } from '../types';

export type ThemeMode = 'dark' | 'light';

interface AppStateContextValue {
  theme: ThemeMode;
  setTheme: (theme: ThemeMode) => void;
  toggleTheme: () => void;
  scenario: ScenarioId;
  setScenario: (scenario: ScenarioId) => void;
}

const THEME_STORAGE_KEY = 'medsupply_theme';

const AppStateContext = createContext<AppStateContextValue | null>(null);

function readInitialTheme(): ThemeMode {
  if (typeof window === 'undefined') return 'dark';
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (stored === 'light' || stored === 'dark') {
      return stored;
    }
  } catch {
    // Ignore storage read restrictions in sandboxed environments
  }
  return 'dark';
}

export interface AppStateProviderProps {
  children: ReactNode;
  initialTheme?: ThemeMode;
  initialScenario?: ScenarioId;
}

export function AppStateProvider({
  children,
  initialTheme,
  initialScenario = 'challenge',
}: AppStateProviderProps) {
  const [theme, setThemeState] = useState<ThemeMode>(
    () => initialTheme ?? readInitialTheme()
  );
  const [scenario, setScenario] = useState<ScenarioId>(initialScenario);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Ignore storage write restrictions
    }
  }, [theme]);

  const setTheme = useCallback((next: ThemeMode) => {
    setThemeState(next);
  }, []);

  const toggleTheme = useCallback(() => {
    setThemeState((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  const value = useMemo(
    () => ({
      theme,
      setTheme,
      toggleTheme,
      scenario,
      setScenario,
    }),
    [theme, setTheme, toggleTheme, scenario]
  );

  return (
    <AppStateContext.Provider value={value}>{children}</AppStateContext.Provider>
  );
}

export function useAppState(): AppStateContextValue {
  const ctx = useContext(AppStateContext);
  if (!ctx) {
    throw new Error('useAppState must be used inside an AppStateProvider.');
  }
  return ctx;
}
