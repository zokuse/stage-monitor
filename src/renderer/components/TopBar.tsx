import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  FolderOpen,
  Map as MapIcon,
  Maximize2,
  Minimize2,
  Moon,
  Radio,
  RefreshCw,
  RotateCcw,
  Server,
  Settings2,
  ShieldCheck,
  Sun,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { DiagnosticSeverity, MonitorSnapshot, UpdateState } from '../../shared/types';

export type ViewTab = 'setup' | 'scanning' | 'results' | 'map' | 'devices' | 'shows';

interface TopBarProps {
  activeView: ViewTab;
  onSelectView: (view: ViewTab) => void;
  snapshot: MonitorSnapshot | null;
  overallSeverityOverride?: DiagnosticSeverity;
  activeAlertCount?: number;
  activeShowName: string;
  hasResults: boolean;
  isScanning: boolean;
  alertMuted: boolean;
  onToggleAlertMuted: () => void;
  theme?: 'dark' | 'daylight';
  onToggleTheme?: () => void;
  onToggleShowMode: () => void;
  updateState: UpdateState | null;
  onCheckUpdates: () => void;
  onDownloadUpdate: () => void;
  onInstallUpdate: () => void;
}

const IS_MAC =
  typeof navigator !== 'undefined' && /mac/i.test(navigator.platform || navigator.userAgent);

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
  overallSeverityOverride,
  activeAlertCount = 0,
  activeShowName,
  hasResults,
  isScanning,
  alertMuted,
  onToggleAlertMuted,
  theme = 'dark',
  onToggleTheme,
  onToggleShowMode,
  updateState,
  onCheckUpdates,
  onDownloadUpdate,
  onInstallUpdate,
}) => {
  const showMode = Boolean(snapshot?.showMode);
  const overall = overallSeverityOverride ?? snapshot?.overallSeverity ?? 'ok';
  const [updateOpen, setUpdateOpen] = useState(false);
  const updateWrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!updateOpen) return undefined;
    const onDocDown = (e: MouseEvent) => {
      if (updateWrapRef.current && !updateWrapRef.current.contains(e.target as Node)) {
        setUpdateOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        setUpdateOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocDown);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('mousedown', onDocDown);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [updateOpen]);

  const upStatus = updateState?.status ?? 'idle';
  const upPct = Math.max(0, Math.min(100, Math.round(updateState?.progressPercent ?? 0)));
  const speedText =
    updateState?.bytesPerSecond && updateState.bytesPerSecond > 0
      ? `${(updateState.bytesPerSecond / (1024 * 1024)).toFixed(1)} MB/s`
      : null;

  return (
    <header className={`topbar ${showMode ? 'is-fullscreen' : ''} ${IS_MAC ? 'is-mac' : ''}`}>
      <div className="brand-group">
        <div className="brand-mark" aria-hidden="true">
          <Radio size={18} />
        </div>
        <div className="brand-meta">
          <div className="brand-title-row">
            <span className="brand-title">StageMonitor</span>
            <button
              type="button"
              className={`show-pill-btn ${activeView === 'shows' ? 'active' : ''}`}
              disabled={isScanning}
              onClick={() => onSelectView('shows')}
              title="Manage shows and layout templates"
            >
              <FolderOpen size={12} />
              <span>{activeShowName}</span>
            </button>

            <div className="update-wrap" ref={updateWrapRef}>
              {upStatus === 'downloaded' ? (
                <button
                  type="button"
                  className="update-btn is-downloaded"
                  aria-expanded={updateOpen}
                  aria-haspopup="dialog"
                  onClick={() => setUpdateOpen((v) => !v)}
                  title="Update downloaded — ready to restart and install"
                >
                  <RotateCcw size={11} />
                  <span>Restart to v{updateState?.availableVersion || 'new'}</span>
                </button>
              ) : upStatus === 'downloading' ? (
                <button
                  type="button"
                  className="update-btn is-downloading"
                  aria-expanded={updateOpen}
                  aria-haspopup="dialog"
                  onClick={() => setUpdateOpen((v) => !v)}
                  title="Downloading StageMonitor update"
                >
                  <ArrowDownToLine size={11} />
                  <span>Updating {upPct}%</span>
                </button>
              ) : upStatus === 'available' ? (
                <button
                  type="button"
                  className="update-btn is-available"
                  aria-expanded={updateOpen}
                  aria-haspopup="dialog"
                  onClick={() => setUpdateOpen((v) => !v)}
                  title="New StageMonitor release available"
                >
                  <ArrowDownToLine size={11} />
                  <span>Update v{updateState?.availableVersion}</span>
                </button>
              ) : (
                <button
                  type="button"
                  className="update-btn"
                  aria-expanded={updateOpen}
                  aria-haspopup="dialog"
                  onClick={() => setUpdateOpen((v) => !v)}
                  title={`StageMonitor v${updateState?.currentVersion || '1.0.0'} — Check for updates`}
                >
                  <RefreshCw size={11} className={upStatus === 'checking' ? 'spin' : undefined} />
                  <span>{upStatus === 'checking' ? 'Checking…' : `v${updateState?.currentVersion || '1.0.0'}`}</span>
                </button>
              )}

              {updateOpen && (
                <div className="update-popover">
                  <div className="update-popover-head">
                    <strong>StageMonitor v{updateState?.currentVersion || '1.0.0'}</strong>
                    <span className={`badge ${
                      upStatus === 'downloaded'
                        ? 'badge-ok'
                        : upStatus === 'available' || upStatus === 'downloading'
                          ? 'badge-info'
                          : upStatus === 'error'
                            ? 'badge-problem'
                            : 'badge-neutral'
                    }`}>
                      {upStatus === 'available'
                        ? `v${updateState?.availableVersion} available`
                        : upStatus === 'downloaded'
                          ? 'Ready to install'
                          : upStatus === 'downloading'
                            ? `${upPct}%`
                            : upStatus === 'checking'
                              ? 'Checking'
                              : upStatus === 'error'
                                ? 'Error'
                                : 'Up to date'}
                    </span>
                  </div>

                  <div className="update-popover-body">
                    {upStatus === 'available' && (
                      <>
                        <div className="update-msg">
                          Version <strong>{updateState?.availableVersion}</strong> is ready to download from GitHub Releases.
                        </div>
                        {updateState?.releaseNotes && (
                          <pre className="update-notes">{updateState.releaseNotes}</pre>
                        )}
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          onClick={onDownloadUpdate}
                        >
                          <ArrowDownToLine size={13} /> Download Update
                        </button>
                      </>
                    )}

                    {upStatus === 'downloading' && (
                      <>
                        <div className="update-msg">
                          Downloading v{updateState?.availableVersion}… {upPct}%
                          {speedText ? ` (${speedText})` : ''}
                        </div>
                        <div className="update-progress-track">
                          <div className="update-progress-fill" style={{ width: `${upPct}%` }} />
                        </div>
                      </>
                    )}

                    {upStatus === 'downloaded' && (
                      <>
                        <div className="update-msg">
                          Version <strong>{updateState?.availableVersion}</strong> has been downloaded and will also install on quit.
                        </div>
                        <button
                          type="button"
                          className="btn btn-sm update-install-btn"
                          onClick={onInstallUpdate}
                        >
                          <RotateCcw size={13} /> Restart &amp; Install
                        </button>
                      </>
                    )}

                    {(upStatus === 'idle' ||
                      upStatus === 'checking' ||
                      upStatus === 'not-available' ||
                      upStatus === 'error') && (
                      <>
                        <div className="update-msg" style={upStatus === 'error' ? { color: '#fca5a5' } : undefined}>
                          {upStatus === 'checking'
                            ? 'Checking GitHub Releases for updates…'
                            : upStatus === 'error'
                              ? updateState?.error || 'Could not check for updates.'
                              : upStatus === 'not-available'
                                ? updateState?.error || 'You are on the latest version.'
                                : 'Check GitHub Releases for newer versions.'}
                        </div>
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={upStatus === 'checking'}
                          onClick={onCheckUpdates}
                        >
                          <RefreshCw size={13} className={upStatus === 'checking' ? 'spin' : undefined} />
                          Check for Updates
                        </button>
                      </>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      <nav className="nav-tabs" aria-label="Primary views">
        <button
          type="button"
          className={`nav-tab ${activeView === 'map' ? 'active' : ''}`}
          aria-current={activeView === 'map' ? 'page' : undefined}
          disabled={!snapshot?.running || isScanning}
          onClick={() => onSelectView('map')}
          title={!snapshot?.running ? 'Run a pre-show scan in Setup to open Signal Map' : 'Interactive topology & cable map'}
        >
          <MapIcon size={14} />
          Signal Map
        </button>
        <button
          type="button"
          className={`nav-tab ${activeView === 'devices' ? 'active' : ''}`}
          aria-current={activeView === 'devices' ? 'page' : undefined}
          disabled={!snapshot?.running || isScanning}
          onClick={() => onSelectView('devices')}
          title={!snapshot?.running ? 'Run a pre-show scan in Setup to view Devices' : 'Device inventory, watchlist & event log'}
        >
          <Server size={14} />
          Devices
        </button>
        <button
          type="button"
          className={`nav-tab ${activeView === 'results' ? 'active' : ''}`}
          aria-current={activeView === 'results' ? 'page' : undefined}
          disabled={!hasResults || isScanning}
          onClick={() => onSelectView('results')}
          title={
            !hasResults
              ? 'Run a pre-show scan in Setup to inspect system health'
              : `Health diagnostics (${severityLabel(overall)}${activeAlertCount > 0 ? `: ${activeAlertCount}` : ''})`
          }
        >
          {hasResults ? <span className={`dot ${overall}`} /> : <ShieldCheck size={14} />}
          <span>Health</span>
          {hasResults && activeAlertCount > 0 && (
            <span className={`nav-tab-count sev-${overall} mono`}>{activeAlertCount}</span>
          )}
        </button>
      </nav>

      <div className="topbar-right">
        <button
          type="button"
          className={`nic-pill ${activeView === 'setup' ? 'active' : ''}`}
          disabled={isScanning}
          onClick={() => onSelectView('setup')}
          title={
            snapshot?.iface
              ? `${snapshot.iface.label} (${snapshot.iface.mac})${snapshot.adapterOffline ? ' — LINK DISCONNECTED' : ''} — click to change adapter or timecode settings`
              : 'Select network adapter & timecode settings'
          }
        >
          {snapshot?.iface ? (
            <>
              <span className={`dot ${snapshot.adapterOffline ? 'problem' : 'ok'}`} />
              <span className="mono nic-addr">
                {snapshot.iface.address}/{snapshot.iface.prefix}
              </span>
              <Settings2 size={12} style={{ opacity: 0.7 }} />
            </>
          ) : (
            <>
              <Settings2 size={12} />
              <span>Setup Adapter</span>
            </>
          )}
        </button>

        {onToggleTheme && (
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={onToggleTheme}
            title={
              theme === 'daylight'
                ? 'Switch to Dark FOH Mode'
                : 'Switch to Daylight High-Contrast Mode (outdoor load-in)'
            }
            aria-label={
              theme === 'daylight' ? 'Switch to Dark FOH Mode' : 'Switch to Daylight High-Contrast Mode'
            }
          >
            {theme === 'daylight' ? <Moon size={14} /> : <Sun size={14} />}
          </button>
        )}

        <button
          type="button"
          className="btn btn-sm btn-ghost"
          onClick={onToggleAlertMuted}
          title={alertMuted ? 'Unmute disconnect/problem alert chime' : 'Mute disconnect/problem alert chime'}
          aria-label={alertMuted ? 'Unmute alert sound' : 'Mute alert sound'}
        >
          {alertMuted ? <VolumeX size={14} /> : <Volume2 size={14} />}
        </button>

        <button
          type="button"
          className={`btn btn-sm ${showMode ? 'btn-primary' : 'btn-ghost'} show-mode-btn`}
          disabled={(!snapshot?.running && !showMode) || isScanning}
          onClick={onToggleShowMode}
          title={
            !snapshot?.running && !showMode
              ? 'Start monitoring an adapter first'
              : showMode
                ? 'Exit fullscreen FOH Show Mode (Esc)'
                : 'Keep display awake and enter fullscreen FOH mode'
          }
        >
          {showMode ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          <span className="show-mode-label">{showMode ? 'Exit Show Mode' : 'Show Mode'}</span>
        </button>
      </div>
    </header>
  );
});
