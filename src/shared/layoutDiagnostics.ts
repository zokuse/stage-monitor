import type {
  ArtNetPortInfo,
  CableLayout,
  DiagnosticFinding,
  DiscoveredDevice,
  MonitorSnapshot,
  RackLayout,
  RackUnit,
  ShowBaseline,
  ShowLayout,
  SwitchState,
} from './types';

export function isSwitchTelemetryLive(
  sw: SwitchState | undefined,
  linkedDev: DiscoveredDevice | undefined,
  adapterOffline?: boolean,
): boolean {
  return (
    !adapterOffline &&
    Boolean(sw?.ok && !sw.stale) &&
    (!linkedDev || (linkedDev.online && !linkedDev.danteOffline))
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
      const allPorts = info.device.artnet.ports;
      if (allPorts.length > 0) {
        const pick = portNum
          ? [allPorts[portNum - 1]].filter((p): p is ArtNetPortInfo => Boolean(p?.canOutput))
          : allPorts.filter((p) => p.canOutput);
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
    if (!sw || !sw.ok || sw.stale) return null;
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
