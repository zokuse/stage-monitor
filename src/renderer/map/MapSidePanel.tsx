import React, { useEffect, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Crosshair,
  Download,
  RotateCcw,
  Search,
  Settings,
  Trash2,
  X,
} from 'lucide-react';
import { classifyProtocolListener } from '../../shared/alerts';
import type {
  DiagnosticFinding,
  DmxSubscription,
  EngineEvent,
  MonitorSnapshot,
} from '../../shared/types';
import { LiveTimecodeText } from '../components/LiveTimecodeText';
import { ltcMeterClipPath } from '../timecode/timecodeManager';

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
  dismissedAlerts?: DiagnosticFinding[];
  onDismissAlert?: (id: string) => void;
  onRestoreAlert?: (id: string) => void;
  onRestoreAlerts?: () => void;
  onFocusIp?: (ip: string) => void;
  filteredEvents: EngineEvent[];
  sideTab: SideTab;
  onChangeSideTab: (tab: SideTab) => void;
  logFilter: LogFilter;
  onChangeLogFilter: (filter: LogFilter) => void;
  logQuery: string;
  onChangeLogQuery: (q: string) => void;
  gearOpen: boolean;
  onToggleGear: () => void;
  sidePrefs: SidePrefs;
  onUpdateSidePref: <K extends keyof SidePrefs>(key: K, val: SidePrefs[K]) => void;
  onInspectDmx: (sub: DmxSubscription) => void;
  onOpenTimecode?: () => void;
  onCopyLog: (events?: EngineEvent[]) => void;
  onExportLog: (format: 'txt' | 'csv', events?: EngineEvent[]) => void;
  onClearLog: () => void;
}

