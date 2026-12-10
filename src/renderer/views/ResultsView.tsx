import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Crosshair,
  Download,
  FileText,
  Map as MapIcon,
  RefreshCw,
  RotateCcw,
  Server,
  ShieldAlert,
  X,
} from 'lucide-react';
import {
  filterFindingsForRigProfile,
  partitionDismissibleFindings,
} from '../../shared/alerts';
import type {
  DiagnosticCategoryId,
  DiagnosticFinding,
  DiagnosticSeverity,
  DmxSubscription,
  MonitorSnapshot,
  ReportFormat,
} from '../../shared/types';
import { LiveTimecodeText } from '../components/LiveTimecodeText';
import type { LiveTcSource } from '../timecode/timecodeManager';

interface ResultsViewProps {
  snapshot: MonitorSnapshot;
  extraFindings?: DiagnosticFinding[];
  dismissedWarnings?: string[];
  rigProfile?: 'all' | 'lighting';
  onToggleRigProfile?: () => void;
  onDismissWarning?: (id: string) => void;
  onRestoreWarning?: (id: string) => void;
  onRestoreWarnings?: () => void;
  onRunAgain: () => void;
  onOpenSignalMap: () => void;
  onLocateOnMap?: (ip: string) => void;
  onOpenDevices: () => void;
  onJumpToDevice?: (ip: string) => void;
  onExportReport: (format: ReportFormat) => void;
  onInspectDmx?: (sub: DmxSubscription) => void;
  onOpenTimecode?: () => void;
}

function bannerMeta(sev: DiagnosticSeverity): { title: string; subtitle: string } {
  switch (sev) {
    case 'problem':
      return {
        title: 'Action Required — Network or Protocol Issues Detected',
        subtitle: 'Resolve critical problems below before show start.',
      };
    case 'warn':
      return {
        title: 'Warnings Found — Review Before Show',
        subtitle: 'The network is up, but one or more configuration warnings were detected.',
      };
    default:
      return {
        title: 'Network Ready for Show',
        subtitle: 'Adapter, subnet, conflict checks, and active show protocols look healthy.',
      };
  }
}

interface SenderRow {
  source: string;
  protocol: string;
  detail: string;
  rate: string;
  state: 'ok' | 'warn' | 'problem';
  dmx?: DmxSubscription;
  isTimecode?: boolean;
  liveTcSource?: LiveTcSource;
}

