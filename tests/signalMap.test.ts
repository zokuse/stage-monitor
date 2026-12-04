import { describe, expect, it } from 'vitest';
import {
  autoPlaceMissingCards,
  buildMapCards,
  computeCablePath,
  deriveSnmpMacEdges,
  evaluateCableStatus,
  evaluateRackIssues,
  formatCableLabel,
  getBuiltinTemplates,
  getVisibleMapCards,
} from '../src/renderer/components/signalMapHelpers';
import type { MonitorSnapshot, ShowLayout } from '../src/shared/types';

function baseSnapshot(overrides?: Partial<MonitorSnapshot>): MonitorSnapshot {
  return {
    running: true,
    startedAt: 1000,
    now: 2000,
    iface: {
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
    },
    allInterfaces: [],
    devices: [
      {
        ip: '10.0.0.20',
        mac: '00:11:22:33:44:66',
        macHistory: ['00:11:22:33:44:66'],
        vendor: 'Luminex',
        isRandomMac: false,
        isSelf: false,
        onPrimarySubnet: true,
        onAnyAdapterSubnet: true,
        latencyMs: 1.5,
        firstSeen: 1000,
        lastSeen: 2000,
        online: true,
        watched: false,
        missedProbes: 0,
        label: '',
        seenBy: { artnetReply: true },
        department: 'lighting',
        kind: 'node',
        displayName: 'Truss Node A',
        artnet: {
          shortName: 'Truss Node A',
          longName: 'Luminex Node',
          nodeReport: '',
          style: 'node',
          oem: 0,
          esta: 0,
          mac: '00:11:22:33:44:66',
          lastReply: 2000,
          ports: [
            {
              port: 0,
              bindIndex: 0,
              canOutput: true,
              canInput: false,
              portType: 0,
              outUniverse: 1,
              inUniverse: 0,
              outputActive: true,
              merging: false,
              outputSacn: false,
              inputActive: false,
            },
            {
              port: 1,
              bindIndex: 0,
              canOutput: true,
              canInput: false,
              portType: 0,
              outUniverse: 2,
              inUniverse: 0,
              outputActive: false,
              merging: true,
              outputSacn: false,
              inputActive: false,
            },
          ],
        },
      },
    ],
    portChecks: [],
    categories: [],
    findings: [],
    overallSeverity: 'ok',
    scan: null,
    events: [],
    showMode: false,
    artnetFlows: [],
    sacnFlows: [],
    sacnDiscovery: [],
    oscFlows: [],
    ptpClocks: [],
    artTimecode: [],
    psnFlows: [],
    citpPeers: [],
    kinetFlows: [],
    sapStreams: [],
    protocols: [],
    switches: [],
    timecode: {
      mtc: [
        {
          name: 'USB MIDI 1',
          seen: true,
          running: true,
          tc: '01:02:03:04',
          fps: 25,
          fpsLabel: '25 fps',
          jumpsRecent: 0,
          lastJump: null,
        },
      ],
      midiInputs: ['USB MIDI 1'],
      midiError: null,
      ltc: {
        enabled: true,
        deviceId: 'mic1',
        deviceLabel: 'Audio Interface Ch1',
        channel: 0,
        level: 0.25,
        running: true,
        tc: '01:02:03:05',
        fps: 25,
        fpsLabel: '25 fps',
        df: false,
        jumpsRecent: 0,
        lastJump: null,
        listenSecs: 10,
      },
    },
    ...overrides,
  };
}