export const MapSidePanel: React.FC<MapSidePanelProps> = React.memo(({
  snapshot,
  mergedAlerts,
  dismissedAlerts = [],
  onDismissAlert,
  onRestoreAlert,
  onRestoreAlerts,
  onFocusIp,
  filteredEvents,
  sideTab,
  onChangeSideTab,
  logFilter,
  onChangeLogFilter,
  logQuery,
  onChangeLogQuery,
  gearOpen,
  onToggleGear,
  sidePrefs,
  onUpdateSidePref,
  onInspectDmx,
  onOpenTimecode,
  onCopyLog,
  onExportLog,
  onClearLog,
}) => {
  const [confirmClear, setConfirmClear] = useState(false);
  const [dismissedOpen, setDismissedOpen] = useState(false);

  useEffect(() => {
    if (!confirmClear) return undefined;
    const t = window.setTimeout(() => setConfirmClear(false), 3000);
    return () => window.clearTimeout(t);
  }, [confirmClear]);

  const artSorted = [...snapshot.artnetFlows].sort((a, b) => a.universe - b.universe);
  const sacnSorted = [...snapshot.sacnFlows].sort((a, b) => a.universe - b.universe);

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
                {dismissedAlerts.length > 0
                  ? `No active alerts — ${dismissedAlerts.length} warning(s) dismissed.`
                  : 'No alerts — network, cables & protocols are clean.'}
              </div>
            ) : (
              mergedAlerts.map((f) => (
                <div key={f.id} className={`event-item sev-${f.severity}`}>
                  <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 6 }}>
                    <div style={{ fontWeight: 600, marginBottom: 2 }}>{f.title}</div>
                    {(() => {
                      const m = /^switch-port-down-(\d+\.\d+\.\d+\.\d+)-(\d+)$/.exec(f.id);
                      if (m) {
                        return (
                          <button
                            type="button"
                            className="btn btn-sm btn-ghost"
                            style={{ padding: '1px 6px', fontSize: 10.5, flexShrink: 0 }}
                            onClick={() =>
                              void window.stageMonitor?.acknowledgeSwitchPort?.(m[1], Number(m[2]))
                            }
                            title="Acknowledge intentional unplug and clear red port state"
                          >
                            Clear
                          </button>
                        );
                      }
                      if (f.severity !== 'problem' && onDismissAlert) {
                        return (
                          <button
                            type="button"
                            className="btn btn-sm btn-ghost"
                            style={{ padding: '1px 5px', flexShrink: 0 }}
                            onClick={() => onDismissAlert(f.id)}
                            title="Dismiss warning for this show"
                            aria-label={`Dismiss ${f.title}`}
                          >
                            <X size={11} />
                          </button>
                        );
                      }
                      return null;
                    })()}
                  </div>
                  <div style={{ color: 'var(--text-muted)' }}>{f.summary}</div>
                  {f.affectedIps && f.affectedIps.length > 0 && onFocusIp && (
                    <div className="finding-affected-row" style={{ marginTop: 6 }}>
                      {f.affectedIps.filter(Boolean).map((ip) => (
                        <button
                          key={ip}
                          type="button"
                          className="affected-ip-chip"
                          onClick={() => onFocusIp(ip)}
                          title={`Zoom Signal Map to ${ip}`}
                        >
                          <Crosshair size={10} />
                          <span className="mono">{ip}</span>
                        </button>
                      ))}
                    </div>
                  )}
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
            {dismissedAlerts.length > 0 && (
              <div className="dismissed-drawer is-compact">
                <div className="dismissed-drawer-head">
                  <button
                    type="button"
                    className="finding-toggle"
                    aria-expanded={dismissedOpen}
                    onClick={() => setDismissedOpen((v) => !v)}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                      {dismissedOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                      <span>{dismissedAlerts.length} dismissed</span>
                    </span>
                  </button>
                  {onRestoreAlerts && (
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      onClick={onRestoreAlerts}
                    >
                      <RotateCcw size={11} /> Restore all
                    </button>
                  )}
                </div>
                {dismissedOpen && (
                  <div className="dismissed-drawer-list">
                    {dismissedAlerts.map((d) => (
                      <div key={d.id} className="dismissed-item">
                        <div style={{ minWidth: 0, fontSize: 11.5 }}>
                          <div style={{ fontWeight: 600 }}>{d.title}</div>
                        </div>
                        {onRestoreAlert && (
                          <button
                            type="button"
                            className="btn btn-sm btn-ghost"
                            onClick={() => onRestoreAlert(d.id)}
                            title={`Restore "${d.title}"`}
                          >
                            <RotateCcw size={11} />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {sideTab === 'traffic' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {snapshot.protocols
              .filter((pr) => sidePrefs.trafficQuiet || pr.total > 0 || pr.errors.length > 0)
              .map((pr) => {
                const c = classifyProtocolListener(pr);
                return (
                  <div key={pr.key} className="traffic-row">
                    <div className="traffic-row-top">
                      <strong style={{ fontSize: 13 }}>{pr.key}</strong>
                      <span className={`badge ${c.badgeClass}`}>{c.compactLabel}</span>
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

            {sidePrefs.trafficUniverses && (artSorted.length > 0 || sacnSorted.length > 0) && (
              <div className="panel-card" style={{ padding: 10, display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <strong style={{ fontSize: 12 }}>Active Universes</strong>
                  <span style={{ fontSize: 10.5, color: 'var(--text-dim)' }}>Click for DMX</span>
                </div>

                {artSorted.length > 0 && (
                  <div className="uni-group">
                    <div className="uni-group-head">
                      <span>Art-Net</span>
                      <span className="mono">{artSorted.length}</span>
                    </div>
                    <div className="uni-grid">
                      {artSorted.map((f) => (
                        <button
                          key={`a-${f.src}-${f.universe}`}
                          type="button"
                          className={`uni-tile is-artnet ${f.active ? '' : 'is-stopped'}`}
                          title={`Art-Net Universe ${f.universe} from ${f.src} (${f.active ? `${f.rate} Hz` : 'Stopped'}) — Click to inspect live DMX`}
                          onClick={() =>
                            onInspectDmx({ protocol: 'artnet', universe: f.universe, src: f.src })
                          }
                        >
                          <span className="uni-tile-u mono">U{f.universe}</span>
                          <span className="uni-tile-hz mono">
                            {f.active ? `${f.rate} Hz` : 'Off'}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {snapshot.findings.some((f) => f.id === 'lighting-artnet-unicast-detected') && (
                  <div
                    style={{
                      fontSize: 11,
                      color: 'var(--info)',
                      background: 'var(--info-bg)',
                      border: '1px solid rgba(96, 165, 250, 0.35)',
                      borderRadius: 7,
                      padding: '6px 8px',
                    }}
                  >
                    Unicast Art-Net active on node(s). Enable switch Port Mirroring (or Broadcast) to inspect 512ch DMX frames here.
                  </div>
                )}

                {sacnSorted.length > 0 && (
                  <div className="uni-group">
                    <div className="uni-group-head">
                      <span>sACN</span>
                      <span className="mono">{sacnSorted.length}</span>
                    </div>
                    <div className="uni-grid">
                      {sacnSorted.map((f) => (
                        <button
                          key={`s-${f.cid}-${f.universe}`}
                          type="button"
                          className={`uni-tile is-sacn ${f.active ? '' : 'is-stopped'}`}
                          title={`sACN Universe ${f.universe} from ${f.name || f.src} (${f.active ? `${f.rate} Hz` : 'Stopped'}) — Click to inspect live DMX`}
                          onClick={() =>
                            onInspectDmx({ protocol: 'sacn', universe: f.universe, src: f.src, cid: f.cid })
                          }
                        >
                          <span className="uni-tile-u mono">U{f.universe}</span>
                          <span className="uni-tile-hz mono">
                            {f.active ? `${f.rate} Hz` : 'Off'}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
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

            <div className="panel-card" style={{ padding: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <strong style={{ fontSize: 12 }}>Timecode</strong>
                {onOpenTimecode && (
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={onOpenTimecode}
                    title="Open Timecode Monitor and LTC/MTC Input Settings"
                  >
                    <Clock size={11} /> Inputs
                  </button>
                )}
              </div>

              {snapshot.artTimecode.map((a) => {
                const live = a.age < 3000;
                return (
                  <div key={`arttc-${a.src}`} className="tc-row" style={{ fontSize: 11.5 }}>
                    <span className="mono">
                      ArtTC {a.src}
                    </span>
                    <span className="mono" style={{ color: live ? 'var(--ok)' : 'var(--text-dim)' }}>
                      {live ? (
                        <LiveTimecodeText
                          source={{ kind: 'arttc', src: a.src }}
                          fallback={a.tc}
                        />
                      ) : (
                        a.tc
                      )}{' '}
                      · {a.fps}
                    </span>
                  </div>
                );
              })}

              {snapshot.timecode.mtc
                .filter((m) => m.seen)
                .map((m) => (
                  <div key={`mtc-${m.name}`} className="tc-row" style={{ fontSize: 11.5 }}>
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      MTC {m.name}
                    </span>
                    <span className="mono" style={{ color: m.running ? 'var(--ok)' : 'var(--text-dim)' }}>
                      {m.running ? (
                        <LiveTimecodeText
                          source={{ kind: 'mtc', name: m.name }}
                          fallback={m.tc || 'Stopped'}
                        />
                      ) : (
                        m.tc || 'Stopped'
                      )}{' '}
                      {m.fpsLabel ? `· ${m.fpsLabel}` : ''}
                    </span>
                  </div>
                ))}

              {snapshot.timecode.ltc && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <div className="tc-row" style={{ fontSize: 11.5 }}>
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      LTC {snapshot.timecode.ltc.deviceLabel}
                    </span>
                    <span
                      className="mono"
                      style={{
                        color: snapshot.timecode.ltc.running
                          ? 'var(--ok)'
                          : snapshot.timecode.ltc.level > 0.01
                            ? 'var(--warn)'
                            : 'var(--text-dim)',
                      }}
                    >
                      {snapshot.timecode.ltc.running ? (
                        <LiveTimecodeText
                          source={{ kind: 'ltc' }}
                          includeFps
                          fallback={`${snapshot.timecode.ltc.tc || ''} · ${snapshot.timecode.ltc.fpsLabel || ''}`}
                        />
                      ) : snapshot.timecode.ltc.level > 0.01 ? (
                        'Unreadable'
                      ) : (
                        'No audio'
                      )}
                    </span>
                  </div>
                  <div className="tc-meter-track">
                    <div
                      className="tc-meter-fill"
                      style={{ clipPath: ltcMeterClipPath(snapshot.timecode.ltc.level) }}
                    />
                  </div>
                </div>
              )}

              {snapshot.artTimecode.length === 0 &&
                !snapshot.timecode.mtc.some((m) => m.seen) &&
                !snapshot.timecode.ltc && (
                  <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>
                    MIDI: {snapshot.timecode.midiInputs.length} input(s) · LTC: Off · Art-Net TC: Listening
                  </div>
                )}
            </div>
          </div>
        )}

        {sideTab === 'log' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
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

            <div className="log-tools">
              <div className="log-search-wrap">
                <Search size={12} color="var(--text-dim)" />
                <input
                  type="text"
                  className="input-bare log-search-input"
                  placeholder="Filter events or IP..."
                  value={logQuery}
                  onChange={(e) => onChangeLogQuery(e.target.value)}
                />
                {logQuery && (
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    style={{ padding: '1px 4px' }}
                    onClick={() => onChangeLogQuery('')}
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
                title="Save matching events as TXT"
              >
                <Download size={12} /> TXT
              </button>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                disabled={filteredEvents.length === 0}
                onClick={() => onExportLog('csv', filteredEvents)}
                title="Save matching events as CSV"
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

            <ul className="event-list" style={{ maxHeight: 'none' }}>
              {filteredEvents.length === 0 ? (
                <li style={{ color: 'var(--text-dim)', fontSize: 12 }}>No matching events yet.</li>
              ) : (
                <>
                  {filteredEvents.slice(0, 150).map((ev) => (
                    <li key={ev.id} className={`event-item sev-${ev.severity}`}>
                      <span className="event-time">
                        {new Date(ev.timestamp).toLocaleTimeString()}
                      </span>
                      <span>{ev.message}</span>
                    </li>
                  ))}
                  {filteredEvents.length > 150 && (
                    <li className="event-trunc-note">
                      Showing newest 150 of {filteredEvents.length} matching events (Export saves all)
                    </li>
                  )}
                </>
              )}
            </ul>
          </div>
        )}
      </div>
    </aside>
  );
});