export const ResultsView: React.FC<ResultsViewProps> = ({
  snapshot,
  extraFindings = [],
  dismissedWarnings = [],
  rigProfile = 'all',
  onToggleRigProfile,
  onDismissWarning,
  onRestoreWarning,
  onRestoreWarnings,
  onRunAgain,
  onOpenSignalMap,
  onLocateOnMap,
  onOpenDevices,
  onJumpToDevice,
  onExportReport,
  onInspectDmx,
  onOpenTimecode,
}) => {
  const [selectedCategory, setSelectedCategory] = useState<DiagnosticCategoryId | 'all'>('all');
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [dismissedOpen, setDismissedOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const exportWrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!exportOpen) return undefined;
    const onDocDown = (e: MouseEvent) => {
      if (exportWrapRef.current && !exportWrapRef.current.contains(e.target as Node)) {
        setExportOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        setExportOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocDown);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('mousedown', onDocDown);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [exportOpen]);

  const {
    active: activeFindings,
    dismissed: dismissedFindings,
    overallSeverity: effectiveSeverity,
  } = useMemo(
    () =>
      partitionDismissibleFindings(
        filterFindingsForRigProfile(
          [...snapshot.findings, ...extraFindings],
          rigProfile,
        ),
        dismissedWarnings,
      ),
    [dismissedWarnings, extraFindings, rigProfile, snapshot.findings],
  );

  const visibleCategories = useMemo(() => {
    if (rigProfile !== 'lighting') return snapshot.categories;
    return snapshot.categories.filter(
      (cat) =>
        cat.id !== 'sound' ||
        activeFindings.some((f) => f.category === 'sound') ||
        dismissedFindings.some((f) => f.category === 'sound'),
    );
  }, [activeFindings, dismissedFindings, rigProfile, snapshot.categories]);

  const effectiveCategory: DiagnosticCategoryId | 'all' =
    selectedCategory !== 'all' && !visibleCategories.some((c) => c.id === selectedCategory)
      ? 'all'
      : selectedCategory;

  useEffect(() => {
    if (effectiveCategory !== selectedCategory) {
      setSelectedCategory('all');
    }
  }, [effectiveCategory, selectedCategory]);

  const filteredFindings = useMemo(() => {
    if (effectiveCategory === 'all') return activeFindings;
    return activeFindings.filter((f) => f.category === effectiveCategory);
  }, [activeFindings, effectiveCategory]);

  const filteredDismissedCount = useMemo(() => {
    if (effectiveCategory === 'all') return dismissedFindings.length;
    return dismissedFindings.filter((f) => f.category === effectiveCategory).length;
  }, [dismissedFindings, effectiveCategory]);

  const senderRows = useMemo<SenderRow[]>(() => {
    const rows: SenderRow[] = [];
    const devName = (ip: string) => snapshot.devices.find((d) => d.ip === ip)?.displayName || ip;

    for (const f of snapshot.artnetFlows) {
      rows.push({
        source: `${devName(f.src)} (${f.src})`,
        protocol: 'Art-Net DMX',
        detail: `Universe ${f.universe}${f.seqJumps ? ` (${f.seqJumps} seq jumps)` : ''}`,
        rate: f.active ? `${f.rate} Hz` : 'Stopped',
        state: f.active ? 'ok' : 'warn',
        dmx: { protocol: 'artnet', universe: f.universe, src: f.src },
      });
    }
    for (const f of snapshot.sacnFlows) {
      rows.push({
        source: `${f.name || devName(f.src)} (${f.src})`,
        protocol: 'sACN (E1.31)',
        detail: `Universe ${f.universe} · Priority ${f.priority}`,
        rate: f.active ? `${f.rate} Hz` : 'Stopped',
        state: f.active ? 'ok' : 'warn',
        dmx: { protocol: 'sacn', universe: f.universe, src: f.src, cid: f.cid },
      });
    }
    for (const c of snapshot.ptpClocks) {
      rows.push({
        source: `${devName(c.src)} (${c.src})`,
        protocol: c.version === 1 ? 'Dante PTPv1' : 'AES67 PTPv2',
        detail: `Domain ${c.domain}${c.grandmaster ? ` · GM ${c.grandmaster}` : ''}`,
        rate: c.stopped ? 'Stopped' : 'Clock Leader',
        state: c.stopped ? 'warn' : 'ok',
      });
    }
    for (const s of snapshot.sapStreams) {
      rows.push({
        source: s.origin,
        protocol: 'SAP / AES67',
        detail: `${s.name}${s.format ? ` · ${s.format}` : ''}`,
        rate: s.group ? `${s.group}:${s.port ?? ''}` : 'Announced',
        state: 'ok',
      });
    }
    for (const f of snapshot.oscFlows) {
      rows.push({
        source: `${devName(f.src)} (${f.src})`,
        protocol: `OSC (UDP ${f.port})`,
        detail: f.addresses.slice(0, 2).join(', ') || '/',
        rate: f.active ? `${f.rate} msg/s` : 'Quiet',
        state: f.active ? 'ok' : 'warn',
      });
    }
    for (const c of snapshot.citpPeers) {
      rows.push({
        source: `${c.name || devName(c.src)} (${c.src})`,
        protocol: 'CITP',
        detail: c.kind || 'Peer',
        rate: c.state || 'Online',
        state: 'ok',
      });
    }
    for (const p of snapshot.psnFlows) {
      rows.push({
        source: `${p.name || devName(p.src)} (${p.src})`,
        protocol: 'PosiStageNet',
        detail: `${p.trackers} tracker(s)`,
        rate: p.age < 3000 ? 'Active' : 'Quiet',
        state: p.age < 3000 ? 'ok' : 'warn',
      });
    }
    for (const a of snapshot.artTimecode) {
      const live = a.age < 3000;
      rows.push({
        source: `${devName(a.src)} (${a.src})`,
        protocol: 'Art-Net Timecode',
        detail: a.tc,
        rate: live ? `${a.fps} fps` : 'Stopped',
        state: live ? 'ok' : 'warn',
        isTimecode: true,
        liveTcSource: live ? { kind: 'arttc', src: a.src } : undefined,
      });
    }
    for (const m of snapshot.timecode.mtc.filter((x) => x.seen)) {
      rows.push({
        source: m.name,
        protocol: 'MTC (MIDI)',
        detail: m.tc || '—',
        rate: m.running ? m.fpsLabel || 'Running' : 'Stopped',
        state: m.running ? (m.jumpsRecent ? 'warn' : 'ok') : 'warn',
        isTimecode: true,
        liveTcSource: m.running ? { kind: 'mtc', name: m.name } : undefined,
      });
    }
    if (snapshot.timecode.ltc) {
      const l = snapshot.timecode.ltc;
      rows.push({
        source: l.deviceLabel,
        protocol: 'LTC (Audio)',
        detail: l.tc || (l.level > 0.01 ? 'Signal unreadable' : 'No signal'),
        rate: l.running ? l.fpsLabel || 'Running' : 'Idle',
        state: l.running ? (l.jumpsRecent ? 'warn' : 'ok') : 'warn',
        isTimecode: true,
        liveTcSource: l.running ? { kind: 'ltc' } : undefined,
      });
    }

    return rows;
  }, [snapshot]);

  const banner = bannerMeta(effectiveSeverity);

  const toggleExpand = (id: string, defaultExpanded: boolean) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !(prev[id] ?? defaultExpanded) }));
  };

  const allExpanded =
    filteredFindings.length > 0 &&
    filteredFindings.every((f) => expandedIds[f.id] ?? f.severity === 'problem');

  const setAllExpanded = (expand: boolean) => {
    setExpandedIds((prev) => {
      const next = { ...prev };
      for (const f of filteredFindings) next[f.id] = expand;
      return next;
    });
  };

  const deviceByIp = useMemo(() => {
    const map = new Map<string, string>();
    for (const d of snapshot.devices) {
      if (d.displayName && d.displayName !== d.ip) {
        map.set(d.ip, d.displayName);
      }
    }
    return map;
  }, [snapshot.devices]);

  const activeUniverses =
    new Set(snapshot.artnetFlows.filter((f) => f.active).map((f) => `a:${f.universe}`)).size +
    new Set(snapshot.sacnFlows.filter((f) => f.active).map((f) => `s:${f.universe}`)).size;
  const onlineCount = snapshot.devices.filter((d) => d.online && !d.danteOffline).length;

  return (
    <div className="main-content">
      <section className={`readiness-banner ${effectiveSeverity}`}>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 14 }}>
          {effectiveSeverity === 'problem' ? (
            <ShieldAlert size={30} color="var(--problem)" />
          ) : effectiveSeverity === 'warn' ? (
            <AlertTriangle size={30} color="var(--warn)" />
          ) : (
            <CheckCircle2 size={30} color="var(--ok)" />
          )}
          <div>
            <h1 style={{ fontSize: 22, margin: 0, display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <span>{banner.title}</span>
              {snapshot.adapterOffline && (
                <span className="badge badge-problem">ADAPTER DISCONNECTED</span>
              )}
            </h1>
            <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>
              {banner.subtitle}
              {snapshot.scan && (
                <span className="mono" style={{ marginLeft: 10, fontSize: 12 }}>
                  [{snapshot.scan.scannedRanges.join(', ')}]
                </span>
              )}
            </div>
            <div className="kpi-strip">
              <span className="kpi-chip">
                Online <strong>{onlineCount}/{snapshot.devices.length}</strong>
              </span>
              <span className="kpi-chip">
                Findings <strong>{activeFindings.length}</strong>
              </span>
              <span className="kpi-chip">
                Active Universes <strong>{activeUniverses}</strong>
              </span>
            </div>
          </div>
        </div>

        <div className="banner-actions">
          <button type="button" className="btn btn-primary" onClick={onOpenSignalMap}>
            <MapIcon size={15} />
            Open Signal Map
          </button>
          <button type="button" className="btn" onClick={onRunAgain}>
            <RefreshCw size={14} />
            Rescan
          </button>
          <div className="export-dropdown-wrap" ref={exportWrapRef}>
            <button
              type="button"
              className="btn btn-ghost"
              aria-expanded={exportOpen}
              aria-haspopup="menu"
              onClick={() => setExportOpen((v) => !v)}
            >
              <Download size={14} />
              Export
              <ChevronDown size={13} />
            </button>
            {exportOpen && (
              <div className="export-dropdown-menu" role="menu">
                <button
                  type="button"
                  role="menuitem"
                  className="export-dropdown-item"
                  onClick={() => {
                    setExportOpen(false);
                    onExportReport('pdf');
                  }}
                >
                  <FileText size={13} /> Export PDF Report
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="export-dropdown-item"
                  onClick={() => {
                    setExportOpen(false);
                    onExportReport('json');
                  }}
                >
                  <Download size={13} /> Export JSON Data
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="export-dropdown-item"
                  onClick={() => {
                    setExportOpen(false);
                    onExportReport('txt');
                  }}
                >
                  <Download size={13} /> Export TXT Summary
                </button>
              </div>
            )}
          </div>
        </div>
      </section>

      <section className="category-grid">
        {visibleCategories.map((cat) => {
          const isActive = effectiveCategory === cat.id;
          const catActive = activeFindings.filter((f) => f.category === cat.id);
          const catSeverity: DiagnosticSeverity = catActive.some((f) => f.severity === 'problem')
            ? 'problem'
            : catActive.some((f) => f.severity === 'warn')
              ? 'warn'
              : catActive.some((f) => f.severity === 'info')
                ? 'info'
                : 'ok';
          const catHeadline =
            catActive.length > 0
              ? catActive[0].title
              : dismissedFindings.some((f) => f.category === cat.id)
                ? 'Warnings dismissed'
                : cat.headline;
          const isIdle = catSeverity === 'ok' && /^(no |quiet|idle)/i.test(catHeadline);
          return (
            <button
              key={cat.id}
              type="button"
              className={`cat-card ${isActive ? 'active' : ''} ${isIdle ? 'is-idle' : ''}`}
              aria-pressed={isActive}
              onClick={() => setSelectedCategory((prev) => (prev === cat.id ? 'all' : cat.id))}
            >
              <div className="cat-top">
                <span className="cat-title">{cat.title}</span>
                <span className={`badge badge-${catSeverity}`}>
                  {catActive.length > 0 && catSeverity !== 'ok'
                    ? `${catActive.length} ${catSeverity.toUpperCase()}`
                    : catSeverity.toUpperCase()}
                </span>
              </div>
              <div className="cat-sub">{cat.subtitle}</div>
              <div className="cat-headline">{catHeadline}</div>
            </button>
          );
        })}
      </section>

      <div className="section-head" style={{ marginTop: 6 }}>
        <h2 style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span>Diagnostic Findings ({filteredFindings.length})</span>
          {(onToggleRigProfile || filteredFindings.length > 1 || effectiveCategory !== 'all') && (
            <div className="conn-tool-group">
              {onToggleRigProfile && (
                <button
                  type="button"
                  className={`conn-tool-btn ${rigProfile === 'lighting' ? 'is-active' : ''}`}
                  onClick={onToggleRigProfile}
                  title={
                    rigProfile === 'lighting'
                      ? 'Lighting Focus active (Lighting, OSC & Switches) — click to show all categories'
                      : 'Hide idle Sound noise when focusing on Lighting & OSC'
                  }
                >
                  <span>{rigProfile === 'lighting' ? 'Lighting Focus' : 'All Systems'}</span>
                </button>
              )}
              {filteredFindings.length > 1 && (
                <button
                  type="button"
                  className="conn-tool-btn"
                  onClick={() => setAllExpanded(!allExpanded)}
                >
                  <span>{allExpanded ? 'Collapse all' : 'Expand all'}</span>
                </button>
              )}
              {effectiveCategory !== 'all' && (
                <button
                  type="button"
                  className="conn-tool-btn"
                  onClick={() => setSelectedCategory('all')}
                >
                  <span>Show All Categories</span>
                </button>
              )}
            </div>
          )}
        </h2>
      </div>

      {filteredFindings.length === 0 ? (
        <div className="panel-card" style={{ marginBottom: 16, color: 'var(--text-muted)' }}>
          {filteredDismissedCount > 0
            ? `No active alerts — ${filteredDismissedCount} warning(s) dismissed below.`
            : 'No findings in this category — everything looks clean.'}
        </div>
      ) : (
        <div className="findings-list">
          {filteredFindings.map((f) => {
            const defaultExpanded = f.severity === 'problem';
            const expanded = expandedIds[f.id] ?? defaultExpanded;
            const ips = f.affectedIps?.filter(Boolean) || [];
            return (
              <div key={f.id} className={`finding-card sev-${f.severity}`}>
                <div className="finding-header-row">
                  <button
                    type="button"
                    className="finding-toggle"
                    aria-expanded={expanded}
                    onClick={() => toggleExpand(f.id, defaultExpanded)}
                  >
                    <div className="finding-title-row">
                      <span className={`badge badge-${f.severity}`}>{f.severity.toUpperCase()}</span>
                      <strong>{f.title}</strong>
                    </div>
                    {expanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                  </button>
                  {f.severity !== 'problem' && onDismissWarning && (
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost finding-dismiss-btn"
                      title="Dismiss this warning for this show"
                      onClick={() => onDismissWarning(f.id)}
                    >
                      <X size={12} /> Dismiss
                    </button>
                  )}
                  {(() => {
                    const m = /^switch-port-down-(\d+\.\d+\.\d+\.\d+)-(\d+)$/.exec(f.id);
                    if (!m) return null;
                    return (
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost finding-dismiss-btn"
                        title="Acknowledge intentional unplug and clear red LED on switch"
                        onClick={() =>
                          void window.stageMonitor?.acknowledgeSwitchPort?.(m[1], Number(m[2]))
                        }
                      >
                        Mark Unplugged
                      </button>
                    );
                  })()}
                </div>
                <div style={{ marginTop: 6, color: 'var(--text-muted)', fontSize: 13 }}>
                  {f.summary}
                </div>
                {(ips.length > 0 || (f.category === 'timecode' && onOpenTimecode)) && (
                  <div className="finding-affected-row">
                    {ips.map((ip) => {
                      const label = deviceByIp.get(ip);
                      return (
                        <div key={ip} className="affected-ip-group">
                          {onLocateOnMap ? (
                            <button
                              type="button"
                              className="affected-ip-chip"
                              onClick={() => onLocateOnMap(ip)}
                              title={`Locate ${label || ip} on Signal Map`}
                            >
                              <Crosshair size={11} />
                              <span>{label ? `${label} · ` : ''}</span>
                              <span className="mono">{ip}</span>
                            </button>
                          ) : (
                            <span className="affected-ip-chip is-static">
                              <span>{label ? `${label} · ` : ''}</span>
                              <span className="mono">{ip}</span>
                            </span>
                          )}
                          {onJumpToDevice && (
                            <button
                              type="button"
                              className="affected-ip-subbtn"
                              onClick={() => onJumpToDevice(ip)}
                              title={`Filter ${ip} in Devices tab`}
                              aria-label={`View ${ip} in Devices`}
                            >
                              <Server size={11} />
                            </button>
                          )}
                        </div>
                      );
                    })}
                    {f.category === 'timecode' && onOpenTimecode && (
                      <button
                        type="button"
                        className="affected-ip-chip"
                        onClick={onOpenTimecode}
                        title="Open Timecode Monitor & Inputs"
                      >
                        <Clock size={11} />
                        <span>Open Timecode Monitor</span>
                      </button>
                    )}
                  </div>
                )}
                {expanded && (
                  <div className="finding-body">
                    <div>
                      <strong style={{ color: 'var(--text)' }}>Why this matters: </strong>
                      {f.why}
                    </div>
                    <div style={{ marginTop: 8 }}>
                      <strong style={{ color: 'var(--text)' }}>Recommended actions:</strong>
                      <ol>
                        {f.remediation.map((step, idx) => (
                          <li key={idx}>{step}</li>
                        ))}
                      </ol>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {dismissedFindings.length > 0 && (
        <div className="dismissed-drawer">
          <div className="dismissed-drawer-head">
            <button
              type="button"
              className="finding-toggle"
              aria-expanded={dismissedOpen}
              onClick={() => setDismissedOpen((v) => !v)}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontWeight: 600 }}>
                {dismissedOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                Dismissed Warnings ({dismissedFindings.length})
              </span>
            </button>
            {onRestoreWarnings && (
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={onRestoreWarnings}
                title="Restore all dismissed warnings and info notices"
              >
                <RotateCcw size={12} />
                Restore all
              </button>
            )}
          </div>
          {dismissedOpen && (
            <div className="dismissed-drawer-list">
              {dismissedFindings.map((f) => (
                <div key={f.id} className="dismissed-item">
                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                      <span className={`badge badge-${f.severity}`}>{f.severity.toUpperCase()}</span>
                      <strong style={{ fontSize: 13 }}>{f.title}</strong>
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 3 }}>
                      {f.summary}
                    </div>
                  </div>
                  {onRestoreWarning && (
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      onClick={() => onRestoreWarning(f.id)}
                      title={`Restore "${f.title}"`}
                    >
                      <RotateCcw size={12} /> Restore
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="panel-card" style={{ marginBottom: 24 }}>
        <h2>Who Is Sending What ({senderRows.length})</h2>
        {senderRows.length === 0 ? (
          <p style={{ margin: 0, color: 'var(--text-muted)' }}>
            No live Art-Net, sACN, Dante/PTP, OSC, CITP, PSN, or Timecode streams heard yet.
          </p>
        ) : (
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Source</th>
                  <th>Protocol</th>
                  <th>Detail</th>
                  <th>Rate / State</th>
                </tr>
              </thead>
              <tbody>
                {senderRows.map((row, i) => (
                  <tr key={`${row.protocol}-${row.source}-${i}`}>
                    <td>{row.source}</td>
                    <td>{row.protocol}</td>
                    <td className="mono">
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        {row.liveTcSource ? (
                          <LiveTimecodeText source={row.liveTcSource} fallback={row.detail} />
                        ) : (
                          <span>{row.detail}</span>
                        )}
                        {row.dmx && onInspectDmx && (
                          <button
                            type="button"
                            className="pill-btn"
                            style={{ padding: '1px 7px', fontSize: 11 }}
                            onClick={() => onInspectDmx(row.dmx!)}
                          >
                            DMX
                          </button>
                        )}
                        {row.isTimecode && onOpenTimecode && (
                          <button
                            type="button"
                            className="pill-btn"
                            style={{ padding: '1px 7px', fontSize: 11 }}
                            onClick={onOpenTimecode}
                          >
                            Timecode
                          </button>
                        )}
                      </div>
                    </td>
                    <td>
                      <span className={`badge badge-${row.state}`}>{row.rate}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="panel-card" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <strong>{snapshot.devices.length} Discovered Device(s)</strong>
          <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
            Manage custom labels, pinned devices, protocol listeners, and live reachability in the
            Devices tab.
          </div>
        </div>
        <button type="button" className="btn" onClick={onOpenDevices}>
          <Server size={14} />
          Open Devices Tab
        </button>
      </div>
    </div>
  );
};
