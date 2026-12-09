import { PageErrorView, PageFrame } from '../components';
import {
  InsightsControlsBar,
  InsightsDisclaimerBanner,
  InsightsOutputSection,
} from '../components/insights/InsightsControlsBar';
import { useAiExplanation } from '../hooks/useAiExplanation';

export function AiInsightsPage() {
  const ai = useAiExplanation();

  if (ai.error) {
    return (
      <PageErrorView
        pageTitle="AI Decision Intelligence"
        errorTitle="Unable to load facility and medicine options"
        message={ai.error.message}
        onRetry={ai.retry}
      />
    );
  }

  return (
    <PageFrame
      title="AI Decision Intelligence"
      subtitle="Inspect root causes, affected facilities, ranked risk factors, and recommended interventions for any facility-medicine pair."
      liveText={ai.liveAnnouncement}
    >
      <InsightsDisclaimerBanner />

      <InsightsControlsBar
        isLoading={ai.isLoading}
        data={ai.data}
        facilityId={ai.facilityId}
        medicineId={ai.medicineId}
        medicineOptions={ai.medicineOptions}
        question={ai.question}
        isExplaining={ai.isExplaining}
        onFacilityChange={ai.handleFacilityChange}
        onMedicineChange={ai.handleMedicineChange}
        onQuestionChange={ai.setQuestion}
        onExplain={() => {
          void ai.handleExplain();
        }}
      />

      <InsightsOutputSection
        explainError={ai.explainError}
        isExplaining={ai.isExplaining}
        explanation={ai.explanation}
        onRetry={() => {
          void ai.handleExplain();
        }}
      />
    </PageFrame>
  );
}
