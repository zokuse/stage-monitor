import { BrowserWindow, dialog, shell } from 'electron';
import fs from 'fs';
import path from 'path';
import type {
  ExportResult,
  ShowLayout,
  ShowListResponse,
  ShowRecord,
  ShowSummary,
  TemplateSummary,
} from '../shared/types';
import { isValidIpv4, normalizeMacOverrideKey } from './engine/netinfo';

interface StoredTemplate {
  id: string;
  name: string;
  layout: ShowLayout;
}

export function createEmptyLayout(): ShowLayout {
  return {
    version: 1,
    cards: {},
    zones: [],
    racks: [],
    cables: [],
    labels: [],
  };
}

const SAFE_DATA_IMAGE_RX = /^data:image\/(?:png|jpeg|jpg|webp|gif|svg\+xml);base64,/i;

export function stripLayoutSecrets(layout: ShowLayout): ShowLayout {
  return {
    ...layout,
    racks: (layout.racks || []).map((r) => ({
      ...r,
      units: (r.units || []).map((u) => {
        if (!u || typeof u !== 'object') return u;
        const hasPass = 'httpPass' in u && u.httpPass !== undefined;
        const hasCustomComm =
          'community' in u && typeof u.community === 'string' && u.community !== 'public';
        if (!hasPass && !hasCustomComm) return u;
        const { httpPass: _omittedPass, community: _omittedComm, ...rest } = u;
        return hasCustomComm ? rest : { ...rest, community: u.community };
      }),
    })),
  };
}

