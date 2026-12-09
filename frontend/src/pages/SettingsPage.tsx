import { apiClient, useApiQuery, type ClientUserRole } from '../api';
import { ErrorState, RiskBadge, Skeleton, StatCard } from '../components';
import { AiInsightsIcon, LowRiskIcon, SettingsIcon } from '../components/Icons';
import { useAppState } from '../context/AppStateContext';
import type { HealthResponse, ScenarioId } from '../types';

const SCENARIO_LABELS: Record<ScenarioId, string> = {
  challenge: 'Challenge',
  extended: 'Extended',
  uploaded: 'Uploaded',
};

interface SettingsStatusCardsProps {
  scenario: ScenarioId;
  userRole: ClientUserRole;
  isMock: boolean;
  data: HealthResponse | null;
  isLoading: boolean;
}

function SettingsStatusCards({
  scenario,
  userRole,
  isMock,
  data,
  isLoading,
}: SettingsStatusCardsProps) {
  const aiConfigured = Boolean(data?.ai_provider.configured);
  const scenarioValue = SCENARIO_LABELS[scenario];

  return (
    <section className="stats-grid" aria-label="Runtime configuration status">
      <StatCard
        title="API Data Source"
        value={isMock ? 'Mock Fixtures' : 'Live FastAPI'}
        subtitle={
          isMock
            ? 'Offline browser mock store'
            : apiClient.getBaseUrl() || 'Same-origin (/api)'
        }
        icon={<SettingsIcon />}
        accent={isMock ? 'medium' : 'low'}
        loading={false}
      />
      <StatCard
        title="Active Scenario"
        value={scenarioValue}
        subtitle={data ? `As of ${data.as_of_date}` : 'Simulated healthcare dataset'}
        icon={<LowRiskIcon />}
        accent="brand"
        loading={isLoading && !data}
      />
      <StatCard
        title="Gemini AI Status"
        value={aiConfigured ? 'Configured' : 'Rules Fallback'}
        subtitle={data?.ai_provider.model ?? 'Deterministic explainer'}
        icon={<AiInsightsIcon />}
        accent={aiConfigured ? 'low' : 'medium'}
        loading={isLoading && !data}
      />
      <StatCard
        title="Active Role"
        value={userRole === 'pharmacist' ? 'Pharmacist' : 'Viewer'}
        subtitle="Sent via X-Role header"
        icon={<SettingsIcon />}
        accent={userRole === 'pharmacist' ? 'low' : 'medium'}
        loading={false}
      />
    </section>
  );
}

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
      />

      {error ? (
        <ErrorState
          title="Unable to reach backend /api/health"
          message={error.message}
          onRetry={retry}
        />
      ) : null}

      <section className="panel-card" aria-labelledby="rbac-role-heading">
        <div className="panel-header">
          <div>
            <h2 id="rbac-role-heading" className="panel-title">
              Authorisation Role & Environment Policy
            </h2>
            <p className="panel-description">
              Only the <strong>pharmacist</strong> role may approve or reject
              redistribution transfers (<code>403 FORBIDDEN</code> when set to{' '}
              <code>viewer</code>).
            </p>
          </div>
          {data ? (
            <RiskBadge
              level={data.status === 'ok' ? 'low' : 'high'}
              label={`API ${data.status.toUpperCase()}`}
            />
          ) : null}
        </div>

        {isLoading && !data ? (
          <Skeleton lines={2} height="2rem" label="Loading health details" />
        ) : null}

        <div className="filter-bar">
          <div className="field-group">
            <label htmlFor="settings-role-select" className="field-label">
              Active X-Role header
            </label>
            <select
              id="settings-role-select"
              className="field-control"
              value={userRole}
              onChange={(e) => setUserRole(e.target.value as ClientUserRole)}
            >
              <option value="pharmacist">
                pharmacist (can approve/reject transfers)
              </option>
              <option value="viewer">viewer (read-only)</option>
            </select>
          </div>

          <div className="field-group">
            <span className="field-label">Active UI Theme</span>
            <p className="panel-description">{theme} theme active</p>
          </div>

          <div className="field-group">
            <span className="field-label">Loaded Backend Scenarios</span>
            <p className="panel-description">
              {data?.available_scenarios.join(', ') ?? 'challenge, extended'}
            </p>
          </div>
        </div>

        <p className="matrix-med-sub" style={{ marginTop: '0.75rem' }}>
          Security note: Any <code>VITE_*</code> variable in the frontend environment is
          bundled into client JavaScript and visible in the browser. Use only a
          low-privilege demo key for <code>VITE_API_KEY</code>; keep the Gemini API key
          strictly on the FastAPI backend.
        </p>
      </section>
    </div>
  );
}
