import type { MonitorSnapshot, ShowLayout } from '../../shared/types';
import {
  cardDimensions,
  computeCablePath,
  deriveAutoEdges,
  deriveSnmpMacEdges,
  evaluateCableStatus,
  formatCableLabel,
  getEndpointBounds,
  isSwitchTelemetryLive,
  rackRect,
  resolveDeptColors,
  SWITCH_MODELS,
  type MapCardModel,
} from './signalMapHelpers';

interface ExportPngParams {
  showName: string;
  snapshot: MonitorSnapshot;
  layout: ShowLayout;
  cards: MapCardModel[];
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

export function renderSignalMapPng({ showName, snapshot, layout, cards }: ExportPngParams): string {
  const deptColors = resolveDeptColors(layout);
  const boxes: Array<{ x: number; y: number; w: number; h: number }> = [];
  for (const c of cards) {
    const p = layout.cards[c.id];
    if (p) {
      const dim = cardDimensions(c.id, layout, c.dmxPorts?.length || 0);
      boxes.push({ x: p.x, y: p.y, w: dim.w, h: dim.h });
    }
  }
  for (const z of layout.zones) boxes.push({ x: z.x, y: z.y, w: z.w, h: z.h });
  for (const r of layout.racks) boxes.push(rackRect(r));
  const labelFontMap = { s: 13, m: 16, l: 22, xl: 30 };
  for (const l of layout.labels) {
    const fs = labelFontMap[l.size] || 22;
    boxes.push({ x: l.x, y: l.y, w: Math.max(80, Math.ceil(l.text.length * fs * 0.62) + 12), h: fs + 12 });
  }

  const minX = boxes.length ? Math.min(...boxes.map((b) => b.x)) : 0;
  const minY = boxes.length ? Math.min(...boxes.map((b) => b.y)) : 0;
  const maxX = boxes.length ? Math.max(...boxes.map((b) => b.x + b.w)) : 900;
  const maxY = boxes.length ? Math.max(...boxes.map((b) => b.y + b.h)) : 560;

  const pad = 64;
  const headerH = 44;
  const worldW = Math.max(720, Math.ceil(maxX - minX + pad * 2));
  const worldH = Math.max(460, Math.ceil(maxY - minY + pad * 2));

  // Clamp canvas export scale so giant layouts stay within browser 16384px / 268M px bitmap limits
  const totalH = worldH + headerH;
  const scale = Math.max(
    0.5,
    Math.min(2, 8192 / Math.max(worldW, totalH), Math.sqrt(64_000_000 / Math.max(1, worldW * totalH))),
  );
  const canvas = document.createElement('canvas');
  canvas.width = worldW * scale;
  canvas.height = (worldH + headerH) * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.scale(scale, scale);
  ctx.fillStyle = '#06080d';
  ctx.fillRect(0, 0, worldW, worldH + headerH);

  // Header strip
  ctx.fillStyle = '#0c1018';
  ctx.fillRect(0, 0, worldW, headerH);
  ctx.strokeStyle = 'rgba(255,255,255,0.1)';
  ctx.beginPath();
  ctx.moveTo(0, headerH);
  ctx.lineTo(worldW, headerH);
  ctx.stroke();

  ctx.fillStyle = '#f1f5f9';
  ctx.font = '700 14px "Segoe UI", sans-serif';
  ctx.fillText(`${showName} — Signal Map`, 16, 20);
  ctx.fillStyle = '#94a3b8';
  ctx.font = '11px Consolas, monospace';
  const netInfo = snapshot.iface ? `${snapshot.iface.address}/${snapshot.iface.prefix}` : 'No Adapter';
  ctx.fillText(
    `${netInfo}  ·  ${cards.length} node(s)  ·  ${layout.racks.length} rack(s)  ·  ${layout.cables.length} cable(s)  ·  ${new Date().toLocaleString()}`,
    16,
    36,
  );

  ctx.save();
  ctx.translate(pad - minX, headerH + pad - minY);

  // Zones
  for (const z of layout.zones) {
    ctx.save();
    roundRectPath(ctx, z.x, z.y, z.w, z.h, 14);
    ctx.fillStyle = `${z.color}18`;
    ctx.fill();
    ctx.setLineDash([6, 4]);
    ctx.strokeStyle = z.color;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = z.color;
    ctx.font = '700 12px "Segoe UI", sans-serif';
    ctx.fillText(z.name.toUpperCase(), z.x + 12, z.y + 22);
  }

  // Cables (auto + manual)
  const autoEdges = [...deriveAutoEdges(snapshot, cards, layout), ...deriveSnmpMacEdges(snapshot, layout, cards)];
  for (const edge of autoEdges) {
    const bFrom = getEndpointBounds(edge.fromId, layout, cards);
    const bTo = getEndpointBounds(edge.toId, layout, cards);
    if (!bFrom || !bTo) continue;
    const geom = computeCablePath(bFrom, bTo, 0);
    ctx.save();
    ctx.strokeStyle = edge.active ? `${edge.color}70` : '#ff5c7a';
    ctx.lineWidth = 2;
    if (!edge.active) ctx.setLineDash([5, 5]);
    ctx.stroke(new Path2D(geom.d));
    ctx.restore();
  }

  for (const c of layout.cables) {
    const bFrom = getEndpointBounds(c.fromId, layout, cards);
    const bTo = getEndpointBounds(c.toId, layout, cards);
    if (!bFrom || !bTo) continue;
    const geom = computeCablePath(bFrom, bTo, c.signal === 'dmx' ? 1 : 0);
    const health = evaluateCableStatus(c, snapshot, layout);
    const stroke = health === 'bad' ? '#ff5c7a' : health === 'warn' ? '#f59e0b' : c.color;

    ctx.save();
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 2.4;
    if (health === 'bad') ctx.setLineDash([6, 5]);
    ctx.stroke(new Path2D(geom.d));
    ctx.restore();

    const lbl = formatCableLabel(c, snapshot, layout);
    if (lbl) {
      ctx.font = '600 10px Consolas, monospace';
      const w = ctx.measureText(lbl).width + 12;
      roundRectPath(ctx, geom.mid.x - w / 2, geom.mid.y - 10, w, 17, 4);
      ctx.fillStyle = health === 'bad' ? '#2a161c' : '#0b0d0b';
      ctx.fill();
      ctx.strokeStyle = health === 'bad' ? 'rgba(255,92,122,0.5)' : 'rgba(255,255,255,0.12)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = health === 'bad' ? '#ff5c7a' : stroke;
      ctx.fillText(lbl, geom.mid.x - w / 2 + 6, geom.mid.y + 2);
    }
  }

  // Racks
  for (const rack of layout.racks) {
    const rr = rackRect(rack);
    roundRectPath(ctx, rr.x, rr.y, rr.w, rr.h, 10);
    ctx.fillStyle = '#0f141e';
    ctx.fill();
    ctx.strokeStyle = '#2b364d';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = '#182030';
    roundRectPath(ctx, rr.x + 1, rr.y + 1, rr.w - 2, 36, 9);
    ctx.fill();

    ctx.fillStyle = '#f1f5f9';
    ctx.font = '700 12px "Segoe UI", sans-serif';
    ctx.fillText(rack.name, rr.x + 12, rr.y + 23);
    ctx.fillStyle = '#94a3b8';
    ctx.font = '10px Consolas, monospace';
    ctx.fillText(`${rack.size}U`, rr.x + rr.w - 30, rr.y + 23);

    rack.units.forEach((u, idx) => {
      const ux = rr.x + 34;
      const uy = rr.y + 44 + idx * 52;
      const uw = rr.w - 42;
      roundRectPath(ctx, ux, uy, uw, 48, 5);
      ctx.fillStyle = '#18202e';
      ctx.fill();
      ctx.strokeStyle = '#2c374e';
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.fillStyle = '#f1f5f9';
      ctx.font = '600 11px "Segoe UI", sans-serif';
      ctx.fillText(u.name, ux + 8, uy + 16);

      const sw = u.linkedIp ? snapshot.switches.find((s) => s.ip === u.linkedIp) : undefined;
      const linkedDev = u.linkedIp ? snapshot.devices.find((d) => d.ip === u.linkedIp) : undefined;
      const telemetryLive = isSwitchTelemetryLive(sw, linkedDev, snapshot.adapterOffline);

      if (u.linkedIp) {
        const devOnline = linkedDev ? linkedDev.online && !linkedDev.danteOffline : null;
        ctx.fillStyle =
          telemetryLive || (!snapshot.adapterOffline && devOnline === true)
            ? '#86efac'
            : snapshot.adapterOffline || devOnline === false
              ? '#fca5a5'
              : '#94a3b8';
        ctx.font = '10px Consolas, monospace';
        const ipW = ctx.measureText(u.linkedIp).width;
        ctx.fillText(u.linkedIp, ux + uw - ipW - 8, uy + 16);
      }

      if (u.type === 'switch') {
        const mdl = SWITCH_MODELS.find((m) => m.id === u.model) || SWITCH_MODELS[0];
        const count = Math.min(26, sw?.ports.length || u.ports || mdl.ports);
        for (let p = 0; p < count; p++) {
          const sp = telemetryLive ? sw?.ports[p] : undefined;
          const px = ux + 8 + (p % 18) * 16;
          const py = uy + 24 + Math.floor(p / 18) * 11;
          ctx.fillStyle = !sp
            ? '#253044'
            : !sp.up
              ? sp.downSince
                ? '#ef4444'
                : '#253044'
              : sp.prevSpeed && sp.speed && sp.speed < sp.prevSpeed
                ? '#f59e0b'
                : '#22c55e';
          ctx.fillRect(px, py, 12, 9);
        }
      }
    });
  }

  // Labels
  const fontMap = { s: 13, m: 16, l: 22, xl: 30 };
  for (const lbl of layout.labels) {
    ctx.fillStyle = lbl.color;
    ctx.font = `700 ${fontMap[lbl.size]}px "Segoe UI", sans-serif`;
    ctx.fillText(lbl.text, lbl.x + 4, lbl.y + fontMap[lbl.size]);
  }

  // Device Cards
  for (const c of cards) {
    const pos = layout.cards[c.id];
    if (!pos) continue;
    const dim = cardDimensions(c.id, layout, c.dmxPorts?.length || 0);
    const accent = pos.color || deptColors[c.dept];

    ctx.save();
    roundRectPath(ctx, pos.x, pos.y, dim.w, dim.h, 10);
    ctx.fillStyle = '#131926';
    ctx.fill();
    ctx.clip();

    // Subtle top-edge highlight sheen
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(pos.x, pos.y + 1.5);
    ctx.lineTo(pos.x + dim.w, pos.y + 1.5);
    ctx.stroke();
    ctx.restore();

    roundRectPath(ctx, pos.x, pos.y, dim.w, dim.h, 10);
    ctx.strokeStyle =
      c.offline || c.statusSeverity === 'problem'
        ? '#ef4444'
        : c.statusSeverity === 'warn'
          ? 'rgba(245, 158, 11, 0.65)'
          : '#2e3b55';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Department icon tile
    roundRectPath(ctx, pos.x + 12, pos.y + 10, 22, 22, 6);
    ctx.fillStyle = `${accent}24`;
    ctx.fill();
    ctx.strokeStyle = `${accent}60`;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(pos.x + 23, pos.y + 21, 3, 0, Math.PI * 2);
    ctx.fillStyle = accent;
    ctx.fill();

    // Status LED
    ctx.beginPath();
    ctx.arc(pos.x + dim.w - 14, pos.y + 21, 3.5, 0, Math.PI * 2);
    ctx.fillStyle =
      c.statusSeverity === 'problem'
        ? '#ef4444'
        : c.statusSeverity === 'warn'
          ? '#f59e0b'
          : c.statusSeverity === 'info'
            ? '#60a5fa'
            : '#22c55e';
    ctx.fill();

    ctx.fillStyle = '#f1f5f9';
    ctx.font = '600 12.5px "Segoe UI", sans-serif';
    const title = layout.deviceLabels?.[c.id] || pos.customName || c.name;
    ctx.fillText(title.slice(0, 22), pos.x + 41, pos.y + 25);

    ctx.fillStyle = '#94a3b8';
    ctx.font = '11px "Segoe UI", sans-serif';
    ctx.fillText(c.sub.slice(0, 28), pos.x + 12, pos.y + 49);

    ctx.fillStyle =
      c.statusSeverity === 'problem'
        ? '#fecaca'
        : c.statusSeverity === 'warn'
          ? '#fcd34d'
          : c.statusSeverity === 'info'
            ? '#60a5fa'
            : '#86efac';
    ctx.font = '600 11px "Segoe UI", sans-serif';
    ctx.fillText(
      c.statusText.slice(0, 28),
      pos.x + 12,
      pos.y + (c.dmxPorts && c.dmxPorts.length > 0 ? 70 : dim.h - 14),
    );

    if (c.dmxPorts && c.dmxPorts.length > 0) {
      const innerW = dim.w - 24;
      const trayX = pos.x + 12;
      const trayY = pos.y + 80;
      const cols = 4;
      const rows = c.dmxPorts.length > 4 ? 2 : 1;
      const cellW = innerW / cols;
      const cellH = 26;
      roundRectPath(ctx, trayX, trayY, innerW, rows * cellH, 6);
      ctx.fillStyle = '#0b0f17';
      ctx.fill();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.2)';
      ctx.lineWidth = 1;
      ctx.stroke();

      c.dmxPorts.slice(0, 8).forEach((p, idx) => {
        const col = idx % 4;
        const row = Math.floor(idx / 4);
        const cx = trayX + col * cellW;
        const cy = trayY + row * cellH;
        const isIn = p.direction === 'in';
        if (p.dropped) {
          ctx.fillStyle = 'rgba(239, 68, 68, 0.14)';
          ctx.fillRect(cx + 0.5, cy + 0.5, cellW - 1, cellH - 1);
        } else if (p.merging) {
          ctx.fillStyle = 'rgba(245, 158, 11, 0.10)';
          ctx.fillRect(cx + 0.5, cy + 0.5, cellW - 1, cellH - 1);
        } else if (isIn) {
          ctx.fillStyle = p.active ? 'rgba(56, 189, 248, 0.09)' : 'rgba(56, 189, 248, 0.04)';
          ctx.fillRect(cx + 0.5, cy + 0.5, cellW - 1, cellH - 1);
        }

        if (col > 0) {
          ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
          ctx.fillRect(cx, cy + 1, 1, cellH - 2);
        }
        if (row > 0) {
          ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
          ctx.fillRect(cx + 1, cy, cellW - 2, 1);
        }

        ctx.textAlign = 'center';
        ctx.font = '600 8px Consolas, monospace';
        ctx.fillStyle = p.dropped ? '#f87171' : p.merging ? '#d97706' : '#5b6b84';
        const topLabel = isIn ? `P${p.port} IN` : `P${p.port}`;
        ctx.fillText(topLabel, cx + cellW / 2, cy + 9);

        ctx.font = '700 10px Consolas, monospace';
        ctx.fillStyle = p.dropped
          ? '#fecaca'
          : p.merging
            ? '#fde68a'
            : isIn
              ? p.active
                ? '#bae6fd'
                : '#64748b'
              : p.active
                ? '#e2e8f0'
                : '#64748b';
        ctx.fillText(`U${p.universe}`, cx + cellW / 2, cy + 19);

        ctx.fillStyle = p.dropped
          ? '#ef4444'
          : p.merging
            ? '#f59e0b'
            : !p.active
              ? 'rgba(148, 163, 184, 0.18)'
              : isIn
                ? '#38bdf8'
                : '#22c55e';
        ctx.fillRect(cx + cellW / 2 - 8, cy + cellH - 4, 16, 2);
      });
      ctx.textAlign = 'left';
    }
  }

  ctx.restore();
  return canvas.toDataURL('image/png');
}
