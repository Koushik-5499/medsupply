import { iconBaseProps, type IconProps } from './NavAndUiIcons';

export function CriticalRiskIcon(props: Readonly<IconProps>) {
  return (
    <svg {...iconBaseProps({ width: 14, height: 14, ...props })}>
      <polygon points="7.86 2 16.14 2 22 7.86 22 16.14 16.14 22 7.86 22 2 16.14 2 7.86 7.86 2" />
      <line x1="12" y1="8" x2="12" y2="12" />
      <line x1="12" y1="16" x2="12.01" y2="16" />
    </svg>
  );
}

export function HighRiskIcon(props: Readonly<IconProps>) {
  return (
    <svg {...iconBaseProps({ width: 14, height: 14, ...props })}>
      <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" />
      <line x1="12" y1="9" x2="12" y2="13" />
      <line x1="12" y1="17" x2="12.01" y2="17" />
    </svg>
  );
}

export function MediumRiskIcon(props: Readonly<IconProps>) {
  return (
    <svg {...iconBaseProps({ width: 14, height: 14, ...props })}>
      <circle cx="12" cy="12" r="10" />
      <polyline points="12 6 12 12 16 14" />
    </svg>
  );
}

export function LowRiskIcon(props: Readonly<IconProps>) {
  return (
    <svg {...iconBaseProps({ width: 14, height: 14, ...props })}>
      <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
      <polyline points="22 4 12 14.01 9 11.01" />
    </svg>
  );
}

export function SortAscIcon(props: Readonly<IconProps>) {
  return (
    <svg {...iconBaseProps({ width: 14, height: 14, ...props })}>
      <path d="m18 15-6-6-6 6" />
    </svg>
  );
}

export function SortDescIcon(props: Readonly<IconProps>) {
  return (
    <svg {...iconBaseProps({ width: 14, height: 14, ...props })}>
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

export function SortNeutralIcon(props: Readonly<IconProps>) {
  return (
    <svg {...iconBaseProps({ width: 14, height: 14, ...props })}>
      <path d="m7 15 5 5 5-5" />
      <path d="m7 9 5-5 5 5" />
    </svg>
  );
}

export function InboxIcon(props: Readonly<IconProps>) {
  return (
    <svg {...iconBaseProps({ width: 22, height: 22, ...props })}>
      <polyline points="22 12 16 12 14 15 10 15 8 12 2 12" />
      <path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" />
    </svg>
  );
}

export function AlertCircleIcon(props: Readonly<IconProps>) {
  return (
    <svg {...iconBaseProps({ width: 22, height: 22, ...props })}>
      <circle cx="12" cy="12" r="10" />
      <line x1="12" y1="8" x2="12" y2="12" />
      <line x1="12" y1="16" x2="12.01" y2="16" />
    </svg>
  );
}

export function RefreshIcon(props: Readonly<IconProps>) {
  return (
    <svg {...iconBaseProps({ width: 16, height: 16, ...props })}>
      <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
      <path d="M3 3v5h5" />
      <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" />
      <path d="M16 16h5v5" />
    </svg>
  );
}

export function UploadIcon(props: Readonly<IconProps>) {
  return (
    <svg {...iconBaseProps({ width: 16, height: 16, ...props })}>
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="17 8 12 3 7 8" />
      <line x1="12" y1="3" x2="12" y2="15" />
    </svg>
  );
}

export function ArrowRightIcon(props: Readonly<IconProps>) {
  return (
    <svg {...iconBaseProps({ width: 15, height: 15, ...props })}>
      <line x1="5" y1="12" x2="19" y2="12" />
      <polyline points="12 5 19 12 12 19" />
    </svg>
  );
}

export function SnowflakeIcon(props: Readonly<IconProps>) {
  return (
    <svg {...iconBaseProps({ width: 14, height: 14, ...props })}>
      <line x1="2" y1="12" x2="22" y2="12" />
      <line x1="12" y1="2" x2="12" y2="22" />
      <path d="m20 16-4-4 4-4" />
      <path d="m4 8 4 4-4 4" />
      <path d="m16 4-4 4-4-4" />
      <path d="m8 20 4-4 4 4" />
    </svg>
  );
}

