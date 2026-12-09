import type { RefObject } from 'react';
import { NavLink } from 'react-router-dom';
import { BrandPulseIcon, CloseIcon } from '../components/Icons';
import { NAV_ITEMS } from './navigation';

interface SidebarNavProps {
  mobileMenuOpen: boolean;
  sidebarRef: RefObject<HTMLElement | null>;
  closeBtnRef: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  onNavigateClose: () => void;
}

function SidebarBrandHeader({
  closeBtnRef,
  onClose,
}: Readonly<{
  closeBtnRef: React.RefObject<HTMLButtonElement | null>;
  onClose: () => void;
}>) {
  return (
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
        onClick={onClose}
      >
        <CloseIcon />
      </button>
    </div>
  );
}

function SidebarNavList({ onNavigateClose }: Readonly<{ onNavigateClose: () => void }>) {
  return (
    <nav className="sidebar-nav" aria-label="Primary navigation">
      <ul className="sidebar-nav-list">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          return (
            <li key={item.path}>
              <NavLink
                to={item.path}
                end={item.path === '/'}
                onClick={onNavigateClose}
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
  );
}

export function SidebarNav({
  mobileMenuOpen,
  sidebarRef,
  closeBtnRef,
  onClose,
  onNavigateClose,
}: Readonly<SidebarNavProps>) {
  return (
    <>
      {mobileMenuOpen ? (
        <div
          className="sidebar-backdrop"
          aria-hidden="true"
          onClick={onNavigateClose}
        />
      ) : null}

      <aside
        id="primary-sidebar"
        ref={sidebarRef}
        aria-label="Sidebar"
        className={`sidebar ${mobileMenuOpen ? 'sidebar--open' : ''}`}
      >
        <SidebarBrandHeader closeBtnRef={closeBtnRef} onClose={onClose} />
        <SidebarNavList onNavigateClose={onNavigateClose} />
        <div className="sidebar-footer">
          <span className="sidebar-policy-pill">Simulated Supply Data Only</span>
        </div>
      </aside>
    </>
  );
}

