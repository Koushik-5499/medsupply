import type { ComponentType } from 'react';
import {
  AiInsightsIcon,
  DashboardIcon,
  InventoryIcon,
  PredictionsIcon,
  ProcurementIcon,
  RedistributionIcon,
  SettingsIcon,
} from '../components/Icons';

export interface NavItemConfig {
  path: string;
  label: string;
  description: string;
  icon: ComponentType;
}

export const NAV_ITEMS: NavItemConfig[] = [
  {
    path: '/',
    label: 'Dashboard',
    description: 'Network overview, active shortage alerts, and key supply metrics.',
    icon: DashboardIcon,
  },
  {
    path: '/inventory',
    label: 'Inventory',
    description: 'Facility-level medicine stock and FEFO batch expiry breakdown.',
    icon: InventoryIcon,
  },
  {
    path: '/predictions',
    label: 'Predictions',
    description: 'Demand velocity forecasts, stockout dates, and expiry risk modeling.',
    icon: PredictionsIcon,
  },
  {
    path: '/redistribution',
    label: 'Redistribution',
    description:
      'Smart inter-facility transfer proposals with cold-chain and transit checks.',
    icon: RedistributionIcon,
  },
  {
    path: '/procurement',
    label: 'Procurement',
    description:
      'Lead-time aware supplier reorder points and purchase recommendations.',
    icon: ProcurementIcon,
  },
  {
    path: '/ai-insights',
    label: 'AI Insights',
    description:
      'Decision intelligence explanations backed by backend Gemini AI and rules.',
    icon: AiInsightsIcon,
  },
  {
    path: '/settings',
    label: 'Settings',
    description: 'Simulated CSV upload, scenario configuration, and API diagnostics.',
    icon: SettingsIcon,
  },
];
