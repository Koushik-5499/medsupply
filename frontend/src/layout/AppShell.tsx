import { Suspense, useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { Skeleton } from '../components';
import {
  BrandPulseIcon,
  CloseIcon,
  MenuIcon,
  MoonIcon,
  SunIcon,
} from '../components/Icons';
import { useAppState } from '../context/AppStateContext';
import type { ScenarioId } from '../types';
import { NAV_ITEMS } from './navigation';

const SCENARIO_OPTIONS: Array<{ id: ScenarioId; label: string }> = [
  { id: 'challenge', label: 'Challenge Example' },
  { id: 'extended', label: 'Extended' },
];

export function AppShell() {
  const { theme, toggleTheme, scenario, setScenario, hasUploadedScenario } =
    useAppState();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const location = useLocation();
  const menuBtnRef = useRef<HTMLButtonElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const prevPathRef = useRef<string>(location.pathname);

  const currentNav =
    NAV_ITEMS.find((item) => item.path === location.pathname) ?? NAV_ITEMS[0];

  useEffect(() => {
    document.title = `${currentNav.label} — MedSupply — Predict · Plan · Prevent`;
  }, [currentNav.label]);

  useEffect(() => {
    if (prevPathRef.current !== location.pathname) {
      prevPathRef.current = location.pathname;
      mainRef.current?.focus({ preventScroll: true });
    }
  }, [location.pathname]);

  useEffect(() => {
    if (!mobileMenuOpen) return;

    closeBtnRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMobileMenuOpen(false);
        menuBtnRef.current?.focus();
        return;
      }

      if (event.key === 'Tab' && sidebarRef.current) {
        const focusables = Array.from(
          sidebarRef.current.querySelectorAll<HTMLElement>(
            'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])'
          )
        );
        if (focusables.length === 0) return;

        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement as HTMLElement | null;

        if (event.shiftKey) {
          if (!active || active === first || !sidebarRef.current.contains(active)) {
            event.preventDefault();
            last.focus();
          }
        } else if (active === last || !sidebarRef.current.contains(active)) {
          event.preventDefault();
          first.focus();
        }
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [mobileMenuOpen]);

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">
        Skip to main content
      </a>

      {mobileMenuOpen ? (
        <div
          className="sidebar-backdrop"
          aria-hidden="true"
          onClick={() => setMobileMenuOpen(false)}
        />
      ) : null}

      <aside
        id="primary-sidebar"
        ref={sidebarRef}
        aria-label="Sidebar"
        className={`sidebar ${mobileMenuOpen ? 'sidebar--open' : ''}`}
      >
        <div className="sidebar-header">
          <NavLink to="/" className="brand">
            <span className="brand-mark">
              <BrandPulseIcon />
            </span>
            <span className="brand-text">
              <span className="brand-name">MedSupply</span>
              <span className="brand-tagline">Predict · Plan · Prevent</span>
            </span>
          </NavLink>

          <button
            ref={closeBtnRef}
            type="button"
            className="sidebar-close-btn"
            aria-label="Close navigation menu"
            onClick={() => {
              setMobileMenuOpen(false);
              menuBtnRef.current?.focus();
            }}
          >
            <CloseIcon />
          </button>
        </div>

        <nav className="sidebar-nav" aria-label="Primary navigation">
          <ul className="sidebar-nav-list">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              return (
                <li key={item.path}>
                  <NavLink
                    to={item.path}
                    end={item.path === '/'}
                    onClick={() => setMobileMenuOpen(false)}
                    className={({ isActive }) =>
                      `sidebar-link ${isActive ? 'sidebar-link--active' : ''}`
                    }
                  >
                    <Icon />
                    <span>{item.label}</span>
                  </NavLink>
                </li>
              );
            })}
          </ul>
        </nav>

        <div className="sidebar-footer">
          <span className="sidebar-policy-pill">Simulated Supply Data Only</span>
        </div>
      </aside>

      <div className="app-main-column">
        <header className="topbar">
          <div className="topbar-left">
            <button
              ref={menuBtnRef}
              type="button"
              className="menu-toggle-btn"
              aria-label="Open navigation menu"
              aria-expanded={mobileMenuOpen}
              aria-controls="primary-sidebar"
              onClick={() => setMobileMenuOpen(true)}
            >
              <MenuIcon />
            </button>

            <span className="topbar-page-title">{currentNav.label}</span>
          </div>

          <div className="topbar-controls">
            <div
              className="scenario-switcher"
              role="group"
              aria-label="Scenario switcher"
            >
              {(hasUploadedScenario || scenario === 'uploaded'
                ? [
                    ...SCENARIO_OPTIONS,
                    { id: 'uploaded' as const, label: 'Uploaded CSV' },
                  ]
                : SCENARIO_OPTIONS
              ).map((option) => (
                <button
                  key={option.id}
                  type="button"
                  className="scenario-btn"
                  aria-pressed={scenario === option.id}
                  onClick={() => setScenario(option.id)}
                >
                  {option.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              className="theme-toggle-btn"
              aria-label={
                theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'
              }
              onClick={toggleTheme}
            >
              {theme === 'dark' ? <SunIcon /> : <MoonIcon />}
              <span className="theme-toggle-label">
                {theme === 'dark' ? 'Light' : 'Dark'}
              </span>
            </button>
          </div>
        </header>

        <div className="sr-only" aria-live="polite">
          {`${currentNav.label} view active`}
        </div>
        <main id="main-content" ref={mainRef} className="main-content" tabIndex={-1}>
          <Suspense
            fallback={
              <div className="panel-card" role="status" aria-busy="true">
                <Skeleton lines={6} height="2rem" label="Loading view content" />
              </div>
            }
          >
            <Outlet />
          </Suspense>
        </main>
      </div>
    </div>
  );
}
