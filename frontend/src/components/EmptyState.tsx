import type { ReactNode } from 'react';
import { InboxIcon } from './Icons';

export interface EmptyStateProps {
  title: string;
  description: string;
  icon?: ReactNode;
  action?: ReactNode;
}

export function EmptyState({
  title,
  description,
  icon,
  action,
}: Readonly<EmptyStateProps>) {
  return (
    <div className="state-panel" role="status">
      <div className="state-panel-icon">{icon ?? <InboxIcon />}</div>
      <h3 className="state-panel-title">{title}</h3>
      <p className="state-panel-description">{description}</p>
      {action ? <div className="state-panel-actions">{action}</div> : null}
    </div>
  );
}
