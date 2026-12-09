import snmp, { type SnmpSession, type Varbind } from 'net-snmp';
import type { DiagnosticSeverity, SwitchPortState, SwitchState, SwitchTarget } from '../../shared/types';
import { isValidIpv4 } from './netinfo';
import { clearTpLinkSessionCache, readTpLinkSwitch } from './tplinkHttp';

const OID = {
  sysName: '1.3.6.1.2.1.1.5.0',
  sysDescr: '1.3.6.1.2.1.1.1.0',
  ifDescr: '1.3.6.1.2.1.2.2.1.2',
  ifOperStatus: '1.3.6.1.2.1.2.2.1.8',
  ifSpeed: '1.3.6.1.2.1.2.2.1.5',
  ifHighSpeed: '1.3.6.1.2.1.31.1.1.1.15',
  ifInErrors: '1.3.6.1.2.1.2.2.1.14',
  basePortIfIndex: '1.3.6.1.2.1.17.1.4.1.2',
  fdbPort: '1.3.6.1.2.1.17.4.3.1.2',
  qFdbPort: '1.3.6.1.2.1.17.7.1.2.2.1.2',
  poeStatus: '1.3.6.1.2.1.105.1.1.1.6',
};

export interface SnmpHelloResult {
  name: string;
  descr: string;
  community: string;
}

function lastOidSegments(oid: string, count: number): number[] {
  return oid
    .split('.')
    .slice(-count)
    .map((s) => Number(s));
}

function macFromSegments(parts: number[]): string {
  return parts.map((x) => Number(x).toString(16).padStart(2, '0')).join(':');
}

export function createSafeSnmpSession(
  ip: string,
  community: string,
  opts?: { timeout?: number; retries?: number },
  onError?: (err: Error) => void,
): SnmpSession {
  const session = snmp.createSession(ip, community, {
    version: snmp.Version2c,
    timeout: opts?.timeout ?? 2500,
    retries: opts?.retries ?? 1,
  });
  session.on('error', (err: Error) => {
    onError?.(err);
  });
  return session;
}

export async function probeSnmpHello(
  ip: string,
  community?: string,
  onBadReply?: (ip: string, err: Error) => void,
): Promise<SnmpHelloResult | null> {
  const communities = community
    ? [community]
    : ['public', 'Public'];

  for (const comm of communities) {
    const hit = await new Promise<SnmpHelloResult | null>((resolve) => {
      let sess: SnmpSession | null = null;
      try {
        sess = createSafeSnmpSession(
          ip,
          comm,
          { timeout: 1200, retries: 0 },
          (err) => onBadReply?.(ip, err),
        );
      } catch {
        resolve(null);
        return;
      }

      try {
        sess.get([OID.sysName, OID.sysDescr], (err, vbs) => {
          try {
            sess?.close();
          } catch {
            // ignore
          }
          if (err || !vbs || vbs.length === 0) {
            resolve(null);
            return;
          }
          const validName = vbs[0] && !snmp.isVarbindError(vbs[0]);
          const validDescr = vbs[1] && !snmp.isVarbindError(vbs[1]);
          if (!validName && !validDescr) {
            resolve(null);
            return;
          }
          resolve({
            name: validName ? String(vbs[0]?.value ?? '').trim() : '',
            descr: validDescr ? String(vbs[1]?.value ?? '').trim().slice(0, 160) : '',
            community: comm,
          });
        });
      } catch {
        try {
          sess.close();
        } catch {
          // ignore
        }
        resolve(null);
      }
    });

    if (hit) return hit;
  }

  return null;
}

function walkTable(
  session: SnmpSession,
  oid: string,
  maxRows = 2000,
  timeoutMs = 4000,
): Promise<Varbind[] | null> {
  return new Promise((resolve) => {
    const rows: Varbind[] = [];
    let settled = false;

    const finish = (val: Varbind[] | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(val);
    };

    const timer = setTimeout(() => finish(rows.length > 0 ? rows : null), timeoutMs);

    try {
      session.subtree(
        oid,
        10,
        (vbs) => {
          for (const vb of vbs) {
            if (!snmp.isVarbindError(vb)) {
              rows.push(vb);
            }
          }
          if (rows.length > maxRows) {
            finish(rows);
            return true;
          }
          return undefined;
        },
        (err) => {
          finish(err && rows.length === 0 ? null : rows);
        },
      );
    } catch {
      finish(rows);
    }
  });
}

