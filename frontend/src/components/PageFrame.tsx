import type { ReactNode } from 'react';

interface PageFrameProps {
  title: string;
  subtitle: string;
  liveText?: string;
  actions?: ReactNode;
  children: ReactNode;
}

export function PageFrame({
  title,
  subtitle,
  liveText,
  actions,
  children,
}: Readonly<PageFrameProps>) {
  return (
    <div className="page-stack">
      {liveText !== undefined ? (
        <div className="sr-only" aria-live="polite">
          {liveText}
        </div>
      ) : null}

      <div className="page-header">
        <div>
          <h1 className="page-title">{title}</h1>
          <p className="page-subtitle">{subtitle}</p>
        </div>
        {actions}
      </div>

      {children}
    </div>
  );
}
