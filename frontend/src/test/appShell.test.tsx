import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { axe } from 'jest-axe';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { AppRoutes } from '../App';
import { AppStateProvider } from '../context/AppStateContext';

function renderAppShell(initialPath = '/') {
  return render(
    <AppStateProvider initialTheme="dark" initialScenario="challenge">
      <MemoryRouter initialEntries={[initialPath]}>
        <AppRoutes />
      </MemoryRouter>
    </AppStateProvider>
  );
}

describe('AppShell foundation', () => {
  it('renders semantic landmarks, skip link, and all 7 navigation links', async () => {
    const { container } = renderAppShell('/');

    await screen.findByText('Predictive Stockout Forecast');

    const skipLink = screen.getByRole('link', { name: 'Skip to main content' });
    expect(skipLink).toHaveAttribute('href', '#main-content');

    expect(screen.getByRole('banner')).toBeInTheDocument();
    expect(screen.getByRole('complementary', { name: 'Sidebar' })).toBeInTheDocument();
    expect(
      screen.getByRole('navigation', { name: 'Primary navigation' })
    ).toBeInTheDocument();
    expect(screen.getByRole('main')).toHaveAttribute('id', 'main-content');

    const expectedLabels = [
      'Dashboard',
      'Inventory',
      'Predictions',
      'Redistribution',
      'Procurement',
      'AI Insights',
      'Settings',
    ];
    for (const label of expectedLabels) {
      expect(screen.getByRole('link', { name: label })).toBeInTheDocument();
    }

    expect(await axe(container)).toHaveNoViolations();
  });

  it('switches scenario and toggles dark/light theme accessibly', async () => {
    const { container } = renderAppShell('/');
    await screen.findByText('Predictive Stockout Forecast');

    const challengeBtn = screen.getByRole('button', { name: 'Challenge Example' });
    const extendedBtn = screen.getByRole('button', { name: 'Extended' });
    expect(challengeBtn).toHaveAttribute('aria-pressed', 'true');
    expect(extendedBtn).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(extendedBtn);
    expect(extendedBtn).toHaveAttribute('aria-pressed', 'true');
    expect(challengeBtn).toHaveAttribute('aria-pressed', 'false');
    await waitFor(() => {
      expect(
        within(screen.getByRole('main')).getByText('extended')
      ).toBeInTheDocument();
    });

    const themeBtn = screen.getByRole('button', { name: 'Switch to light theme' });
    fireEvent.click(themeBtn);
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(
      screen.getByRole('button', { name: 'Switch to dark theme' })
    ).toBeInTheDocument();

    expect(await axe(container)).toHaveNoViolations();
  });

  it('supports keyboard navigation, updates document.title, focuses main on route change, and audits Settings page', async () => {
    const { container } = renderAppShell('/');

    expect(document.title).toMatch(/^Dashboard — MedSupply/);

    fireEvent.click(screen.getByRole('link', { name: 'Inventory' }));
    await screen.findByRole('heading', {
      name: 'Inventory Matrix & Batch Explorer',
      level: 1,
    });
    expect(document.title).toMatch(/^Inventory — MedSupply/);
    expect(screen.getByRole('main')).toHaveFocus();

    fireEvent.click(screen.getByRole('link', { name: 'Settings' }));
    await screen.findByRole('heading', { name: 'Settings', level: 1 });
    expect(document.title).toMatch(/^Settings — MedSupply/);
    expect(await axe(container)).toHaveNoViolations();

    const openMenuBtn = screen.getByRole('button', { name: 'Open navigation menu' });
    expect(openMenuBtn).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(openMenuBtn);
    expect(openMenuBtn).toHaveAttribute('aria-expanded', 'true');

    const closeBtn = screen.getByRole('button', { name: 'Close navigation menu' });
    expect(closeBtn).toHaveFocus();

    const sidebar = screen.getByRole('complementary', { name: 'Sidebar' });
    const focusables = within(sidebar).getAllByRole('link');
    const lastLink = focusables[focusables.length - 1];
    lastLink.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    const firstFocusable = sidebar.querySelector('a[href], button:not([disabled])');
    expect(firstFocusable).toHaveFocus();

    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(lastLink).toHaveFocus();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(openMenuBtn).toHaveAttribute('aria-expanded', 'false');
    expect(openMenuBtn).toHaveFocus();
  });
});
