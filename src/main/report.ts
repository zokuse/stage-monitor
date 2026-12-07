import { partitionDismissibleFindings } from '../shared/alerts';
import type { MonitorSnapshot, ShowLayout } from '../shared/types';

function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => {
    switch (ch) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      case "'":
        return '&#39;';
      default:
        return ch;
    }
  });
}

function formatDate(ts: number): string {
  return new Date(ts).toLocaleString();
}

function resolveEndpointName(id: string, snap: MonitorSnapshot, layout?: ShowLayout): string {
  const dev = snap.devices.find((d) => d.ip === id);
  if (dev) return dev.displayName;
  if (layout) {
    for (const r of layout.racks || []) {
      if (r.id === id) return r.name;
      const u = r.units.find((x) => x.id === id);
      if (u) return `${r.name} · ${u.name}`;
    }
  }
  return id;
}

function formatProtocolStatus(pr: MonitorSnapshot['protocols'][number]): string {
  const errText = pr.errors.join('; ');
  if (!pr.listening && errText) {
    return /busy|use|eaddrinuse/i.test(errText) ? `IN USE (${errText})` : `BLOCKED (${errText})`;
  }
  if (pr.age !== null && pr.age < 3000) {
    return `ACTIVE (${pr.rate}/s)`;
  }
  if (pr.total > 0) {
    return `SEEN (${pr.total} packets)`;
  }
  return 'LISTENING';
}

