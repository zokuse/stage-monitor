import React from 'react';
import type { DeviceKind } from '../../../shared/types';

interface DeviceIconProps {
  kind: DeviceKind;
  size?: number;
  color?: string;
}

export const DEVICE_ICON_LIST: Array<{ kind: DeviceKind; label: string }> = [
  { kind: 'console', label: 'Lighting Console' },
  { kind: 'consoleLaptop', label: 'Console PC' },
  { kind: 'node', label: 'DMX Node' },
  { kind: 'audioConsole', label: 'Sound Console' },
  { kind: 'stagebox', label: 'Stagebox' },
  { kind: 'amp', label: 'Amplifier' },
  { kind: 'media', label: 'Media Server' },
  { kind: 'led', label: 'LED Processor' },
  { kind: 'projector', label: 'Projector' },
  { kind: 'switch', label: 'Network Switch' },
  { kind: 'laptop', label: 'Laptop / PC' },
  { kind: 'midi', label: 'MIDI / MTC' },
  { kind: 'iface', label: 'Audio Interface' },
  { kind: 'device', label: 'Other Device' },
];

const ICON_PATHS: Record<DeviceKind, string> = {
  console: 'M3 8h18v10H3z M6 11v4 M9 11v4 M12 11v4 M15 10h4v3h-4z',
  consoleLaptop: 'M5 5h14v10H5z M2 19h20 M8 8v4 M11 8v4 M14 8h3v2h-3z',
  node: 'M4 6h16v12H4z M7 10h10 M7.5 14a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0 -3 0 M13.5 14a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0 -3 0',
  audioConsole: 'M2 9h20v9H2z M5 12v3 M8 12v3 M11 12v3 M14 12v3 M17 12h2 M17 15h2',
  stagebox: 'M4 6h16v12H4z M7 10h2 M11 10h2 M15 10h2 M7 14h2 M11 14h2 M15 14h2',
  amp: 'M3 7h18v10H3z M3 12h18 M6 9.5h4 M6 14.5h4 M15 9.5h3 M15 14.5h3',
  media: 'M5 5h14v10H5z M2 19h20 M10.5 7.5l4 2.5-4 2.5z',
  led: 'M3 5h18v11H3z M3 9h18 M3 12.5h18 M9 5v11 M15 5v11 M9 20h6 M12 16v4',
  projector: 'M3 8h18v8H3z M14 12a2 2 0 1 0 4 0a2 2 0 1 0 -4 0 M6 11h5',
  switch: 'M2 9h20v6H2z M5 12h1.5 M8.5 12h1.5 M12 12h1.5 M15.5 12h1.5 M19 11v2',
  laptop: 'M5 5h14v10H5z M2 19h20 M9 10h6',
  midi: 'M3 6h18v12H3z M7 10h1 M10 10h1 M13 10h1 M16 10h1 M8.5 14h7',
  iface: 'M4 8h16v8H4z M7 12h2 M12 12h2 M16 12h2',
  device: 'M5 6h14v12H5z M8 10h8 M8 14h5',
};

export const DeviceIcon: React.FC<DeviceIconProps> = ({
  kind,
  size = 16,
  color = 'currentColor',
}) => {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth={1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={{ flexShrink: 0 }}
    >
      <path d={ICON_PATHS[kind] || ICON_PATHS.device} />
    </svg>
  );
};
