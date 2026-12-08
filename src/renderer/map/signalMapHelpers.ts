import type {
  CableLayout,
  CableSignal,
  Department,
  DeviceKind,
  DiagnosticFinding,
  DiagnosticSeverity,
  DiscoveredDevice,
  MonitorSnapshot,
  RackLayout,
  RackUnit,
  RackUnitType,
  ShowBaseline,
  ShowLayout,
} from '../../shared/types';

export const CARD_W = 228;
export const CARD_H = 104;
export const RACK_W = 368;
export const RACK_HEAD_H = 42;
export const RACK_UNIT_H = 52;

export const DEPT_COLORS: Record<Department, string> = {
  lighting: '#F59E0B',
  sound: '#38BDF8',
  video: '#A78BFA',
  timecode: '#34D399',
  network: '#94A3B8',
};

export const SWATCH_COLORS = [
  '#38BDF8',
  '#F59E0B',
  '#34D399',
  '#A78BFA',
  '#FB7185',
  '#94A3B8',
];

export const CABLE_SIGNALS: Array<{ id: CableSignal; label: string; color: string }> = [
  { id: 'network', label: 'Network / Ethernet', color: '#38BDF8' },
  { id: 'dmx', label: 'DMX512', color: '#F59E0B' },
  { id: 'audio', label: 'Audio / Dante', color: '#34D399' },
  { id: 'video', label: 'Video / SDI / NDI', color: '#A78BFA' },
  { id: 'timecode', label: 'Timecode', color: '#FB7185' },
  { id: 'power', label: 'Power', color: '#94A3B8' },
];

export interface SwitchCatalogEntry {
  id: string;
  name: string;
  ports: number;
  sfpCount?: number;
  supportsSnmp?: boolean;
}

export const SWITCH_MODELS: SwitchCatalogEntry[] = [
  { id: 'gigacore10', name: 'Luminex GigaCore 10', ports: 10, sfpCount: 2 },
  { id: 'gigacore16', name: 'Luminex GigaCore 16', ports: 16, sfpCount: 4 },
  { id: 'gigacore26i', name: 'Luminex GigaCore 26i', ports: 26, sfpCount: 6 },
  { id: 'gigacore30i', name: 'Luminex GigaCore 30i', ports: 30, sfpCount: 6 },
  { id: 'm4250-10', name: 'Netgear M4250-10G2F', ports: 10, sfpCount: 2 },
  { id: 'cbs350-8p', name: 'Cisco CBS350-8P', ports: 10, sfpCount: 2 },
  { id: 'dgs1210-10p', name: 'D-Link DGS-1210-10P', ports: 10, sfpCount: 2 },
  { id: 'dgs1210-28p', name: 'D-Link DGS-1210-28P', ports: 28, sfpCount: 4 },
  { id: 'tl-sg105e', name: 'TP-Link TL-SG105E', ports: 5, supportsSnmp: false },
  { id: 'tl-sg2210p', name: 'TP-Link TL-SG2210P', ports: 10, sfpCount: 2 },
  { id: 'gen5', name: 'Generic 5-port', ports: 5 },
  { id: 'gen8', name: 'Generic 8-port', ports: 8 },
  { id: 'gen16', name: 'Generic 16-port', ports: 16 },
  { id: 'gen24', name: 'Generic 24-port', ports: 24 },
];

export function switchModelSupportsSnmp(modelId?: string): boolean {
  if (!modelId) return true;
  return SWITCH_MODELS.find((m) => m.id === modelId)?.supportsSnmp !== false;
}

export function switchModelSupportsHttpPoll(modelId?: string): boolean {
  return modelId === 'tl-sg105e';
}

export const RACK_UNIT_CATALOG: Array<{ type: RackUnitType; label: string; defaultPorts?: number }> = [
  { type: 'switch', label: 'Network Switch', defaultPorts: 10 },
  { type: 'node', label: 'DMX Node', defaultPorts: 4 },
  { type: 'splitter', label: 'DMX Splitter', defaultPorts: 8 },
  { type: 'merger', label: 'DMX Merger', defaultPorts: 4 },
  { type: 'booster', label: 'DMX Booster', defaultPorts: 2 },
  { type: 'wireless', label: 'Wireless DMX', defaultPorts: 2 },
  { type: 'patch', label: 'Patch Panel', defaultPorts: 12 },
  { type: 'distro', label: 'Power Distro' },
  { type: 'blank', label: 'Blank 1U' },
  { type: 'device', label: 'Other Device' },
];

export function guessSwitchModel(descr?: string | null, name?: string | null): string {
  const txt = `${descr || ''} ${name || ''}`.toLowerCase();
  if (/gigacore ?30/.test(txt)) return 'gigacore30i';
  if (/gigacore ?26/.test(txt)) return 'gigacore26i';
  if (/gigacore ?16/.test(txt)) return 'gigacore16';
  if (/gigacore ?10|luminex/.test(txt)) return 'gigacore10';
  if (/m4250|netgear/.test(txt)) return 'm4250-10';
  if (/cbs350|cisco/.test(txt)) return 'cbs350-8p';
  if (/1210-28/.test(txt)) return 'dgs1210-28p';
  if (/1210-10|d-link/.test(txt)) return 'dgs1210-10p';
  if (/sg105e?/.test(txt)) return 'tl-sg105e';
  if (/sg2210|tp-?link/.test(txt)) return 'tl-sg2210p';
  return 'gen16';
}

export interface DmxPortBadge {
  port: number;
  universe: number;
  active: boolean;
  dropped?: boolean;
  merging: boolean;
}

export interface MapCardModel {
  id: string;
  ip: string;
  name: string;
  sub: string;
  dept: Department;
  kind: DeviceKind;
  statusSeverity: DiagnosticSeverity;
  statusText: string;
  subnetText?: string;
  subnetSeverity?: DiagnosticSeverity;
  dmxPorts?: DmxPortBadge[];
  isSelf: boolean;
  isVirtual: boolean;
  isPlanned?: boolean;
  offline: boolean;
  device?: DiscoveredDevice;
}

function summarizeUniverses(unis: number[]): string {
  const sorted = Array.from(new Set(unis)).sort((a, b) => a - b);
  if (sorted.length === 0) return '';
  if (sorted.length <= 3) return `U${sorted.join(', ')}`;
  return `U${sorted[0]}–${sorted[sorted.length - 1]} (${sorted.length})`;
}