export function buildTextReport(snap: MonitorSnapshot, layout?: ShowLayout): string {
  const { active: activeFindings, dismissed: dismissedFindings, overallSeverity } =
    partitionDismissibleFindings(snap.findings, layout?.dismissedWarnings);
  const lines: string[] = [];
  lines.push('StageMonitor — Pre-Show & Live Network Report');
  lines.push(`Generated: ${formatDate(snap.now)}`);
  lines.push(`Overall Status: ${overallSeverity.toUpperCase()}`);
  if (snap.iface) {
    lines.push(
      `Adapter: ${snap.iface.label} (${snap.iface.address}/${snap.iface.prefix}, MAC ${snap.iface.mac})${snap.adapterOffline ? ' [LINK LOST]' : ''}`,
    );
  }
  if (snap.scan) {
    lines.push(`Swept Ranges: ${snap.scan.scannedRanges.join(', ')}`);
  }
  lines.push('');

  lines.push('=== FINDINGS ===');
  if (activeFindings.length === 0) {
    lines.push(
      dismissedFindings.length > 0
        ? `No active issues detected (${dismissedFindings.length} dismissed warning(s)).`
        : 'No issues or warnings detected.',
    );
  } else {
    for (const f of activeFindings) {
      lines.push(`[${f.severity.toUpperCase()}] ${f.title}`);
      lines.push(`  Summary: ${f.summary}`);
      lines.push(`  Why: ${f.why}`);
      for (const step of f.remediation) {
        lines.push(`  - ${step}`);
      }
      lines.push('');
    }
  }
  if (dismissedFindings.length > 0) {
    lines.push('Dismissed Warnings:');
    for (const f of dismissedFindings) {
      lines.push(`  [DISMISSED ${f.severity.toUpperCase()}] ${f.title}`);
    }
    lines.push('');
  }

  lines.push('=== LIGHTING UNIVERSES (ART-NET / SACN) ===');
  if (snap.artnetFlows.length === 0 && snap.sacnFlows.length === 0) {
    lines.push('No Art-Net or sACN DMX flows observed.');
  } else {
    for (const f of snap.artnetFlows) {
      lines.push(`Art-Net U${f.universe} | src ${f.src} | ${f.rate} Hz | ${f.active ? 'ACTIVE' : 'STOPPED'}`);
    }
    for (const f of snap.sacnFlows) {
      lines.push(
        `sACN U${f.universe} | ${f.name || f.src} (${f.src}) | prio ${f.priority} | ${f.rate} Hz | ${f.active ? 'ACTIVE' : 'STOPPED'}`,
      );
    }
  }
  lines.push('');

  lines.push('=== SOUND & PTP CLOCKS ===');
  for (const c of snap.ptpClocks) {
    lines.push(`PTPv${c.version} domain ${c.domain} | leader ${c.src} | ${c.stopped ? 'STOPPED' : 'ACTIVE'}`);
  }
  for (const s of snap.sapStreams) {
    lines.push(`SAP "${s.name}" from ${s.origin} -> ${s.group || '-'}:${s.port || '-'} (${s.format || ''})`);
  }
  lines.push('');

  lines.push('=== TIMECODE ===');
  for (const m of snap.timecode.mtc) {
    lines.push(`MTC ${m.name}: ${m.running ? `${m.tc} (${m.fpsLabel})` : 'stopped'}`);
  }
  if (snap.timecode.ltc) {
    const l = snap.timecode.ltc;
    lines.push(`LTC ${l.deviceLabel}: ${l.running ? `${l.tc} (${l.fpsLabel})` : 'no lock'}`);
  }
  for (const a of snap.artTimecode) {
    lines.push(`Art-Net TC ${a.src}: ${a.tc} (${a.fps} fps)`);
  }
  lines.push('');

  lines.push('=== DISCOVERED DEVICES ===');
  for (const d of snap.devices) {
    const vendor = d.vendor || 'Unknown vendor';
    const latency = d.latencyMs !== null ? `${d.latencyMs} ms` : '-';
    const subnet = d.onAnyAdapterSubnet ? 'on-subnet' : 'OFF-SUBNET';
    lines.push(
      `${d.ip.padEnd(16)} ${d.displayName} (${d.mac || 'no MAC'}) | ${d.department}/${d.kind} | ${vendor} | ${d.online && !d.danteOffline ? 'ONLINE' : 'OFFLINE'} | ${latency} | ${subnet}`,
    );
  }
  lines.push('');

  if (snap.switches.length > 0) {
    lines.push('=== MANAGED SWITCHES (SNMP) ===');
    for (const sw of snap.switches) {
      const upCount = sw.ports.filter((p) => p.up).length;
      lines.push(`${sw.name || sw.ip} (${sw.ip}): ${sw.ok ? `${upCount}/${sw.ports.length} ports up` : sw.error}`);
    }
    lines.push('');
  }

  lines.push('=== PROTOCOL LISTENERS ===');
  for (const pr of snap.protocols) {
    lines.push(`${pr.key.padEnd(30)} ${formatProtocolStatus(pr).padEnd(20)} ${pr.where}`);
  }

  if (layout && (layout.racks.length > 0 || layout.cables.length > 0)) {
    lines.push('');
    lines.push('=== PATCH SHEET ===');
    for (const r of layout.racks) {
      lines.push(`Rack: ${r.name} (${r.size}U)`);
      r.units.forEach((u, idx) => {
        const fedBy = layout.cables
          .filter((c) => c.toId === u.id)
          .map((c) => `${resolveEndpointName(c.fromId, snap, layout)}${c.fromPort ? ` P${c.fromPort}` : ''}`)
          .join(', ');
        const outs = layout.cables
          .filter((c) => c.fromId === u.id)
          .map((c) => `${c.fromPort ? `P${c.fromPort} -> ` : ''}${resolveEndpointName(c.toId, snap, layout)}`)
          .join(', ');
        lines.push(
          `  ${idx + 1}U | ${u.name} (${u.type}${u.linkedIp ? ` · ${u.linkedIp}` : ''}) | Fed by: ${fedBy || '-'} | Outs: ${outs || '-'}`,
        );
      });
    }
    if (layout.cables.length > 0) {
      lines.push('Cables:');
      for (const c of layout.cables) {
        const from = resolveEndpointName(c.fromId, snap, layout) + (c.fromPort ? ` P${c.fromPort}` : '');
        const to = resolveEndpointName(c.toId, snap, layout) + (c.toPort ? ` P${c.toPort}` : '');
        lines.push(`  [${c.signal.toUpperCase()}] ${from} -> ${to}${c.label ? ` (${c.label})` : ''}`);
      }
    }
  }

  return lines.join('\n');
}