export async function readSwitch(ip: string, community: string): Promise<SwitchState> {
  let badReplyMessage: string | null = null;
  const session = createSafeSnmpSession(
    ip,
    String(community || 'public').trim() || 'public',
    { timeout: 3000, retries: 2 },
    (err) => {
      badReplyMessage = String(err?.message || err).slice(0, 160);
    },
  );

  try {
    const sys = await new Promise<Varbind[] | null>((resolve) => {
      let settled = false;
      const done = (val: Varbind[] | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(guard);
        resolve(val);
      };
      const guard = setTimeout(() => done(null), 8000);
      try {
        session.get([OID.sysName, OID.sysDescr], (err, vbs) => {
          const hasValidSys =
            !err && Array.isArray(vbs) && vbs.some((vb) => !snmp.isVarbindError(vb));
          done(hasValidSys ? vbs : null);
        });
      } catch {
        done(null);
      }
    });

    if (!sys) {
      return {
        ip,
        ok: false,
        ports: [],
        error: badReplyMessage
          ? `Unreadable SNMP response (${badReplyMessage})`
          : 'No SNMP answer. Verify SNMP v2c is enabled, community matches, and IP is reachable.',
      };
    }

    const [descr, oper, speed, high, errs] = await Promise.all([
      walkTable(session, OID.ifDescr),
      walkTable(session, OID.ifOperStatus),
      walkTable(session, OID.ifSpeed),
      walkTable(session, OID.ifHighSpeed),
      walkTable(session, OID.ifInErrors),
    ]);

    if (!descr && !oper) {
      return {
        ip,
        ok: false,
        ports: [],
        error: 'Switch answered sysName but refused port table walks. Check read community view.',
      };
    }

    const [baseIf, fdb, qfdb, poe] = await Promise.all([
      walkTable(session, OID.basePortIfIndex),
      walkTable(session, OID.fdbPort),
      walkTable(session, OID.qFdbPort),
      walkTable(session, OID.poeStatus),
    ]);

    interface IfAcc {
      ifIndex: number;
      name?: string;
      up?: boolean;
      speed?: number;
      inErrors?: number;
    }

    const ifs = new Map<number, IfAcc>();
    const ensureIf = (idx: number): IfAcc => {
      let item = ifs.get(idx);
      if (!item) {
        item = { ifIndex: idx };
        ifs.set(idx, item);
      }
      return item;
    };

    for (const vb of descr ?? []) {
      const idx = lastOidSegments(vb.oid, 1)[0];
      ensureIf(idx).name = String(vb.value ?? '');
    }
    for (const vb of oper ?? []) {
      const idx = lastOidSegments(vb.oid, 1)[0];
      ensureIf(idx).up = Number(vb.value) === 1;
    }
    for (const vb of speed ?? []) {
      const idx = lastOidSegments(vb.oid, 1)[0];
      ensureIf(idx).speed = Math.round(Number(vb.value) / 1e6);
    }
    for (const vb of high ?? []) {
      const idx = lastOidSegments(vb.oid, 1)[0];
      const val = Number(vb.value);
      if (val > 0) ensureIf(idx).speed = val;
    }
    for (const vb of errs ?? []) {
      const idx = lastOidSegments(vb.oid, 1)[0];
      ensureIf(idx).inErrors = Number(vb.value) || 0;
    }

    const bridgePortToIfIndex = new Map<number, number>();
    for (const vb of baseIf ?? []) {
      const bp = lastOidSegments(vb.oid, 1)[0];
      bridgePortToIfIndex.set(bp, Number(vb.value));
    }

    const allIfs = Array.from(ifs.values());
    let physicalIfs = allIfs.filter(
      (f) => f.ifIndex < 1000 && !/vlan|cpu|loopback|null|trunk|port-channel/i.test(f.name || ''),
    );
    if (physicalIfs.length === 0) {
      physicalIfs = allIfs.filter(
        (f) => !/vlan|cpu|loopback|null|trunk|port-channel/i.test(f.name || ''),
      );
    }

    const portsMap = new Map<number, SwitchPortState>();
    if (bridgePortToIfIndex.size > 0) {
      for (const [bp, ifIdx] of bridgePortToIfIndex.entries()) {
        const f = ifs.get(ifIdx);
        if (!f) continue;
        portsMap.set(bp, {
          n: bp,
          name: f.name || `Port ${bp}`,
          up: Boolean(f.up),
          speed: f.up ? f.speed || null : null,
          prevSpeed: null,
          inErrors: f.inErrors || 0,
          errorsRising: false,
          poe: false,
          macs: [],
          downSince: null,
        });
      }
    } else {
      for (const f of physicalIfs) {
        portsMap.set(f.ifIndex, {
          n: f.ifIndex,
          name: f.name || `Port ${f.ifIndex}`,
          up: Boolean(f.up),
          speed: f.up ? f.speed || null : null,
          prevSpeed: null,
          inErrors: f.inErrors || 0,
          errorsRising: false,
          poe: false,
          macs: [],
          downSince: null,
        });
      }
    }

    const addMac = (parts: number[], portNum: number) => {
      const p = portsMap.get(portNum);
      if (!p || p.macs.length >= 200) return;
      const mac = macFromSegments(parts);
      if (!p.macs.includes(mac)) p.macs.push(mac);
    };

    for (const vb of fdb ?? []) {
      addMac(lastOidSegments(vb.oid, 6), Number(vb.value));
    }
    for (const vb of qfdb ?? []) {
      addMac(lastOidSegments(vb.oid, 6), Number(vb.value));
    }
    for (const vb of poe ?? []) {
      const portNum = lastOidSegments(vb.oid, 1)[0];
      const p = portsMap.get(portNum);
      if (p) p.poe = Number(vb.value) === 3;
    }

    return {
      ip,
      ok: true,
      name: String(sys[0]?.value ?? '').trim(),
      descr: String(sys[1]?.value ?? '').trim().slice(0, 120),
      ports: Array.from(portsMap.values()).sort((a, b) => a.n - b.n),
      at: Date.now(),
    };
  } catch (err) {
    return {
      ip,
      ok: false,
      ports: [],
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    try {
      session.close();
    } catch {
      // ignore
    }
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([
    promise.finally(() => {
      if (timer) clearTimeout(timer);
    }),
    new Promise<T>((resolve) => {
      timer = setTimeout(() => resolve(fallback), ms);
    }),
  ]);
}

export class SwitchWatcher {
  private targets: SwitchTarget[] = [];
  private data = new Map<string, SwitchState>();
  private acknowledgedDown = new Set<string>();
  private timer: NodeJS.Timeout | null = null;
  private busy = false;
  private busyAt = 0;
  private activePollId = 0;
  private active = false;
  private adapterOffline = false;
  private pendingPoll = false;
  private pollGen = 0;

  constructor(
    private readonly onChange: () => void,
    private readonly onLog: (sev: DiagnosticSeverity, msg: string) => void,
    private readonly onRead?: (ip: string, state: SwitchState) => void,
  ) {}

  public resetData(): void {
    this.data.clear();
    this.acknowledgedDown.clear();
    this.adapterOffline = false;
    clearTpLinkSessionCache();
  }

  public setAdapterOffline(offline: boolean): void {
    if (this.adapterOffline === offline) return;
    this.adapterOffline = offline;
    if (offline) {
      this.pendingPoll = false;
      this.pollGen++;
      let changed = false;
      for (const [ip, sw] of this.data.entries()) {
        if (sw.ok || sw.ports.length > 0 || !sw.stale) {
          this.data.set(ip, {
            ...sw,
            ok: false,
            stale: true,
            ports: [],
            error: 'Monitor adapter link lost',
          });
          changed = true;
        }
      }
      if (changed) {
        this.onChange();
      }
    } else if (this.active && this.targets.length > 0) {
      void this.poll(true);
    }
  }

  public acknowledgePortDown(ip: string, portNum?: number): boolean {
    const sw = this.data.get(ip);
    if (!sw) return false;
    let changed = false;
    const ports = sw.ports.map((p) => {
      if (portNum !== undefined && p.n !== portNum) return p;
      const key = `${ip}|${p.n}`;
      if (!p.up) {
        this.acknowledgedDown.add(key);
        if (p.downSince !== null || p.prevSpeed !== null) {
          changed = true;
          return { ...p, downSince: null, prevSpeed: null };
        }
      }
      return p;
    });
    if (changed) {
      this.data.set(ip, { ...sw, ports });
      this.onLog(
        'info',
        portNum !== undefined
          ? `${sw.name || ip}: port ${portNum} marked intentionally unplugged`
          : `${sw.name || ip}: cleared down port alert(s)`,
      );
      this.onChange();
    }
    return true;
  }

  private stopPolling(): void {
    this.pendingPoll = false;
    this.pollGen++;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  public start(): void {
    this.active = true;
    this.adapterOffline = false;
    if (this.targets.length > 0 && !this.timer) {
      this.timer = setInterval(() => void this.poll(), 5000);
      void this.poll(true);
    }
  }

  public setTargets(list: SwitchTarget[]): void {
    const seenIps = new Set<string>();
    const clean: SwitchTarget[] = [];
    for (const t of list || []) {
      if (!t || !isValidIpv4(t.ip) || seenIps.has(t.ip)) continue;
      seenIps.add(t.ip);
      clean.push({
        ip: t.ip,
        community: String(t.community || 'public').trim().slice(0, 64) || 'public',
        mode: t.mode === 'tplink-http' ? 'tplink-http' : 'snmp',
        username: t.username ? String(t.username).trim().slice(0, 64) : undefined,
        password: t.password !== undefined ? String(t.password).slice(0, 128) : undefined,
      });
      if (clean.length >= 32) break;
    }

    if (JSON.stringify(clean) === JSON.stringify(this.targets)) {
      if (this.targets.length > 0 && this.active && !this.timer) {
        this.timer = setInterval(() => void this.poll(), 5000);
        void this.poll(true);
      }
      return;
    }

    this.targets = clean;
    this.pollGen++;
    this.activePollId++;
    this.busy = false;
    this.pendingPoll = false;
    const activeIps = new Set(this.targets.map((t) => t.ip));
    let removed = false;
    for (const ip of Array.from(this.data.keys())) {
      if (!activeIps.has(ip)) {
        this.data.delete(ip);
        clearTpLinkSessionCache(ip);
        removed = true;
      }
    }
    for (const ackKey of Array.from(this.acknowledgedDown)) {
      const ackIp = ackKey.split('|')[0];
      if (!activeIps.has(ackIp)) {
        this.acknowledgedDown.delete(ackKey);
      }
    }
    if (this.targets.length === 0) {
      clearTpLinkSessionCache();
    }

    if (this.targets.length > 0) {
      if (this.active) {
        if (!this.timer) {
          this.timer = setInterval(() => void this.poll(), 5000);
        }
        void this.poll(true);
      }
    } else {
      this.stopPolling();
    }
    if (removed) {
      this.onChange();
    }
  }

  public communityFor(ip: string): string | undefined {
    return this.targets.find((t) => t.ip === ip)?.community;
  }

  public async poll(force = false): Promise<void> {
    if (!this.active || this.adapterOffline || this.targets.length === 0) return;
    if (this.busy && !(force && Date.now() - this.busyAt > 30000)) {
      if (force) this.pendingPoll = true;
      return;
    }
    const pollId = ++this.activePollId;
    this.busy = true;
    this.busyAt = Date.now();
    this.pendingPoll = false;
    const gen = this.pollGen;
    try {
      await Promise.all(this.targets.map((t) => this.readOne(t, gen)));
      if (this.active && this.pollGen === gen && this.activePollId === pollId) {
        this.onChange();
      }
    } finally {
      if (this.activePollId === pollId) {
        this.busy = false;
        if (this.pendingPoll && this.active && this.targets.length > 0) {
          this.pendingPoll = false;
          void this.poll(true);
        }
      }
    }
  }

  private async readOne(target: SwitchTarget, gen: number): Promise<void> {
    const prev = this.data.get(target.ip);
    const isTpLink = target.mode === 'tplink-http';
    const protoLabel = isTpLink ? 'TP-Link HTTP' : 'SNMP';
    const fetcher = isTpLink
      ? readTpLinkSwitch(target.ip, target.username || 'admin', target.password || '')
      : readSwitch(target.ip, target.community);

    const result = await withTimeout<SwitchState>(
      fetcher.catch((err): SwitchState => ({
        ip: target.ip,
        ok: false,
        mode: target.mode || 'snmp',
        ports: [],
        error: err instanceof Error ? err.message : String(err),
      })),
      isTpLink ? 12000 : 45000,
      {
        ip: target.ip,
        ok: false,
        mode: target.mode || 'snmp',
        ports: [],
        error: isTpLink
          ? 'TP-Link switch took too long to answer HTTP.'
          : 'Switch took too long to answer SNMP.',
      },
    );

    if (
      !this.active ||
      this.adapterOffline ||
      this.pollGen !== gen ||
      !this.targets.some(
        (t) =>
          t.ip === target.ip &&
          t.community === target.community &&
          (t.mode || 'snmp') === (target.mode || 'snmp') &&
          (t.username || '') === (target.username || '') &&
          (t.password || '') === (target.password || ''),
      )
    ) {
      return;
    }

    const current = this.data.get(target.ip) ?? prev;
    const isAuthFailure = Boolean(
      !result.ok && result.error && /authentication failed/i.test(result.error),
    );
    if (!result.ok && current && current.ok && !isAuthFailure) {
      const misses = (current.misses || 0) + 1;
      if (misses < 3) {
        this.data.set(target.ip, { ...current, misses, stale: true });
        return;
      }
      this.onLog('warn', `Cannot read switch ${current.name || target.ip} over ${protoLabel}: ${result.error}`);
    } else if (!result.ok && isAuthFailure) {
      if (!current || current.ok || current.error !== result.error) {
        this.onLog('warn', `Cannot read switch ${current?.name || target.ip} over ${protoLabel}: ${result.error}`);
      }
    } else if (result.ok) {
      const hadPrevOk = Boolean(current && current.ok);
      for (const port of result.ports) {
        const old = hadPrevOk ? current!.ports.find((p) => p.n === port.n) : undefined;
        const ackKey = `${target.ip}|${port.n}`;
        if (old) {
          if (old.up && !port.up) {
            this.onLog('problem', `${result.name || target.ip}: port ${port.n} went down`);
          } else if (!old.up && port.up) {
            const spd = port.speed
              ? ` at ${port.speed >= 1000 ? `${port.speed / 1000} Gb` : `${port.speed} Mb`}`
              : '';
            this.onLog('ok', `${result.name || target.ip}: port ${port.n} is up${spd}`);
          }
          if (old.up && port.up && old.speed && port.speed && port.speed < old.speed) {
            this.onLog(
              'warn',
              `${result.name || target.ip}: port ${port.n} dropped from ${old.speed} to ${port.speed} Mb`,
            );
          }
          port.prevSpeed =
            port.speed && old.prevSpeed && port.speed >= old.prevSpeed
              ? port.speed
              : old.prevSpeed || old.speed;
          port.errorsRising = port.inErrors > old.inErrors;
        }
        if (port.up) {
          this.acknowledgedDown.delete(ackKey);
          port.downSince = null;
        } else if (this.acknowledgedDown.has(ackKey)) {
          port.downSince = null;
        } else if (old) {
          port.downSince = old.downSince || (old.up ? Date.now() : null);
        } else {
          port.downSince = null;
        }
      }
      if (!hadPrevOk) {
        this.onLog(
          'ok',
          `Reading switch ${result.name || target.ip} over ${protoLabel} (${result.ports.length} ports)`,
        );
      }
    } else if (!current) {
      this.onLog('warn', `Cannot read switch ${target.ip} over ${protoLabel}: ${result.error}`);
    }

    if (result.ok) {
      this.onRead?.(target.ip, result);
    }
    this.data.set(target.ip, result);
  }

  public list(): SwitchState[] {
    return Array.from(this.data.values());
  }

  public stop(): void {
    this.active = false;
    this.activePollId++;
    this.busy = false;
    this.stopPolling();
  }
}
