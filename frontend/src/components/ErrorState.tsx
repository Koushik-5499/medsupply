import { AlertCircleIcon, RefreshIcon } from './Icons';

export interface ErrorStateProps {
  title?: string;
  message: string;
  onRetry?: () => void;
  retryLabel?: string;
}

export function ErrorState({
  title = 'Unable to load data',
  message,
  onRetry,
  retryLabel = 'Try again',
}: ErrorStateProps) {
  return (
    <div className="state-panel state-panel--error" role="alert">
      <div className="state-panel-icon">
        <AlertCircleIcon />
      </div>
      <h3 className="state-panel-title">{title}</h3>
      <p className="state-panel-description">{message}</p>
      {onRetry ? (
        <div className="state-panel-actions">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={onRetry}
          >
            <RefreshIcon />
            <span>{retryLabel}</span>
          </button>
        </div>
      ) : null}
    </div>
  );
}
