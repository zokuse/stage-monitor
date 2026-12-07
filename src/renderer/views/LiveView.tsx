import React, { useEffect, useMemo, useState } from 'react';
import { Copy, Download, Minimize2, PinOff, Radio, RefreshCw, Search, Trash2, X } from 'lucide-react';
import type { MonitorSnapshot } from '../../shared/types';
import { DeviceTable } from '../components/DeviceTable';

interface LiveViewProps {
  snapshot: MonitorSnapshot;
  onRunCheck: () => void;
  onToggleWatch: (ip: string, watched: boolean) => void;
  onUpdateLabel: (ip: string, label: string) => void;
  onOpenWebUi: (ip: string) => void;
  onCopyLog: () => void;
  onExportLog: (format: 'txt' | 'csv') => void;
  onClearLog: () => void;
  onExitShowMode: () => void;
}

type LogFilter = 'all' | 'warn' | 'problem';

export const LiveView: React.FC<LiveViewProps> = ({
  snapshot,
  onRunCheck,
  onToggleWatch,
  onUpdateLabel,
  onOpenWebUi,
  onCopyLog,
  onExportLog,
  onClearLog,
  onExitShowMode,
}) => {
  const [logFilter, setLogFilter] = useState<LogFilter>('all');
  const [logQuery, setLogQuery] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const [showAllListeners, setShowAllListeners] = useState(false);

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
      const errText = pr.errors.join('; ');
      if (!pr.listening && errText) {
        const isBusy = /busy|use|eaddrinuse/i.test(errText);
        return {
          key: pr.key,
          where: pr.where,
          detail: errText,
          statusText: isBusy ? 'IN USE' : 'BLOCKED',
          badgeClass: isBusy ? 'badge-warn' : 'badge-problem',
          isRelevant: true,
        };
      }
      if (pr.age !== null && pr.age < 3000) {
        return {
          key: pr.key,
          where: pr.where,
          detail: pr.where,
          statusText: `ACTIVE · ${pr.rate}/s`,
          badgeClass: 'badge-ok',
          isRelevant: true,
        };
      }
      if (pr.total > 0) {
        return {
          key: pr.key,
          where: pr.where,
          detail: `${pr.total} packets seen (${pr.where})`,
          statusText: 'SEEN',
          badgeClass: 'badge-info',
          isRelevant: true,
        };
      }
      return {
        key: pr.key,
        where: pr.where,
        detail: pr.where,
        statusText: 'LISTENING',
        badgeClass: 'badge-neutral',
        isRelevant: false,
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
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className="btn" onClick={onRunCheck}>
            <RefreshCw size={14} />
            Rescan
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

      <div className="live-layout">
        <DeviceTable
          devices={snapshot.devices}
          onToggleWatch={onToggleWatch}
          onUpdateLabel={onUpdateLabel}
          onOpenWebUi={onOpenWebUi}
        />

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
                  className="input log-search-input"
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
                disabled={snapshot.events.length === 0}
                onClick={onCopyLog}
                title="Copy event log"
              >
                <Copy size={12} />
              </button>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                disabled={snapshot.events.length === 0}
                onClick={() => onExportLog('txt')}
                title="Export TXT"
              >
                <Download size={12} /> TXT
              </button>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                disabled={snapshot.events.length === 0}
                onClick={() => onExportLog('csv')}
                title="Export CSV"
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
                filteredEvents.slice(0, 120).map((ev) => (
                  <li key={ev.id} className={`event-item sev-${ev.severity}`}>
                    <span className="event-time">
                      {new Date(ev.timestamp).toLocaleTimeString()}
                    </span>
                    <span>{ev.message}</span>
                  </li>
                ))
              )}
            </ul>
          </div>
        </aside>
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
