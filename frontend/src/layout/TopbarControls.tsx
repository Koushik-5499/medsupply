import type { RefObject } from 'react';
import { MenuIcon, MoonIcon, SunIcon } from '../components/Icons';
import type { ScenarioId } from '../types';

const BASE_SCENARIOS: { id: ScenarioId; label: string }[] = [
  { id: 'challenge', label: 'Challenge Example' },
  { id: 'extended', label: 'Extended' },
];

interface TopbarControlsProps {
  currentLabel: string;
  mobileMenuOpen: boolean;
  menuBtnRef: RefObject<HTMLButtonElement | null>;
  onOpenMenu: () => void;
  scenario: ScenarioId;
  hasUploadedScenario: boolean;
  onSelectScenario: (next: ScenarioId) => void;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
}

function ScenarioSwitcher({
  scenario,
  hasUploadedScenario,
  onSelectScenario,
}: Readonly<{
  scenario: ScenarioId;
  hasUploadedScenario: boolean;
  onSelectScenario: (id: ScenarioId) => void;
}>) {
  const scenarios =
    hasUploadedScenario || scenario === 'uploaded'
      ? [...BASE_SCENARIOS, { id: 'uploaded' as const, label: 'Uploaded CSV' }]
      : BASE_SCENARIOS;

  return (
    <div className="scenario-switcher" role="group" aria-label="Scenario switcher">
      {scenarios.map((option) => (
        <button
          key={option.id}
          type="button"
          className="scenario-btn"
          aria-pressed={scenario === option.id}
          onClick={() => {
            onSelectScenario(option.id);
          }}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function TopbarControls({
  currentLabel,
  mobileMenuOpen,
  menuBtnRef,
  onOpenMenu,
  scenario,
  hasUploadedScenario,
  onSelectScenario,
  theme,
  onToggleTheme,
}: Readonly<TopbarControlsProps>) {
  return (
    <header className="topbar">
      <div className="topbar-left">
        <button
          ref={menuBtnRef}
          type="button"
          className="menu-toggle-btn"
          aria-label="Open navigation menu"
          aria-expanded={mobileMenuOpen}
          aria-controls="primary-sidebar"
          onClick={onOpenMenu}
        >
          <MenuIcon />
        </button>
        <span className="topbar-page-title">{currentLabel}</span>
      </div>

      <div className="topbar-controls">
        <ScenarioSwitcher
          scenario={scenario}
          hasUploadedScenario={hasUploadedScenario}
          onSelectScenario={onSelectScenario}
        />

        <button
          type="button"
          className="theme-toggle-btn"
          aria-label={
            theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'
          }
          onClick={onToggleTheme}
        >
          {theme === 'dark' ? <SunIcon /> : <MoonIcon />}
          <span className="theme-toggle-label">
            {theme === 'dark' ? 'Light' : 'Dark'}
          </span>
        </button>
      </div>
    </header>
  );
}