export function buildMapCards(snap: MonitorSnapshot, layout?: ShowLayout): MapCardModel[] {
  const cards: MapCardModel[] = [];
  const discoveredIps = new Set<string>();

  for (const d of snap.devices) {
    discoveredIps.add(d.ip);
    const unifiedName =
      layout?.deviceLabels?.[d.ip] || layout?.cards[d.ip]?.customName || d.displayName;
    let statusSeverity: DiagnosticSeverity = 'ok';
    let statusText = 'Online';
    let subnetText: string | undefined;
    let subnetSeverity: DiagnosticSeverity | undefined;

    const artFlows = snap.artnetFlows.filter((f) => f.src === d.ip);
    const sacnFlows = snap.sacnFlows.filter((f) => f.src === d.ip);
    const oscFlows = snap.oscFlows.filter((f) => f.src === d.ip);
    const artTc = snap.artTimecode.find((a) => a.src === d.ip);
    const artTcActive = Boolean(artTc && artTc.age < 3000);

    const dmxPorts: DmxPortBadge[] | undefined = d.artnet
      ? d.artnet.ports
          .filter((p) => p.canOutput)
          .map((p, idx) => ({
            port: idx + 1,
            universe: p.outUniverse,
            active: p.outputActive,
            ...(p.outputDropped ? { dropped: true } : {}),
            merging: p.merging,
          }))
      : undefined;

    if (!d.isSelf && !d.onAnyAdapterSubnet) {
      subnetText = 'Off-subnet';
      subnetSeverity = 'warn';
    } else if (!d.isSelf && snap.iface && d.mask && d.mask !== snap.iface.netmask) {
      subnetText = `Mask ${d.mask}`;
      subnetSeverity = 'warn';
    }

    if (d.macHistory.length > 1) {
      statusSeverity = 'problem';
      statusText = 'IP Conflict!';
    } else if (!d.online || d.danteOffline) {
      statusSeverity = 'problem';
      statusText = d.isSelf ? 'Link Lost' : 'Offline';
    } else if (!d.onAnyAdapterSubnet && !d.isSelf) {
      statusSeverity = 'warn';
      statusText = 'Wrong subnet';
    } else if (artFlows.length > 0) {
      const anyStopped = artFlows.some((f) => !f.active);
      statusSeverity = anyStopped ? 'warn' : 'ok';
      const uStr = summarizeUniverses(artFlows.map((f) => f.universe));
      const rate = Math.max(...artFlows.map((f) => f.rate));
      statusText = anyStopped ? `Art-Net ${uStr} stopped` : `Art-Net ${uStr} · ${rate} Hz`;
      if (artTcActive && artTc) statusText += ` · TC ${artTc.tc}`;
    } else if (sacnFlows.length > 0) {
      const anyStopped = sacnFlows.some((f) => !f.active);
      statusSeverity = anyStopped ? 'warn' : 'ok';
      const uStr = summarizeUniverses(sacnFlows.map((f) => f.universe));
      const rate = Math.max(...sacnFlows.map((f) => f.rate));
      statusText = anyStopped ? `sACN ${uStr} stopped` : `sACN ${uStr} · ${rate} Hz`;
      if (artTcActive && artTc) statusText += ` · TC ${artTc.tc}`;
    } else if (oscFlows.length > 0) {
      const anyActive = oscFlows.some((f) => f.active);
      statusSeverity = anyActive ? 'ok' : 'warn';
      statusText = anyActive ? 'OSC active' : 'OSC quiet';
      if (artTcActive && artTc) statusText += ` · TC ${artTc.tc}`;
    } else if (d.dante) {
      const isLeader = snap.ptpClocks.some((c) => c.src === d.ip && !c.stopped && c.version === 1);
      statusSeverity = 'ok';
      statusText = isLeader ? 'Dante · Clock Leader' : 'Dante Online';
      if (artTcActive && artTc) statusText += ` · TC ${artTc.tc}`;
    } else if (artTc && (artTcActive || (!d.artnet && !d.isSelf))) {
      statusSeverity = artTcActive ? 'ok' : 'info';
      statusText = artTcActive
        ? `Art-Net TC ${artTc.tc} · ${artTc.fps} fps`
        : 'Art-Net TC stopped';
    } else if (d.artnet) {
      const merging = d.artnet.ports.some((p) => p.merging);
      const droppedCount = d.artnet.ports.filter((p) => p.outputDropped).length;
      if (droppedCount > 0) {
        statusSeverity = 'warn';
        statusText = `${droppedCount} port DMX drop`;
      } else {
        statusSeverity = merging ? 'warn' : 'ok';
        statusText = merging ? 'Merging DMX' : `Art-Net ${d.artnet.style}`;
      }
    } else if (d.isSelf) {
      statusSeverity = snap.adapterOffline ? 'problem' : 'ok';
      statusText = snap.adapterOffline
        ? 'Link Lost'
        : snap.iface
          ? `${snap.iface.label} · Monitor`
          : 'This Computer';
    } else if (d.latencyMs !== null) {
      statusText = `Online · ${d.latencyMs} ms`;
    }

    cards.push({
      id: d.ip,
      ip: d.ip,
      name: unifiedName,
      sub: d.vendor && !d.isSelf ? `${d.ip} · ${d.vendor.slice(0, 26)}` : d.ip,
      dept: d.department,
      kind: d.kind,
      statusSeverity,
      statusText,
      subnetText,
      subnetSeverity,
      dmxPorts: dmxPorts && dmxPorts.length > 0 ? dmxPorts : undefined,
      isSelf: d.isSelf,
      isVirtual: false,
      offline: !d.online || Boolean(d.danteOffline),
      device: d,
    });
  }

  for (const m of snap.timecode.mtc.filter((x) => x.seen)) {
    cards.push({
      id: `midi:${m.name}`,
      ip: 'MIDI',
      name: m.name,
      sub: 'MTC Timecode Input',
      dept: 'timecode',
      kind: 'midi',
      statusSeverity: m.running ? (m.jumpsRecent > 0 ? 'warn' : 'ok') : 'info',
      statusText: m.running
        ? `${m.tc || ''} · ${m.fpsLabel || ''}`
        : 'Timecode stopped',
      isSelf: false,
      isVirtual: true,
      offline: false,
    });
  }

  if (snap.timecode.ltc) {
    const l = snap.timecode.ltc;
    cards.push({
      id: 'ltc:audio',
      ip: 'AUDIO',
      name: 'LTC Input',
      sub: l.deviceLabel,
      dept: 'timecode',
      kind: 'iface',
      statusSeverity: l.running
        ? l.jumpsRecent > 0
          ? 'warn'
          : 'ok'
        : l.level > 0.01
          ? 'warn'
          : 'info',
      statusText: l.running
        ? `${l.tc || ''} · ${l.fpsLabel || ''}`
        : l.level > 0.01
          ? 'Signal unreadable'
          : 'No audio signal',
      isSelf: false,
      isVirtual: true,
      offline: false,
    });
  }

  for (const a of snap.artTimecode) {
    const sender = snap.devices.find((d) => d.ip === a.src);
    const active = a.age < 3000;
    cards.push({
      id: `arttc:${a.src}`,
      ip: a.src,
      name: 'Art-Net TC',
      sub: sender ? `${a.src} · ${sender.displayName}` : a.src,
      dept: 'timecode',
      kind: 'iface',
      statusSeverity: active ? 'ok' : 'info',
      statusText: active ? `${a.tc} · ${a.fps} fps` : 'Timecode stopped',
      isSelf: false,
      isVirtual: true,
      offline: false,
    });
  }

  for (const planned of layout?.plannedDevices || []) {
    if (discoveredIps.has(planned.ip)) continue;
    cards.push({
      id: planned.ip,
      ip: planned.ip,
      name: layout?.deviceLabels?.[planned.ip] || planned.name || planned.ip,
      sub: `Planned · ${planned.ip}`,
      dept: planned.dept,
      kind: planned.kind,
      statusSeverity: 'problem',
      statusText: 'Planned (Offline)',
      isSelf: false,
      isVirtual: false,
      isPlanned: true,
      offline: true,
    });
  }

  return cards;
}

export function cardDimensions(
  cardId: string,
  layout: ShowLayout,
  dmxPorts: boolean | number = false,
): { w: number; h: number } {
  const globalScale = layout.cardScale || 1;
  const itemSize = layout.cards[cardId]?.size || 1;
  const factor = globalScale * itemSize;
  const portCount = typeof dmxPorts === 'number' ? dmxPorts : dmxPorts ? 4 : 0;
  const dmxExtraH = portCount > 4 ? 42 : portCount > 0 ? 22 : 0;
  const baseH = CARD_H + dmxExtraH;
  return {
    w: Math.round(CARD_W * factor),
    h: Math.round(baseH * factor),
  };
}

export function rackRect(r: RackLayout): { x: number; y: number; w: number; h: number } {
  const slots = Math.max(1, r.size, r.units.length);
  return {
    x: r.x,
    y: r.y,
    w: RACK_W,
    h: RACK_HEAD_H + slots * RACK_UNIT_H + 14,
  };
}

