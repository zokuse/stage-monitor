import React from 'react';
import {
  Activity,
  FolderOpen,
  Map as MapIcon,
  Maximize2,
  Minimize2,
  Radio,
  Server,
  Settings2,
  ShieldCheck,
} from 'lucide-react';
import type { DiagnosticSeverity, MonitorSnapshot } from '../../shared/types';

export type ViewTab = 'setup' | 'scanning' | 'results' | 'map' | 'devices' | 'shows';

interface TopBarProps {
  activeView: ViewTab;
  onSelectView: (view: ViewTab) => void;
  snapshot: MonitorSnapshot | null;
  activeShowName: string;
  hasResults: boolean;
  isScanning: boolean;
  onToggleShowMode: () => void;
}

function severityLabel(sev: DiagnosticSeverity): string {
  switch (sev) {
    case 'ok':
      return 'Ready';
    case 'info':
      return 'Info';
    case 'warn':
      return 'Warnings';
    case 'problem':
      return 'Problems';
  }
}

export const TopBar: React.FC<TopBarProps> = React.memo(({
  activeView,
  onSelectView,
  snapshot,
  activeShowName,
  hasResults,
  isScanning,
  onToggleShowMode,
}) => {
  const showMode = Boolean(snapshot?.showMode);
  const overall = snapshot?.overallSeverity ?? 'ok';

  return (
    <header className={`topbar ${showMode ? 'is-fullscreen' : ''}`}>
      <div className="brand-group">
        <div className="brand-mark" aria-hidden="true">
          <Radio size={18} />
        </div>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span className="brand-title">StageMonitor</span>
            <button
              type="button"
              className="show-pill-btn"
              disabled={isScanning}
              onClick={() => onSelectView('shows')}
              title="Manage shows and templates"
            >
              <FolderOpen size={12} />
              <span>{activeShowName}</span>
            </button>
          </div>
          <div className="brand-sub">Show Network Diagnostics · Live Map</div>
        </div>
      </div>

      <nav className="nav-tabs" aria-label="Primary views">
        <button
          type="button"
          className={`nav-tab ${activeView === 'setup' ? 'active' : ''}`}
          disabled={isScanning}
          onClick={() => onSelectView('setup')}
        >
          <Settings2 size={14} />
          Setup
        </button>
        <button
          type="button"
          className={`nav-tab ${activeView === 'results' ? 'active' : ''}`}
          disabled={!hasResults || isScanning}
          onClick={() => onSelectView('results')}
        >
          <ShieldCheck size={14} />
          Results
        </button>
        <button
          type="button"
          className={`nav-tab ${activeView === 'map' ? 'active' : ''}`}
          disabled={!snapshot?.running || isScanning}
          onClick={() => onSelectView('map')}
        >
          <MapIcon size={14} />
          Signal Map
        </button>
        <button
          type="button"
          className={`nav-tab ${activeView === 'devices' ? 'active' : ''}`}
          disabled={!snapshot?.running || isScanning}
          onClick={() => onSelectView('devices')}
        >
          <Server size={14} />
          Devices
        </button>
        <button
          type="button"
          className={`nav-tab ${activeView === 'shows' ? 'active' : ''}`}
          disabled={isScanning}
          onClick={() => onSelectView('shows')}
        >
          <Activity size={14} />
          Shows
        </button>
      </nav>

      <div className="topbar-right">
        {snapshot?.iface && (
          <div className="nic-pill" title={`${snapshot.iface.label} (${snapshot.iface.mac})`}>
            <span className={`dot ${hasResults ? overall : 'ok'}`} />
            <span className="mono">
              {snapshot.iface.address}/{snapshot.iface.prefix}
            </span>
            {hasResults && (
              <span className={`badge badge-${overall}`}>{severityLabel(overall)}</span>
            )}
          </div>
        )}

        <button
          type="button"
          className={`btn btn-sm ${showMode ? 'btn-primary' : 'btn-ghost'}`}
          onClick={onToggleShowMode}
          title="Keep display awake and enter fullscreen FOH mode"
        >
          {showMode ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          {showMode ? 'Exit Show Mode' : 'Show Mode'}
        </button>
      </div>
    </header>
  );
});
