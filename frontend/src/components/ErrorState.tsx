import { AlertCircleIcon, RefreshIcon } from './Icons';

export interface ErrorStateProps {
  title?: string;
  message: string;
  onRetry?: () => void;
  retryLabel?: string;
  headingLevel?: 'h2' | 'h3';
}

export function ErrorState({
  title = 'Unable to load data',
  message,
  onRetry,
  retryLabel = 'Try again',
  headingLevel = 'h2',
}: Readonly<ErrorStateProps>) {
  const Heading = headingLevel;
  return (
    <div className="state-panel state-panel--error" role="alert">
      <div className="state-panel-icon">
        <AlertCircleIcon />
      </div>
      <Heading className="state-panel-title">{title}</Heading>
      <p className="state-panel-description">{message}</p>
      {onRetry ? (
        <div className="state-panel-actions">
          <button type="button" className="btn btn-secondary" onClick={onRetry}>
            <RefreshIcon />
            <span>{retryLabel}</span>
          </button>
        </div>
      ) : null}
    </div>
  );
}