export function autoPlaceMissingCards(
  cards: MapCardModel[],
  layout: ShowLayout,
): ShowLayout | null {
  const taken: Array<{ x: number; y: number; w: number; h: number }> = [];
  for (const c of cards) {
    const pos = layout.cards[c.id];
    if (pos) {
      const dim = cardDimensions(c.id, layout, c.dmxPorts?.length || 0);
      taken.push({ x: pos.x, y: pos.y, w: dim.w, h: dim.h });
    }
  }
  for (const r of layout.racks) {
    taken.push(rackRect(r));
  }

  const hits = (
    a: { x: number; y: number; w: number; h: number },
    b: { x: number; y: number; w: number; h: number },
  ) => a.x < b.x + b.w + 16 && b.x < a.x + a.w + 16 && a.y < b.y + b.h + 16 && b.y < a.y + a.h + 16;

  let changed = false;
  const nextCards = { ...layout.cards };

  for (const c of cards) {
    if (nextCards[c.id]) continue;
    const dim = cardDimensions(c.id, layout, c.dmxPorts?.length || 0);
    let placed = false;
    for (let row = 0; !placed && row < 25; row++) {
      for (let col = 0; col < 5; col++) {
        const x = 40 + col * (CARD_W + 30);
        const y = 40 + row * (CARD_H + 28);
        const cand = { x, y, w: dim.w, h: dim.h };
        if (!taken.some((t) => hits(cand, t))) {
          nextCards[c.id] = { x, y };
          taken.push(cand);
          placed = true;
          changed = true;
          break;
        }
      }
    }
    if (!placed) {
      nextCards[c.id] = { x: 40, y: 40 + taken.length * 30 };
      changed = true;
    }
  }

  return changed ? { ...layout, cards: nextCards } : null;
}

export interface AutoSignalEdge {
  id: string;
  fromId: string;
  fromPort?: number;
  toId: string;
  toPort?: number;
  color: string;
  label: string;
  active: boolean;
  kind?: 'protocol' | 'snmp';
}

export function deriveAutoEdges(
  snap: MonitorSnapshot,
  cards: MapCardModel[],
  layout?: ShowLayout,
): AutoSignalEdge[] {
  const colors = layout ? resolveDeptColors(layout) : DEPT_COLORS;
  const cardIds = new Set(cards.map((c) => c.id));
  const edges: AutoSignalEdge[] = [];

  const artNodes = snap.devices.filter((d) => d.artnet && d.artnet.ports.length > 0);
  for (const flow of snap.artnetFlows) {
    if (!cardIds.has(flow.src)) continue;
    for (const node of artNodes) {
      if (node.ip === flow.src || !cardIds.has(node.ip)) continue;
      if (node.artnet?.ports.some((p) => p.canOutput && p.outUniverse === flow.universe)) {
        edges.push({
          id: `auto-art-${flow.src}-${node.ip}-${flow.universe}`,
          fromId: flow.src,
          toId: node.ip,
          color: colors.lighting,
          label: `Art-Net U${flow.universe}`,
          active: flow.active,
          kind: 'protocol',
        });
      }
    }
  }

  const ptpLeader = snap.ptpClocks.find((c) => c.version === 1 && !c.stopped);
  if (ptpLeader && cardIds.has(ptpLeader.src)) {
    for (const d of snap.devices) {
      if (d.dante && d.ip !== ptpLeader.src && cardIds.has(d.ip)) {
        edges.push({
          id: `auto-ptp-${ptpLeader.src}-${d.ip}`,
          fromId: ptpLeader.src,
          toId: d.ip,
          color: colors.sound,
          label: 'Dante Clock',
          active: true,
          kind: 'protocol',
        });
      }
    }
  }

  const selfCard = cards.find((c) => c.isSelf);
  if (selfCard) {
    for (const osc of snap.oscFlows) {
      if (osc.src !== selfCard.id && cardIds.has(osc.src)) {
        edges.push({
          id: `auto-osc-${osc.src}-${osc.port}`,
          fromId: osc.src,
          toId: selfCard.id,
          color: colors.video,
          label: `OSC ${osc.port}`,
          active: osc.active,
          kind: 'protocol',
        });
      }
    }
  }

  for (const a of snap.artTimecode) {
    if (cardIds.has(a.src) && cardIds.has(`arttc:${a.src}`)) {
      edges.push({
        id: `auto-arttc-${a.src}`,
        fromId: a.src,
        toId: `arttc:${a.src}`,
        color: colors.timecode,
        label: `Art-Net TC · ${a.fps} fps`,
        active: a.age < 3000,
        kind: 'protocol',
      });
    }
  }

  return edges;
}

export function deriveSnmpMacEdges(
  snap: MonitorSnapshot,
  layout: ShowLayout,
  cards: MapCardModel[],
): AutoSignalEdge[] {
  const edges: AutoSignalEdge[] = [];
  const cardIds = new Set(cards.map((c) => c.id));
  const macToDev = new Map<string, DiscoveredDevice>();
  for (const d of snap.devices) {
    if (d.mac && cardIds.has(d.ip)) {
      macToDev.set(d.mac.toLowerCase(), d);
    }
  }

  for (const rack of layout.racks) {
    for (const unit of rack.units) {
      if (unit.type !== 'switch' || !unit.linkedIp) continue;
      const sw = snap.switches.find((s) => s.ip === unit.linkedIp);
      const isTpLinkMonitor = switchModelSupportsHttpPoll(unit.model) || sw?.mode === 'tplink-http';
      const selfCard = cards.find((c) => c.isSelf);

      if (isTpLinkMonitor && selfCard) {
        const hasManualSelfLink = layout.cables.some(
          (c) =>
            (c.fromId === unit.id && c.toId === selfCard.id) ||
            (c.toId === unit.id && c.fromId === selfCard.id),
        );
        if (!hasManualSelfLink) {
          const linkedDev = snap.devices.find((d) => d.ip === unit.linkedIp);
          const pendingProbe = !snap.adapterOffline && !linkedDev && !sw;
          if (!pendingProbe) {
            const linkAlive =
              !snap.adapterOffline &&
              (Boolean(linkedDev?.online) || Boolean(sw?.ok));
            const upPorts = sw?.ok ? sw.ports.filter((p) => p.up) : [];
            const singleUpPort = upPorts.length === 1 ? upPorts[0] : undefined;
            const speedLabel = singleUpPort?.speed
              ? singleUpPort.speed >= 1000
                ? `${singleUpPort.speed / 1000}G`
                : `${singleUpPort.speed}M`
              : '';

            edges.push({
              id: `monitor-${unit.id}-${selfCard.id}`,
              fromId: unit.id,
              ...(singleUpPort ? { fromPort: singleUpPort.n } : {}),
              toId: selfCard.id,
              color: !linkAlive
                ? '#FF5C7A'
                : singleUpPort?.speed && singleUpPort.speed < 1000
                  ? '#F59E0B'
                  : '#38BDF8',
              label: linkAlive
                ? singleUpPort
                  ? `Monitor · P${singleUpPort.n}${speedLabel ? ` · ${speedLabel}` : ''}`
                  : 'Monitor Link'
                : 'Monitor Link',
              active: linkAlive,
              kind: 'snmp',
            });
          }
        }
      }

      if (!sw || !sw.ok) continue;

      for (const port of sw.ports) {
        // Skip trunk/uplink ports with >6 learned MACs to keep the map uncluttered
        if (!port.up || port.macs.length === 0 || port.macs.length > 6) continue;
        for (const mac of port.macs) {
          const dev = macToDev.get(mac.toLowerCase());
          if (!dev || dev.ip === unit.linkedIp) continue;
          const speedLabel = port.speed
            ? port.speed >= 1000
              ? `${port.speed / 1000}G`
              : `${port.speed}M`
            : '';
          edges.push({
            id: `snmp-${unit.id}-p${port.n}-${dev.ip}`,
            fromId: unit.id,
            fromPort: port.n,
            toId: dev.ip,
            color: port.speed && port.speed < 1000 ? '#F59E0B' : '#22C55E',
            label: speedLabel ? `P${port.n} · ${speedLabel}` : `P${port.n}`,
            active: true,
            kind: 'snmp',
          });
        }
      }
    }
  }

  return edges;
}

