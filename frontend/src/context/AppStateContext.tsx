import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { apiClient, type ClientUserRole } from '../api';
import type { ScenarioId } from '../types';

export type ThemeMode = 'dark' | 'light';

interface AppStateContextValue {
  theme: ThemeMode;
  setTheme: (theme: ThemeMode) => void;
  toggleTheme: () => void;
  scenario: ScenarioId;
  setScenario: (scenario: ScenarioId) => void;
  hasUploadedScenario: boolean;
  markUploadedScenario: () => void;
  userRole: ClientUserRole;
  setUserRole: (role: ClientUserRole) => void;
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

function useUploadedProbe(onDetected: () => void): void {
  useEffect(() => {
    const controller = new AbortController();
    apiClient
      .getHealth({ signal: controller.signal })
      .then((health) => {
        if (health.available_scenarios.includes('uploaded')) {
          onDetected();
        }
      })
      .catch(() => {
        // Ignore startup probe failure when offline; pages render ErrorState with Retry.
      });
    return () => {
      controller.abort();
    };
  }, [onDetected]);
}

function useThemeSync(theme: ThemeMode): void {
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Ignore storage write restrictions
    }
  }, [theme]);
}

function useRoleAndThemeState(initialTheme?: ThemeMode) {
  const [theme, setTheme] = useState<ThemeMode>(
    () => initialTheme ?? readInitialTheme()
  );
  const [userRole, setUserRole] = useState<ClientUserRole>(() =>
    apiClient.getDefaultRole()
  );
  useThemeSync(theme);
  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);
  return { theme, setTheme, toggleTheme, userRole, setUserRole };
}

export function AppStateProvider({
  children,
  initialTheme,
  initialScenario = 'challenge',
}: Readonly<AppStateProviderProps>) {
  const { theme, setTheme, toggleTheme, userRole, setUserRole } =
    useRoleAndThemeState(initialTheme);
  const [scenario, setScenarioState] = useState<ScenarioId>(initialScenario);
  const [hasUploadedScenario, setHasUploadedScenario] = useState<boolean>(
    initialScenario === 'uploaded'
  );
  const markUploadedScenario = useCallback(() => {
    setHasUploadedScenario(true);
  }, []);
  useUploadedProbe(markUploadedScenario);

  const setScenario = useCallback((next: ScenarioId) => {
    if (next === 'uploaded') {
      setHasUploadedScenario(true);
    }
    setScenarioState(next);
  }, []);

  const value = useMemo(
    () => ({
      theme,
      setTheme,
      toggleTheme,
      scenario,
      setScenario,
      hasUploadedScenario,
      markUploadedScenario,
      userRole,
      setUserRole,
    }),
    [
      theme,
      setTheme,
      toggleTheme,
      scenario,
      setScenario,
      hasUploadedScenario,
      markUploadedScenario,
      userRole,
      setUserRole,
    ]
  );

  return <AppStateContext.Provider value={value}>{children}</AppStateContext.Provider>;
}

export function useAppState(): AppStateContextValue {
  const ctx = useContext(AppStateContext);
  if (!ctx) {
    throw new Error('useAppState must be used inside an AppStateProvider.');
  }
  return ctx;
}
