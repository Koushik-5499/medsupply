import type { InsightsOptionsBundle } from '../../hooks/useAiExplanation';
import type { ExplainResponse } from '../../types';
import { AiInsightsIcon, AlertCircleIcon } from '../Icons';
import { SelectField } from '../SelectField';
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

function InsightsQuestionAndSubmit({
  question,
  canSubmit,
  isExplaining,
  onQuestionChange,
  onExplain,
}: Readonly<{
  question: string;
  canSubmit: boolean;
  isExplaining: boolean;
  onQuestionChange: (q: string) => void;
  onExplain: () => void;
}>) {
  return (
    <>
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
          onChange={(e) => {
            onQuestionChange(e.target.value);
          }}
        />
      </div>
      <button
        type="button"
        className="btn btn-primary"
        disabled={isExplaining || !canSubmit}
        onClick={onExplain}
      >
        <AiInsightsIcon />
        <span>{isExplaining ? 'Explaining...' : 'Explain'}</span>
      </button>
    </>
  );
}

export function InsightsControlsBar(props: Readonly<InsightsControlsBarProps>) {
  const { isLoading, data, facilityId, medicineId, medicineOptions } = props;
  if (isLoading || !data) {
    return (
      <section className="inventory-toolbar" aria-label="Explanation controls">
        <Skeleton lines={2} height="2.25rem" label="Loading selectors" />
      </section>
    );
  }
  const facilityOptions = data.facilities.facilities.map((fac) => ({
    id: fac.facility_id,
    name: fac.name,
  }));
  return (
    <section className="inventory-toolbar" aria-label="Explanation controls">
      <div className="inventory-filters">
        <SelectField
          id="insights-facility-select"
          label="Facility"
          value={facilityId}
          options={facilityOptions}
          onChange={props.onFacilityChange}
        />
        <SelectField
          id="insights-medicine-select"
          label="Medicine"
          value={medicineId}
          options={medicineOptions}
          onChange={props.onMedicineChange}
        />
        <InsightsQuestionAndSubmit
          question={props.question}
          canSubmit={Boolean(facilityId && medicineId)}
          isExplaining={props.isExplaining}
          onQuestionChange={props.onQuestionChange}
          onExplain={props.onExplain}
        />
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