export function getEndpointBounds(
  id: string,
  layout: ShowLayout,
  cards: MapCardModel[],
): { x: number; y: number; w: number; h: number } | null {
  const model = cards.find((c) => c.id === id);
  if (model) {
    const cardPos = layout.cards[id];
    if (!cardPos) return null;
    const dim = cardDimensions(id, layout, model.dmxPorts?.length || 0);
    return { x: cardPos.x, y: cardPos.y, w: dim.w, h: dim.h };
  }
  for (const r of layout.racks) {
    if (r.id === id) {
      return rackRect(r);
    }
    const unitIdx = r.units.findIndex((u) => u.id === id);
    if (unitIdx !== -1) {
      return {
        x: r.x + 9,
        y: r.y + RACK_HEAD_H + 9 + unitIdx * RACK_UNIT_H,
        w: RACK_W - 18,
        h: RACK_UNIT_H - 4,
      };
    }
  }
  return null;
}

function findUnitContext(
  id: string,
  layout: ShowLayout,
): { rack: RackLayout; unit: RackUnit; unitIdx: number } | null {
  for (const r of layout.racks) {
    const idx = r.units.findIndex((u) => u.id === id);
    if (idx !== -1) return { rack: r, unit: r.units[idx], unitIdx: idx };
  }
  return null;
}

function roundedOrthogonalPath(pts: Array<[number, number]>, radius = 6): string {
  const cleaned: Array<[number, number]> = [];
  for (const [px, py] of pts) {
    const x = Math.round(px);
    const y = Math.round(py);
    const prev = cleaned[cleaned.length - 1];
    if (prev && prev[0] === x && prev[1] === y) continue;
    if (cleaned.length >= 2) {
      const a = cleaned[cleaned.length - 2];
      const b = cleaned[cleaned.length - 1];
      if ((a[0] === b[0] && b[0] === x) || (a[1] === b[1] && b[1] === y)) {
        cleaned[cleaned.length - 1] = [x, y];
        continue;
      }
    }
    cleaned.push([x, y]);
  }
  if (cleaned.length < 2) return '';
  if (cleaned.length === 2 || radius <= 0) {
    return cleaned.map((p, i) => `${i === 0 ? 'M' : 'L'}${p[0]} ${p[1]}`).join(' ');
  }

  let d = `M${cleaned[0][0]} ${cleaned[0][1]}`;
  for (let i = 1; i < cleaned.length - 1; i++) {
    const prev = cleaned[i - 1];
    const curr = cleaned[i];
    const next = cleaned[i + 1];
    const d1x = curr[0] - prev[0];
    const d1y = curr[1] - prev[1];
    const d2x = next[0] - curr[0];
    const d2y = next[1] - curr[1];
    const len1 = Math.hypot(d1x, d1y);
    const len2 = Math.hypot(d2x, d2y);
    const r = Math.min(radius, len1 / 2, len2 / 2);
    if (r < 1.5) {
      d += ` L${curr[0]} ${curr[1]}`;
      continue;
    }
    const inX = Math.round(curr[0] - (d1x / len1) * r);
    const inY = Math.round(curr[1] - (d1y / len1) * r);
    const outX = Math.round(curr[0] + (d2x / len2) * r);
    const outY = Math.round(curr[1] + (d2y / len2) * r);
    d += ` L${inX} ${inY} Q${curr[0]} ${curr[1]} ${outX} ${outY}`;
  }
  const last = cleaned[cleaned.length - 1];
  d += ` L${last[0]} ${last[1]}`;
  return d;
}

export function getEndpointAnchor(
  id: string,
  portNum: number | undefined,
  otherCenter: { x: number; y: number } | null,
  layout: ShowLayout,
  cards: MapCardModel[],
): { x: number; y: number; side: 'left' | 'right'; isPort?: boolean } | null {
  const bounds = getEndpointBounds(id, layout, cards);
  if (!bounds) return null;

  const cx = bounds.x + bounds.w / 2;
  const cy = bounds.y + bounds.h / 2;
  const goRight = otherCenter ? otherCenter.x >= cx : true;

  // Match exact RackFaceplate port coordinates:
  // .rack-unit starts at r.x + 39 (w=320); left ear (13px+1px) + inner pad (8px) => portsX = bounds.x + 22 (inner width = 276)
  if (portNum !== undefined) {
    const ctx = findUnitContext(id, layout);
    if (ctx) {
      const { unit } = ctx;
      const modelDef = unit.model ? SWITCH_MODELS.find((m) => m.id === unit.model) : undefined;
      const total = Math.max(1, unit.ports || modelDef?.ports || 16);
      const portsX = bounds.x + 22;
      const innerW = bounds.w - 44; // 320 - 44 = 276px

      if (unit.type !== 'switch') {
        const idx = Math.max(0, Math.min(11, portNum - 1));
        return {
          x: Math.round(portsX + idx * 15 + 5),
          y: Math.round(bounds.y + 33),
          side: goRight ? 'right' : 'left',
          isPort: true,
        };
      }

      const sfpCount = modelDef?.sfpCount || 0;
      const copperCount = Math.max(0, total - sfpCount);

      if (sfpCount > 0 && portNum > copperCount) {
        const sfpIdx = Math.max(0, Math.min(sfpCount - 1, portNum - copperCount - 1));
        const sfpBlockW = sfpCount * 15 + Math.max(0, sfpCount - 1) * 3;
        const sfpStartX = portsX + innerW - sfpBlockW;
        return {
          x: Math.round(sfpStartX + sfpIdx * 18 + 7.5),
          y: Math.round(bounds.y + 33),
          side: goRight ? 'right' : 'left',
          isPort: true,
        };
      }

      const shownCopper = Math.min(copperCount, 48);
      const clamped = Math.max(0, Math.min(Math.max(1, shownCopper) - 1, portNum - 1));
      if (shownCopper > 12) {
        const cols = Math.ceil(shownCopper / 2);
        const col = clamped % cols;
        const row = Math.floor(clamped / cols);
        const sfpReserve = sfpCount > 0 ? sfpCount * 15 + Math.max(0, sfpCount - 1) * 3 + 18 : 0;
        const copperW = Math.max(80, innerW - sfpReserve);
        const cellW = Math.max(8, (copperW - Math.max(0, cols - 1) * 2) / cols);
        return {
          x: Math.round(portsX + col * (cellW + 2) + cellW / 2),
          y: Math.round(bounds.y + (row === 0 ? 27 : 39)),
          side: goRight ? 'right' : 'left',
          isPort: true,
        };
      }

      return {
        x: Math.round(portsX + clamped * 18 + 7.5),
        y: Math.round(bounds.y + 33),
        side: goRight ? 'right' : 'left',
        isPort: true,
      };
    }
  }

  return {
    x: goRight ? bounds.x + bounds.w : bounds.x,
    y: cy,
    side: goRight ? 'right' : 'left',
  };
}

export interface BusSlotOption {
  slotIndex: number;
  slotCount: number;
}

/**
 * Computes a clean orthogonal / stepped schematic SVG path using exact port coordinates,
 * 4-side card entry (top/bottom/left/right), and anti-crossing monotone bus fan-out.
 */
