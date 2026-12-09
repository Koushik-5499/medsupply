import { useMemo, useState } from 'react';
import { apiClient, useApiQuery } from '../api';
import { useAppState } from '../context/AppStateContext';
import type {
  ExplainResponse,
  FacilitiesResponse,
  InventoryResponse,
  ScenarioId,
} from '../types';
import {
  collectNamedOptions,
  type NamedOption,
} from '../utils/supplyFormatting';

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

function resolveMedicineOptions(
  data: InsightsOptionsBundle | null,
  facilityId: string
): NamedOption[] {
  if (!data) return [];
  const scoped = data.inventory.items.filter(
    (item) => !facilityId || item.facility_id === facilityId
  );
  return collectNamedOptions(
    scoped.length > 0 ? scoped : data.inventory.items,
    (item) => item.medicine_id,
    (item) => item.medicine_name
  );
}

interface InsightsSelection {
  scenario: string;
  facilityId: string;
  medicineId: string;
}

function pickFacilityId(
  data: InsightsOptionsBundle | null,
  scenario: string,
  selection: InsightsSelection | null
): string {
  if (selection?.scenario === scenario) {
    return selection.facilityId;
  }
  const first = data?.facilities.facilities.at(0);
  return first ? first.facility_id : '';
}

function pickMedicineId(
  data: InsightsOptionsBundle | null,
  medicineOptions: NamedOption[],
  scenario: string,
  selection: InsightsSelection | null
): string {
  if (
    selection?.scenario === scenario &&
    medicineOptions.some((m) => m.id === selection.medicineId)
  ) {
    return selection.medicineId;
  }
  const firstOpt = medicineOptions.at(0);
  if (firstOpt) return firstOpt.id;
  const firstItem = data?.inventory.items.at(0);
  return firstItem ? firstItem.medicine_id : '';
}

function resolveSelectedIds(
  data: InsightsOptionsBundle | null,
  scenario: string,
  selection: InsightsSelection | null
) {
  const facilityId = pickFacilityId(data, scenario, selection);
  const medicineOptions = resolveMedicineOptions(data, facilityId);
  const medicineId = pickMedicineId(data, medicineOptions, scenario, selection);
  return { facilityId, medicineOptions, medicineId };
}

function useExplainRunner(
  scenario: ScenarioId,
  facilityId: string,
  medicineId: string,
  question: string
) {
  const [explainState, setExplainState] = useState<{
    scenario: string;
    response: ExplainResponse | null;
    error: string | null;
  }>({ scenario, response: null, error: null });
  const [isExplaining, setIsExplaining] = useState(false);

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

  const isSameScenario = explainState.scenario === scenario;
  return {
    isExplaining,
    explanation: isSameScenario ? explainState.response : null,
    explainError: isSameScenario ? explainState.error : null,
    handleExplain,
  };
}

function fetchOptionsBundle(scenario: ScenarioId, signal: AbortSignal) {
  return Promise.all([
    apiClient.getFacilities(scenario, { signal }),
    apiClient.getInventory({ scenario }, { signal }),
  ]).then(([facilities, inventory]) => ({ facilities, inventory }));
}

function findFacilityMatchMedicine(
  data: InsightsOptionsBundle | null,
  nextFacId: string,
  fallbackMedId: string
): string {
  if (!data) return fallbackMedId;
  const match =
    data.inventory.items.find(
      (i) => i.facility_id === nextFacId && i.medicine_id === fallbackMedId
    ) ?? data.inventory.items.find((i) => i.facility_id === nextFacId);
  return match ? match.medicine_id : fallbackMedId;
}

export function useAiExplanation() {
  const { scenario } = useAppState();
  const [selection, setSelection] = useState<InsightsSelection | null>(null);
  const [question, setQuestion] = useState('');

  const query = useApiQuery<InsightsOptionsBundle>(
    (signal) => fetchOptionsBundle(scenario, signal),
    [scenario]
  );

  const { facilityId, medicineOptions, medicineId } = useMemo(
    () => resolveSelectedIds(query.data, scenario, selection),
    [query.data, scenario, selection]
  );
  const runner = useExplainRunner(scenario, facilityId, medicineId, question);
  const liveAnnouncement = useMemo(
    () =>
      buildLiveAnnouncement(
        runner.isExplaining,
        runner.explainError,
        runner.explanation
      ),
    [runner.isExplaining, runner.explainError, runner.explanation]
  );

  return {
    ...query,
    facilityId,
    medicineId,
    medicineOptions,
    question,
    setQuestion,
    isExplaining: runner.isExplaining,
    explanation: runner.explanation,
    explainError: runner.explainError,
    liveAnnouncement,
    handleFacilityChange: (nextFacId: string) => {
      setSelection({
        scenario,
        facilityId: nextFacId,
        medicineId: findFacilityMatchMedicine(query.data, nextFacId, medicineId),
      });
    },
    handleMedicineChange: (nextMedId: string) => {
      setSelection({ scenario, facilityId, medicineId: nextMedId });
    },
    handleExplain: runner.handleExplain,
  };
}

