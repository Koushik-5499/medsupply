import type { ReactNode } from 'react';
import type { RiskLevel } from '../types';
import {
  CriticalRiskIcon,
  HighRiskIcon,
  LowRiskIcon,
  MediumRiskIcon,
} from './Icons';

const RISK_META: Record<
  RiskLevel,
  { label: string; icon: ReactNode }
> = {
  critical: {
    label: 'Critical',
    icon: <CriticalRiskIcon />,
  },
  high: {
    label: 'High',
    icon: <HighRiskIcon />,
  },
  medium: {
    label: 'Medium',
    icon: <MediumRiskIcon />,
  },
  low: {
    label: 'Low',
    icon: <LowRiskIcon />,
  },
};

export interface RiskBadgeProps {
  level: RiskLevel;
  label?: string;
}

export function RiskBadge({ level, label }: RiskBadgeProps) {
  const meta = RISK_META[level];
  return (
    <span className={`risk-badge risk-badge--${level}`}>
      {meta.icon}
      <span>{label ?? meta.label}</span>
    </span>
  );
}
