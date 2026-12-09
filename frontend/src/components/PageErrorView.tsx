import { ErrorState } from './ErrorState';

interface PageErrorViewProps {
  pageTitle: string;
  errorTitle: string;
  message: string;
  onRetry: () => void;
  liveText?: string;
}

export function PageErrorView({
  pageTitle,
  errorTitle,
  message,
  onRetry,
  liveText,
}: Readonly<PageErrorViewProps>) {
  return (
    <div className="page-stack">
      {liveText !== undefined ? (
        <div className="sr-only" aria-live="polite">
          {liveText}
        </div>
      ) : null}
      <h1 className="page-title">{pageTitle}</h1>
      <ErrorState title={errorTitle} message={message} onRetry={onRetry} />
    </div>
  );
}
