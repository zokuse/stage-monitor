import React, { useEffect, useMemo, useState } from 'react';
import {
  Clock,
  Copy,
  Download,
  Minimize2,
  PanelRightClose,
  PanelRightOpen,
  PinOff,
  Radio,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { classifyProtocolListener } from '../../shared/alerts';
import type { DmxSubscription, EngineEvent, MonitorSnapshot } from '../../shared/types';
import { DeviceTable } from '../components/DeviceTable';

interface LiveViewProps {
  snapshot: MonitorSnapshot;
  initialQuerySeed?: { query: string; seq: number } | null;
  onRunCheck: () => void;
  onToggleWatch: (ip: string, watched: boolean) => void;
  onUpdateLabel: (ip: string, label: string) => void;
  onOpenWebUi: (ip: string) => void;
  onLocateOnMap?: (ip: string) => void;
  onInspectDmx?: (sub: DmxSubscription) => void;
  onOpenTimecode?: () => void;
  onCopyLog: (events?: EngineEvent[]) => void;
  onExportLog: (format: 'txt' | 'csv', events?: EngineEvent[]) => void;
  onClearLog: () => void;
  onExitShowMode: () => void;
}

type LogFilter = 'all' | 'warn' | 'problem';

export const LiveView: React.FC<LiveViewProps> = ({
  snapshot,
  initialQuerySeed,
  onRunCheck,
  onToggleWatch,
  onUpdateLabel,
  onOpenWebUi,
  onLocateOnMap,
  onInspectDmx,
  onOpenTimecode,
  onCopyLog,
  onExportLog,
  onClearLog,
  onExitShowMode,
}) => {
  const [logFilter, setLogFilter] = useState<LogFilter>('all');
  const [logQuery, setLogQuery] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const [showAllListeners, setShowAllListeners] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);

  useEffect(() => {
    if (!confirmClear) return undefined;
    const t = window.setTimeout(() => setConfirmClear(false), 3000);
    return () => window.clearTimeout(t);
  }, [confirmClear]);

  const watchedDevices = useMemo(
    () => snapshot.devices.filter((d) => d.watched),
    [snapshot.devices],
  );

  const filteredEvents = useMemo(() => {
    const q = logQuery.trim().toLowerCase();
    const reversed = [...snapshot.events].reverse();
    return reversed.filter((e) => {
      if (logFilter === 'problem' && e.severity !== 'problem') return false;
      if (logFilter === 'warn' && e.severity !== 'warn' && e.severity !== 'problem') return false;
      if (q && !e.message.toLowerCase().includes(q) && !e.severity.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [logFilter, logQuery, snapshot.events]);

  const listenerRows = useMemo(() => {
    return snapshot.protocols.map((pr) => {
      const c = classifyProtocolListener(pr);
      return {
        key: pr.key,
        where: pr.where,
        detail: c.detail,
        statusText: c.label,
        badgeClass: c.badgeClass,
        isRelevant: c.isRelevant,
      };
    });
  }, [snapshot.protocols]);

  const visibleListeners = useMemo(
    () => (showAllListeners ? listenerRows : listenerRows.filter((r) => r.isRelevant)),
    [listenerRows, showAllListeners],
  );

  return (
    <div className="main-content">
      <div className="section-head" style={{ marginTop: 0 }}>
        <div>
          <div className="eyebrow">Live Reachability &amp; Event Monitor</div>
          <h1 style={{ fontSize: 22, margin: 0, display: 'flex', alignItems: 'center', gap: 10 }}>
            <span>
              {snapshot.iface ? `${snapshot.iface.label} (${snapshot.iface.address})` : 'Live Monitor'}
            </span>
            {snapshot.adapterOffline && (
              <span className="badge badge-problem">ADAPTER DISCONNECTED</span>
            )}
          </h1>
        </div>
        <div className="conn-tool-group">
          {onOpenTimecode && (
            <button type="button" className="conn-tool-btn" onClick={onOpenTimecode}>
              <Clock size={13} />
              <span>Timecode</span>
            </button>
          )}
          <button
            type="button"
            className={`conn-tool-btn ${sidebarOpen ? 'is-active' : ''}`}
            onClick={() => setSidebarOpen((v) => !v)}
            title={sidebarOpen ? 'Collapse Listeners & Event Log sidebar' : 'Show Listeners & Event Log sidebar'}
          >
            {sidebarOpen ? <PanelRightClose size={13} /> : <PanelRightOpen size={13} />}
            <span>{sidebarOpen ? 'Hide Log' : 'Listeners & Log'}</span>
          </button>
          <button type="button" className="conn-tool-btn" onClick={onRunCheck}>
            <RefreshCw size={13} />
            <span>Rescan</span>
          </button>
        </div>
      </div>

      {watchedDevices.length > 0 && (
        <>
          <h2 style={{ fontSize: 15 }}>Pinned Critical Devices ({watchedDevices.length})</h2>
          <div className="watchlist-grid">
            {watchedDevices.map((dev) => {
              const isOnline = dev.online && !dev.danteOffline;
              return (
                <div key={dev.ip} className={`watch-card ${isOnline ? '' : 'offline'}`}>
                  <div className="watch-card-top">
                    <strong className="mono">{dev.ip}</strong>
                    <span className={`badge ${isOnline ? 'badge-ok' : 'badge-problem'}`}>
                      {isOnline ? 'ONLINE' : 'OFFLINE'}
                    </span>
                  </div>
                  <div style={{ fontSize: 13, fontWeight: 500, marginBottom: 4 }}>
                    {dev.displayName || dev.vendor || 'Unnamed device'}
                  </div>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      fontSize: 12,
                      color: 'var(--text-muted)',
                    }}
                  >
                    <span className="mono">
                      {isOnline
                        ? dev.latencyMs !== null
                          ? `${dev.latencyMs} ms`
                          : 'Reachable'
                        : dev.danteOffline
                          ? 'Dante offline'
                          : dev.missedProbes > 0
                            ? `Missed ${dev.missedProbes} probes`
                            : 'No protocol reply'}
                    </span>
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      onClick={() => onToggleWatch(dev.ip, false)}
                      title="Unpin"
                      aria-label={`Unpin ${dev.displayName || dev.ip}`}
                    >
                      <PinOff size={12} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      <div className={`live-layout ${sidebarOpen ? '' : 'no-sidebar'}`}>
        <DeviceTable
          devices={snapshot.devices}
          artnetFlows={snapshot.artnetFlows}
          sacnFlows={snapshot.sacnFlows}
          initialQuerySeed={initialQuerySeed}
          onToggleWatch={onToggleWatch}
          onUpdateLabel={onUpdateLabel}
          onOpenWebUi={onOpenWebUi}
          onLocateOnMap={onLocateOnMap}
          onInspectDmx={onInspectDmx}
        />

        {sidebarOpen && (
        <aside className="sidebar-stack">
          <div className="panel-card">
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                marginBottom: 10,
              }}
            >
              <h2 style={{ fontSize: 15, margin: 0 }}>
                Protocol Listeners ({listenerRows.length})
              </h2>
              <button
                type="button"
                className="pill-btn"
                style={{ padding: '2px 8px', fontSize: 11 }}
                onClick={() => setShowAllListeners((v) => !v)}
              >
                {showAllListeners ? 'Active only' : `Show all (${listenerRows.length})`}
              </button>
            </div>
            {visibleListeners.length === 0 ? (
              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                All {listenerRows.length} listeners ready — waiting for show traffic.
              </div>
            ) : (
              <div className="port-list">
                {visibleListeners.map((row) => (
                  <div key={row.key} className="port-row" title={row.detail}>
                    <div style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      <strong style={{ fontSize: 12 }}>{row.key}</strong>
                    </div>
                    <span className={`badge ${row.badgeClass}`}>{row.statusText}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="panel-card">
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                marginBottom: 10,
              }}
            >
              <h2 style={{ fontSize: 15, margin: 0 }}>Event Log</h2>
              <div className="filter-pills">
                <button
                  type="button"
                  className={`pill-btn ${logFilter === 'all' ? 'active' : ''}`}
                  onClick={() => setLogFilter('all')}
                >
                  All
                </button>
                <button
                  type="button"
                  className={`pill-btn ${logFilter === 'warn' ? 'active' : ''}`}
                  onClick={() => setLogFilter('warn')}
                >
                  Warn+
                </button>
                <button
                  type="button"
                  className={`pill-btn ${logFilter === 'problem' ? 'active' : ''}`}
                  onClick={() => setLogFilter('problem')}
                >
                  Problems
                </button>
              </div>
            </div>

            <div className="log-tools" style={{ marginBottom: 10 }}>
              <div className="log-search-wrap">
                <Search size={12} color="var(--text-dim)" />
                <input
                  type="text"
                  className="input-bare log-search-input"
                  placeholder="Filter events or IP..."
                  value={logQuery}
                  onChange={(e) => setLogQuery(e.target.value)}
                />
                {logQuery && (
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    style={{ padding: '1px 4px' }}
                    onClick={() => setLogQuery('')}
                    aria-label="Clear search"
                  >
                    <X size={11} />
                  </button>
                )}
              </div>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                disabled={filteredEvents.length === 0}
                onClick={() => onCopyLog(filteredEvents)}
                title="Copy matching events to clipboard"
              >
                <Copy size={12} />
              </button>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                disabled={filteredEvents.length === 0}
                onClick={() => onExportLog('txt', filteredEvents)}
                title="Export matching events as TXT"
              >
                <Download size={12} /> TXT
              </button>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                disabled={filteredEvents.length === 0}
                onClick={() => onExportLog('csv', filteredEvents)}
                title="Export matching events as CSV"
              >
                <Download size={12} /> CSV
              </button>
              <button
                type="button"
                className={`btn btn-sm ${confirmClear ? 'btn-danger' : 'btn-ghost'}`}
                disabled={snapshot.events.length === 0}
                onClick={() => {
                  if (confirmClear) {
                    setConfirmClear(false);
                    onClearLog();
                  } else {
                    setConfirmClear(true);
                  }
                }}
                title="Clear event history"
              >
                <Trash2 size={12} />
                {confirmClear ? 'Confirm?' : ''}
              </button>
            </div>

            <ul className="event-list">
              {filteredEvents.length === 0 ? (
                <li style={{ color: 'var(--text-dim)', fontSize: 12 }}>No matching events yet.</li>
              ) : (
                <>
                  {filteredEvents.slice(0, 120).map((ev) => (
                    <li key={ev.id} className={`event-item sev-${ev.severity}`}>
                      <span className="event-time">
                        {new Date(ev.timestamp).toLocaleTimeString()}
                      </span>
                      <span>{ev.message}</span>
                    </li>
                  ))}
                  {filteredEvents.length > 120 && (
                    <li className="event-trunc-note">
                      Showing newest 120 of {filteredEvents.length} matching events (Export saves all)
                    </li>
                  )}
                </>
              )}
            </ul>
          </div>
        </aside>
        )}
      </div>

      {snapshot.showMode && (
        <div className="show-mode-bar">
          <Radio size={15} color="var(--ok)" />
          <span style={{ fontSize: 12, fontWeight: 600 }}>Show Mode Active — Display Awake</span>
          <button type="button" className="btn btn-sm btn-ghost" onClick={onExitShowMode}>
            <Minimize2 size={13} />
            Exit (Esc)
          </button>
        </div>
      )}
    </div>
  );
};
