import type { InsightsOptionsBundle } from '../../hooks/useAiExplanation';
import type { ExplainResponse } from '../../types';
import { AiInsightsIcon, AlertCircleIcon } from '../Icons';
import { EmptyState, ErrorState, Skeleton } from '../index';
import type { NamedOption } from '../../utils/supplyFormatting';
import { ExplanationResult } from './ExplanationResult';

export function InsightsDisclaimerBanner() {
  return (
    <div className="disclaimer-banner" role="note">
      <span style={{ flexShrink: 0 }}>
        <AlertCircleIcon />
      </span>
      <p style={{ margin: 0 }}>
        <strong>Authorised Decision Disclaimer:</strong> Explanations are advisory
        outputs generated from simulated supply-chain data via the backend AI or
        deterministic rules engine. The final clinical, transfer, and procurement decision
        always belongs to authorised personnel.
      </p>
    </div>
  );
}

interface InsightsControlsBarProps {
  isLoading: boolean;
  data: InsightsOptionsBundle | null;
  facilityId: string;
  medicineId: string;
  medicineOptions: NamedOption[];
  question: string;
  isExplaining: boolean;
  onFacilityChange: (id: string) => void;
  onMedicineChange: (id: string) => void;
  onQuestionChange: (q: string) => void;
  onExplain: () => void;
}

export function InsightsControlsBar({
  isLoading,
  data,
  facilityId,
  medicineId,
  medicineOptions,
  question,
  isExplaining,
  onFacilityChange,
  onMedicineChange,
  onQuestionChange,
  onExplain,
}: Readonly<InsightsControlsBarProps>) {
  if (isLoading || !data) {
    return (
      <section className="inventory-toolbar" aria-label="Explanation controls">
        <Skeleton lines={2} height="2.25rem" label="Loading selectors" />
      </section>
    );
  }
  return (
    <section className="inventory-toolbar" aria-label="Explanation controls">
      <div className="inventory-filters">
        <div className="field-group">
          <label htmlFor="insights-facility-select" className="field-label">
            Facility
          </label>
          <select
            id="insights-facility-select"
            className="field-control"
            value={facilityId}
            onChange={(e) => onFacilityChange(e.target.value)}
          >
            {data.facilities.facilities.map((fac) => (
              <option key={fac.facility_id} value={fac.facility_id}>
                {fac.name}
              </option>
            ))}
          </select>
        </div>

        <div className="field-group">
          <label htmlFor="insights-medicine-select" className="field-label">
            Medicine
          </label>
          <select
            id="insights-medicine-select"
            className="field-control"
            value={medicineId}
            onChange={(e) => onMedicineChange(e.target.value)}
          >
            {medicineOptions.map((med) => (
              <option key={med.id} value={med.id}>
                {med.name}
              </option>
            ))}
          </select>
        </div>

        <div className="field-group inventory-search">
          <label htmlFor="insights-question-input" className="field-label">
            Optional question
          </label>
          <input
            id="insights-question-input"
            type="text"
            className="field-control"
            placeholder="e.g., Why is stockout occurring and how can we prevent it?"
            value={question}
            onChange={(e) => onQuestionChange(e.target.value)}
          />
        </div>

        <button
          type="button"
          className="btn btn-primary"
          disabled={isExplaining || !facilityId || !medicineId}
          onClick={onExplain}
        >
          <AiInsightsIcon />
          <span>{isExplaining ? 'Explaining...' : 'Explain'}</span>
        </button>
      </div>
    </section>
  );
}

export function InsightsOutputSection({
  explainError,
  isExplaining,
  explanation,
  onRetry,
}: Readonly<{
  explainError: string | null;
  isExplaining: boolean;
  explanation: ExplainResponse | null;
  onRetry: () => void;
}>) {
  if (explainError) {
    return (
      <ErrorState
        title="Could not generate explanation"
        message={explainError}
        onRetry={onRetry}
      />
    );
  }
  if (isExplaining) {
    return (
      <div className="panel-card">
        <Skeleton lines={5} height="2rem" label="Generating explanation" />
      </div>
    );
  }
  if (explanation) {
    return <ExplanationResult explanation={explanation} />;
  }
  return (
    <EmptyState
      title="Ready to explain supply decisions"
      description="Select a facility and medicine above, then press Explain to inspect root causes, affected facilities, ranked factors, and next actions."
      icon={<AiInsightsIcon />}
    />
  );
}

