import type { ReactNode } from 'react';
import type { RiskLevel } from '../types';
import { Skeleton } from './Skeleton';

export interface StatCardProps {
  title: string;
  value: string | number;
  subtitle?: string;
  delta?: string;
  icon?: ReactNode;
  accent?: 'brand' | RiskLevel;
  loading?: boolean;
  headingLevel?: 'h2' | 'h3';
}

export function StatCard({
  title,
  value,
  subtitle,
  delta,
  icon,
  accent = 'brand',
  loading = false,
  headingLevel = 'h2',
}: Readonly<StatCardProps>) {
  const Heading = headingLevel;
  return (
    <article className={`stat-card stat-card--accent-${accent}`}>
      <div className="stat-card-header">
        <Heading className="stat-card-title">{title}</Heading>
        {icon ? <span className="stat-card-icon">{icon}</span> : null}
      </div>

      {loading ? (
        <Skeleton lines={2} height="1.25rem" label={`Loading ${title}`} />
      ) : (
        <>
          <div className="stat-card-value">{value}</div>
          {(subtitle || delta) && (
            <div className="stat-card-footer">
              <span>{subtitle}</span>
              {delta ? <span className="stat-card-delta">{delta}</span> : null}
            </div>
          )}
        </>
      )}
    </article>
  );
}
