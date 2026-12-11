import { describe, expect, it } from 'vitest';
import {
  autoPlaceMissingCards,
  buildMapCards,
  captureBaseline,
  cardDimensions,
  computeAnchoredCablePath,
  computeCablePath,
  deriveAutoEdges,
  deriveSnmpMacEdges,
  evaluateBaselineDiff,
  evaluateCableStatus,
  evaluateRackIssues,
  formatCableLabel,
  getBuiltinTemplates,
  getEndpointBounds,
  getVisibleMapCards,
  guessSwitchModel,
  isSwitchTelemetryLive,
  placeNonOverlappingLabelY,
  type PlacedLabelBox,
  rackRect,
  SWITCH_MODELS,
  switchModelSupportsSnmp,
} from '../src/renderer/map/signalMapHelpers';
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

  it('unifies deviceLabels, renders offline plannedDevices until discovered, and flags baseline diffs', () => {
    const snap = baseSnapshot({
      artnetFlows: [
        {
          src: '10.0.0.20',
          universe: 1,
          rate: 44,
          total: 100,
          active: true,
          firstSeen: 1000,
          lastSeen: 2000,
          age: 50,
          seqJumps: 0,
        },
      ],
    });
    const layout: ShowLayout = {
      version: 1,
      cards: { '10.0.0.20': { x: 20, y: 20, customName: 'Legacy Custom Name' } },
      zones: [],
      racks: [],
      cables: [],
      labels: [],
      deviceLabels: { '10.0.0.20': 'Unified Node Name' },
      plannedDevices: [
        { ip: '10.0.0.50', name: 'Resolume Arena', dept: 'video', kind: 'media' },
        { ip: '10.0.0.20', name: 'Should Hide Duplicate', dept: 'lighting', kind: 'node' },
      ],
    };

    const cards = buildMapCards(snap, layout);
    const realCard = cards.find((c) => c.id === '10.0.0.20');
    const plannedCard = cards.find((c) => c.id === '10.0.0.50');
    expect(realCard?.name).toBe('Unified Node Name');
    expect(realCard?.isPlanned).toBeUndefined();
    expect(plannedCard).toMatchObject({
      ip: '10.0.0.50',
      name: 'Resolume Arena',
      isPlanned: true,
      offline: true,
      statusSeverity: 'problem',
    });

    const baseline = captureBaseline(snap, layout);
    expect(baseline.devices).toEqual([
      { ip: '10.0.0.20', mac: '00:11:22:33:44:66', name: 'Unified Node Name' },
    ]);
    expect(baseline.artnetUniverses).toEqual([1]);

    const driftedSnap = baseSnapshot({
      devices: [
        {
          ...snap.devices[0],
          online: false,
        },
        {
          ...snap.devices[0],
          ip: '10.0.0.99',
          mac: 'AA:BB:CC:DD:EE:FF',
          displayName: 'Rogue Laptop',
          online: true,
          artnet: null,
        },
      ],
      artnetFlows: [],
    });

    const diffs = evaluateBaselineDiff(driftedSnap, baseline);
    expect(diffs.some((d) => d.id === 'baseline-missing-10.0.0.20')).toBe(true);
    expect(diffs.some((d) => d.id === 'baseline-rogue-10.0.0.99')).toBe(true);
    expect(diffs.some((d) => d.id === 'baseline-art-1')).toBe(true);
  });

  it('recognizes TP-Link TL-SG105E as a non-SNMP 5-port switch and sizes 8-port cards taller', () => {
    expect(guessSwitchModel('TP-Link TL-SG105E')).toBe('tl-sg105e');
    expect(guessSwitchModel(null, 'FOH SG105E')).toBe('tl-sg105e');
    expect(SWITCH_MODELS.find((m) => m.id === 'tl-sg105e')).toMatchObject({
      name: 'TP-Link TL-SG105E',
      ports: 5,
      supportsSnmp: false,
    });
    expect(switchModelSupportsSnmp('tl-sg105e')).toBe(false);
    expect(switchModelSupportsSnmp('gigacore10')).toBe(true);

    const layout: ShowLayout = {
      version: 1,
      cards: {},
      zones: [],
      racks: [],
      cables: [],
      labels: [],
    };
    const h0 = cardDimensions('10.0.0.20', layout, 0).h;
    const h4 = cardDimensions('10.0.0.20', layout, 4).h;
    const h8 = cardDimensions('10.0.0.20', layout, 8).h;
    expect(h4).toBeGreaterThan(h0);
    expect(h8).toBeGreaterThan(h4);
  });

  it('evaluates manual cables from non-SNMP TL-SG105E via ping status of switch and node', () => {
    const cable = {
      id: 'cab-sg-node',
      fromId: 'u-sg105e',
      fromPort: 3,
      toId: '2.0.0.4',
      signal: 'network' as const,
      color: '#38BDF8',
    };
    const layout: ShowLayout = {
      version: 1,
      cards: { '2.0.0.4': { x: 480, y: 100 } },
      zones: [],
      racks: [
        {
          id: 'rk-foh',
          name: 'FOH Rack',
          x: 40,
          y: 80,
          size: 4,
          units: [
            {
              id: 'u-sg105e',
              type: 'switch',
              name: 'TP-Link TL-SG105E',
              model: 'tl-sg105e',
              ports: 5,
              linkedIp: '2.0.0.1',
            },
          ],
        },
      ],
      cables: [cable],
      labels: [],
    };

    const makeSnap = (swOnline: boolean, nodeOnline: boolean) =>
      baseSnapshot({
        devices: [
          {
            ...baseSnapshot().devices[0],
            ip: '2.0.0.1',
            displayName: 'TP-Link TL-SG105E',
            online: swOnline,
            artnet: null,
          },
          {
            ...baseSnapshot().devices[0],
            ip: '2.0.0.4',
            displayName: 'Backstage Node 8',
            online: nodeOnline,
          },
        ],
      });

    expect(evaluateCableStatus(cable, makeSnap(true, true), layout)).toBe('ok');
    expect(evaluateCableStatus(cable, makeSnap(false, true), layout)).toBe('bad');
    expect(evaluateCableStatus(cable, makeSnap(true, false), layout)).toBe('bad');
  });

  it('sizes compact 1U racks smaller than 2U racks', () => {
    const u = {
      id: 'u-1',
      type: 'switch' as const,
      name: 'TP-Link TL-SG105E',
      model: 'tl-sg105e',
      ports: 5,
    };
    const r1 = rackRect({ id: 'r1', name: '1U Rack', x: 0, y: 0, size: 1, units: [u] });
    const r2 = rackRect({ id: 'r2', name: '2U Rack', x: 0, y: 0, size: 2, units: [u] });
    expect(r1.h).toBeLessThan(r2.h);
  });

  it('surfaces active Art-Net Timecode on pure TC devices and alongside DMX senders', () => {
    const snap = baseSnapshot({
      devices: [
        ...baseSnapshot().devices,
        {
          ...baseSnapshot().devices[0],
          ip: '10.0.0.50',
          mac: '00:11:22:33:44:77',
          department: 'timecode',
          kind: 'iface',
          displayName: 'TC Generator',
          artnet: null,
          seenBy: { artTc: true },
        },
      ],
      artnetFlows: [
        {
          src: '10.0.0.20',
          universe: 1,
          rate: 44,
          total: 120,
          active: true,
          firstSeen: 1000,
          lastSeen: 1950,
          age: 50,
          seqJumps: 0,
        },
      ],
      artTimecode: [
        { src: '10.0.0.50', tc: '01:00:00:12', fps: '25', age: 40 },
        { src: '10.0.0.20', tc: '01:00:00:13', fps: '25', age: 40 },
      ],
    });

    const cards = buildMapCards(snap);
    const tcCard = cards.find((c) => c.id === '10.0.0.50');
    expect(tcCard).toMatchObject({
      dept: 'timecode',
      statusSeverity: 'ok',
      statusText: 'Art-Net TC 01:00:00:12 · 25 fps',
    });

    const dmxTcCard = cards.find((c) => c.id === '10.0.0.20');
    expect(dmxTcCard?.statusSeverity).toBe('ok');
    expect(dmxTcCard?.statusText).toContain('TC 01:00:00:13');

    const virtualArtTc = cards.find((c) => c.id === 'arttc:10.0.0.50');
    expect(virtualArtTc).toMatchObject({
      dept: 'timecode',
      isVirtual: true,
      name: 'Art-Net TC',
      statusSeverity: 'ok',
      statusText: '01:00:00:12 · 25 fps',
    });

    const autoEdges = deriveAutoEdges(snap, cards);
    expect(autoEdges.find((e) => e.id === 'auto-arttc-10.0.0.50')).toMatchObject({
      fromId: '10.0.0.50',
      toId: 'arttc:10.0.0.50',
      label: 'Art-Net TC · 25 fps',
      active: true,
    });

    const emptyLayout: ShowLayout = {
      version: 1,
      cards: {},
      zones: [],
      racks: [],
      cables: [],
      labels: [],
    };
    const snmpMacEdges = deriveSnmpMacEdges(snap, emptyLayout, cards);
    expect(snmpMacEdges.filter((e) => e.id.startsWith('auto-arttc-'))).toEqual([]);
    const combinedEdges = [...autoEdges, ...snmpMacEdges];
    expect(combinedEdges.filter((e) => e.id === 'auto-arttc-10.0.0.50')).toHaveLength(1);
  });

  it('evaluateCableStatus isolates sACN universes from Art-Net-only idle node ports', () => {
    const dev = baseSnapshot().devices[0];
    const snap = baseSnapshot({
      devices: [
        {
          ...dev,
          ip: '10.0.0.25',
          displayName: 'ArtNet Node',
          artnet: {
            shortName: 'ArtNet Node',
            longName: 'ArtNet Node',
            nodeReport: '',
            style: 'node',
            oem: 0,
            esta: 0,
            mac: '00:11:22:33:44:77',
            lastReply: 1900,
            ports: [
              {
                bindIndex: 1,
                port: 0,
                portType: 0,
                canOutput: true,
                canInput: false,
                outUniverse: 1,
                inUniverse: 0,
                outputActive: false,
                inputActive: false,
                merging: false,
                outputSacn: false,
              },
            ],
          },
        },
      ],
      artnetFlows: [],
      sacnFlows: [
        {
          src: '10.0.0.10',
          cid: 'cid-1',
          name: 'Console sACN',
          universe: 1,
          priority: 100,
          rate: 44,
          total: 200,
          active: true,
          terminated: false,
          firstSeen: 1000,
          lastSeen: 1950,
          age: 50,
        },
      ],
    });

    const layout: ShowLayout = {
      version: 1,
      cards: {},
      zones: [],
      racks: [
        {
          id: 'rk-1',
          name: 'Dimmer Rack',
          x: 20,
          y: 20,
          size: 4,
          units: [
            { id: 'u-node', type: 'node', name: 'ArtNet Node', linkedIp: '10.0.0.25', ports: 4 },
            { id: 'u-spl', type: 'splitter', name: 'Splitter', ports: 6, ways: 6 },
          ],
        },
      ],
      cables: [
        {
          id: 'c-dmx-art-only',
          fromId: 'u-node',
          fromPort: 1,
          toId: 'u-spl',
          signal: 'dmx',
          color: '#F59E0B',
        },
      ],
      labels: [],
    };

    expect(evaluateCableStatus(layout.cables[0], snap, layout)).toBe('idle');
  });

  it('routes port cables orthogonally per switch port, places IP first in card sub, and respects custom dept colors in auto edges', () => {
    const snap = baseSnapshot({
      artTimecode: [{ src: '10.0.0.20', tc: '01:00:00:00', fps: '25', age: 100 }],
    });
    const layout: ShowLayout = {
      version: 1,
      cards: {
        '10.0.0.20': { x: 460, y: 180 },
      },
      zones: [],
      racks: [
        {
          id: 'rk-sw',
          name: 'FOH Rack',
          x: 40,
          y: 40,
          size: 4,
          units: [{ id: 'sw1', type: 'switch', name: 'GigaCore 26i', model: 'luminex-26i', ports: 26 }],
        },
      ],
      cables: [],
      labels: [],
      colors: { timecode: '#EC4899' },
    };

    const cards = buildMapCards(snap, layout);
    const nodeCard = cards.find((c) => c.id === '10.0.0.20');
    expect(nodeCard?.sub).toBe('10.0.0.20 · Luminex');

    const p1 = computeAnchoredCablePath('sw1', 1, '10.0.0.20', undefined, layout, cards, 0);
    const p10 = computeAnchoredCablePath('sw1', 10, '10.0.0.20', undefined, layout, cards, 1);
    const p20 = computeAnchoredCablePath('sw1', 20, '10.0.0.20', undefined, layout, cards, 2);
    expect(p1).not.toBeNull();
    expect(p10).not.toBeNull();
    expect(p20).not.toBeNull();
    expect(p1!.start.x).not.toBe(p10!.start.x);
    expect(p1!.start.y).not.toBe(p20!.start.y);
    expect(p1!.d).toContain(' L');
    expect(p1!.mid.x).toBeGreaterThanOrEqual(40 + 368);

    const edges = deriveAutoEdges(snap, cards, layout);
    expect(edges.find((e) => e.id === 'auto-arttc-10.0.0.20')?.color).toBe('#EC4899');

    // Vertical card-to-card routing (no right-side bulge loop) & parallel bus separation
    const vLayout: ShowLayout = {
      version: 1,
      cards: {
        '10.0.0.20': { x: 100, y: 40 },
        'arttc:10.0.0.20': { x: 110, y: 260 },
      },
      zones: [],
      racks: [],
      cables: [],
      labels: [],
    };
    const vPath = computeAnchoredCablePath('10.0.0.20', undefined, 'arttc:10.0.0.20', undefined, vLayout, cards, 0, {
      slotIndex: 0,
      slotCount: 1,
    });
    expect(vPath?.bulge).toBe(false);
    const srcCardH = cardDimensions(
      '10.0.0.20',
      vLayout,
      cards.find((c) => c.id === '10.0.0.20')?.dmxPorts?.length || 0,
    ).h;
    expect(vPath?.start.y).toBe(40 + srcCardH);
    expect(vPath?.end.y).toBe(260);
  });

  it('hides stale wires to absent session cards and marks self LAN unplug cables bad', () => {
    const snap = baseSnapshot({
      adapterOffline: true,
      devices: [
        {
          ip: '2.0.0.3',
          mac: 'aa:bb:cc:dd:ee:03',
          macHistory: ['aa:bb:cc:dd:ee:03'],
          vendor: 'Realtek',
          isRandomMac: false,
          isSelf: true,
          onPrimarySubnet: true,
          onAnyAdapterSubnet: true,
          latencyMs: null,
          firstSeen: 1000,
          lastSeen: 2000,
          online: false,
          watched: false,
          missedProbes: 0,
          label: 'StageMonitor PC',
          seenBy: { self: true },
          department: 'network',
          kind: 'laptop',
          displayName: 'StageMonitor PC',
        },
        {
          ip: '2.0.0.1',
          mac: 'aa:bb:cc:dd:ee:01',
          macHistory: ['aa:bb:cc:dd:ee:01'],
          vendor: 'TP-Link',
          isRandomMac: false,
          isSelf: false,
          onPrimarySubnet: true,
          onAnyAdapterSubnet: true,
          latencyMs: 1,
          firstSeen: 1000,
          lastSeen: 2000,
          online: true,
          watched: false,
          missedProbes: 0,
          label: 'SG105E',
          seenBy: { ping: true },
          department: 'network',
          kind: 'switch',
          displayName: 'SG105E',
        },
        {
          ip: '2.0.0.4',
          mac: 'aa:bb:cc:dd:ee:04',
          macHistory: ['aa:bb:cc:dd:ee:04'],
          vendor: 'Node',
          isRandomMac: false,
          isSelf: false,
          onPrimarySubnet: true,
          onAnyAdapterSubnet: true,
          latencyMs: 2,
          firstSeen: 1000,
          lastSeen: 2000,
          online: true,
          watched: false,
          missedProbes: 0,
          label: 'Node 8',
          seenBy: { ping: true },
          department: 'lighting',
          kind: 'node',
          displayName: 'Node 8',
        },
      ],
    });

    const layout: ShowLayout = {
      version: 1,
      cards: {
        '2.0.0.3': { x: 40, y: 40 },
        '2.0.0.4': { x: 420, y: 40 },
        '192.168.1.99': { x: 800, y: 40 }, // Old session device absent from current snap
      },
      zones: [],
      racks: [
        {
          id: 'rk1',
          name: 'Switch Rack',
          x: 220,
          y: 220,
          size: 1,
          units: [{ id: 'sw1', type: 'switch', name: 'TL-SG105E', model: 'tl-sg105e', ports: 5, linkedIp: '2.0.0.1' }],
        },
      ],
      cables: [
        { id: 'c-self', fromId: 'sw1', fromPort: 2, toId: '2.0.0.3', signal: 'network', color: '#38BDF8' },
        { id: 'c-peer', fromId: 'sw1', fromPort: 3, toId: '2.0.0.4', signal: 'network', color: '#38BDF8' },
      ],
      labels: [],
    };

    const cards = getVisibleMapCards(buildMapCards(snap, layout), layout);
    // Ghost coordinate from old session must return null so wire isn't drawn
    expect(getEndpointBounds('192.168.1.99', layout, cards)).toBeNull();
    // Present card resolves normally
    expect(getEndpointBounds('2.0.0.3', layout, cards)).not.toBeNull();
    // Unplugged self LAN turns red ('bad'), while peer link avoids false 'ok' ('idle')
    expect(evaluateCableStatus(layout.cables[0], snap, layout)).toBe('bad');
    expect(evaluateCableStatus(layout.cables[1], snap, layout)).toBe('idle');
  });

  it('auto-routes Monitor Laptop <-> TL-SG105E wire without port mirroring and drops red on LAN unplug', () => {
    const baseSelf = {
      ip: '2.0.0.3',
      mac: 'aa:bb:cc:dd:ee:03',
      macHistory: ['aa:bb:cc:dd:ee:03'],
      vendor: 'Realtek',
      isRandomMac: false,
      isSelf: true,
      onPrimarySubnet: true,
      onAnyAdapterSubnet: true,
      latencyMs: null,
      firstSeen: 1000,
      lastSeen: 2000,
      online: true,
      watched: false,
      missedProbes: 0,
      label: 'StageMonitor PC',
      seenBy: { self: true },
      department: 'network' as const,
      kind: 'laptop' as const,
      displayName: 'StageMonitor PC',
    };
    const sgSwitch = {
      ip: '2.0.0.1',
      mac: 'aa:bb:cc:dd:ee:01',
      macHistory: ['aa:bb:cc:dd:ee:01'],
      vendor: 'TP-Link',
      isRandomMac: false,
      isSelf: false,
      onPrimarySubnet: true,
      onAnyAdapterSubnet: true,
      latencyMs: 1,
      firstSeen: 1000,
      lastSeen: 2000,
      online: true,
      watched: false,
      missedProbes: 0,
      label: 'SG105E',
      seenBy: { ping: true },
      department: 'network' as const,
      kind: 'switch' as const,
      displayName: 'SG105E',
    };
    const layout: ShowLayout = {
      version: 1,
      cards: { '2.0.0.3': { x: 40, y: 40 } },
      zones: [],
      racks: [
        {
          id: 'rk1',
          name: 'Switch Rack',
          x: 220,
          y: 220,
          size: 1,
          units: [{ id: 'sw1', type: 'switch', name: 'TL-SG105E', model: 'tl-sg105e', ports: 5, linkedIp: '2.0.0.1' }],
        },
      ],
      cables: [],
      labels: [],
    };

    const snapOnline = baseSnapshot({
      adapterOffline: false,
      devices: [baseSelf, sgSwitch],
      switches: [
        {
          ip: '2.0.0.1',
          ok: true,
          mode: 'tplink-http',
          ports: [
            { n: 1, name: 'Port 1', up: true, speed: 1000, prevSpeed: null, inErrors: 0, errorsRising: false, poe: false, macs: [], downSince: null },
            { n: 2, name: 'Port 2', up: true, speed: 1000, prevSpeed: null, inErrors: 0, errorsRising: false, poe: false, macs: [], downSince: null },
          ],
        },
      ],
    });
    const cardsOnline = getVisibleMapCards(buildMapCards(snapOnline, layout), layout);
    const edgesOnline = deriveSnmpMacEdges(snapOnline, layout, cardsOnline);
    expect(edgesOnline).toHaveLength(1);
    expect(edgesOnline[0]).toMatchObject({
      id: 'monitor-sw1-2.0.0.3',
      fromId: 'sw1',
      toId: '2.0.0.3',
      active: true,
      label: 'Monitor Link',
    });

    const snapUnplugged = baseSnapshot({
      adapterOffline: true,
      devices: [{ ...baseSelf, online: false }, sgSwitch],
      switches: snapOnline.switches,
    });
    const cardsOffline = getVisibleMapCards(buildMapCards(snapUnplugged, layout), layout);
    expect(cardsOffline.find((c) => c.isSelf)?.statusText).toBe('Link Lost');
    const edgesOffline = deriveSnmpMacEdges(snapUnplugged, layout, cardsOffline);
    expect(edgesOffline[0]?.active).toBe(false);
    expect(edgesOffline[0]?.color).toBe('#FF5C7A');

    // Manual cable touching isSelf must not duplicate adapter-disconnected in evaluateRackIssues
    const withSelfCable: ShowLayout = {
      ...layout,
      cables: [{ id: 'c-self', fromId: 'sw1', toId: '2.0.0.3', signal: 'network', color: '#38BDF8' }],
    };
    expect(evaluateRackIssues(snapUnplugged, withSelfCable).some((i) => i.id === 'rack-link-c-self')).toBe(false);

    // Newly linked switch before ping or HTTP probe returns must not prematurely draw a broken red wire
    const snapPendingProbe = baseSnapshot({
      adapterOffline: false,
      devices: [baseSelf],
      switches: [],
    });
    const cardsPending = getVisibleMapCards(buildMapCards(snapPendingProbe, layout), layout);
    expect(deriveSnmpMacEdges(snapPendingProbe, layout, cardsPending)).toHaveLength(0);
  });

  it('orders multi-universe Art-Net route edges ascending U0..U7 and stacks hover labels strictly top-to-bottom', () => {
    const consoleDev = {
      ip: '2.0.0.2',
      mac: 'aa:bb:cc:dd:ee:02',
      macHistory: ['aa:bb:cc:dd:ee:02'],
      vendor: 'MA Lighting',
      isRandomMac: false,
      isSelf: false,
      onPrimarySubnet: true,
      onAnyAdapterSubnet: true,
      latencyMs: 1,
      firstSeen: 1000,
      lastSeen: 2000,
      online: true,
      watched: false,
      missedProbes: 0,
      label: 'grandMA2',
      seenBy: { ping: true, artnetDmx: true },
      department: 'lighting' as const,
      kind: 'console' as const,
      displayName: 'grandMA2',
    };
    const node8 = {
      ip: '2.0.0.10',
      mac: 'aa:bb:cc:dd:ee:10',
      macHistory: ['aa:bb:cc:dd:ee:10'],
      vendor: 'APRIL',
      isRandomMac: false,
      isSelf: false,
      onPrimarySubnet: true,
      onAnyAdapterSubnet: true,
      latencyMs: 1,
      firstSeen: 1000,
      lastSeen: 2000,
      online: true,
      watched: false,
      missedProbes: 0,
      label: 'ArtNet8-RDM-DMXO',
      seenBy: { artnetReply: true },
      department: 'lighting' as const,
      kind: 'node' as const,
      displayName: 'ArtNet8-RDM-DMXO',
      artnet: {
        shortName: 'ArtNet8-RDM-DMXO',
        longName: 'ArtNet8-RDM-DMXO',
        nodeReport: 'OK',
        style: 'node' as const,
        oem: 0,
        esta: 0,
        mac: 'aa:bb:cc:dd:ee:10',
        lastReply: 2000,
        ports: [0, 1, 2, 3, 4, 5, 6, 7].map((u) => ({
          port: u % 4,
          bindIndex: u < 4 ? 1 : 2,
          canOutput: true,
          canInput: false,
          portType: 0,
          outUniverse: u,
          inUniverse: 0,
          outputActive: true,
          merging: false,
          outputSacn: false,
          inputActive: false,
        })),
      },
    };
    const outOfOrderUniverses = [7, 3, 0, 5, 1, 6, 2, 4];
    const snap = baseSnapshot({
      devices: [consoleDev, node8],
      artnetFlows: outOfOrderUniverses.map((u) => ({
        src: '2.0.0.2',
        universe: u,
        rate: 44,
        total: 100,
        active: true,
        firstSeen: 1000,
        lastSeen: 2000,
        age: 0,
        seqJumps: 0,
      })),
    });
    const layout: ShowLayout = {
      version: 1,
      cards: { '2.0.0.2': { x: 40, y: 240 }, '2.0.0.10': { x: 420, y: 140 } },
      zones: [],
      racks: [],
      cables: [],
      labels: [],
    };
    const cards = getVisibleMapCards(buildMapCards(snap, layout), layout);
    const edges = deriveAutoEdges(snap, cards, layout);
    expect(edges.map((e) => e.label)).toEqual([
      'Art-Net U0',
      'Art-Net U1',
      'Art-Net U2',
      'Art-Net U3',
      'Art-Net U4',
      'Art-Net U5',
      'Art-Net U6',
      'Art-Net U7',
    ]);

    const boxes: PlacedLabelBox[] = [];
    // Simulate a centered 8-universe Art-Net bundle around Y=210, then place Monitor Link down nearby
    const placedYs = edges.map((edge, idx) =>
      placeNonOverlappingLabelY(boxes, 260, Math.round(210 + (idx - 3.5) * 24), edge.label, 'down'),
    );
    for (let i = 1; i < placedYs.length; i++) {
      expect(placedYs[i]).toBeGreaterThanOrEqual(placedYs[i - 1] + 24);
    }
    const monitorY = placeNonOverlappingLabelY(boxes, 195, 138, '✕ Monitor Link down', 'nearest');
    // Must stay close to its own wire midpoint (~138) just above U0 (126), NOT pushed below U7 (294+)
    expect(monitorY).toBeLessThanOrEqual(138);
    expect(Math.abs(monitorY - 138)).toBeLessThanOrEqual(48);

    // 1. Unplugging switch port wired to the Art-Net node must immediately break Art-Net route edges
    //    and clear stale green DMX port pills even before ArtPoll marks node.online = false
    const layoutWithSwitchPort: ShowLayout = {
      ...layout,
      racks: [
        {
          id: 'rk-sw',
          name: 'Switch',
          x: 20,
          y: 20,
          size: 1,
          units: [{ id: 'u-sg', type: 'switch', name: 'TL-SG105E', model: 'tl-sg105e', ports: 5, linkedIp: '2.0.0.1' }],
        },
      ],
      cables: [
        { id: 'c-node', fromId: 'u-sg', fromPort: 2, toId: '2.0.0.10', signal: 'network', color: '#38BDF8' },
      ],
    };
    const snapPortDown = baseSnapshot({
      devices: [consoleDev, node8],
      artnetFlows: snap.artnetFlows,
      switches: [
        {
          ip: '2.0.0.1',
          ok: true,
          mode: 'tplink-http',
          ports: [
            { n: 1, name: 'Port 1', up: true, speed: 1000, prevSpeed: null, inErrors: 0, errorsRising: false, poe: false, macs: [], downSince: null },
            { n: 2, name: 'Port 2', up: false, speed: null, prevSpeed: 100, inErrors: 0, errorsRising: false, poe: false, macs: [], downSince: 1900 },
          ],
        },
      ],
    });
    const cardsPortDown = getVisibleMapCards(buildMapCards(snapPortDown, layoutWithSwitchPort), layoutWithSwitchPort);
    expect(cardsPortDown.find((c) => c.id === '2.0.0.10')?.dmxPorts?.every((p) => !p.active)).toBe(true);
    const edgesPortDown = deriveAutoEdges(snapPortDown, cardsPortDown, layoutWithSwitchPort);
    expect(edgesPortDown).toHaveLength(8);
    expect(edgesPortDown.every((e) => !e.active)).toBe(true);
    expect(edgesPortDown[0]?.downLabel).toBe('✕ Art-Net U0 · no link');

    // 2. Without switch cable, offline node.online = false also breaks route edges & clears green pills
    const snapNodeOffline = baseSnapshot({
      devices: [consoleDev, { ...node8, online: false }],
      artnetFlows: snap.artnetFlows,
    });
    const cardsNodeOffline = getVisibleMapCards(buildMapCards(snapNodeOffline, layout), layout);
    expect(cardsNodeOffline.find((c) => c.id === '2.0.0.10')?.dmxPorts?.every((p) => !p.active)).toBe(true);
    const edgesNodeOffline = deriveAutoEdges(snapNodeOffline, cardsNodeOffline, layout);
    expect(edgesNodeOffline.every((e) => !e.active)).toBe(true);
    expect(edgesNodeOffline[0]?.downLabel).toBe('✕ Art-Net U0 · no link');
  });

  it('routes auto-edges to rack-linked devices, gates stale switch telemetry, preserves physical Art-Net port numbers, and generates sACN edges', () => {
    const baseDev = baseSnapshot().devices[0];
    const consoleDev = { ...baseDev, ip: '10.0.0.2', isSelf: false, displayName: 'Console', artnet: null };
    const nodeInRack = {
      ...baseDev,
      ip: '10.0.0.30',
      mac: '00:11:22:33:44:30',
      displayName: 'Rack Node',
      artnet: {
        shortName: 'RackNode',
        longName: 'Rack Node',
        nodeReport: 'OK',
        style: 'node' as const,
        oem: 0,
        esta: 0,
        mac: '00:11:22:33:44:30',
        lastReply: 2000,
        ports: [
          {
            port: 0,
            bindIndex: 1,
            canOutput: false,
            canInput: true,
            portType: 0x40,
            outUniverse: 0,
            inUniverse: 0,
            outputActive: false,
            merging: false,
            outputSacn: false,
            inputActive: true,
          },
          {
            port: 1,
            bindIndex: 1,
            canOutput: true,
            canInput: false,
            portType: 0x80,
            outUniverse: 1,
            inUniverse: 0,
            outputActive: true,
            merging: false,
            outputSacn: false,
            inputActive: false,
          },
          {
            port: 2,
            bindIndex: 1,
            canOutput: true,
            canInput: false,
            portType: 0x80,
            outUniverse: 5,
            inUniverse: 0,
            outputActive: true,
            merging: false,
            outputSacn: true,
            inputActive: false,
          },
        ],
      },
    };
    const swOfflineNode = { ...baseDev, ip: '10.0.0.99', mac: '00:11:22:33:44:99', online: false, artnet: null };

    const snap = baseSnapshot({
      devices: [consoleDev, nodeInRack, swOfflineNode],
      artnetFlows: [
        // Flow on U5 must NOT match Port 3 because Port 3 is sACN mode; Flow on U1 matches Port 2
        { src: '10.0.0.2', universe: 1, rate: 44, total: 10, active: true, firstSeen: 1000, lastSeen: 2000, age: 0, seqJumps: 0 },
        { src: '10.0.0.2', universe: 5, rate: 44, total: 10, active: true, firstSeen: 1000, lastSeen: 2000, age: 0, seqJumps: 0 },
      ],
      sacnFlows: [
        { src: '10.0.0.2', cid: 'cid1', name: 'Desk', universe: 5, priority: 100, rate: 44, total: 10, active: true, terminated: false, firstSeen: 1000, lastSeen: 2000, age: 0 },
      ],
      switches: [
        {
          ip: '10.0.0.1',
          ok: true,
          stale: false,
          mode: 'snmp',
          ports: [
            { n: 1, name: 'P1', up: true, speed: 1000, prevSpeed: null, inErrors: 0, errorsRising: false, poe: false, macs: ['00:11:22:33:44:30'], downSince: null },
            { n: 2, name: 'P2', up: true, speed: 1000, prevSpeed: null, inErrors: 0, errorsRising: false, poe: false, macs: ['00:11:22:33:44:99'], downSince: null },
          ],
        },
      ],
    });

    const layout: ShowLayout = {
      version: 1,
      cards: { '10.0.0.2': { x: 40, y: 40 }, '10.0.0.99': { x: 40, y: 200 } },
      zones: [],
      racks: [
        {
          id: 'rk-main',
          name: 'Main Rack',
          x: 420,
          y: 40,
          size: 4,
          units: [
            { id: 'u-sw', type: 'switch', name: 'Core SW', model: 'gigacore10', ports: 10, linkedIp: '10.0.0.1' },
            { id: 'u-node', type: 'node', name: 'Rack DMX Node', ports: 4, linkedIp: '10.0.0.30' },
          ],
        },
      ],
      cables: [
        { id: 'c-dmx-p2', fromId: 'u-node', fromPort: 2, toId: '10.0.0.2', signal: 'dmx', color: '#F59E0B' },
      ],
      labels: [],
    };

    // Physical port numbering: Port 1 is Input, Port 2 is Out U1, Port 3 is sACN Out U5
    const allCards = buildMapCards(snap, layout);
    const nodeCard = allCards.find((c) => c.id === '10.0.0.30')!;
    expect(nodeCard.dmxPorts).toEqual([
      { port: 1, universe: 0, active: true, merging: false, direction: 'in' },
      { port: 2, universe: 1, active: true, merging: false },
      { port: 3, universe: 5, active: true, merging: false },
    ]);
    expect(formatCableLabel(layout.cables[0], snap, layout)).toBe('Out 2 · U1');

    // Floating card is hidden because node is inside rack, yet auto-edges route to 'u-node'
    const visibleCards = getVisibleMapCards(allCards, layout);
    const edges = deriveAutoEdges(snap, visibleCards, layout);
    expect(edges.find((e) => e.id === 'auto-art-10.0.0.2-10.0.0.30-1')).toMatchObject({
      fromId: '10.0.0.2',
      toId: 'u-node',
      active: true,
    });
    expect(edges.find((e) => e.id === 'auto-art-10.0.0.2-10.0.0.30-5')).toBeUndefined();
    expect(edges.find((e) => e.id === 'auto-sacn-10.0.0.2-10.0.0.30-5')).toMatchObject({
      fromId: '10.0.0.2',
      toId: 'u-node',
      label: 'sACN U5',
      active: true,
    });

    // SNMP MAC edges: rack node routes to 'u-node', while offline peer (swOfflineNode) gets no green wire
    const snmpEdges = deriveSnmpMacEdges(snap, layout, visibleCards);
    expect(snmpEdges.find((e) => e.id === 'snmp-u-sw-p1-10.0.0.30')?.toId).toBe('u-node');
    expect(snmpEdges.find((e) => e.id === 'snmp-u-sw-p2-10.0.0.99')).toBeUndefined();

    // Stale switch telemetry suppresses SNMP MAC wires cleanly
    const staleSnap = baseSnapshot({
      ...snap,
      switches: [{ ...snap.switches[0], stale: true }],
    });
    expect(isSwitchTelemetryLive(staleSnap.switches[0], undefined, false)).toBe(false);
    expect(deriveSnmpMacEdges(staleSnap, layout, visibleCards).filter((e) => e.id.startsWith('snmp-'))).toHaveLength(0);
  });

  it('attaches liveArtTc metadata to real device cards sending active Art-Net TC (combined and standalone)', () => {
    const snap = baseSnapshot({
      devices: [
        {
          ip: '2.0.0.3',
          mac: 'aa:bb:cc:dd:ee:03',
          macHistory: ['aa:bb:cc:dd:ee:03'],
          vendor: 'ASUS',
          isRandomMac: false,
          isSelf: true,
          onPrimarySubnet: true,
          onAnyAdapterSubnet: true,
          latencyMs: 0,
          firstSeen: 1000,
          lastSeen: 2000,
          online: true,
          watched: false,
          missedProbes: 0,
          label: 'This Computer',
          seenBy: { self: true, artnetDmx: true, artTc: true },
          department: 'lighting',
          kind: 'laptop',
          displayName: 'This Computer',
        },
        {
          ip: '2.0.0.20',
          mac: 'aa:bb:cc:dd:ee:20',
          macHistory: ['aa:bb:cc:dd:ee:20'],
          vendor: 'Timecode Box',
          isRandomMac: false,
          isSelf: false,
          onPrimarySubnet: true,
          onAnyAdapterSubnet: true,
          latencyMs: 1,
          firstSeen: 1000,
          lastSeen: 2000,
          online: true,
          watched: false,
          missedProbes: 0,
          label: 'TC Gen',
          seenBy: { artTc: true },
          department: 'timecode',
          kind: 'console',
          displayName: 'TC Gen',
        },
        {
          ip: '2.0.0.21',
          mac: 'aa:bb:cc:dd:ee:21',
          macHistory: ['aa:bb:cc:dd:ee:21'],
          vendor: 'Timecode Box',
          isRandomMac: false,
          isSelf: false,
          onPrimarySubnet: true,
          onAnyAdapterSubnet: true,
          latencyMs: 1,
          firstSeen: 1000,
          lastSeen: 2000,
          online: true,
          watched: false,
          missedProbes: 0,
          label: 'Stopped TC',
          seenBy: { artTc: true },
          department: 'timecode',
          kind: 'console',
          displayName: 'Stopped TC',
        },
      ],
      artnetFlows: [
        { src: '2.0.0.3', universe: 0, rate: 30, total: 300, active: true, firstSeen: 1000, lastSeen: 2000, age: 50, seqJumps: 0 },
      ],
      artTimecode: [
        { src: '2.0.0.3', tc: '01:02:03:04', fps: '30', age: 120 },
        { src: '2.0.0.20', tc: '02:03:04:05', fps: '25', age: 80 },
        { src: '2.0.0.21', tc: '03:04:05:06', fps: '30', age: 5000 },
      ],
    });

    const cards = buildMapCards(snap);
    const selfCard = cards.find((c) => c.id === '2.0.0.3')!;
    expect(selfCard.statusText).toBe('Art-Net U0 · 30 Hz · TC 01:02:03:04');
    expect(selfCard.liveArtTc).toEqual({
      src: '2.0.0.3',
      prefix: 'Art-Net U0 · 30 Hz · TC ',
      includeFps: false,
      fallbackTc: '01:02:03:04',
    });

    const pureTcCard = cards.find((c) => c.id === '2.0.0.20')!;
    expect(pureTcCard.statusText).toBe('Art-Net TC 02:03:04:05 · 25 fps');
    expect(pureTcCard.liveArtTc).toEqual({
      src: '2.0.0.20',
      prefix: 'Art-Net TC ',
      includeFps: true,
      fallbackTc: '02:03:04:05 · 25 fps',
    });

    const stoppedTcCard = cards.find((c) => c.id === '2.0.0.21')!;
    expect(stoppedTcCard.statusText).toBe('Art-Net TC stopped');
    expect(stoppedTcCard.liveArtTc).toBeUndefined();
  });

  it('omits console virtual Input ports on Map Cards while preserving DMX Input ports on hardware Art-Net nodes', () => {
    const baseDev = baseSnapshot().devices[0];
    const selfConsole = {
      ...baseDev,
      ip: '2.0.0.3',
      isSelf: true,
      displayName: 'This Computer',
      artnet: {
        shortName: 'zks',
        longName: 'zks MA onPC',
        nodeReport: '',
        style: 'console',
        oem: 0,
        esta: 0,
        mac: '00:11:22:33:44:55',
        lastReply: 2000,
        ports: [
          {
            port: 0,
            bindIndex: 1,
            canOutput: false,
            canInput: true,
            portType: 0x40,
            outUniverse: 0,
            inUniverse: 0,
            outputActive: false,
            merging: false,
            outputSacn: false,
            inputActive: true,
          },
        ],
      },
    };
    const snap = baseSnapshot({ devices: [selfConsole, baseDev] });
    const cards = buildMapCards(snap);
    expect(cards.find((c) => c.id === '2.0.0.3')?.dmxPorts).toBeUndefined();
    expect(cards.find((c) => c.id === '10.0.0.20')?.dmxPorts).toHaveLength(2);
  });
});
