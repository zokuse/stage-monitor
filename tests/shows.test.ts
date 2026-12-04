import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  BrowserWindow: class {},
  dialog: {},
  shell: {},
}));

import { createEmptyLayout, normalizeLayout, ShowStore } from '../src/main/shows';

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
});