export function buildPdfHtmlReport(snap: MonitorSnapshot, layout?: ShowLayout): string {
  const { active: activeFindings, dismissed: dismissedFindings, overallSeverity } =
    partitionDismissibleFindings(snap.findings, layout?.dismissedWarnings);
  const statusColor: Record<string, string> = {
    ok: '#15803d',
    info: '#1d4ed8',
    warn: '#b45309',
    problem: '#b91c1c',
  };

  const findingHtml =
    (activeFindings.length === 0
      ? `<p class="ok-box">${
          dismissedFindings.length > 0
            ? `All active pre-show checks passed (${dismissedFindings.length} dismissed warning(s)).`
            : 'All pre-show checks passed with zero warnings or errors.'
        }</p>`
      : activeFindings
          .map(
            (f) => `
      <div class="finding finding-${escapeHtml(f.severity)}">
        <div class="finding-head">
          <span class="pill pill-${escapeHtml(f.severity)}">${escapeHtml(f.severity.toUpperCase())}</span>
          <strong>${escapeHtml(f.title)}</strong>
        </div>
        <p>${escapeHtml(f.summary)}</p>
        <p class="muted"><strong>Why it matters:</strong> ${escapeHtml(f.why)}</p>
        <ul>${f.remediation.map((r) => `<li>${escapeHtml(r)}</li>`).join('')}</ul>
      </div>`,
          )
          .join('')) +
    (dismissedFindings.length > 0
      ? `<p class="muted" style="margin-top:8px"><strong>Dismissed warnings (${dismissedFindings.length}):</strong> ${dismissedFindings.map((f) => escapeHtml(f.title)).join(' · ')}</p>`
      : '');

  const deviceRows = snap.devices
    .map(
      (d) => `
    <tr>
      <td><strong>${escapeHtml(d.ip)}</strong>${d.isSelf ? ' <span class="tag">THIS PC</span>' : ''}</td>
      <td>${escapeHtml(d.displayName)}</td>
      <td>${escapeHtml(d.department)}</td>
      <td class="mono">${escapeHtml(d.mac || '—')}</td>
      <td>${escapeHtml(d.vendor || 'Unknown')}</td>
      <td>${d.online && !d.danteOffline ? '<span class="st-ok">Online</span>' : '<span class="st-bad">Offline</span>'}</td>
      <td>${d.onAnyAdapterSubnet ? 'Yes' : '<span class="st-warn">Off-subnet</span>'}</td>
    </tr>`,
    )
    .join('');

  const lightingRows = [
    ...snap.artnetFlows.map(
      (f) =>
        `<tr><td>Art-Net</td><td class="mono">U${f.universe}</td><td>${escapeHtml(f.src)}</td><td>${f.rate} Hz</td><td>${f.active ? 'Active' : 'Stopped'}</td></tr>`,
    ),
    ...snap.sacnFlows.map(
      (f) =>
        `<tr><td>sACN</td><td class="mono">U${f.universe}</td><td>${escapeHtml(f.name || f.src)} (prio ${f.priority})</td><td>${f.rate} Hz</td><td>${f.active ? 'Active' : 'Stopped'}</td></tr>`,
    ),
  ].join('');

  const listenerRows = snap.protocols
    .map(
      (pr) => `
    <tr>
      <td><strong>${escapeHtml(pr.key)}</strong></td>
      <td class="mono">${escapeHtml(pr.where)}</td>
      <td><strong>${escapeHtml(formatProtocolStatus(pr))}</strong></td>
    </tr>`,
    )
    .join('');

  let patchSheetHtml = '';
  if (layout && (layout.racks.length > 0 || layout.cables.length > 0)) {
    const rackBlocks = layout.racks
      .map((r) => {
        const rows = r.units
          .map((u, idx) => {
            const ins = layout.cables
              .filter((c) => c.toId === u.id)
              .map(
                (c) =>
                  `${resolveEndpointName(c.fromId, snap, layout)}${c.fromPort ? ` P${c.fromPort}` : ''}`,
              )
              .join(', ');
            const outs = layout.cables
              .filter((c) => c.fromId === u.id)
              .map(
                (c) =>
                  `${c.fromPort ? `P${c.fromPort} → ` : ''}${resolveEndpointName(c.toId, snap, layout)}`,
              )
              .join(' · ');
            return `<tr>
              <td class="mono">${idx + 1}U</td>
              <td><strong>${escapeHtml(u.name)}</strong>${u.linkedIp ? `<br><span class="mono muted">${escapeHtml(u.linkedIp)}</span>` : ''}</td>
              <td>${escapeHtml(u.type)}</td>
              <td>${escapeHtml(ins || '—')}</td>
              <td>${escapeHtml(outs || '—')}</td>
            </tr>`;
          })
          .join('');
        return `<h3>${escapeHtml(r.name)} (${r.size}U)</h3>
          <table><thead><tr><th>U</th><th>Unit</th><th>Type</th><th>Fed By</th><th>Outputs / Cables</th></tr></thead><tbody>${rows}</tbody></table>`;
      })
      .join('');

    const cableRows = layout.cables
      .map((c) => {
        const from =
          resolveEndpointName(c.fromId, snap, layout) + (c.fromPort ? ` P${c.fromPort}` : '');
        const to =
          resolveEndpointName(c.toId, snap, layout) + (c.toPort ? ` P${c.toPort}` : '');
        return `<tr><td>${escapeHtml(c.signal.toUpperCase())}</td><td>${escapeHtml(from)}</td><td>${escapeHtml(to)}</td><td>${escapeHtml(c.label || '—')}</td></tr>`;
      })
      .join('');

    patchSheetHtml = `<h2>Patch Sheet</h2>${rackBlocks}${
      cableRows
        ? `<h3>Cable Schedule (${layout.cables.length})</h3><table><thead><tr><th>Signal</th><th>From</th><th>To</th><th>Label</th></tr></thead><tbody>${cableRows}</tbody></table>`
        : ''
    }`;
  }

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>StageMonitor Report</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #111827; margin: 28px; font-size: 12px; line-height: 1.45; }
  h1 { margin: 0 0 4px 0; font-size: 20px; }
  h2 { margin: 20px 0 8px 0; font-size: 14px; border-bottom: 1px solid #e5e7eb; padding-bottom: 4px; }
  .meta { color: #4b5563; margin-bottom: 14px; }
  .banner { padding: 12px 14px; border-radius: 6px; color: #fff; font-weight: 600; margin-bottom: 14px; background: ${statusColor[overallSeverity] || '#374151'}; }
  .finding { border: 1px solid #e5e7eb; border-left: 4px solid #6b7280; border-radius: 4px; padding: 10px 12px; margin-bottom: 8px; page-break-inside: avoid; }
  .finding-problem { border-left-color: #b91c1c; background: #fef2f2; }
  .finding-warn { border-left-color: #b45309; background: #fffbeb; }
  .finding-info { border-left-color: #1d4ed8; background: #eff6ff; }
  .finding-head { display: flex; gap: 8px; align-items: center; margin-bottom: 4px; }
  .pill { font-size: 10px; font-weight: 700; padding: 2px 6px; border-radius: 3px; color: #fff; }
  .pill-problem { background: #b91c1c; }
  .pill-warn { background: #b45309; }
  .pill-info { background: #1d4ed8; }
  .pill-ok { background: #15803d; }
  .ok-box { padding: 10px 12px; background: #ecfdf5; border: 1px solid #a7f3d0; border-radius: 4px; color: #065f46; }
  .muted { color: #4b5563; }
  ul { margin: 4px 0 0 18px; padding: 0; }
  table { width: 100%; border-collapse: collapse; margin-top: 6px; font-size: 11px; }
  th, td { border-bottom: 1px solid #e5e7eb; padding: 6px; text-align: left; }
  th { background: #f9fafb; font-weight: 600; color: #374151; }
  .mono { font-family: Consolas, Monaco, monospace; }
  .tag { font-size: 9px; background: #e5e7eb; padding: 1px 4px; border-radius: 3px; }
  .st-ok { color: #15803d; font-weight: 600; }
  .st-bad { color: #b91c1c; font-weight: 600; }
  .st-warn { color: #b45309; font-weight: 600; }
</style>
</head>
<body>
  <h1>StageMonitor — Pre-Show &amp; Live Network Report</h1>
  <div class="meta">
    Generated: ${escapeHtml(formatDate(snap.now))}
    ${snap.iface ? ` · Adapter: ${escapeHtml(snap.iface.label)} (${escapeHtml(snap.iface.address)}/${snap.iface.prefix})` : ''}
    ${snap.scan ? ` · Swept: ${escapeHtml(snap.scan.scannedRanges.join(', '))}` : ''}
  </div>
  <div class="banner">Overall Readiness: ${escapeHtml(overallSeverity.toUpperCase())}</div>
  <h2>Diagnostic Findings</h2>
  ${findingHtml}
  <h2>Discovered Devices (${snap.devices.length})</h2>
  <table>
    <thead><tr><th>IP</th><th>Name</th><th>Dept</th><th>MAC</th><th>Vendor</th><th>Status</th><th>Subnet</th></tr></thead>
    <tbody>${deviceRows}</tbody>
  </table>
  ${
    lightingRows
      ? `<h2>Lighting Universes</h2>
  <table><thead><tr><th>Protocol</th><th>Universe</th><th>Source</th><th>Rate</th><th>State</th></tr></thead><tbody>${lightingRows}</tbody></table>`
      : ''
  }
  <h2>Protocol Listeners</h2>
  <table>
    <thead><tr><th>Protocol</th><th>Socket / Binding</th><th>Status</th></tr></thead>
    <tbody>${listenerRows}</tbody>
  </table>
  ${patchSheetHtml}
</body>
</html>`;
}