describe('signalMapHelpers', () => {
  it('buildMapCards populates kind, dmxPorts, and virtual MTC/LTC cards', () => {
    const cards = buildMapCards(baseSnapshot());
    const nodeCard = cards.find((c) => c.id === '10.0.0.20');
    expect(nodeCard).toBeDefined();
    expect(nodeCard?.kind).toBe('node');
    expect(nodeCard?.dmxPorts).toEqual([
      { port: 1, universe: 1, active: true, merging: false },
      { port: 2, universe: 2, active: false, merging: true },
    ]);

    expect(cards.find((c) => c.id === 'midi:USB MIDI 1')).toMatchObject({
      kind: 'midi',
      dept: 'timecode',
      isVirtual: true,
    });
    expect(cards.find((c) => c.id === 'ltc:audio')).toMatchObject({
      kind: 'iface',
      dept: 'timecode',
      isVirtual: true,
    });
  });

  it('deriveSnmpMacEdges links switch ports to matching devices and skips trunk ports > 6 MACs', () => {
    const snap = baseSnapshot({
      switches: [
        {
          ip: '10.0.0.2',
          ok: true,
          name: 'FOH-GigaCore',
          ports: [
            {
              n: 3,
              name: 'Port 3',
              up: true,
              speed: 1000,
              prevSpeed: 1000,
              inErrors: 0,
              errorsRising: false,
              poe: false,
              macs: ['00:11:22:33:44:66'],
              downSince: null,
            },
            {
              n: 10,
              name: 'Trunk 10',
              up: true,
              speed: 1000,
              prevSpeed: 1000,
              inErrors: 0,
              errorsRising: false,
              poe: false,
              macs: [
                '00:11:22:33:44:66',
                'aa:bb:cc:00:00:01',
                'aa:bb:cc:00:00:02',
                'aa:bb:cc:00:00:03',
                'aa:bb:cc:00:00:04',
                'aa:bb:cc:00:00:05',
                'aa:bb:cc:00:00:06',
              ],
              downSince: null,
            },
          ],
        },
      ],
    });

    const layout: ShowLayout = {
      version: 1,
      cards: { '10.0.0.20': { x: 40, y: 40 } },
      zones: [],
      racks: [
        {
          id: 'rack-1',
          name: 'FOH Rack',
          x: 500,
          y: 40,
          size: 4,
          units: [
            {
              id: 'sw-unit-1',
              type: 'switch',
              name: 'GigaCore',
              ports: 10,
              linkedIp: '10.0.0.2',
            },
          ],
        },
      ],
      cables: [],
      labels: [],
    };

    const cards = buildMapCards(snap);
    const edges = deriveSnmpMacEdges(snap, layout, cards);
    expect(edges).toHaveLength(1);
    expect(edges[0]).toMatchObject({
      fromId: 'sw-unit-1',
      fromPort: 3,
      toId: '10.0.0.20',
      label: 'P3 · 1G',
      kind: 'snmp',
    });
  });

  it('autoPlaceMissingCards places new cards without overlapping existing cards or racks', () => {
    const cards = buildMapCards(baseSnapshot());
    const layout: ShowLayout = {
      version: 1,
      cards: { '10.0.0.20': { x: 40, y: 40 } },
      zones: [],
      racks: [{ id: 'r1', name: 'Rack', x: 298, y: 40, size: 4, units: [] }],
      cables: [],
      labels: [],
    };

    const updated = autoPlaceMissingCards(cards, layout);
    expect(updated).not.toBeNull();
    expect(updated?.cards['midi:USB MIDI 1']).toBeDefined();
    expect(updated?.cards['ltc:audio']).toBeDefined();
    expect(updated?.cards['midi:USB MIDI 1']).not.toEqual({ x: 40, y: 40 });
  });

  it('getVisibleMapCards hides hidden cards and cards linked inside racks', () => {
    const cards = buildMapCards(baseSnapshot());
    const layout: ShowLayout = {
      version: 1,
      cards: { 'midi:USB MIDI 1': { x: 40, y: 40, hidden: true } },
      zones: [],
      racks: [
        {
          id: 'r1',
          name: 'Rack 1',
          x: 400,
          y: 40,
          size: 4,
          units: [{ id: 'u1', type: 'node', name: 'Truss Node A', linkedIp: '10.0.0.20' }],
        },
      ],
      cables: [],
      labels: [],
    };
    const visible = getVisibleMapCards(cards, layout);
    expect(visible.map((c) => c.id)).toEqual(['ltc:audio']);
  });

  it('evaluateCableStatus and evaluateRackIssues detect down switch ports and missing linked units', () => {
    const snap = baseSnapshot({
      startedAt: 0,
      now: 40000,
      switches: [
        {
          ip: '10.0.0.2',
          ok: true,
          name: 'FOH-Switch',
          ports: [
            {
              n: 10,
              name: 'Port 10',
              up: false,
              speed: null,
              prevSpeed: 1000,
              inErrors: 0,
              errorsRising: false,
              poe: false,
              macs: [],
              downSince: 1000,
            },
          ],
        },
      ],
    });
    const layout: ShowLayout = {
      version: 1,
      cards: {},
      zones: [],
      racks: [
        {
          id: 'r1',
          name: 'FOH',
          x: 40,
          y: 40,
          size: 4,
          units: [
            { id: 'u-sw', type: 'switch', name: 'FOH Switch', ports: 10, linkedIp: '10.0.0.2' },
            { id: 'u-missing', type: 'node', name: 'Stage Node', linkedIp: '10.0.0.99' },
          ],
        },
      ],
      cables: [
        {
          id: 'c-down',
          fromId: 'u-sw',
          fromPort: 10,
          toId: '10.0.0.20',
          signal: 'network',
          color: '#38BDF8',
        },
      ],
      labels: [],
    };

    expect(evaluateCableStatus(layout.cables[0], snap, layout)).toBe('bad');
    const issues = evaluateRackIssues(snap, layout);
    expect(issues.some((i) => i.id === 'rack-link-c-down')).toBe(true);
    expect(issues.some((i) => i.id === 'rack-missing-u-missing')).toBe(true);
  });

  it('getBuiltinTemplates returns pre-wired starter rigs', () => {
    const templates = getBuiltinTemplates();
    expect(templates).toHaveLength(2);
    expect(templates[0].layout.racks.length).toBe(3);
    expect(templates[0].layout.cables.length).toBeGreaterThan(0);
  });

  it('computeCablePath routes horizontal S-curves and right-side bulges for stacked units', () => {
    const horiz = computeCablePath(
      { x: 0, y: 0, w: 100, h: 40 },
      { x: 200, y: 100, w: 100, h: 40 },
      1,
    );
    expect(horiz.bulge).toBe(false);
    expect(horiz.start).toEqual({ x: 100, y: 20 });
    expect(horiz.end).toEqual({ x: 200, y: 120 });
    expect(horiz.mid).toEqual({ x: 150, y: 75.25 });

    const stacked = computeCablePath(
      { x: 40, y: 50, w: 300, h: 48 },
      { x: 40, y: 150, w: 300, h: 48 },
      0,
    );
    expect(stacked.bulge).toBe(true);
    expect(stacked.start).toEqual({ x: 340, y: 74 });
    expect(stacked.end).toEqual({ x: 340, y: 174 });
    expect(stacked.mid.x).toBeGreaterThan(340);
  });

  it('formatCableLabel formats custom labels, DMX output universes, and switch port speeds', () => {
    const snap = baseSnapshot({
      switches: [
        {
          ip: '10.0.0.2',
          ok: true,
          name: 'FOH-Switch',
          ports: [
            {
              n: 3,
              name: 'Port 3',
              up: true,
              speed: 1000,
              prevSpeed: 1000,
              inErrors: 0,
              errorsRising: false,
              poe: false,
              macs: [],
              downSince: null,
            },
          ],
        },
      ],
    });
    const layout: ShowLayout = {
      version: 1,
      cards: {},
      zones: [],
      racks: [
        {
          id: 'r1',
          name: 'FOH',
          x: 40,
          y: 40,
          size: 4,
          units: [
            { id: 'u-sw', type: 'switch', name: 'FOH Switch', ports: 10, linkedIp: '10.0.0.2' },
            { id: 'u-node', type: 'node', name: 'Truss Node', ports: 4, linkedIp: '10.0.0.20' },
            { id: 'u-spl', type: 'splitter', name: 'SPL-1', ports: 6, ways: 6 },
          ],
        },
      ],
      cables: [],
      labels: [],
    };

    expect(
      formatCableLabel(
        { id: 'c1', fromId: 'u-sw', fromPort: 3, toId: 'u-node', signal: 'network', color: '#38BDF8', label: 'Trunk A' },
        snap,
        layout,
      ),
    ).toBe('Trunk A');

    expect(
      formatCableLabel(
        { id: 'c2', fromId: 'u-node', fromPort: 1, toId: 'u-spl', signal: 'dmx', color: '#F59E0B' },
        snap,
        layout,
      ),
    ).toBe('Out 1 · U1');

    expect(
      formatCableLabel(
        { id: 'c3', fromId: 'u-sw', fromPort: 3, toId: 'u-node', signal: 'network', color: '#38BDF8' },
        snap,
        layout,
      ),
    ).toBe('P3 · 1 Gb');
  });

  it('evaluateCableStatus detects slowed ports as warn and propagates DMX through passive splitters', () => {
    const snap = baseSnapshot({
      switches: [
        {
          ip: '10.0.0.2',
          ok: true,
          name: 'FOH-Switch',
          ports: [
            {
              n: 4,
              name: 'Port 4',
              up: true,
              speed: 100,
              prevSpeed: 1000,
              inErrors: 0,
              errorsRising: false,
              poe: false,
              macs: [],
              downSince: null,
            },
          ],
        },
      ],
    });
    const layout: ShowLayout = {
      version: 1,
      cards: {},
      zones: [],
      racks: [
        {
          id: 'r1',
          name: 'SL Rack',
          x: 40,
          y: 40,
          size: 4,
          units: [
            { id: 'u-sw', type: 'switch', name: 'Switch', ports: 10, linkedIp: '10.0.0.2' },
            { id: 'u-node', type: 'node', name: 'Node', ports: 4, linkedIp: '10.0.0.20' },
            { id: 'u-spl', type: 'splitter', name: 'Splitter', ports: 6, ways: 6 },
            { id: 'u-bst', type: 'booster', name: 'Booster', ports: 2 },
          ],
        },
      ],
      cables: [
        { id: 'c-slow', fromId: 'u-sw', fromPort: 4, toId: '10.0.0.20', signal: 'network', color: '#38BDF8' },
        { id: 'c-dmx1', fromId: 'u-node', fromPort: 1, toId: 'u-spl', signal: 'dmx', color: '#F59E0B' },
        { id: 'c-dmx2', fromId: 'u-spl', toId: 'u-bst', signal: 'dmx', color: '#F59E0B' },
      ],
      labels: [],
    };

    expect(evaluateCableStatus(layout.cables[0], snap, layout)).toBe('warn');
    expect(evaluateCableStatus(layout.cables[1], snap, layout)).toBe('ok');
    expect(evaluateCableStatus(layout.cables[2], snap, layout)).toBe('ok');
  });
});