export function normalizeLayout(raw: unknown): ShowLayout {
  const base = createEmptyLayout();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return base;
  }
  const obj = raw as Partial<ShowLayout>;
  const cards =
    obj.cards && typeof obj.cards === 'object' && !Array.isArray(obj.cards) ? obj.cards : {};
  const zones = Array.isArray(obj.zones)
    ? obj.zones.filter((z) => Boolean(z && typeof z === 'object' && typeof z.id === 'string'))
    : [];
  const racks = Array.isArray(obj.racks)
    ? obj.racks
        .filter((r) => Boolean(r && typeof r === 'object' && typeof r.id === 'string'))
        .map((r) => ({
          ...r,
          name: typeof r.name === 'string' ? r.name : 'Rack',
          x: typeof r.x === 'number' && Number.isFinite(r.x) ? r.x : 0,
          y: typeof r.y === 'number' && Number.isFinite(r.y) ? r.y : 0,
          size:
            typeof r.size === 'number' && Number.isFinite(r.size)
              ? Math.max(1, Math.min(60, Math.round(r.size)))
              : 4,
          units: Array.isArray(r.units)
            ? r.units.filter(
                (u) =>
                  Boolean(u && typeof u === 'object') &&
                  typeof u.id === 'string' &&
                  typeof u.type === 'string' &&
                  typeof u.name === 'string',
              )
            : [],
        }))
    : [];
  const cables = Array.isArray(obj.cables)
    ? obj.cables.filter(
        (c) =>
          Boolean(c && typeof c === 'object') &&
          typeof c.id === 'string' &&
          typeof c.fromId === 'string' &&
          typeof c.toId === 'string' &&
          typeof c.signal === 'string',
      )
    : [];
  const labels = Array.isArray(obj.labels)
    ? obj.labels.filter((l) => Boolean(l && typeof l === 'object' && typeof l.id === 'string'))
    : [];

  const normalized: ShowLayout = {
    version: 1,
    cards,
    zones,
    racks,
    cables,
    labels,
  };
  if (typeof obj.cardScale === 'number' && Number.isFinite(obj.cardScale)) {
    normalized.cardScale = obj.cardScale;
  }
  if (typeof obj.snapGrid === 'boolean') {
    normalized.snapGrid = obj.snapGrid;
  }
  if (obj.bg === null) {
    normalized.bg = null;
  } else if (
    obj.bg &&
    typeof obj.bg === 'object' &&
    typeof obj.bg.dataUrl === 'string' &&
    SAFE_DATA_IMAGE_RX.test(obj.bg.dataUrl)
  ) {
    normalized.bg = {
      ...obj.bg,
      x: typeof obj.bg.x === 'number' && Number.isFinite(obj.bg.x) ? obj.bg.x : 0,
      y: typeof obj.bg.y === 'number' && Number.isFinite(obj.bg.y) ? obj.bg.y : 0,
      scale:
        typeof obj.bg.scale === 'number' && Number.isFinite(obj.bg.scale) ? obj.bg.scale : 1,
      opacity:
        typeof obj.bg.opacity === 'number' && Number.isFinite(obj.bg.opacity)
          ? Math.max(0, Math.min(1, obj.bg.opacity))
          : 0.35,
    };
  }
  if (obj.colors && typeof obj.colors === 'object' && !Array.isArray(obj.colors)) {
    normalized.colors = obj.colors;
  }
  if (obj.cableLabels === 'issues' || obj.cableLabels === 'all') {
    normalized.cableLabels = obj.cableLabels;
  }
  if (Array.isArray(obj.watchedIps)) {
    normalized.watchedIps = Array.from(
      new Set(
        obj.watchedIps
          .filter((ip): ip is string => typeof ip === 'string' && isValidIpv4(ip))
          .map((ip) => ip.trim()),
      ),
    );
  }
  if (obj.deviceLabels && typeof obj.deviceLabels === 'object' && !Array.isArray(obj.deviceLabels)) {
    const cleanLabels: Record<string, string> = {};
    for (const [k, v] of Object.entries(obj.deviceLabels)) {
      if (typeof k === 'string' && typeof v === 'string') {
        const trimmed = v.trim().slice(0, 64);
        if (trimmed) cleanLabels[k] = trimmed;
      }
    }
    normalized.deviceLabels = cleanLabels;
  }
  if (obj.vendorOverrides && typeof obj.vendorOverrides === 'object' && !Array.isArray(obj.vendorOverrides)) {
    const cleanOverrides: Record<string, string> = {};
    for (const [k, v] of Object.entries(obj.vendorOverrides)) {
      if (typeof k === 'string' && typeof v === 'string') {
        const cleanKey = normalizeMacOverrideKey(k);
        const trimmed = v.trim().slice(0, 64);
        if (cleanKey && trimmed) cleanOverrides[cleanKey] = trimmed;
      }
    }
    if (Object.keys(cleanOverrides).length > 0) {
      normalized.vendorOverrides = cleanOverrides;
    }
  }
  if (Array.isArray(obj.plannedDevices)) {
    normalized.plannedDevices = obj.plannedDevices
      .filter(
        (p) =>
          Boolean(p && typeof p === 'object') &&
          typeof p.ip === 'string' &&
          isValidIpv4(p.ip) &&
          typeof p.name === 'string' &&
          typeof p.dept === 'string' &&
          typeof p.kind === 'string',
      )
      .map((p) => ({ ...p, ip: p.ip.trim() }));
  }
  if (obj.baseline === null) {
    normalized.baseline = null;
  } else if (
    obj.baseline &&
    typeof obj.baseline === 'object' &&
    typeof obj.baseline.lockedAt === 'number' &&
    Array.isArray(obj.baseline.devices)
  ) {
    normalized.baseline = {
      lockedAt: obj.baseline.lockedAt,
      devices: obj.baseline.devices.filter(
        (d) => Boolean(d && typeof d === 'object' && typeof d.ip === 'string' && typeof d.name === 'string'),
      ),
      artnetUniverses: Array.isArray(obj.baseline.artnetUniverses) ? obj.baseline.artnetUniverses : [],
      sacnUniverses: Array.isArray(obj.baseline.sacnUniverses) ? obj.baseline.sacnUniverses : [],
    };
  }
  if (Array.isArray(obj.dismissedWarnings)) {
    const clean = Array.from(
      new Set(
        obj.dismissedWarnings
          .filter((id): id is string => typeof id === 'string')
          .map((id) => id.trim().slice(0, 128))
          .filter(Boolean),
      ),
    ).slice(0, 200);
    if (clean.length > 0) {
      normalized.dismissedWarnings = clean;
    }
  }
  return normalized;
}

