import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  FileText,
  Map as MapIcon,
  RefreshCw,
  RotateCcw,
  Server,
  ShieldAlert,
  X,
} from 'lucide-react';
import { partitionDismissibleFindings } from '../../shared/alerts';
import type {
  DiagnosticCategoryId,
  DiagnosticFinding,
  DiagnosticSeverity,
  DmxSubscription,
  MonitorSnapshot,
  ReportFormat,
} from '../../shared/types';

interface ResultsViewProps {
  snapshot: MonitorSnapshot;
  extraFindings?: DiagnosticFinding[];
  dismissedWarnings?: string[];
  onDismissWarning?: (id: string) => void;
  onRestoreWarnings?: () => void;
  onRunAgain: () => void;
  onOpenSignalMap: () => void;
  onOpenDevices: () => void;
  onExportReport: (format: ReportFormat) => void;
  onInspectDmx?: (sub: DmxSubscription) => void;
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
}

export const ResultsView: React.FC<ResultsViewProps> = ({
  snapshot,
  extraFindings = [],
  dismissedWarnings = [],
  onDismissWarning,
  onRestoreWarnings,
  onRunAgain,
  onOpenSignalMap,
  onOpenDevices,
  onExportReport,
  onInspectDmx,
}) => {
  const [selectedCategory, setSelectedCategory] = useState<DiagnosticCategoryId | 'all'>('all');
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

  const {
    active: activeFindings,
    dismissed: dismissedFindings,
    overallSeverity: effectiveSeverity,
  } = useMemo(
    () =>
      partitionDismissibleFindings(
        [...snapshot.findings, ...extraFindings],
        dismissedWarnings,
      ),
    [dismissedWarnings, extraFindings, snapshot.findings],
  );

  const filteredFindings = useMemo(() => {
    if (selectedCategory === 'all') return activeFindings;
    return activeFindings.filter((f) => f.category === selectedCategory);
  }, [activeFindings, selectedCategory]);

  const filteredDismissedCount = useMemo(() => {
    if (selectedCategory === 'all') return dismissedFindings.length;
    return dismissedFindings.filter((f) => f.category === selectedCategory).length;
  }, [dismissedFindings, selectedCategory]);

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
      rows.push({
        source: `${devName(a.src)} (${a.src})`,
        protocol: 'Art-Net Timecode',
        detail: a.tc,
        rate: a.age < 3000 ? `${a.fps} fps` : 'Stopped',
        state: a.age < 3000 ? 'ok' : 'warn',
      });
    }
    for (const m of snapshot.timecode.mtc.filter((x) => x.seen)) {
      rows.push({
        source: m.name,
        protocol: 'MTC (MIDI)',
        detail: m.tc || '—',
        rate: m.running ? m.fpsLabel || 'Running' : 'Stopped',
        state: m.running ? (m.jumpsRecent ? 'warn' : 'ok') : 'warn',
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
      });
    }

    return rows;
  }, [snapshot]);

  const banner = bannerMeta(effectiveSeverity);

  const toggleExpand = (id: string, defaultExpanded: boolean) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !(prev[id] ?? defaultExpanded) }));
  };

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
            <h1 style={{ fontSize: 22, margin: 0 }}>{banner.title}</h1>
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
          <button type="button" className="btn btn-ghost" onClick={() => onExportReport('pdf')}>
            <FileText size={14} />
            PDF
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => onExportReport('json')}>
            <Download size={14} />
            JSON
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => onExportReport('txt')}>
            <Download size={14} />
            TXT
          </button>
        </div>
      </section>

      <section className="category-grid">
        {snapshot.categories.map((cat) => {
          const isActive = selectedCategory === cat.id;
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
                <span className={`badge badge-${catSeverity}`}>{catSeverity.toUpperCase()}</span>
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
          {dismissedFindings.length > 0 && onRestoreWarnings && (
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={onRestoreWarnings}
              title="Restore all dismissed warnings and info notices"
            >
              <RotateCcw size={12} />
              Restore {dismissedFindings.length} dismissed
            </button>
          )}
          {selectedCategory !== 'all' && (
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() => setSelectedCategory('all')}
            >
              Show All Categories
            </button>
          )}
        </h2>
      </div>

      {filteredFindings.length === 0 ? (
        <div className="panel-card" style={{ marginBottom: 24, color: 'var(--text-muted)' }}>
          {filteredDismissedCount > 0
            ? `No active alerts — ${filteredDismissedCount} warning(s) dismissed.`
            : 'No findings in this category — everything looks clean.'}
        </div>
      ) : (
        <div className="findings-list">
          {filteredFindings.map((f) => {
            const defaultExpanded = f.severity === 'problem';
            const expanded = expandedIds[f.id] ?? defaultExpanded;
            return (
              <div key={f.id} className={`finding-card sev-${f.severity}`}>
                <div
                  className="finding-header"
                  role="button"
                  tabIndex={0}
                  aria-expanded={expanded}
                  onClick={() => toggleExpand(f.id, defaultExpanded)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      toggleExpand(f.id, defaultExpanded);
                    }
                  }}
                >
                  <div className="finding-title-row">
                    <span className={`badge badge-${f.severity}`}>{f.severity.toUpperCase()}</span>
                    <strong>{f.title}</strong>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    {f.severity !== 'problem' && onDismissWarning && (
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost"
                        title="Dismiss this warning for this show"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDismissWarning(f.id);
                        }}
                      >
                        <X size={12} /> Dismiss
                      </button>
                    )}
                    {expanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                  </div>
                </div>
                <div style={{ marginTop: 6, color: 'var(--text-muted)', fontSize: 13 }}>
                  {f.summary}
                </div>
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
                        <span>{row.detail}</span>
                        {row.dmx && onInspectDmx && (
                          <button
                            type="button"
                            className="pill-btn"
                            style={{ padding: '1px 7px', fontSize: 10.5 }}
                            onClick={() => onInspectDmx(row.dmx!)}
                          >
                            DMX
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
