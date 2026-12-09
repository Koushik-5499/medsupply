import { useMemo, useState } from 'react';
import { apiClient, useApiQuery } from '../api';
import { useAppState } from '../context/AppStateContext';
import type { ExplainResponse, FacilitiesResponse, InventoryResponse } from '../types';
import { collectNamedOptions } from '../utils/supplyFormatting';

export interface InsightsOptionsBundle {
  facilities: FacilitiesResponse;
  inventory: InventoryResponse;
}

function buildLiveAnnouncement(
  isExplaining: boolean,
  explainError: string | null,
  explanation: ExplainResponse | null
): string {
  if (isExplaining) return 'Generating decision explanation.';
  if (explainError) return `Explanation failed: ${explainError}`;
  if (!explanation) return '';
  const engineLabel = explanation.source === 'ai' ? 'AI' : 'Rules';
  const pct = Math.round(explanation.confidence * 100);
  return `Explanation ready from ${engineLabel} engine with ${pct}% confidence: ${explanation.summary}`;
}

export function useAiExplanation() {
  const { scenario } = useAppState();
  const [selection, setSelection] = useState<{
    scenario: string;
    facilityId: string;
    medicineId: string;
  } | null>(null);
  const [question, setQuestion] = useState('');
  const [explainState, setExplainState] = useState<{
    scenario: string;
    response: ExplainResponse | null;
    error: string | null;
  }>({ scenario, response: null, error: null });
  const [isExplaining, setIsExplaining] = useState(false);

  const query = useApiQuery<InsightsOptionsBundle>(async (signal) => {
    const [facilities, inventory] = await Promise.all([
      apiClient.getFacilities(scenario, { signal }),
      apiClient.getInventory({ scenario }, { signal }),
    ]);
    return { facilities, inventory };
  }, [scenario]);

  const { data } = query;
  const defaultFacilityId = data?.facilities.facilities[0]?.facility_id ?? '';
  const facilityId =
    selection?.scenario === scenario ? selection.facilityId : defaultFacilityId;

  const medicineOptions = useMemo(() => {
    if (!data) return [];
    const scoped = data.inventory.items.filter(
      (item) => !facilityId || item.facility_id === facilityId
    );
    return collectNamedOptions(
      scoped.length > 0 ? scoped : data.inventory.items,
      (item) => item.medicine_id,
      (item) => item.medicine_name
    );
  }, [data, facilityId]);

  const defaultMedicineId =
    medicineOptions[0]?.id ?? data?.inventory.items[0]?.medicine_id ?? '';
  const medicineId =
    selection?.scenario === scenario &&
    medicineOptions.some((m) => m.id === selection.medicineId)
      ? selection.medicineId
      : defaultMedicineId;

  const explanation =
    explainState.scenario === scenario ? explainState.response : null;
  const explainError = explainState.scenario === scenario ? explainState.error : null;

  const handleFacilityChange = (nextFacId: string) => {
    if (!data) return;
    const hasCurrentMed = data.inventory.items.some(
      (i) => i.facility_id === nextFacId && i.medicine_id === medicineId
    );
    const nextMedId = hasCurrentMed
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

  const liveAnnouncement = useMemo(
    () => buildLiveAnnouncement(isExplaining, explainError, explanation),
    [isExplaining, explainError, explanation]
  );

  return {
    ...query,
    facilityId,
    medicineId,
    medicineOptions,
    question,
    setQuestion,
    isExplaining,
    explanation,
    explainError,
    liveAnnouncement,
    handleFacilityChange,
    handleMedicineChange,
    handleExplain,
  };
}