export function computeAnchoredCablePath(
  fromId: string,
  fromPort: number | undefined,
  toId: string,
  toPort: number | undefined,
  layout: ShowLayout,
  cards: MapCardModel[],
  offsetIndex = 0,
  busSlot?: BusSlotOption,
): CablePathResult | null {
  const bFrom = getEndpointBounds(fromId, layout, cards);
  const bTo = getEndpointBounds(toId, layout, cards);
  if (!bFrom || !bTo) return null;

  const centerFrom = { x: bFrom.x + bFrom.w / 2, y: bFrom.y + bFrom.h / 2 };
  const centerTo = { x: bTo.x + bTo.w / 2, y: bTo.y + bTo.h / 2 };
  const start = getEndpointAnchor(fromId, fromPort, centerTo, layout, cards);
  const end = getEndpointAnchor(toId, toPort, centerFrom, layout, cards);
  if (!start || !end) return null;

  const slot = busSlot?.slotIndex ?? offsetIndex;
  const count = Math.max(1, busSlot?.slotCount ?? 1);
  const centeredSpread = busSlot
    ? (slot - (count - 1) / 2) * 9
    : offsetIndex === 0
      ? 0
      : (offsetIndex % 2 === 1 ? 1 : -1) * Math.ceil(offsetIndex / 2) * 9;
  const fromUnitCtx = findUnitContext(fromId, layout);
  const toUnitCtx = findUnitContext(toId, layout);

  // Port-anchored cables: drop straight into open canvas below/above single/edge unit, or fan out cleanly beside rack
  if (start.isPort || end.isPort) {
    // Same-rack port-to-port or unit-to-unit -> clean right C-channel
    if (fromUnitCtx && toUnitCtx && fromUnitCtx.rack.id === toUnitCtx.rack.id) {
      const rr = rackRect(fromUnitCtx.rack);
      const busY1 = Math.round(bFrom.y + bFrom.h + 1 + (slot % 4) * 2);
      const busY2 = Math.round(bTo.y + bTo.h + 1 + (slot % 4) * 2);
      const railX = Math.round(rr.x + rr.w + 22 + slot * 10);
      const pts: Array<[number, number]> = [
        [start.x, start.y],
        ...(start.isPort ? ([[start.x, busY1]] as Array<[number, number]>) : []),
        [railX, start.isPort ? busY1 : start.y],
        [railX, end.isPort ? busY2 : end.y],
        ...(end.isPort ? ([[end.x, busY2]] as Array<[number, number]>) : []),
        [end.x, end.y],
      ];
      return {
        d: roundedOrthogonalPath(pts, 5),
        mid: { x: railX, y: Math.round((start.y + end.y) / 2) },
        start: { x: start.x, y: start.y },
        end: { x: end.x, y: end.y },
        bulge: true,
      };
    }

    const portIsFrom = Boolean(start.isPort && fromUnitCtx && !end.isPort);
    const portCtx = portIsFrom ? fromUnitCtx! : toUnitCtx!;
    const portPt = portIsFrom ? start : end;
    const portUnitBox = portIsFrom ? bFrom : bTo;
    const cardBox = portIsFrom ? bTo : bFrom;
    const rr = rackRect(portCtx.rack);
    const cardCenter = { x: cardBox.x + cardBox.w / 2, y: cardBox.y + cardBox.h / 2 };

    const isBottomUnit = portCtx.unitIdx >= portCtx.rack.units.length - 1;
    const horizOverlap = cardBox.x + cardBox.w > rr.x - 40 && cardBox.x < rr.x + rr.w + 40;

    // Directly below bottom/only unit in rack -> clean 2-bend Z straight down into TOP of card
    if (isBottomUnit && cardBox.y >= rr.y + rr.h + 18 && horizOverlap) {
      const topX = Math.round(cardCenter.x + centeredSpread);
      const topY = cardBox.y;
      const midY = Math.round((portPt.y + topY) / 2 + centeredSpread * 0.6);
      const pts: Array<[number, number]> = portIsFrom
        ? [
            [portPt.x, portPt.y],
            [portPt.x, midY],
            [topX, midY],
            [topX, topY],
          ]
        : [
            [topX, topY],
            [topX, midY],
            [portPt.x, midY],
            [portPt.x, portPt.y],
          ];
      return {
        d: roundedOrthogonalPath(pts, 6),
        mid: { x: Math.round((portPt.x + topX) / 2), y: midY },
        start: pts[0] ? { x: pts[0][0], y: pts[0][1] } : portPt,
        end: pts[pts.length - 1]
          ? { x: pts[pts.length - 1][0], y: pts[pts.length - 1][1] }
          : { x: topX, y: topY },
        bulge: false,
      };
    }

    // Left / right side fan-out beside rack with non-crossing ordered lanes
    const exitRight = cardCenter.x >= rr.x + rr.w / 2;
    const cardSideX = exitRight ? cardBox.x : cardBox.x + cardBox.w;
    const cardSideY = Math.round(cardCenter.y);
    const grooveY = Math.round(portUnitBox.y + portUnitBox.h + 1 + slot * 2.5);
    const rackClearX = exitRight ? rr.x + rr.w + 18 : rr.x - 18;
    const availableGap = exitRight ? Math.max(0, cardSideX - rackClearX) : Math.max(0, rackClearX - cardSideX);
    const stepOut = availableGap > 48
      ? Math.min(availableGap - 18, 12 + slot * 10)
      : slot * 10;
    const trunkX = Math.round(exitRight ? rackClearX + stepOut : rackClearX - stepOut);

    const pts: Array<[number, number]> = portIsFrom
      ? [
          [portPt.x, portPt.y],
          [portPt.x, grooveY],
          [trunkX, grooveY],
          [trunkX, cardSideY],
          [cardSideX, cardSideY],
        ]
      : [
          [cardSideX, cardSideY],
          [trunkX, cardSideY],
          [trunkX, grooveY],
          [portPt.x, grooveY],
          [portPt.x, portPt.y],
        ];
    return {
      d: roundedOrthogonalPath(pts, 6),
      mid: { x: trunkX, y: Math.round((grooveY + cardSideY) / 2) },
      start: { x: pts[0][0], y: pts[0][1] },
      end: { x: pts[pts.length - 1][0], y: pts[pts.length - 1][1] },
      bulge: false,
    };
  }

  // Non-port endpoints (Card <-> Card or Whole Unit <-> Card)
  const horizSeparated = bTo.x >= bFrom.x + bFrom.w + 24 || bFrom.x >= bTo.x + bTo.w + 24;
  if (horizSeparated) {
    const x0 = bTo.x >= bFrom.x + bFrom.w + 24 ? bFrom.x + bFrom.w : bFrom.x;
    const y0 = Math.round(bFrom.y + bFrom.h / 2 + centeredSpread * 0.45);
    const x3 = bTo.x >= bFrom.x + bFrom.w + 24 ? bTo.x : bTo.x + bTo.w;
    const y3 = Math.round(bTo.y + bTo.h / 2 + centeredSpread * 0.45);
    const midX = Math.round((x0 + x3) / 2 + centeredSpread);
    return {
      d: roundedOrthogonalPath([
        [x0, y0],
        [midX, y0],
        [midX, y3],
        [x3, y3],
      ]),
      mid: { x: midX, y: Math.round((y0 + y3) / 2) },
      start: { x: x0, y: y0 },
      end: { x: x3, y: y3 },
      bulge: false,
    };
  }

  const vertSeparated = bTo.y >= bFrom.y + bFrom.h + 24 || bFrom.y >= bTo.y + bTo.h + 24;
  if (vertSeparated) {
    const goDown = bTo.y >= bFrom.y + bFrom.h + 24;
    const x0 = Math.round(bFrom.x + bFrom.w / 2 + centeredSpread * 0.6);
    const y0 = goDown ? bFrom.y + bFrom.h : bFrom.y;
    const x3 = Math.round(bTo.x + bTo.w / 2 + centeredSpread * 0.6);
    const y3 = goDown ? bTo.y : bTo.y + bTo.h;
    const midY = Math.round((y0 + y3) / 2 + centeredSpread);
    return {
      d: roundedOrthogonalPath([
        [x0, y0],
        [x0, midY],
        [x3, midY],
        [x3, y3],
      ]),
      mid: { x: Math.round((x0 + x3) / 2), y: midY },
      start: { x: x0, y: y0 },
      end: { x: x3, y: y3 },
      bulge: false,
    };
  }

  const x0 = bFrom.x + bFrom.w;
  const y0 = Math.round(bFrom.y + bFrom.h / 2);
  const x3 = bTo.x + bTo.w;
  const y3 = Math.round(bTo.y + bTo.h / 2);
  const trunkX = Math.round(Math.max(x0, x3) + 42 + slot * 10);
  return {
    d: roundedOrthogonalPath([
      [x0, y0],
      [trunkX, y0],
      [trunkX, y3],
      [x3, y3],
    ]),
    mid: { x: trunkX, y: Math.round((y0 + y3) / 2) },
    start: { x: x0, y: y0 },
    end: { x: x3, y: y3 },
    bulge: true,
  };
}

