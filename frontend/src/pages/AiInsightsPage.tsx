import { useMemo, useState } from 'react';
import { apiClient, useApiQuery } from '../api';
import { EmptyState, ErrorState, Skeleton } from '../components';
import { AiInsightsIcon, AlertCircleIcon } from '../components/Icons';
import { ExplanationResult } from '../components/insights/ExplanationResult';
import { useAppState } from '../context/AppStateContext';
import type { ExplainResponse, FacilitiesResponse, InventoryResponse } from '../types';

interface InsightsOptionsBundle {
  facilities: FacilitiesResponse;
  inventory: InventoryResponse;
}

export function AiInsightsPage() {
  const { scenario } = useAppState();
  const [selection, setSelection] = useState<{
    scenario: string;
    facilityId: string;
    medicineId: string;
  } | null>(null);
  const [question, setQuestion] = useState<string>('');

  const [explainState, setExplainState] = useState<{
    scenario: string;
    response: ExplainResponse | null;
    error: string | null;
  }>({ scenario, response: null, error: null });
  const [isExplaining, setIsExplaining] = useState(false);

  const { data, isLoading, error, retry } = useApiQuery<InsightsOptionsBundle>(
    async (signal) => {
      const [facilities, inventory] = await Promise.all([
        apiClient.getFacilities(scenario, { signal }),
        apiClient.getInventory({ scenario }, { signal }),
      ]);
      return { facilities, inventory };
    },
    [scenario]
  );

  const defaultFacilityId = data?.facilities.facilities[0]?.facility_id ?? '';
  const facilityId =
    selection?.scenario === scenario ? selection.facilityId : defaultFacilityId;

  const medicineOptions = useMemo(() => {
    if (!data) return [];
    const scoped = data.inventory.items.filter(
      (item) => !facilityId || item.facility_id === facilityId
    );
    const seen = new Map<string, string>();
    for (const item of scoped.length > 0 ? scoped : data.inventory.items) {
      if (!seen.has(item.medicine_id)) {
        seen.set(item.medicine_id, item.medicine_name);
      }
    }
    return Array.from(seen.entries())
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.id.localeCompare(b.id));
  }, [data, facilityId]);

  const defaultMedicineId =
    medicineOptions[0]?.id ?? data?.inventory.items[0]?.medicine_id ?? '';
  const medicineId =
    selection?.scenario === scenario &&
    medicineOptions.some((m) => m.id === selection.medicineId)
      ? selection.medicineId
      : defaultMedicineId;

  const explanation = explainState.scenario === scenario ? explainState.response : null;
  const explainError = explainState.scenario === scenario ? explainState.error : null;

  const handleFacilityChange = (nextFacId: string) => {
    if (!data) return;
    const existsAtFac = data.inventory.items.some(
      (i) => i.facility_id === nextFacId && i.medicine_id === medicineId
    );
    const nextMedId = existsAtFac
      ? medicineId
      : (data.inventory.items.find((i) => i.facility_id === nextFacId)?.medicine_id ??
        medicineId);
    setSelection({ scenario, facilityId: nextFacId, medicineId: nextMedId });
  };

  const handleMedicineChange = (nextMedId: string) => {
    setSelection({ scenario, facilityId, medicineId: nextMedId });
  };

  const handleExplain = async () => {
    setIsExplaining(true);
    setExplainState({ scenario, response: null, error: null });

    try {
      const response = await apiClient.explain({
        scenario,
        context_type: 'forecast',
        facility_id: facilityId || undefined,
        medicine_id: medicineId || undefined,
        question: question.trim() || undefined,
      });
      setExplainState({ scenario, response, error: null });
    } catch (err) {
      setExplainState({
        scenario,
        response: null,
        error: err instanceof Error ? err.message : 'Failed to generate explanation.',
      });
    } finally {
      setIsExplaining(false);
    }
  };

  const liveAnnouncement = useMemo(() => {
    if (isExplaining) return 'Generating decision explanation.';
    if (explainError) return `Explanation failed: ${explainError}`;
    if (explanation) {
      return `Explanation ready from ${explanation.source === 'ai' ? 'AI' : 'Rules'} engine with ${Math.round(explanation.confidence * 100)}% confidence: ${explanation.summary}`;
    }
    return '';
  }, [isExplaining, explainError, explanation]);

  if (error) {
    return (
      <div className="page-stack">
        <h1 className="page-title">AI Decision Intelligence</h1>
        <ErrorState
          title="Unable to load facility and medicine options"
          message={error.message}
          onRetry={retry}
        />
      </div>
    );
  }

  return (
    <div className="page-stack">
      <div className="sr-only" aria-live="polite">
        {liveAnnouncement}
      </div>

      <div className="page-header">
        <div>
          <h1 className="page-title">AI Decision Intelligence</h1>
          <p className="page-subtitle">
            Inspect root causes, affected facilities, ranked risk factors, and
            recommended interventions for any facility-medicine pair.
          </p>
        </div>
      </div>

      <div className="disclaimer-banner" role="note">
        <span style={{ flexShrink: 0 }}>
          <AlertCircleIcon />
        </span>
        <p style={{ margin: 0 }}>
          <strong>Authorised Decision Disclaimer:</strong> Explanations are advisory
          outputs generated from simulated supply-chain data via the backend AI or
          deterministic rules engine. The final clinical, transfer, and procurement
          decision always belongs to authorised personnel.
        </p>
      </div>

      <section className="inventory-toolbar" aria-label="Explanation controls">
        {isLoading || !data ? (
          <Skeleton lines={2} height="2.25rem" label="Loading selectors" />
        ) : (
          <div className="inventory-filters">
            <div className="field-group">
              <label htmlFor="insights-facility-select" className="field-label">
                Facility
              </label>
              <select
                id="insights-facility-select"
                className="field-control"
                value={facilityId}
                onChange={(e) => handleFacilityChange(e.target.value)}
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
                onChange={(e) => handleMedicineChange(e.target.value)}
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
                onChange={(e) => setQuestion(e.target.value)}
              />
            </div>

            <button
              type="button"
              className="btn btn-primary"
              disabled={isExplaining || !facilityId || !medicineId}
              onClick={handleExplain}
            >
              <AiInsightsIcon />
              <span>{isExplaining ? 'Explaining...' : 'Explain'}</span>
            </button>
          </div>
        )}
      </section>

      {explainError ? (
        <ErrorState
          title="Could not generate explanation"
          message={explainError}
          onRetry={handleExplain}
        />
      ) : isExplaining ? (
        <div className="panel-card">
          <Skeleton lines={5} height="2rem" label="Generating explanation" />
        </div>
      ) : explanation ? (
        <ExplanationResult explanation={explanation} />
      ) : (
        <EmptyState
          title="Ready to explain supply decisions"
          description="Select a facility and medicine above, then press Explain to inspect root causes, affected facilities, ranked factors, and next actions."
          icon={<AiInsightsIcon />}
        />
      )}
    </div>
  );
}
