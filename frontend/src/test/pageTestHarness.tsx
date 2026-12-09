import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../App';
import { AppStateProvider } from '../context/AppStateContext';
import type { ScenarioId } from '../types';

export function renderAppRoute(path: string, scenario: ScenarioId = 'challenge') {
  return render(
    <AppStateProvider initialTheme="dark" initialScenario={scenario}>
      <MemoryRouter initialEntries={[path]}>
        <AppRoutes />
      </MemoryRouter>
    </AppStateProvider>
  );
}

