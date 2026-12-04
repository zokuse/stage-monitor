import React from 'react';
import { Download, Settings } from 'lucide-react';
import type { DiagnosticFinding, EngineEvent, MonitorSnapshot } from '../../shared/types';

export type SideTab = 'alerts' | 'traffic' | 'log';
export type LogFilter = 'all' | 'warn' | 'problem';

export interface SidePrefs {
  showTrafficTab: boolean;
  showLogTab: boolean;
  expandAlerts: boolean;
  trafficQuiet: boolean;
  trafficUniverses: boolean;
  logInfo: boolean;
}

interface MapSidePanelProps {
  snapshot: MonitorSnapshot;
  mergedAlerts: DiagnosticFinding[];
  filteredEvents: EngineEvent[];
  sideTab: SideTab;
  onChangeSideTab: (tab: SideTab) => void;
  logFilter: LogFilter;
  onChangeLogFilter: (filter: LogFilter) => void;
  gearOpen: boolean;
  onToggleGear: () => void;
  sidePrefs: SidePrefs;
  onUpdateSidePref: <K extends keyof SidePrefs>(key: K, val: SidePrefs[K]) => void;
  onExportLog: () => void;
}

export const MapSidePanel: React.FC<MapSidePanelProps> = React.memo(({
  snapshot,
  mergedAlerts,
  filteredEvents,
  sideTab,
  onChangeSideTab,
  logFilter,
  onChangeLogFilter,
  gearOpen,
  onToggleGear,
  sidePrefs,
  onUpdateSidePref,
  onExportLog,
}) => {
  return (
    <aside className="map-side">
      <div className="side-tabs">
        <button
          type="button"
          className={`side-tab ${sideTab === 'alerts' ? 'active' : ''}`}
          onClick={() => onChangeSideTab('alerts')}
        >
          Alerts ({mergedAlerts.length})
        </button>
        {sidePrefs.showTrafficTab && (
          <button
            type="button"
            className={`side-tab ${sideTab === 'traffic' ? 'active' : ''}`}
            onClick={() => onChangeSideTab('traffic')}
          >
            Traffic
          </button>
        )}
        {sidePrefs.showLogTab && (
          <button
            type="button"
            className={`side-tab ${sideTab === 'log' ? 'active' : ''}`}
            onClick={() => onChangeSideTab('log')}
          >
            Log
          </button>
        )}
        <button
          type="button"
          className="side-gear-btn"
          title="Customise this panel"
          onClick={onToggleGear}
        >
          <Settings size={13} />
        </button>
      </div>

      {gearOpen && (
        <div className="side-gear-menu">
          <div className="hw-title">Panel Preferences</div>
          <label className="chk">
            <input
              type="checkbox"
              checked={sidePrefs.showTrafficTab}
              onChange={(e) => onUpdateSidePref('showTrafficTab', e.target.checked)}
            />
            Show Traffic tab
          </label>
          <label className="chk">
            <input
              type="checkbox"
              checked={sidePrefs.showLogTab}
              onChange={(e) => onUpdateSidePref('showLogTab', e.target.checked)}
            />
            Show Log tab
          </label>
          <label className="chk">
            <input
              type="checkbox"
              checked={sidePrefs.expandAlerts}
              onChange={(e) => onUpdateSidePref('expandAlerts', e.target.checked)}
            />
            Show remediation in alerts
          </label>
          <label className="chk">
            <input
              type="checkbox"
              checked={sidePrefs.trafficQuiet}
              onChange={(e) => onUpdateSidePref('trafficQuiet', e.target.checked)}
            />
            Show quiet/idle protocols
          </label>
          <label className="chk">
            <input
              type="checkbox"
              checked={sidePrefs.trafficUniverses}
              onChange={(e) => onUpdateSidePref('trafficUniverses', e.target.checked)}
            />
            Show universe list
          </label>
          <label className="chk">
            <input
              type="checkbox"
              checked={sidePrefs.logInfo}
              onChange={(e) => onUpdateSidePref('logInfo', e.target.checked)}
            />
            Show info messages in log
          </label>
        </div>
      )}

      <div className="side-content">
        {sideTab === 'alerts' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {mergedAlerts.length === 0 ? (
              <div className="panel-card" style={{ color: 'var(--text-muted)', fontSize: 13 }}>
                No alerts — network, cables &amp; protocols are clean.
              </div>
            ) : (
              mergedAlerts.map((f) => (
                <div key={f.id} className={`event-item sev-${f.severity}`}>
                  <div style={{ fontWeight: 600, marginBottom: 2 }}>{f.title}</div>
                  <div style={{ color: 'var(--text-muted)' }}>{f.summary}</div>
                  {sidePrefs.expandAlerts && f.remediation.length > 0 && (
                    <ul style={{ margin: '6px 0 0 16px', padding: 0, color: 'var(--text-muted)' }}>
                      {f.remediation.map((step, i) => (
                        <li key={i}>{step}</li>
                      ))}
                    </ul>
                  )}
                </div>
              ))
            )}
          </div>
        )}

        {sideTab === 'traffic' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {snapshot.protocols
              .filter((pr) => sidePrefs.trafficQuiet || pr.total > 0 || pr.errors.length > 0)
              .map((pr) => {
                const isLive = pr.age !== null && pr.age < 3000;
                const hasErr = pr.errors.length > 0 && !pr.listening;
                return (
                  <div key={pr.key} className="traffic-row">
                    <div className="traffic-row-top">
                      <strong style={{ fontSize: 13 }}>{pr.key}</strong>
                      <span
                        className={`badge ${
                          hasErr
                            ? 'badge-problem'
                            : isLive
                              ? 'badge-ok'
                              : pr.total > 0
                                ? 'badge-warn'
                                : 'badge-neutral'
                        }`}
                      >
                        {hasErr
                          ? 'Error'
                          : isLive
                            ? `${pr.rate} pkt/s`
                            : pr.total > 0
                              ? 'Quiet'
                              : 'Idle'}
                      </span>
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>{pr.where}</div>
                    {pr.errors.length > 0 && (
                      <div style={{ fontSize: 11, color: '#fca5a5', marginTop: 3 }}>
                        {pr.errors.join('; ')}
                      </div>
                    )}
                  </div>
                );
              })}

            {sidePrefs.trafficUniverses &&
              (snapshot.artnetFlows.length > 0 || snapshot.sacnFlows.length > 0) && (
                <div className="panel-card" style={{ padding: 10 }}>
                  <strong style={{ fontSize: 12 }}>Active Universes</strong>
                  <div style={{ marginTop: 6, display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                    {snapshot.artnetFlows.map((f) => (
                      <span
                        key={`a-${f.src}-${f.universe}`}
                        className={`badge ${f.active ? 'badge-warn' : 'badge-neutral'}`}
                      >
                        Art U{f.universe} ({f.rate}Hz)
                      </span>
                    ))}
                    {snapshot.sacnFlows.map((f) => (
                      <span
                        key={`s-${f.cid}-${f.universe}`}
                        className={`badge ${f.active ? 'badge-info' : 'badge-neutral'}`}
                      >
                        sACN U{f.universe} ({f.rate}Hz)
                      </span>
                    ))}
                  </div>
                </div>
              )}

            {snapshot.sapStreams.length > 0 && (
              <div className="panel-card" style={{ padding: 10 }}>
                <strong style={{ fontSize: 12 }}>SAP / AES67 Audio Streams</strong>
                {snapshot.sapStreams.map((s) => (
                  <div key={`${s.origin}-${s.name}`} style={{ fontSize: 11, marginTop: 4 }}>
                    <strong>{s.name}</strong> · {s.origin} {s.format ? `(${s.format})` : ''}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {sideTab === 'log' && (
          <div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10, gap: 6 }}>
              <div className="filter-pills">
                <button
                  type="button"
                  className={`pill-btn ${logFilter === 'all' ? 'active' : ''}`}
                  onClick={() => onChangeLogFilter('all')}
                >
                  All
                </button>
                <button
                  type="button"
                  className={`pill-btn ${logFilter === 'warn' ? 'active' : ''}`}
                  onClick={() => onChangeLogFilter('warn')}
                >
                  Warn+
                </button>
                <button
                  type="button"
                  className={`pill-btn ${logFilter === 'problem' ? 'active' : ''}`}
                  onClick={() => onChangeLogFilter('problem')}
                >
                  Problems
                </button>
              </div>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={onExportLog}
                title="Export event log as TXT"
              >
                <Download size={12} /> Export
              </button>
            </div>

            <ul className="event-list" style={{ maxHeight: 'none' }}>
              {filteredEvents.slice(0, 150).map((ev) => (
                <li key={ev.id} className={`event-item sev-${ev.severity}`}>
                  <span className="event-time">
                    {new Date(ev.timestamp).toLocaleTimeString()}
                  </span>
                  <span>{ev.message}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </aside>
  );
});
