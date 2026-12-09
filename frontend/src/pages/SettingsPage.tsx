import { apiClient, useApiQuery } from '../api';
import { ErrorState } from '../components';
import {
  SettingsPolicyPanel,
  SettingsStatusCards,
} from '../components/settings/SettingsSections';
import { useAppState } from '../context/AppStateContext';
import type { HealthResponse } from '../types';

export function SettingsPage() {
  const { scenario, theme, userRole, setUserRole } = useAppState();
  const isMock = apiClient.isMockMode();

  const { data, isLoading, error, retry } = useApiQuery<HealthResponse>(
    (signal) => apiClient.getHealth({ signal }),
    [scenario]
  );

  return (
    <div className="page-stack">
      <div className="page-header">
        <div>
          <h1 id="page-heading" className="page-title">
            Settings
          </h1>
          <p className="page-subtitle">
            Backend connection mode, AI provider health, and demonstration RBAC role
            controls.
          </p>
        </div>
      </div>

      <SettingsStatusCards
        scenario={scenario}
        userRole={userRole}
        isMock={isMock}
        data={data}
        isLoading={isLoading}
        baseUrl={apiClient.getBaseUrl()}
      />

      {error ? (
        <ErrorState
          title="Unable to reach backend /api/health"
          message={error.message}
          onRetry={retry}
        />
      ) : null}

      <SettingsPolicyPanel
        data={data}
        isLoading={isLoading}
        userRole={userRole}
        theme={theme}
        onRoleChange={setUserRole}
      />
    </div>
  );
}
