import { PageErrorView, PageFrame } from '../components';
import {
  InsightsControlsBar,
  InsightsDisclaimerBanner,
  InsightsOutputSection,
} from '../components/insights/InsightsControlsBar';
import { useAiExplanation } from '../hooks/useAiExplanation';

export function AiInsightsPage() {
  const {
    data,
    isLoading,
    error,
    retry,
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
  } = useAiExplanation();

  if (error) {
    return (
      <PageErrorView
        pageTitle="AI Decision Intelligence"
        errorTitle="Unable to load facility and medicine options"
        message={error.message}
        onRetry={retry}
      />
    );
  }

  return (
    <PageFrame
      title="AI Decision Intelligence"
      subtitle="Inspect root causes, affected facilities, ranked risk factors, and recommended interventions for any facility-medicine pair."
      liveText={liveAnnouncement}
    >
      <InsightsDisclaimerBanner />

      <InsightsControlsBar
        isLoading={isLoading}
        data={data}
        facilityId={facilityId}
        medicineId={medicineId}
        medicineOptions={medicineOptions}
        question={question}
        isExplaining={isExplaining}
        onFacilityChange={handleFacilityChange}
        onMedicineChange={handleMedicineChange}
        onQuestionChange={setQuestion}
        onExplain={() => {
          void handleExplain();
        }}
      />

      <InsightsOutputSection
        explainError={explainError}
        isExplaining={isExplaining}
        explanation={explanation}
        onRetry={() => {
          void handleExplain();
        }}
      />
    </PageFrame>
  );
}