export interface CablePathResult {
  d: string;
  mid: { x: number; y: number };
  start: { x: number; y: number };
  end: { x: number; y: number };
  bulge: boolean;
}

export function computeCablePath(
  a: { x: number; y: number; w: number; h: number },
  b: { x: number; y: number; w: number; h: number },
  offsetIndex = 0,
): CablePathResult {
  let x0: number;
  let y0: number;
  let x3: number;
  let y3: number;
  let bulge = false;

  if (b.x >= a.x + a.w + 30) {
    x0 = a.x + a.w;
    y0 = a.y + a.h / 2;
    x3 = b.x;
    y3 = b.y + b.h / 2;
  } else if (a.x >= b.x + b.w + 30) {
    x0 = a.x;
    y0 = a.y + a.h / 2;
    x3 = b.x + b.w;
    y3 = b.y + b.h / 2;
  } else {
    x0 = a.x + a.w;
    y0 = a.y + a.h / 2;
    x3 = b.x + b.w;
    y3 = b.y + b.h / 2;
    bulge = true;
  }

  const off = offsetIndex * 7;
  let p1x: number;
  let p1y: number;
  let p2x: number;
  let p2y: number;
  if (bulge) {
    const bx = Math.max(x0, x3) + 60 + Math.abs(y3 - y0) * 0.12 + off;
    p1x = bx;
    p1y = y0;
    p2x = bx;
    p2y = y3;
  } else {
    const dx = (x3 - x0) / 2;
    p1x = x0 + dx;
    p1y = y0 + off;
    p2x = x3 - dx;
    p2y = y3 + off;
  }

  const midX = (x0 + 3 * p1x + 3 * p2x + x3) / 8;
  const midY = (y0 + 3 * p1y + 3 * p2y + y3) / 8;

  return {
    d: `M${x0} ${y0} C ${p1x} ${p1y}, ${p2x} ${p2y}, ${x3} ${y3}`,
    mid: { x: midX, y: midY },
    start: { x: x0, y: y0 },
    end: { x: x3, y: y3 },
    bulge,
  };
}

export function resolveDeptColors(layout: ShowLayout): Record<Department, string> {
  return {
    ...DEPT_COLORS,
    ...(layout.colors || {}),
  };
}

export function isDeviceLinkedInRack(ip: string, layout: ShowLayout): boolean {
  for (const r of layout.racks) {
    for (const u of r.units) {
      if (u.linkedIp === ip) return true;
    }
  }
  return false;
}

export function getVisibleMapCards(
  allCards: MapCardModel[],
  layout: ShowLayout,
): MapCardModel[] {
  return allCards.filter(
    (c) => !layout.cards[c.id]?.hidden && !isDeviceLinkedInRack(c.id, layout),
  );
}

interface EndpointTargetInfo {
  name: string;
  unit?: RackUnit;
  rack?: RackLayout;
  device?: DiscoveredDevice;
}

function resolveEndpointTarget(
  id: string,
  snap: MonitorSnapshot,
  layout: ShowLayout,
): EndpointTargetInfo | null {
  const dev = snap.devices.find((d) => d.ip === id);
  if (dev) {
    return {
      name: layout.cards[id]?.customName || dev.displayName,
      device: dev,
    };
  }
  for (const r of layout.racks) {
    if (r.id === id) {
      return { name: r.name, rack: r };
    }
    const u = r.units.find((x) => x.id === id);
    if (u) {
      const linkedDev = u.linkedIp ? snap.devices.find((d) => d.ip === u.linkedIp) : undefined;
      return {
        name: u.name,
        unit: u,
        rack: r,
        device: linkedDev,
      };
    }
  }
  return null;
}

const PASSIVE_DMX_TYPES = new Set(['splitter', 'merger', 'booster', 'wireless', 'patch']);

function evaluateDmxOutput(
  targetId: string,
  portNum: number | undefined,
  snap: MonitorSnapshot,
  layout: ShowLayout,
  visited = new Set<string>(),
): 'ok' | 'warn' | 'bad' | 'idle' {
  const info = resolveEndpointTarget(targetId, snap, layout);
  if (!info) return 'idle';

  if (info.device) {
    if (!info.device.online || info.device.danteOffline) return 'bad';
    if (info.device.artnet) {
      const activeArtNet = new Set<number>(
        snap.artnetFlows.filter((f) => f.active).map((f) => f.universe),
      );
      const activeSacn = new Set<number>(
        snap.sacnFlows.filter((f) => f.active).map((f) => f.universe),
      );
      const ports = info.device.artnet.ports.filter((p) => p.canOutput);
      if (ports.length > 0) {
        const pick = portNum ? [ports[portNum - 1]].filter(Boolean) : ports;
        if (pick.length === 0) return 'idle';
        if (pick.some((p) => p.outputDropped)) return 'bad';
        if (pick.some((p) => p.merging)) return 'warn';
        const anyActive = pick.some((p) => p.outputActive);
        if (
          !anyActive &&
          pick.some((p) => (p.outputSacn ? activeSacn.has(p.outUniverse) : activeArtNet.has(p.outUniverse)))
        ) {
          return 'bad';
        }
        return anyActive ? 'ok' : 'idle';
      }
    }
  }

  if (info.unit && PASSIVE_DMX_TYPES.has(info.unit.type)) {
    if (visited.has(targetId)) return 'idle';
    visited.add(targetId);
    const ins = layout.cables.filter((c) => c.signal === 'dmx' && c.toId === targetId);
    const statuses = ins.map((c) => evaluateDmxOutput(c.fromId, c.fromPort, snap, layout, visited));
    if (statuses.includes('ok')) return 'ok';
    if (statuses.includes('warn')) return 'warn';
    if (statuses.includes('bad')) return 'bad';
    return 'idle';
  }

  return 'idle';
}

export function evaluateCableStatus(
  cable: CableLayout,
  snap: MonitorSnapshot,
  layout: ShowLayout,
): 'ok' | 'warn' | 'bad' | 'idle' {
  const a = resolveEndpointTarget(cable.fromId, snap, layout);
  const b = resolveEndpointTarget(cable.toId, snap, layout);
  if (!a || !b) return 'idle';

  if (snap.adapterOffline) {
    if (a.device?.isSelf || b.device?.isSelf) return 'bad';
    return 'idle';
  }

  const checkSwitchPort = (
    info: EndpointTargetInfo,
    portNum?: number,
  ): { up: boolean; slowed: boolean } | null => {
    if (!info.unit || info.unit.type !== 'switch' || !info.unit.linkedIp || !portNum) {
      return null;
    }
    const sw = snap.switches.find((s) => s.ip === info.unit!.linkedIp);
    if (!sw || !sw.ok) return null;
    const p = sw.ports.find((sp) => sp.n === portNum) || sw.ports[portNum - 1];
    if (!p) return null;
    return {
      up: p.up,
      slowed: Boolean(p.up && p.prevSpeed && p.speed && p.speed < p.prevSpeed),
    };
  };

  const portA = checkSwitchPort(a, cable.fromPort);
  const portB = checkSwitchPort(b, cable.toPort);
  if (portA?.up === false || portB?.up === false) {
    return 'bad';
  }

  if (a.device && (!a.device.online || a.device.danteOffline)) return 'bad';
  if (b.device && (!b.device.online || b.device.danteOffline)) return 'bad';

  if (cable.signal === 'dmx') {
    const dmxSt = evaluateDmxOutput(cable.fromId, cable.fromPort, snap, layout);
    if (dmxSt !== 'idle' || a.device?.artnet) {
      return dmxSt;
    }
  }

  if (portA?.slowed || portB?.slowed) return 'warn';
  if (portA?.up === true || portB?.up === true) return 'ok';
  if (a.device && b.device) return 'ok';
  return 'idle';
}

