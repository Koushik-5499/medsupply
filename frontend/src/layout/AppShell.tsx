import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { Skeleton } from '../components';
import { useAppState } from '../context/AppStateContext';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { NAV_ITEMS } from './navigation';
import { SidebarNav } from './SidebarNav';
import { TopbarControls } from './TopbarControls';

function useNavigationAnnouncements(pathname: string) {
  const mainRef = useRef<HTMLElement>(null);
  const prevPathRef = useRef<string>(pathname);
  const currentNav =
    NAV_ITEMS.find((item) => item.path === pathname) ?? NAV_ITEMS[0];

  useEffect(() => {
    document.title = `${currentNav.label} — MedSupply — Predict · Plan · Prevent`;
  }, [currentNav.label]);

  useEffect(() => {
    if (prevPathRef.current !== pathname) {
      prevPathRef.current = pathname;
      mainRef.current?.focus({ preventScroll: true });
    }
  }, [pathname]);

  return { currentNav, mainRef };
}

function MainOutletContent({
  label,
  mainRef,
}: Readonly<{ label: string; mainRef: React.RefObject<HTMLElement | null> }>) {
  return (
    <>
      <div className="sr-only" aria-live="polite">
        {`${label} view active`}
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
    </>
  );
}

function useMobileDrawerState() {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const menuBtnRef = useRef<HTMLButtonElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const sidebarRef = useRef<HTMLElement>(null);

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

  return {
    mobileMenuOpen,
    setMobileMenuOpen,
    menuBtnRef,
    closeBtnRef,
    sidebarRef,
    closeAndReturnFocus,
  };
}

export function AppShell() {
  const { theme, toggleTheme, scenario, setScenario, hasUploadedScenario } =
    useAppState();
  const { pathname } = useLocation();
  const drawer = useMobileDrawerState();
  const { currentNav, mainRef } = useNavigationAnnouncements(pathname);

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">
        Skip to main content
      </a>
      <SidebarNav
        mobileMenuOpen={drawer.mobileMenuOpen}
        sidebarRef={drawer.sidebarRef}
        closeBtnRef={drawer.closeBtnRef}
        onClose={drawer.closeAndReturnFocus}
        onNavigateClose={() => {
          drawer.setMobileMenuOpen(false);
        }}
      />
      <div className="app-main-column">
        <TopbarControls
          currentLabel={currentNav.label}
          mobileMenuOpen={drawer.mobileMenuOpen}
          menuBtnRef={drawer.menuBtnRef}
          onOpenMenu={() => {
            drawer.setMobileMenuOpen(true);
          }}
          scenario={scenario}
          hasUploadedScenario={hasUploadedScenario}
          onSelectScenario={setScenario}
          theme={theme}
          onToggleTheme={toggleTheme}
        />
        <MainOutletContent label={currentNav.label} mainRef={mainRef} />
      </div>
    </div>
  );
}
