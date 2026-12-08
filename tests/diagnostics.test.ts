import { describe, expect, it } from 'vitest';
import { evaluateDiagnostics } from '../src/main/engine/diagnostics';
import { classifyProtocolListener } from '../src/shared/alerts';
import type {
  DiscoveredDevice,
  NetworkInterfaceInfo,
  PortCheckResult,
  ScanMeta,
} from '../src/shared/types';

function makeIface(overrides?: Partial<NetworkInterfaceInfo>): NetworkInterfaceInfo {
  return {
    name: 'eth0',
    label: 'Ethernet',
    address: '10.0.0.10',
    netmask: '255.255.255.0',
    prefix: 24,
    mac: '00:11:22:33:44:55',
    network: '10.0.0.0',
    broadcast: '10.0.0.255',
    isWifi: false,
    isVirtual: false,
    isLinkLocal: false,
    extraSubnets: [],
    ...overrides,
  };
}

function makeDevice(overrides?: Partial<DiscoveredDevice>): DiscoveredDevice {
  return {
    ip: '10.0.0.20',
    mac: '00:11:22:33:44:66',
    macHistory: ['00:11:22:33:44:66'],
    vendor: 'Example Gear',
    isRandomMac: false,
    isSelf: false,
    onPrimarySubnet: true,
    onAnyAdapterSubnet: true,
    latencyMs: 1.2,
    firstSeen: 1000,
    lastSeen: 2000,
    online: true,
    watched: false,
    missedProbes: 0,
    label: '',
    seenBy: { ping: true, arp: true },
    department: 'network',
    kind: 'device',
    displayName: 'Example Gear',
    ...overrides,
  };
}

const cleanPorts: PortCheckResult[] = [
  { port: 6454, protocol: 'Art-Net', label: 'Lighting DMX', status: 'free' },
  { port: 5568, protocol: 'sACN', label: 'Streaming ACN', status: 'free' },
];

const cleanScan: ScanMeta = {
  startedAt: 1000,
  completedAt: 2000,
  scannedRanges: ['10.0.0.0/24'],
  partialSubnet: false,
  pingAliveCount: 1,
  arpEntryCount: 1,
  broadcastBlocked: null,
};

