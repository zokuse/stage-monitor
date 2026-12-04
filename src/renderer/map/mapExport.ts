import type { MonitorSnapshot, ShowLayout } from '../../shared/types';
import {
  cardDimensions,
  computeCablePath,
  deriveAutoEdges,
  deriveSnmpMacEdges,
  evaluateCableStatus,
  formatCableLabel,
  getEndpointBounds,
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
  for (const l of layout.labels) {
    boxes.push({ x: l.x, y: l.y, w: Math.max(80, l.text.length * 10), h: 30 });
  }

  const minX = boxes.length ? Math.min(...boxes.map((b) => b.x)) : 0;
  const minY = boxes.length ? Math.min(...boxes.map((b) => b.y)) : 0;
  const maxX = boxes.length ? Math.max(...boxes.map((b) => b.x + b.w)) : 900;
  const maxY = boxes.length ? Math.max(...boxes.map((b) => b.y + b.h)) : 560;

  const pad = 48;
  const headerH = 44;
  const worldW = Math.max(720, Math.ceil(maxX - minX + pad * 2));
  const worldH = Math.max(460, Math.ceil(maxY - minY + pad * 2));

  const scale = 2;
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
  const autoEdges = [...deriveAutoEdges(snapshot, cards), ...deriveSnmpMacEdges(snapshot, layout, cards)];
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

    rack.units.slice(0, rack.size).forEach((u, idx) => {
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

      if (u.linkedIp) {
        const linkedDev = snapshot.devices.find((d) => d.ip === u.linkedIp);
        const swOk = snapshot.switches.find((s) => s.ip === u.linkedIp)?.ok;
        const devOnline = linkedDev ? linkedDev.online && !linkedDev.danteOffline : null;
        ctx.fillStyle =
          swOk || devOnline === true
            ? '#86efac'
            : devOnline === false
              ? '#fca5a5'
              : '#94a3b8';
        ctx.font = '10px Consolas, monospace';
        const ipW = ctx.measureText(u.linkedIp).width;
        ctx.fillText(u.linkedIp, ux + uw - ipW - 8, uy + 16);
      }

      if (u.type === 'switch') {
        const sw = u.linkedIp ? snapshot.switches.find((s) => s.ip === u.linkedIp) : undefined;
        const mdl = SWITCH_MODELS.find((m) => m.id === u.model) || SWITCH_MODELS[0];
        const count = Math.min(26, sw?.ports.length || u.ports || mdl.ports);
        for (let p = 0; p < count; p++) {
          const sp = sw?.ports[p];
          const px = ux + 8 + (p % 18) * 16;
          const py = uy + 24 + Math.floor(p / 18) * 11;
          ctx.fillStyle = !sp
            ? '#253044'
            : !sp.up
              ? '#ef4444'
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

    roundRectPath(ctx, pos.x, pos.y, dim.w, dim.h, 11);
    ctx.fillStyle = '#101520';
    ctx.fill();
    ctx.strokeStyle = c.offline ? '#ef4444' : 'rgba(255,255,255,0.16)';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    ctx.fillStyle = accent;
    ctx.fillRect(pos.x + 1, pos.y + 1, dim.w - 2, 3);

    // Status LED
    ctx.beginPath();
    ctx.arc(pos.x + dim.w - 14, pos.y + 18, 4, 0, Math.PI * 2);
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
    ctx.fillText(title.slice(0, 24), pos.x + 12, pos.y + 23);

    ctx.fillStyle = '#94a3b8';
    ctx.font = '11px "Segoe UI", sans-serif';
    ctx.fillText(c.sub.slice(0, 28), pos.x + 12, pos.y + 44);

    ctx.fillStyle =
      c.statusSeverity === 'problem'
        ? '#fecaca'
        : c.statusSeverity === 'warn'
          ? '#fcd34d'
          : '#86efac';
    ctx.font = '600 11px "Segoe UI", sans-serif';
    ctx.fillText(c.statusText.slice(0, 28), pos.x + 12, pos.y + dim.h - 14);
  }

  ctx.restore();
  return canvas.toDataURL('image/png');
}