export function formatCableLabel(
  cable: CableLayout,
  snap: MonitorSnapshot,
  layout: ShowLayout,
): string {
  if (cable.label) return cable.label;
  if (cable.signal === 'dmx') {
    if (!cable.fromPort) return 'DMX';
    const fromInfo = resolveEndpointTarget(cable.fromId, snap, layout);
    const outs = fromInfo?.device?.artnet?.ports.filter((p) => p.canOutput) || [];
    const targetPort = outs[cable.fromPort - 1];
    return `Out ${cable.fromPort}${targetPort !== undefined ? ` · U${targetPort.outUniverse}` : ''}`;
  }
  const pa = cable.fromPort ? `P${cable.fromPort}` : '';
  const pb = cable.toPort ? `P${cable.toPort}` : '';
  const sigShort =
    CABLE_SIGNALS.find((s) => s.id === cable.signal)?.label.split(' ')[0] || 'Network';
  const base = pa && pb ? `${pa} → ${pb}` : pa || pb || sigShort;

  const getPortSpeed = (id: string, portNum?: number): number | null => {
    if (!portNum) return null;
    const info = resolveEndpointTarget(id, snap, layout);
    if (!info?.unit || info.unit.type !== 'switch' || !info.unit.linkedIp) return null;
    const sw = snap.switches.find((s) => s.ip === info.unit!.linkedIp);
    if (!sw || !sw.ok) return null;
    const p = sw.ports.find((sp) => sp.n === portNum) || sw.ports[portNum - 1];
    return p && p.up && p.speed ? p.speed : null;
  };

  const speed = getPortSpeed(cable.fromId, cable.fromPort) ?? getPortSpeed(cable.toId, cable.toPort);
  if (!speed) return base;
  const speedStr = speed >= 1000 ? `${speed / 1000} Gb` : `${speed} Mb`;
  return `${base} · ${speedStr}`;
}

export function evaluateRackIssues(
  snap: MonitorSnapshot,
  layout: ShowLayout,
): DiagnosticFinding[] {
  const findings: DiagnosticFinding[] = [];

  for (const cable of layout.cables) {
    const status = evaluateCableStatus(cable, snap, layout);
    if (status !== 'bad') continue;

    const a = resolveEndpointTarget(cable.fromId, snap, layout);
    const b = resolveEndpointTarget(cable.toId, snap, layout);
    if (!a || !b) continue;
    // Avoid emitting duplicate rack-link / rack-dmx alerts alongside the primary adapter-disconnected finding
    if (snap.adapterOffline && (a.device?.isSelf || b.device?.isSelf)) continue;

    if (cable.signal === 'dmx') {
      const passiveTypes = new Set(['splitter', 'merger', 'booster', 'wireless', 'patch']);
      if (a.unit && passiveTypes.has(a.unit.type)) continue;

      findings.push({
        id: `rack-dmx-${cable.id}`,
        category: 'lighting',
        severity: 'problem',
        title: `${b.name} has no DMX from ${a.name}`,
        summary: `DMX cable from ${a.name}${cable.fromPort ? ` Out ${cable.fromPort}` : ''} to ${b.name} is inactive or source is offline.`,
        why: 'Fixtures downstream of this DMX line will hold last look or go dark if no data is arriving.',
        remediation: [
          `Confirm DMX output is enabled on ${a.name}${cable.fromPort ? ` port ${cable.fromPort}` : ''}.`,
          `Inspect the 5-pin/3-pin XLR cable between ${a.name} and ${b.name}.`,
        ],
      });
    } else {
      findings.push({
        id: `rack-link-${cable.id}`,
        category: 'devices',
        severity: 'problem',
        title: `Network link down: ${a.name} ↔ ${b.name}`,
        summary: `Switch port or endpoint along cable${cable.label ? ` "${cable.label}"` : ''} is down or offline.`,
        why: 'Downstream stage racks or devices on this trunk are unreachable.',
        remediation: [
          'Check Ethernet/fiber patch cables at both ends of this link.',
          'Verify power and SFP transceivers on both rack units.',
        ],
      });
    }
  }

  const monitorAgeMs = snap.startedAt !== null ? snap.now - snap.startedAt : 0;
  if (monitorAgeMs > 25000 && !snap.adapterOffline) {
    for (const r of layout.racks) {
      r.units.forEach((u, idx) => {
        if (!u.linkedIp) return;
        const dev = snap.devices.find((d) => d.ip === u.linkedIp);
        if (!dev) {
          findings.push({
            id: `rack-missing-${u.id}`,
            category: 'devices',
            severity: 'warn',
            title: `${u.name} not found on the network`,
            summary: `${r.name} (${idx + 1}U) is linked to ${u.linkedIp}, which has not responded on this adapter.`,
            why: 'Expected rack hardware has not answered ping, ARP, ArtPoll, mDNS, or SNMP.',
            remediation: [
              `Check power and network link on ${u.name}.`,
              `Verify its IP address is ${u.linkedIp} and on the active show subnet.`,
            ],
            affectedIps: [u.linkedIp],
          });
        }
      });
    }
  }

  return findings;
}

export interface BuiltinTemplateItem {
  id: string;
  name: string;
  note: string;
  layout: ShowLayout;
}