describe('evaluateDiagnostics', () => {
  it('returns ok on a healthy wired single-NIC network', () => {
    const iface = makeIface();
    const res = evaluateDiagnostics({
      iface,
      allInterfaces: [iface],
      devices: [makeDevice()],
      portChecks: cleanPorts,
      scan: cleanScan,
    });
    expect(res.overallSeverity).toBe('ok');
    expect(res.findings).toHaveLength(0);
  });

  it('flags link-local 169.254.x.x as problem and Wi-Fi + multi-NIC as warn', () => {
    const wifi = makeIface({
      name: 'wlan0',
      label: 'Wi-Fi',
      address: '169.254.12.34',
      isWifi: true,
      isLinkLocal: true,
    });
    const wired = makeIface({ name: 'eth1', label: 'USB LAN', address: '192.168.1.5' });

    const res = evaluateDiagnostics({
      iface: wifi,
      allInterfaces: [wifi, wired],
      devices: [],
      portChecks: cleanPorts,
      scan: cleanScan,
    });

    expect(res.overallSeverity).toBe('problem');
    const ids = res.findings.map((f) => f.id);
    expect(ids).toContain('adapter-link-local');
    expect(ids).toContain('adapter-wifi');
    expect(ids).toContain('adapter-multi-homed');
  });

  it('flags duplicate IP conflicts, off-subnet devices, busy ports, and offline watched devices', () => {
    const iface = makeIface();
    const conflictDev = makeDevice({
      ip: '10.0.0.50',
      mac: 'aa:bb:cc:dd:ee:01',
      macHistory: ['aa:bb:cc:dd:ee:01', 'aa:bb:cc:dd:ee:02'],
    });
    const offSubnetDev = makeDevice({
      ip: '2.0.0.99',
      mac: '00:11:22:33:44:77',
      macHistory: ['00:11:22:33:44:77'],
      onPrimarySubnet: false,
      onAnyAdapterSubnet: false,
    });
    const droppedWatched = makeDevice({
      ip: '10.0.0.60',
      mac: '00:11:22:33:44:88',
      macHistory: ['00:11:22:33:44:88'],
      watched: true,
      online: false,
      missedProbes: 3,
      label: 'FOH Console',
      displayName: 'FOH Console',
    });

    const res = evaluateDiagnostics({
      iface,
      allInterfaces: [iface],
      devices: [conflictDev, offSubnetDev, droppedWatched],
      portChecks: [{ port: 6454, protocol: 'Art-Net', label: 'Lighting DMX', status: 'busy' }],
      scan: cleanScan,
    });

    expect(res.overallSeverity).toBe('problem');
    const ids = res.findings.map((f) => f.id);
    expect(ids).toContain('conflict-ip-10.0.0.50');
    expect(ids).toContain('devices-off-subnet');
    expect(ids).toContain('device-offline-10.0.0.60');
    expect(ids).toContain('ports-busy');
  });

  it('flags Art-Net dual senders, sACN priority clashes, dual Dante clocks, timecode mismatch, and switch port issues', () => {
    const iface = makeIface();
    const res = evaluateDiagnostics({
      iface,
      allInterfaces: [iface],
      devices: [],
      portChecks: cleanPorts,
      scan: cleanScan,
      artnetFlows: [
        { src: '10.0.0.11', universe: 1, rate: 44, total: 100, active: true, firstSeen: 0, lastSeen: 1000, age: 0, seqJumps: 0 },
        { src: '10.0.0.12', universe: 1, rate: 44, total: 100, active: true, firstSeen: 0, lastSeen: 1000, age: 0, seqJumps: 0 },
      ],
      sacnFlows: [
        { src: '10.0.0.11', cid: 'a', name: 'Desk A', universe: 2, priority: 100, rate: 44, total: 100, active: true, terminated: false, firstSeen: 0, lastSeen: 1000, age: 0 },
        { src: '10.0.0.12', cid: 'b', name: 'Desk B', universe: 2, priority: 100, rate: 44, total: 100, active: true, terminated: false, firstSeen: 0, lastSeen: 1000, age: 0 },
      ],
      ptpClocks: [
        { version: 1, domain: '_DFLT', src: '10.0.0.21', grandmaster: null, stopped: false, count: 10, firstSeen: 0, lastSeen: 1000, age: 0 },
        { version: 1, domain: '_DFLT', src: '10.0.0.22', grandmaster: null, stopped: false, count: 10, firstSeen: 0, lastSeen: 1000, age: 0 },
      ],
      artTimecode: [{ src: '10.0.0.11', tc: '01:00:00:00', fps: '25', age: 200 }],
      timecode: {
        mtc: [{ name: 'USB MIDI', seen: true, running: true, tc: '01:00:00:00', fps: 30, fpsLabel: '30 fps', jumpsRecent: 0, lastJump: null }],
        midiInputs: ['USB MIDI'],
        midiError: null,
        ltc: null,
      },
      switches: [
        {
          ip: '10.0.0.2',
          ok: true,
          name: 'FOH-Switch',
          ports: [
            { n: 1, name: 'Port 1', up: false, speed: null, prevSpeed: 1000, inErrors: 0, errorsRising: false, poe: false, macs: [], downSince: 500 },
            { n: 2, name: 'Port 2', up: true, speed: 100, prevSpeed: 1000, inErrors: 4, errorsRising: true, poe: true, macs: [], downSince: null },
          ],
        },
      ],
    });

    const ids = res.findings.map((f) => f.id);
    expect(ids).toContain('lighting-artnet-dual-1');
    expect(ids).toContain('lighting-sacn-priority-2');
    expect(ids).toContain('sound-ptp1-multi-_DFLT');
    expect(ids).toContain('tc-rate-mismatch');
    expect(ids).toContain('switch-port-down-10.0.0.2-1');
    expect(ids).toContain('switch-port-speed-10.0.0.2-2');
    expect(ids).toContain('switch-port-errors-10.0.0.2-2');
  });

  it('flags offline unwatched ping-discovered devices as problem findings', () => {
    const iface = makeIface();
    const droppedPeer = makeDevice({
      ip: '10.0.0.75',
      watched: false,
      online: false,
      missedProbes: 2,
      seenBy: { ping: true },
      label: 'Stage Box',
      displayName: 'Stage Box',
    });

    const res = evaluateDiagnostics({
      iface,
      allInterfaces: [iface],
      devices: [droppedPeer],
      portChecks: cleanPorts,
      scan: cleanScan,
    });

    expect(res.overallSeverity).toBe('problem');
    expect(res.findings.some((f) => f.id === 'device-offline-10.0.0.75')).toBe(true);
  });

  it('flags disconnected adapter link immediately, keeps idle OSC at info, and skips disabled LTC', () => {
    const iface = makeIface();
    const res = evaluateDiagnostics({
      iface,
      adapterOffline: true,
      allInterfaces: [iface],
      devices: [],
      portChecks: cleanPorts,
      scan: cleanScan,
      oscFlows: [
        { src: '10.0.0.30', port: 8000, rate: 0, total: 2, active: false, addresses: ['/go'], firstSeen: 1000, lastSeen: 1000, age: 5000 },
      ],
      timecode: {
        mtc: [],
        midiInputs: [],
        midiError: null,
        ltc: {
          enabled: false,
          deviceId: 'mic1',
          deviceLabel: 'Mic',
          channel: 0,
          level: 0,
          running: false,
          tc: null,
          fps: null,
          fpsLabel: null,
          df: false,
          jumpsRecent: 0,
          lastJump: null,
          listenSecs: 10,
        },
      },
    });

    expect(res.overallSeverity).toBe('problem');
    expect(res.findings.find((f) => f.id === 'adapter-disconnected')?.severity).toBe('problem');
    expect(res.findings.find((f) => f.id === 'control-osc-stopped-10.0.0.30-8000')?.severity).toBe('info');
    expect(res.findings.some((f) => f.id === 'tc-ltc-nosignal')).toBe(false);
  });

  it('suppresses cascading downstream unreachable alarms during adapterOffline and skips cleanly terminated sACN', () => {
    const iface = makeIface();
    const res = evaluateDiagnostics({
      iface,
      adapterOffline: true,
      allInterfaces: [iface],
      devices: [
        {
          ip: '10.0.0.50',
          mac: '00:11:22:33:44:66',
          macHistory: ['00:11:22:33:44:66'],
          vendor: 'MA',
          isRandomMac: false,
          isSelf: false,
          onPrimarySubnet: true,
          onAnyAdapterSubnet: true,
          latencyMs: null,
          firstSeen: 1000,
          lastSeen: 1000,
          online: false,
          watched: false,
          missedProbes: 2,
          label: '',
          seenBy: { ping: true },
          department: 'lighting',
          kind: 'node',
          displayName: 'Truss Node',
          artnet: null,
        },
      ],
      switches: [{ ip: '10.0.0.2', ok: false, ports: [], error: 'timeout' }],
      sacnFlows: [
        {
          src: '10.0.0.10',
          cid: 'cid-1',
          name: 'Console',
          universe: 1,
          priority: 100,
          rate: 0,
          total: 50,
          active: false,
          terminated: true,
          firstSeen: 1000,
          lastSeen: 1000,
          age: 5000,
        },
      ],
      portChecks: cleanPorts,
      scan: cleanScan,
    });

    expect(res.findings.some((f) => f.id === 'adapter-disconnected')).toBe(true);
    expect(res.findings.some((f) => f.id.startsWith('device-offline-'))).toBe(false);
    expect(res.findings.some((f) => f.id.startsWith('switch-unreachable-'))).toBe(false);
    expect(res.findings.some((f) => f.id.startsWith('lighting-sacn-stopped-'))).toBe(false);
  });

  it('classifies protocol listener states consistently across views', () => {
    const base = {
      key: 'OSC',
      where: 'UDP 8000',
      dept: 'video' as const,
      listening: true,
      errors: [] as string[],
      rate: 0,
      total: 0,
      age: null as number | null,
      sources: [] as string[],
      ops: {},
    };

    expect(classifyProtocolListener({ ...base, rate: 12, total: 20, age: 100 }).badgeClass).toBe('badge-ok');
    expect(classifyProtocolListener({ ...base, total: 5, age: 5000 }).badgeClass).toBe('badge-info');
    expect(classifyProtocolListener(base).badgeClass).toBe('badge-neutral');
    expect(classifyProtocolListener({ ...base, listening: false, errors: ['EADDRINUSE busy'] }).badgeClass).toBe('badge-warn');
    expect(classifyProtocolListener({ ...base, listening: false, errors: ['EACCES permission denied'] }).badgeClass).toBe('badge-problem');
  });
});
