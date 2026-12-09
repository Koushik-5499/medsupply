import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import type { ExplainFactor, ExplainResponse, RecommendedAction } from '../../types';
import { AiInsightsIcon, ArrowRightIcon } from '../Icons';
import { RiskBadge } from '../RiskBadge';

export interface ExplanationResultProps {
  explanation: ExplainResponse;
}

function actionLink(action: RecommendedAction): { to: string; label: string } {
  if (action.action_type === 'redistribution') {
    return { to: '/redistribution', label: 'Open Redistribution' };
  }
  if (action.action_type === 'procurement') {
    return { to: '/procurement', label: 'Open Procurement' };
  }
  if (action.action_type === 'expiry_mitigation') {
    return { to: '/predictions', label: 'Open Expiry & Predictions' };
  }
  return { to: '/predictions', label: 'Open Predictions' };
}

function factorBadgeMeta(impact: ExplainFactor['impact']): {
  level: 'critical' | 'low' | 'medium';
  label: string;
} {
  if (impact === 'negative') return { level: 'critical', label: 'Risk driver' };
  if (impact === 'positive') return { level: 'low', label: 'Mitigating' };
  return { level: 'medium', label: 'Neutral' };
}

function actionBadgeLevel(
  priority: RecommendedAction['priority']
): 'critical' | 'high' | 'medium' {
  if (priority === 'immediate') return 'critical';
  if (priority === 'high') return 'high';
  return 'medium';
}

function FactorsListSection({ factors }: Readonly<{ factors: ExplainFactor[] }>) {
  return (
    <section className="panel-card" aria-labelledby="factors-heading">
      <h3 id="factors-heading" className="panel-title">
        Ranked Contributing Factors
      </h3>
      <ol className="factors-ranked-list">
        {factors.map((factor, idx) => {
          const badge = factorBadgeMeta(factor.impact);
          return (
            <li key={`${factor.label}-${idx}`} className="factor-row">
              <div>
                <div className="factor-label">{factor.label}</div>
                <div className="factor-value">{factor.value}</div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <RiskBadge level={badge.level} label={badge.label} />
                <span className="mono-code">{Math.round(factor.weight * 100)}%</span>
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function RecommendedActionsSection({
  actions,
}: Readonly<{ actions: RecommendedAction[] }>) {
  return (
    <section className="panel-card" aria-labelledby="actions-heading">
      <h3 id="actions-heading" className="panel-title">
        Recommended Actions
      </h3>
      <div className="recommendations-grid">
        {actions.map((action, idx) => {
          const target = actionLink(action);
          return (
            <article key={`${action.title}-${idx}`} className="recommendation-card">
              <div>
                <div className="recommendation-card-top">
                  <span className="recommendation-category">
                    {action.action_type.replaceAll('_', ' ')}
                  </span>
                  <RiskBadge
                    level={actionBadgeLevel(action.priority)}
                    label={action.priority}
                  />
                </div>
                <h4 className="recommendation-title">{action.title}</h4>
                <p className="recommendation-reason">{action.detail}</p>
              </div>
              <Link to={target.to} className="recommendation-link">
                <span>{target.label}</span>
                <ArrowRightIcon />
              </Link>
            </article>
          );
        })}
      </div>
    </section>
  );
}

function ExplanationHeaderCard({
  explanation,
  confidencePct,
}: Readonly<{
  explanation: ExplainResponse;
  confidencePct: number;
}>) {
  return (
    <section className="panel-card">
      <div className="panel-header">
        <div>
          <h2 id="explain-result-heading" className="panel-title">
            Decision Explanation
          </h2>
          <p className="panel-description">{explanation.summary}</p>
        </div>

        <div className="panel-controls">
          <span className={`source-badge source-badge--${explanation.source}`}>
            <AiInsightsIcon />
            <span>{explanation.source === 'ai' ? 'AI' : 'Rules'}</span>
          </span>

          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <span className="field-label">Confidence: {confidencePct}%</span>
            <div
              className="confidence-meter"
              role="progressbar"
              aria-label="Explanation confidence"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={confidencePct}
            >
              <div
                className="confidence-meter-fill"
                style={{ width: `${confidencePct}%` }}
              />
            </div>
          </div>
        </div>
      </div>

      <div>
        <h3 className="field-label" style={{ marginBottom: '0.35rem' }}>
          Why the shortage or risk may occur
        </h3>
        <p className="recommendation-reason">{explanation.why_it_happens}</p>
      </div>
    </section>
  );
}

export function ExplanationResult({ explanation }: Readonly<ExplanationResultProps>) {
  const confidencePct = Math.round(explanation.confidence * 100);
  const rankedFactors = useMemo(
    () => [...explanation.factors].sort((a, b) => b.weight - a.weight),
    [explanation.factors]
  );

  return (
    <div className="page-stack" aria-labelledby="explain-result-heading">
      <ExplanationHeaderCard
        explanation={explanation}
        confidencePct={confidencePct}
      />

      <div className="insights-grid">
        <FactorsListSection factors={rankedFactors} />

        <section className="panel-card" aria-labelledby="affected-heading">
          <h3 id="affected-heading" className="panel-title">
            Affected Facilities
          </h3>
          <ul className="proposal-reasons" style={{ paddingLeft: '1.1rem' }}>
            {explanation.affected_facilities.map((fac) => (
              <li key={fac.facility_id}>
                <strong>{fac.facility_name}</strong> ({fac.role.replaceAll('_', ' ')}):{' '}
                {fac.impact}
              </li>
            ))}
          </ul>
        </section>
      </div>

      <RecommendedActionsSection actions={explanation.recommended_actions} />
    </div>
  );
}