export function getBuiltinTemplates(): BuiltinTemplateItem[] {
  const sw = (id: string, name: string, model = 'gigacore10', ports = 10): RackUnit => ({
    id,
    type: 'switch',
    name,
    model,
    ports,
    community: 'public',
  });
  const node = (id: string, name: string): RackUnit => ({
    id,
    type: 'node',
    name,
    ports: 4,
  });
  const spl = (id: string, name: string, ways = 6): RackUnit => ({
    id,
    type: 'splitter',
    name,
    ports: ways,
    ways,
  });
  const distro = (id: string): RackUnit => ({
    id,
    type: 'distro',
    name: 'Power Distro',
  });

  // Template 1: FOH Switch + Dual Stage Racks
  const t1: ShowLayout = {
    version: 1,
    cards: {},
    zones: [
      { id: 'z-foh', name: 'FOH', x: 30, y: 30, w: 420, h: 460, color: '#F59E0B' },
      { id: 'z-stage', name: 'Stage', x: 520, y: 30, w: 840, h: 520, color: '#38BDF8' },
    ],
    racks: [
      {
        id: 'rk-foh',
        name: 'FOH Rack',
        x: 50,
        y: 80,
        size: 4,
        units: [sw('u-foh-sw', 'FOH Switch'), distro('u-foh-pwr')],
      },
      {
        id: 'rk-sl',
        name: 'Stage Left',
        x: 550,
        y: 80,
        size: 8,
        units: [
          sw('u-sl-sw', 'SL Switch'),
          node('u-sl-node', 'SL DMX Node'),
          spl('u-sl-s1', 'SPL-1 (Truss 1)'),
          spl('u-sl-s2', 'SPL-2 (Truss 2)'),
          spl('u-sl-s3', 'SPL-3 (Floor)', 8),
          distro('u-sl-pwr'),
        ],
      },
      {
        id: 'rk-sr',
        name: 'Stage Right',
        x: 960,
        y: 80,
        size: 4,
        units: [
          sw('u-sr-sw', 'SR Switch'),
          node('u-sr-node', 'SR DMX Node'),
          spl('u-sr-s1', 'SPL-4 (Downstage)', 4),
          distro('u-sr-pwr'),
        ],
      },
    ],
    cables: [
      { id: 'c1', fromId: 'u-foh-sw', fromPort: 10, toId: 'u-sl-sw', toPort: 9, signal: 'network', color: '#38BDF8', label: 'FOH Trunk A' },
      { id: 'c2', fromId: 'u-sl-sw', fromPort: 10, toId: 'u-sr-sw', toPort: 10, signal: 'network', color: '#38BDF8', label: 'Stage Ring' },
      { id: 'c3', fromId: 'u-sl-sw', fromPort: 3, toId: 'u-sl-node', signal: 'network', color: '#38BDF8' },
      { id: 'c4', fromId: 'u-sr-sw', fromPort: 3, toId: 'u-sr-node', signal: 'network', color: '#38BDF8' },
      { id: 'c5', fromId: 'u-sl-node', fromPort: 1, toId: 'u-sl-s1', signal: 'dmx', color: '#F59E0B' },
      { id: 'c6', fromId: 'u-sl-node', fromPort: 2, toId: 'u-sl-s2', signal: 'dmx', color: '#F59E0B' },
      { id: 'c7', fromId: 'u-sl-node', fromPort: 3, toId: 'u-sl-s3', signal: 'dmx', color: '#F59E0B' },
      { id: 'c8', fromId: 'u-sr-node', fromPort: 1, toId: 'u-sr-s1', signal: 'dmx', color: '#F59E0B' },
    ],
    labels: [],
  };

  // Template 2: Direct-to-Stage 8U Rack
  const t2: ShowLayout = {
    version: 1,
    cards: {},
    zones: [
      { id: 'z2-foh', name: 'FOH', x: 30, y: 30, w: 360, h: 420, color: '#F59E0B' },
      { id: 'z2-stg', name: 'Stage Rack', x: 520, y: 30, w: 440, h: 520, color: '#38BDF8' },
    ],
    racks: [
      {
        id: 'rk-main',
        name: 'Stage Rack',
        x: 550,
        y: 80,
        size: 8,
        units: [
          sw('u2-sw', 'Stage Switch'),
          node('u2-node', 'Stage DMX Node'),
          spl('u2-s1', 'SPL-1 (Truss 1)'),
          spl('u2-s2', 'SPL-2 (Truss 2)'),
          spl('u2-s3', 'SPL-3 (Floor)'),
          distro('u2-pwr'),
        ],
      },
    ],
    cables: [
      { id: 'c2-1', fromId: 'u2-sw', fromPort: 3, toId: 'u2-node', signal: 'network', color: '#38BDF8' },
      { id: 'c2-2', fromId: 'u2-node', fromPort: 1, toId: 'u2-s1', signal: 'dmx', color: '#F59E0B' },
      { id: 'c2-3', fromId: 'u2-node', fromPort: 2, toId: 'u2-s2', signal: 'dmx', color: '#F59E0B' },
      { id: 'c2-4', fromId: 'u2-node', fromPort: 3, toId: 'u2-s3', signal: 'dmx', color: '#F59E0B' },
    ],
    labels: [],
  };

  return [
    {
      id: 'builtin-2racks',
      name: 'FOH Switch + Dual Stage Racks',
      note: '4U FOH · 8U Stage Left · 4U Stage Right · Pre-wired trunks & splitters',
      layout: t1,
    },
    {
      id: 'builtin-direct',
      name: 'Direct-to-Stage 8U Rack',
      note: 'Single 8U Stage Rack with Switch, DMX Node, 3 Splitters & Distro',
      layout: t2,
    },
  ];
}

export function captureBaseline(snap: MonitorSnapshot, layout: ShowLayout): ShowBaseline {
  const devices = snap.devices
    .filter((d) => !d.isSelf && d.online && !d.danteOffline)
    .map((d) => ({
      ip: d.ip,
      mac: d.mac,
      name: layout.deviceLabels?.[d.ip] || layout.cards[d.ip]?.customName || d.displayName,
    }));

  const artnetUniverses = Array.from(
    new Set(snap.artnetFlows.filter((f) => f.active).map((f) => f.universe)),
  ).sort((a, b) => a - b);

  const sacnUniverses = Array.from(
    new Set(snap.sacnFlows.filter((f) => f.active).map((f) => f.universe)),
  ).sort((a, b) => a - b);

  return {
    lockedAt: Date.now(),
    devices,
    artnetUniverses,
    sacnUniverses,
  };
}

export function evaluateBaselineDiff(
  snap: MonitorSnapshot,
  baseline: ShowBaseline | null | undefined,
): DiagnosticFinding[] {
  if (!baseline || snap.adapterOffline) return [];
  const findings: DiagnosticFinding[] = [];
  const byIp = new Map(snap.devices.map((d) => [d.ip, d]));
  const baselineIps = new Set(baseline.devices.map((b) => b.ip));

  for (const expected of baseline.devices) {
    const cur = byIp.get(expected.ip);
    if (!cur || !cur.online || cur.danteOffline) {
      findings.push({
        id: `baseline-missing-${expected.ip}`,
        category: 'devices',
        severity: 'problem',
        title: `Missing from Baseline: ${expected.name}`,
        summary: `${expected.name} (${expected.ip}) was present when baseline was locked and is now unreachable.`,
        why: 'A locked production device dropped off the network during show readiness or live operation.',
        remediation: [
          `Check power and Ethernet link on ${expected.name} (${expected.ip}).`,
          'Inspect switch port status for link loss or PoE drop.',
        ],
        affectedIps: [expected.ip],
      });
    } else if (expected.mac && cur.mac && cur.mac.toLowerCase() !== expected.mac.toLowerCase()) {
      findings.push({
        id: `baseline-mac-${expected.ip}`,
        category: 'devices',
        severity: 'problem',
        title: `Baseline MAC Changed: ${expected.name}`,
        summary: `${expected.ip} changed MAC from ${expected.mac} to ${cur.mac}.`,
        why: 'Another device may have taken this IP address or NIC failover occurred.',
        remediation: [
          `Verify physical unit at ${expected.ip}.`,
          'Check for duplicate static IP assignments.',
        ],
        affectedIps: [expected.ip],
      });
    }
  }

  for (const dev of snap.devices) {
    if (dev.isSelf || !dev.online) continue;
    if (!baselineIps.has(dev.ip)) {
      findings.push({
        id: `baseline-rogue-${dev.ip}`,
        category: 'devices',
        severity: 'warn',
        title: `Unknown Device Since Baseline: ${dev.displayName}`,
        summary: `${dev.displayName} (${dev.ip}) joined the network after the baseline was locked.`,
        why: 'An unexpected laptop, router, or node connected to the show VLAN.',
        remediation: [
          'Confirm this unit is authorized for the show.',
          'Lock Baseline again if you intentionally added this device.',
        ],
        affectedIps: [dev.ip],
      });
    }
  }

  const activeArt = new Set(snap.artnetFlows.filter((f) => f.active).map((f) => f.universe));
  for (const u of baseline.artnetUniverses) {
    if (!activeArt.has(u)) {
      findings.push({
        id: `baseline-art-${u}`,
        category: 'lighting',
        severity: 'warn',
        title: `Baseline Art-Net U${u} Silent`,
        summary: `Art-Net Universe ${u} was active at baseline lock but is not transmitting now.`,
        why: 'Console session, network output, or DMX sender may have stopped.',
        remediation: ['Verify console Art-Net output and universe patching.'],
      });
    }
  }

  const activeSacn = new Set(snap.sacnFlows.filter((f) => f.active).map((f) => f.universe));
  for (const u of baseline.sacnUniverses) {
    if (!activeSacn.has(u)) {
      findings.push({
        id: `baseline-sacn-${u}`,
        category: 'lighting',
        severity: 'warn',
        title: `Baseline sACN U${u} Silent`,
        summary: `sACN Universe ${u} was active at baseline lock but is not transmitting now.`,
        why: 'sACN sender stopped or multicast routing/IGMP dropped.',
        remediation: ['Check lighting console sACN output and switch IGMP querier.'],
      });
    }
  }

  return findings;
}
