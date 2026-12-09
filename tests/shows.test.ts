import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  BrowserWindow: class {},
  dialog: {},
  shell: {},
}));

import { createEmptyLayout, normalizeLayout, ShowStore, stripLayoutSecrets } from '../src/main/shows';
import { buildPdfHtmlReport, buildTextReport } from '../src/main/report';
import type { MonitorSnapshot } from '../src/shared/types';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-shows-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore cleanup failures on Windows
    }
  }
});

describe('ShowStore and normalizeLayout', () => {
  it('normalizeLayout handles null, undefined, missing arrays, and racks without units', () => {
    expect(normalizeLayout(null)).toEqual(createEmptyLayout());
    expect(normalizeLayout(undefined)).toEqual(createEmptyLayout());
    expect(normalizeLayout('bad')).toEqual(createEmptyLayout());

    const partial = normalizeLayout({
      cards: null,
      racks: [{ id: 'r1', name: 'Rack 1', x: 10, y: 20, size: 4 } as never],
      cardScale: 1.2,
      snapGrid: false,
      cableLabels: 'all',
    });

    expect(partial.version).toBe(1);
    expect(partial.cards).toEqual({});
    expect(partial.zones).toEqual([]);
    expect(partial.cables).toEqual([]);
    expect(partial.labels).toEqual([]);
    expect(partial.racks).toEqual([
      { id: 'r1', name: 'Rack 1', x: 10, y: 20, size: 4, units: [] },
    ]);
    expect(partial.cardScale).toBe(1.2);
    expect(partial.snapGrid).toBe(false);
    expect(partial.cableLabels).toBe('all');
  });

  it('ShowStore creates, saves, loads, renames, deletes shows, and manages templates', () => {
    const dir = makeTempDir();
    const store = new ShowStore(dir);

    const initial = store.list();
    expect(initial.shows).toHaveLength(1);
    expect(initial.shows[0].name).toBe('Default Show');
    const firstId = initial.currentId;

    const customLayout = createEmptyLayout();
    customLayout.zones.push({ id: 'z1', name: 'FOH', x: 10, y: 10, w: 300, h: 200, color: '#38BDF8' });
    const secondId = store.create('Arena Rig', customLayout);
    expect(store.list().currentId).toBe(secondId);

    const loaded = store.loadLayout();
    expect(loaded.zones).toHaveLength(1);
    expect(loaded.zones[0].name).toBe('FOH');

    expect(store.rename(secondId, 'Main Stage')).toBe(true);
    expect(store.list().shows.find((s) => s.id === secondId)?.name).toBe('Main Stage');

    const tplId = store.saveTemplate('Starter Rack', loaded);
    expect(store.getTemplate(tplId)?.zones[0].name).toBe('FOH');

    expect(store.open(firstId)).toBe(true);
    expect(store.list().currentId).toBe(firstId);
    expect(store.remove(secondId)).toBe(true);
    expect(store.list().shows.some((s) => s.id === secondId)).toBe(false);
  });

  it('ShowStore recovers cleanly from corrupted current.json and show JSON', () => {
    const dir = makeTempDir();
    fs.mkdirSync(path.join(dir, 'shows'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'current.json'), '{not-valid-json', 'utf8');
    fs.writeFileSync(path.join(dir, 'shows', 'broken.json'), '{broken', 'utf8');

    const store = new ShowStore(dir);
    const res = store.list();
    expect(res.shows.length).toBeGreaterThanOrEqual(1);
    expect(res.currentId).toBeTruthy();

    const layout = store.loadLayout();
    expect(layout).toEqual(createEmptyLayout());
  });

  it('normalizeLayout preserves watchedIps, deviceLabels, plannedDevices, and baseline while filtering bad values', () => {
    const partial = normalizeLayout({
      watchedIps: ['10.0.0.10', 'not-an-ip', 123] as never,
      deviceLabels: { '10.0.0.10': '  FOH Console  ', '10.0.0.11': '   ' },
      plannedDevices: [
        { ip: '10.0.0.50', name: 'Resolume Main', dept: 'video', kind: 'media' },
        { ip: 'bad-ip', name: 'Bad', dept: 'video', kind: 'media' },
      ] as never,
      baseline: {
        lockedAt: 123456,
        devices: [{ ip: '10.0.0.10', mac: '00:11:22:33:44:55', name: 'FOH Console' }],
        artnetUniverses: [1, 2],
        sacnUniverses: [10],
      },
    });

    expect(partial.watchedIps).toEqual(['10.0.0.10']);
    expect(partial.deviceLabels).toEqual({ '10.0.0.10': 'FOH Console' });
    expect(partial.plannedDevices).toEqual([
      { ip: '10.0.0.50', name: 'Resolume Main', dept: 'video', kind: 'media' },
    ]);
    expect(partial.baseline?.artnetUniverses).toEqual([1, 2]);
    expect(partial.baseline?.sacnUniverses).toEqual([10]);
    expect(partial.baseline?.devices).toHaveLength(1);
  });

  it('normalizeLayout deduplicates, trims, and preserves dismissedWarnings', () => {
    const normalized = normalizeLayout({
      dismissedWarnings: ['  osc-idle  ', '', '   ', 'osc-idle', 'net-no-gw', 42] as never,
    });

    expect(normalized.dismissedWarnings).toEqual(['osc-idle', 'net-no-gw']);
    expect(createEmptyLayout().dismissedWarnings).toBeUndefined();
    expect(normalizeLayout({ dismissedWarnings: ['   ', 42] as never }).dismissedWarnings).toBeUndefined();
  });

  it('ShowStore.saveTemplate strips show-specific dismissedWarnings and baseline locks', () => {
    const dir = makeTempDir();
    const store = new ShowStore(dir);
    const layout = createEmptyLayout();
    layout.dismissedWarnings = ['adapter-wifi'];
    layout.baseline = {
      lockedAt: 1000,
      devices: [{ ip: '10.0.0.10', mac: '00:11:22:33:44:55', name: 'Console' }],
      artnetUniverses: [1],
      sacnUniverses: [],
    };
    const tplId = store.saveTemplate('Clean Template', layout);
    const loadedTpl = store.getTemplate(tplId);
    expect(loadedTpl?.dismissedWarnings).toBeUndefined();
    expect(loadedTpl?.baseline).toBeNull();
  });

  it('reports filter dismissed warnings while keeping problems and mark danteOffline devices OFFLINE', () => {
    const snap: MonitorSnapshot = {
      running: true,
      startedAt: 1000,
      now: 5000,
      iface: null,
      allInterfaces: [],
      devices: [
        {
          ip: '10.0.0.40',
          mac: '00:11:22:33:44:99',
          macHistory: ['00:11:22:33:44:99'],
          vendor: 'Yamaha',
          isRandomMac: false,
          isSelf: false,
          onPrimarySubnet: true,
          onAnyAdapterSubnet: true,
          latencyMs: null,
          firstSeen: 1000,
          lastSeen: 1000,
          online: true,
          danteOffline: true,
          watched: false,
          missedProbes: 0,
          label: '',
          seenBy: { dante: true },
          department: 'sound',
          kind: 'audioConsole',
          displayName: 'QL5',
          artnet: null,
        },
      ],
      portChecks: [],
      categories: [],
      findings: [
        {
          id: 'adapter-wifi',
          category: 'adapter',
          severity: 'warn',
          title: 'Running on Wi-Fi',
          summary: 'Wi-Fi',
          why: 'Jitter',
          remediation: ['Use cable'],
        },
      ],
      overallSeverity: 'warn',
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
      timecode: { mtc: [], midiInputs: [], midiError: null, ltc: null },
    };
    const layout = createEmptyLayout();
    layout.dismissedWarnings = ['adapter-wifi'];

    const txt = buildTextReport(snap, layout);
    expect(txt).toContain('Overall Status: OK');
    expect(txt).toContain('Dismissed Warnings:');
    expect(txt).toContain('QL5');
    expect(txt).toContain('OFFLINE');

    const html = buildPdfHtmlReport(snap, layout);
    expect(html).toContain('Overall Readiness: OK');
    expect(html).toContain('Dismissed warnings (1)');
    expect(html).toContain('Offline');
  });

  it('strips switch httpPass secrets from shared templates while keeping local show layout intact', () => {
    const dir = makeTempDir();
    const store = new ShowStore(dir);
    const layout = createEmptyLayout();
    layout.racks.push({
      id: 'rk-foh',
      name: 'FOH',
      x: 10,
      y: 10,
      size: 1,
      units: [
        {
          id: 'sw-sg105e',
          type: 'switch',
          name: 'TP-Link TL-SG105E',
          model: 'tl-sg105e',
          ports: 5,
          linkedIp: '2.0.0.1',
          httpUser: 'admin',
          httpPass: 'secret123',
        },
      ],
    });
    store.saveLayout(layout);
    expect(store.loadLayout().racks[0].units[0].httpPass).toBe('secret123');

    const tplId = store.saveTemplate('Public Lighting Rig', layout);
    const tpl = store.getTemplate(tplId);
    expect(tpl?.racks[0].units[0].httpUser).toBe('admin');
    expect(tpl?.racks[0].units[0].httpPass).toBeUndefined();
    expect(stripLayoutSecrets(layout).racks[0].units[0].httpPass).toBeUndefined();
  });

  it('normalizeLayout and stripLayoutSecrets safely tolerate non-object entries in rack units', () => {
    const dirty = normalizeLayout({
      racks: [
        {
          id: 'r1',
          name: 'Rack 1',
          x: 0,
          y: 0,
          size: 1,
          units: [null, 'bad-unit', 42, { id: 'u1', type: 'switch', name: 'SW', ports: 5, httpPass: 'pw' }] as never,
        },
      ],
    });
    expect(dirty.racks[0].units).toHaveLength(1);
    const unsafeLayout = {
      ...createEmptyLayout(),
      racks: [{ id: 'r1', name: 'R', x: 0, y: 0, size: 1, units: [null as never] }],
    };
    expect(() => stripLayoutSecrets(unsafeLayout)).not.toThrow();
  });

  it('sanitizes vendorOverrides keys and values in normalizeLayout', async () => {
    const { normalizeLayout } = await import('../src/main/shows');
    const normalized = normalizeLayout({
      ...createEmptyLayout(),
      vendorOverrides: {
        '00-00-ED': '  Custom Art-Net8  ',
        '00:11:22:33:44:55': 'Node Alpha',
        'bad-mac-key': 'Should Drop',
        'aa:bb:cc': '   ',
      },
    });
    expect(normalized.vendorOverrides).toEqual({
      '00:00:ed': 'Custom Art-Net8',
      '00:11:22:33:44:55': 'Node Alpha',
    });
  });

  it('hardens bg.dataUrl, custom SNMP communities, corrupt JSON files, explicit showId saves, and report security/completeness', () => {
    const dirty = normalizeLayout({
      bg: { dataUrl: 'http://evil.local/beacon.png', x: 0, y: 0, scale: 1, opacity: 0.5 },
      cables: [null, { id: 'c1', fromId: 'a', toId: 'b', signal: 'network' }] as never,
      watchedIps: ['  10.0.0.5  ', '10.0.0.5'],
    });
    expect(dirty.bg).toBeUndefined();
    expect(dirty.cables).toHaveLength(1);
    expect(dirty.watchedIps).toEqual(['10.0.0.5']);

    const validBg = normalizeLayout({
      bg: { dataUrl: 'data:image/png;base64,AAAA', x: 0, y: 0, scale: 1, opacity: 2 },
    });
    expect(validBg.bg?.dataUrl).toBe('data:image/png;base64,AAAA');
    expect(validBg.bg?.opacity).toBe(1);

    const secretLayout = createEmptyLayout();
    secretLayout.racks.push({
      id: 'rk1',
      name: 'FOH',
      x: 0,
      y: 0,
      size: 2,
      units: [
        { id: 'u-priv', type: 'switch', name: 'SW1', ports: 8, community: 'venue-secret', httpPass: 'pw' },
        { id: 'u-pub', type: 'switch', name: 'SW2', ports: 8, community: 'public' },
      ],
    });
    const stripped = stripLayoutSecrets(secretLayout);
    expect(stripped.racks[0].units[0].community).toBeUndefined();
    expect(stripped.racks[0].units[0].httpPass).toBeUndefined();
    expect(stripped.racks[0].units[1].community).toBe('public');

    // Corrupt JSON files in shows/ or templates/ must not crash ShowStore.list()
    const dir = makeTempDir();
    const store = new ShowStore(dir);
    const showA = store.list().currentId;
    const showB = store.create('Show B', createEmptyLayout());
    fs.writeFileSync(path.join(dir, 'shows', 'bad-empty.json'), '{}', 'utf8');
    fs.mkdirSync(path.join(dir, 'templates'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'templates', 'bad-tpl.json'), '{}', 'utf8');
    expect(() => store.list()).not.toThrow();

    // Explicit showId prevents cross-show layout overwrite even after switching currentId to Show B
    const layoutA = createEmptyLayout();
    layoutA.zones.push({ id: 'z-a', name: 'Only In A', x: 0, y: 0, w: 100, h: 100, color: '#fff' });
    expect(store.saveLayout(layoutA, showA)).toBe(true);
    expect(store.loadLayout().zones).toHaveLength(0); // Show B still clean
    store.open(showA);
    expect(store.loadLayout().zones[0]?.name).toBe('Only In A');

    // Reports include baseline drift + rack issues, Sound/PTP, Timecode, Managed Switches, and escape r.size
    const layoutWithDrift = createEmptyLayout();
    layoutWithDrift.baseline = {
      lockedAt: 1000,
      devices: [{ ip: '10.0.0.99', mac: null, name: 'Missing Console' }],
      artnetUniverses: [],
      sacnUniverses: [],
    };
    layoutWithDrift.racks.push({
      id: 'rk-inj',
      name: 'FOH Rack',
      x: 0,
      y: 0,
      size: '<img src=x onerror=alert(1)>' as never,
      units: [],
    });
    const snap: MonitorSnapshot = {
      running: true,
      startedAt: 1000,
      now: 5000,
      iface: {
        name: 'eth0',
        label: 'ETH',
        address: '10.0.0.1',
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
      devices: [],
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
      ptpClocks: [{ version: 2, domain: '0', src: '10.0.0.5', grandmaster: null, stopped: false, count: 5, firstSeen: 1000, lastSeen: 4000, age: 1000 }],
      artTimecode: [{ src: '10.0.0.9', tc: '01:02:03:04', fps: '25', age: 1000 }],
      psnFlows: [],
      citpPeers: [],
      kinetFlows: [],
      sapStreams: [],
      protocols: [],
      switches: [{ ip: '10.0.0.2', name: 'Core-SW', ok: true, mode: 'snmp', ports: [{ n: 1, name: 'P1', up: true, speed: 1000, prevSpeed: null, inErrors: 0, errorsRising: false, poe: false, macs: [], downSince: null }] }],
      timecode: { mtc: [], midiInputs: [], midiError: null, ltc: null },
    };
    const txt = buildTextReport(snap, layoutWithDrift);
    expect(txt).toContain('Overall Status: PROBLEM');
    expect(txt).toContain('Missing from Baseline: Missing Console');
    const html = buildPdfHtmlReport(snap, layoutWithDrift);
    expect(html).toContain('Overall Readiness: PROBLEM');
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).toContain('Sound &amp; PTP Clocks');
    expect(html).toContain('Timecode');
    expect(html).toContain('Managed Switches');
    expect(html).toContain('Core-SW');
  });
});
