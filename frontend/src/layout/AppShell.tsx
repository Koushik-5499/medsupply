import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { Skeleton } from '../components';
import { useAppState } from '../context/AppStateContext';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { NAV_ITEMS } from './navigation';
import { SidebarNav } from './SidebarNav';
import { TopbarControls } from './TopbarControls';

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

  const closeAndReturnFocus = useCallback(() => {
    setMobileMenuOpen(false);
    menuBtnRef.current?.focus();
  }, []);

  useFocusTrap({
    active: mobileMenuOpen,
    containerRef: sidebarRef,
    initialFocusRef: closeBtnRef,
    onEscape: closeAndReturnFocus,
    restorePreviousFocus: false,
  });

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">
        Skip to main content
      </a>

      <SidebarNav
        mobileMenuOpen={mobileMenuOpen}
        sidebarRef={sidebarRef}
        closeBtnRef={closeBtnRef}
        onClose={closeAndReturnFocus}
        onNavigateClose={() => setMobileMenuOpen(false)}
      />

      <div className="app-main-column">
        <TopbarControls
          currentLabel={currentNav.label}
          mobileMenuOpen={mobileMenuOpen}
          menuBtnRef={menuBtnRef}
          onOpenMenu={() => setMobileMenuOpen(true)}
          scenario={scenario}
          hasUploadedScenario={hasUploadedScenario}
          onSelectScenario={setScenario}
          theme={theme}
          onToggleTheme={toggleTheme}
        />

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