export class ShowStore {
  private writeSeq = 0;

  constructor(private readonly userDataDir: string) {}

  private showsDir(): string {
    return path.join(this.userDataDir, 'shows');
  }

  private templatesDir(): string {
    return path.join(this.userDataDir, 'templates');
  }

  private currentFile(): string {
    return path.join(this.userDataDir, 'current.json');
  }

  private safeId(raw: unknown): string | null {
    const str = String(raw ?? '');
    return /^[a-z0-9-]{4,40}$/.test(str) ? str : null;
  }

  private newId(): string {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  }

  private readJson<T>(file: string): T | null {
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
    } catch {
      return null;
    }
  }

  private writeJson(file: string, value: unknown): void {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const data = JSON.stringify(value, null, 2);
    const tmp = `${file}.${process.pid}.${Date.now()}.${++this.writeSeq}.tmp`;
    fs.writeFileSync(tmp, data, 'utf8');
    let lastErr: unknown = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        fs.renameSync(tmp, file);
        return;
      } catch (err) {
        lastErr = err;
      }
    }
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch {
      // ignore temp cleanup failure
    }
    try {
      fs.writeFileSync(file, data, 'utf8');
    } catch {
      if (lastErr instanceof Error) throw lastErr;
      throw new Error(String(lastErr || 'Failed to write JSON file'));
    }
  }

  private listJsonDir<T>(dir: string, guard?: (x: unknown) => x is T): T[] {
    try {
      return fs
        .readdirSync(dir)
        .filter((f) => f.endsWith('.json'))
        .map((f) => this.readJson<unknown>(path.join(dir, f)))
        .filter((x): x is T => Boolean(x) && (guard ? guard(x) : true));
    } catch {
      return [];
    }
  }

  private isValidShowRecord = (x: unknown): x is ShowRecord => {
    if (!x || typeof x !== 'object' || Array.isArray(x)) return false;
    const r = x as Partial<ShowRecord>;
    return Boolean(
      this.safeId(r.id) &&
        typeof r.name === 'string' &&
        typeof r.updated === 'number' &&
        Number.isFinite(r.updated),
    );
  };

  private isValidTemplateRecord = (x: unknown): x is StoredTemplate => {
    if (!x || typeof x !== 'object' || Array.isArray(x)) return false;
    const t = x as Partial<StoredTemplate>;
    return Boolean(this.safeId(t.id) && typeof t.name === 'string');
  };

  private layoutStats(layout: ShowLayout | null | undefined): {
    rackCount: number;
    switchCount: number;
    cableCount: number;
  } {
    const l = layout && typeof layout === 'object' ? layout : createEmptyLayout();
    const racks = Array.isArray(l.racks)
      ? l.racks.filter((r): r is ShowLayout['racks'][number] => Boolean(r && typeof r === 'object'))
      : [];
    const units = racks.flatMap((r) =>
      Array.isArray(r.units)
        ? r.units.filter((u): u is ShowLayout['racks'][number]['units'][number] =>
            Boolean(u && typeof u === 'object'),
          )
        : [],
    );
    return {
      rackCount: racks.length,
      switchCount: units.filter((u) => u.type === 'switch').length,
      cableCount: Array.isArray(l.cables) ? l.cables.length : 0,
    };
  }

  public currentId(): string {
    const cur = this.readJson<{ show?: string }>(this.currentFile());
    const safe = cur ? this.safeId(cur.show) : null;
    if (safe && fs.existsSync(path.join(this.showsDir(), `${safe}.json`))) {
      return safe;
    }

    const all = this.listJsonDir<ShowRecord>(this.showsDir(), this.isValidShowRecord).sort(
      (a, b) => b.updated - a.updated,
    );
    if (all.length > 0) {
      const pick = this.safeId(all[0].id);
      if (pick) {
        this.writeJson(this.currentFile(), { show: pick });
        return pick;
      }
    }

    const id = this.newId();
    const initial: ShowRecord = {
      id,
      name: 'Default Show',
      created: Date.now(),
      updated: Date.now(),
      network: null,
      layout: createEmptyLayout(),
    };
    this.writeJson(path.join(this.showsDir(), `${id}.json`), initial);
    this.writeJson(this.currentFile(), { show: id });
    return id;
  }

  public list(): ShowListResponse {
    const cur = this.currentId();
    const shows: ShowSummary[] = this.listJsonDir<ShowRecord>(this.showsDir(), this.isValidShowRecord)
      .sort((a, b) => b.updated - a.updated)
      .map((s) => ({
        id: s.id,
        name: s.name,
        updated: s.updated,
        network: typeof s.network === 'string' ? s.network : null,
        ...this.layoutStats(s.layout),
      }));

    const templates: TemplateSummary[] = this.listJsonDir<StoredTemplate>(
      this.templatesDir(),
      this.isValidTemplateRecord,
    )
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((t) => {
        const stats = this.layoutStats(t.layout);
        return {
          id: t.id,
          name: t.name,
          rackCount: stats.rackCount,
          cableCount: stats.cableCount,
        };
      });

    return { currentId: cur, shows, templates };
  }

  public create(name: string, layout?: ShowLayout | null): string {
    const id = this.newId();
    const record: ShowRecord = {
      id,
      name: String(name || 'New Show').trim().slice(0, 80) || 'New Show',
      created: Date.now(),
      updated: Date.now(),
      network: null,
      layout: normalizeLayout(layout),
    };
    this.writeJson(path.join(this.showsDir(), `${id}.json`), record);
    this.writeJson(this.currentFile(), { show: id });
    return id;
  }

  public open(rawId: string): boolean {
    const id = this.safeId(rawId);
    if (!id || !fs.existsSync(path.join(this.showsDir(), `${id}.json`))) {
      return false;
    }
    this.writeJson(this.currentFile(), { show: id });
    return true;
  }

  public rename(rawId: string, name: string): boolean {
    const id = this.safeId(rawId);
    if (!id) return false;
    const file = path.join(this.showsDir(), `${id}.json`);
    const rec = this.readJson<ShowRecord>(file);
    if (!rec) return false;
    rec.name = String(name || rec.name).trim().slice(0, 80) || rec.name;
    rec.updated = Date.now();
    this.writeJson(file, rec);
    return true;
  }

  public remove(rawId: string): boolean {
    const id = this.safeId(rawId);
    if (!id || id === this.currentId()) return false;
    try {
      fs.unlinkSync(path.join(this.showsDir(), `${id}.json`));
      return true;
    } catch {
      return false;
    }
  }

  public setNetwork(network: string, targetShowId?: string): boolean {
    const id = targetShowId !== undefined ? this.safeId(targetShowId) : this.currentId();
    if (!id) return false;
    const file = path.join(this.showsDir(), `${id}.json`);
    const rec = this.readJson<ShowRecord>(file);
    if (!rec) return false;
    rec.network = String(network || '').trim().slice(0, 40) || null;
    rec.updated = Date.now();
    this.writeJson(file, rec);
    return true;
  }

  public loadLayout(): ShowLayout {
    const id = this.currentId();
    const rec = this.readJson<ShowRecord>(path.join(this.showsDir(), `${id}.json`));
    return normalizeLayout(rec?.layout);
  }

  public saveLayout(layout: ShowLayout, targetShowId?: string): boolean {
    const explicitId = targetShowId !== undefined;
    const id = explicitId ? this.safeId(targetShowId) : this.currentId();
    if (!id) return false;
    const file = path.join(this.showsDir(), `${id}.json`);
    const existing = this.readJson<ShowRecord>(file);
    if (explicitId && !existing) return false;
    const rec = existing || {
      id,
      name: 'Default Show',
      created: Date.now(),
      updated: Date.now(),
      layout: createEmptyLayout(),
    };
    rec.layout = normalizeLayout(layout);
    rec.updated = Date.now();
    this.writeJson(file, rec);
    return true;
  }

  public saveTemplate(name: string, layout: ShowLayout): string {
    const id = this.newId();
    const cleanLayout = stripLayoutSecrets(normalizeLayout(layout));
    delete cleanLayout.dismissedWarnings;
    cleanLayout.baseline = null;
    const tpl: StoredTemplate = {
      id,
      name: String(name || 'Template').trim().slice(0, 80) || 'Template',
      layout: cleanLayout,
    };
    this.writeJson(path.join(this.templatesDir(), `${id}.json`), tpl);
    return id;
  }

  public getTemplate(rawId: string): ShowLayout | null {
    const id = this.safeId(rawId);
    if (!id) return null;
    const tpl = this.readJson<StoredTemplate>(path.join(this.templatesDir(), `${id}.json`));
    return tpl ? normalizeLayout(tpl.layout) : null;
  }

  public deleteTemplate(rawId: string): boolean {
    const id = this.safeId(rawId);
    if (!id) return false;
    try {
      fs.unlinkSync(path.join(this.templatesDir(), `${id}.json`));
      return true;
    } catch {
      return false;
    }
  }

  public async exportCurrentShow(win: BrowserWindow | null): Promise<ExportResult> {
    if (!win || win.isDestroyed()) return { saved: false, error: 'Window unavailable' };
    const id = this.currentId();
    const rec = this.readJson<ShowRecord>(path.join(this.showsDir(), `${id}.json`));
    if (!rec) return { saved: false, error: 'No active show' };

    const safeName = (rec.name || 'show').replace(/[^\w\- ]+/g, '').trim() || 'show';
    const res = await dialog.showSaveDialog(win, {
      title: 'Export StageMonitor Show',
      defaultPath: `${safeName}.stagemonitor`,
      filters: [{ name: 'StageMonitor Show', extensions: ['stagemonitor'] }],
    });

    if (res.canceled || !res.filePath) return { saved: false };

    try {
      const safeRec: ShowRecord = {
        ...rec,
        layout: stripLayoutSecrets(normalizeLayout(rec.layout)),
      };
      fs.writeFileSync(
        res.filePath,
        JSON.stringify({ format: 'stagemonitor', version: 1, show: safeRec }, null, 2),
        'utf8',
      );
      shell.showItemInFolder(res.filePath);
      return { saved: true, filePath: res.filePath };
    } catch (err) {
      return { saved: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  public async importShow(
    win: BrowserWindow | null,
  ): Promise<{ id?: string; error?: string } | null> {
    if (!win || win.isDestroyed()) return { error: 'Window unavailable' };
    const res = await dialog.showOpenDialog(win, {
      title: 'Import StageMonitor Show',
      properties: ['openFile'],
      filters: [{ name: 'StageMonitor Show', extensions: ['stagemonitor', 'json'] }],
    });

    if (res.canceled || !res.filePaths[0]) return null;
    try {
      const stat = fs.statSync(res.filePaths[0]);
      if (stat.size > 50 * 1024 * 1024) {
        return { error: 'File exceeds 50 MB size limit.' };
      }
      const parsed = this.readJson<{ format?: string; show?: ShowRecord }>(res.filePaths[0]);
      if (
        !parsed ||
        parsed.format !== 'stagemonitor' ||
        !parsed.show ||
        typeof parsed.show !== 'object' ||
        Array.isArray(parsed.show)
      ) {
        return { error: 'Not a valid StageMonitor show file.' };
      }
      const id = this.newId();
      const imported: ShowRecord = {
        id,
        name: String(parsed.show.name || '').trim().slice(0, 80) || 'Imported Show',
        created: Date.now(),
        updated: Date.now(),
        network:
          typeof parsed.show.network === 'string'
            ? parsed.show.network.trim().slice(0, 40) || null
            : null,
        layout: stripLayoutSecrets(normalizeLayout(parsed.show.layout)),
      };
      this.writeJson(path.join(this.showsDir(), `${id}.json`), imported);
      this.writeJson(this.currentFile(), { show: id });
      return { id };
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  }
}
