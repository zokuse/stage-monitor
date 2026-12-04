import React, { useMemo, useState } from 'react';
import { Minimize2, PinOff, Radio, RefreshCw } from 'lucide-react';
import type { DiagnosticSeverity, MonitorSnapshot } from '../../shared/types';
import { DeviceTable } from '../components/DeviceTable';

interface LiveViewProps {
  snapshot: MonitorSnapshot;
  onRunCheck: () => void;
  onToggleWatch: (ip: string, watched: boolean) => void;
  onUpdateLabel: (ip: string, label: string) => void;
  onOpenWebUi: (ip: string) => void;
  onExitShowMode: () => void;
}

type LogFilter = 'all' | 'warn' | 'problem';

export const LiveView: React.FC<LiveViewProps> = ({
  snapshot,
  onRunCheck,
  onToggleWatch,
  onUpdateLabel,
  onOpenWebUi,
  onExitShowMode,
}) => {
  const [logFilter, setLogFilter] = useState<LogFilter>('all');

  const watchedDevices = useMemo(
    () => snapshot.devices.filter((d) => d.watched),
    [snapshot.devices],
  );

  const filteredEvents = useMemo(() => {
    const reversed = [...snapshot.events].reverse();
    if (logFilter === 'problem') {
      return reversed.filter((e) => e.severity === 'problem');
    }
    if (logFilter === 'warn') {
      return reversed.filter((e) => e.severity === 'warn' || e.severity === 'problem');
    }
    return reversed;
  }, [snapshot.events, logFilter]);

  const badgeForPortStatus = (status: string): DiagnosticSeverity => {
    if (status === 'free') return 'ok';
    if (status === 'busy' || status === 'denied') return 'warn';
    return 'problem';
  };

  return (
    <div className="main-content">
      <div className="section-head" style={{ marginTop: 0 }}>
        <div>
          <div className="eyebrow">Live Reachability &amp; Event Monitor</div>
          <h1 style={{ fontSize: 22, margin: 0 }}>
            {snapshot.iface ? `${snapshot.iface.label} (${snapshot.iface.address})` : 'Live Monitor'}
          </h1>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className="btn" onClick={onRunCheck}>
            <RefreshCw size={14} />
            Re-sweep Network
          </button>
        </div>
      </div>

      {watchedDevices.length > 0 ? (
        <>
          <h2 style={{ fontSize: 15 }}>Pinned Watchlist ({watchedDevices.length})</h2>
          <div className="watchlist-grid">
            {watchedDevices.map((dev) => (
              <div key={dev.ip} className={`watch-card ${dev.online ? '' : 'offline'}`}>
                <div className="watch-card-top">
                  <strong className="mono">{dev.ip}</strong>
                  <span className={`badge ${dev.online ? 'badge-ok' : 'badge-problem'}`}>
                    {dev.online ? 'ONLINE' : 'OFFLINE'}
                  </span>
                </div>
                <div style={{ fontSize: 13, fontWeight: 500, marginBottom: 4 }}>
                  {dev.label || dev.vendor || 'Unnamed device'}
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
                    {dev.online
                      ? dev.latencyMs !== null
                        ? `${dev.latencyMs} ms`
                        : 'Reachable'
                      : `Missed ${dev.missedProbes} probes`}
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={() => onToggleWatch(dev.ip, false)}
                    title="Unpin"
                  >
                    <PinOff size={12} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </>
      ) : (
        <div className="panel-card" style={{ marginBottom: 18, color: 'var(--text-muted)' }}>
          Tip: Click <strong>Watch</strong> on any critical device (consoles, switches, media servers,
          stageboxes) in the table below to probe it every 3 seconds and alert if it drops offline.
        </div>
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
            <h2 style={{ fontSize: 15, marginBottom: 10 }}>
              Show UDP Ports ({snapshot.portChecks.length})
            </h2>
            <div className="port-list">
              {snapshot.portChecks.map((p) => (
                <div key={p.port} className="port-row" title={p.detail || p.label}>
                  <div>
                    <span className="mono" style={{ fontWeight: 600 }}>
                      {p.port}
                    </span>{' '}
                    <span style={{ color: 'var(--text-muted)' }}>{p.protocol}</span>
                  </div>
                  <span className={`badge badge-${badgeForPortStatus(p.status)}`}>
                    {p.status.toUpperCase()}
                  </span>
                </div>
              ))}
            </div>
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
