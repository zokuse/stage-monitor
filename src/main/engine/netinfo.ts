import fs from 'fs';
import os from 'os';
import { execFile } from 'child_process';
import type { NetworkInterfaceInfo, SubnetEntry } from '../../shared/types';

export interface ArpEntry {
  ip: string;
  mac: string;
  interfaceIp?: string;
  interfaceName?: string;
}

export interface SweepPlan {
  targets: string[];
  scannedRange: string;
  partial: boolean;
}

export interface PingResult {
  alive: boolean;
  latencyMs: number | null;
}

export interface SweepResult {
  alive: Array<{ ip: string; latencyMs: number | null }>;
  scannedRange: string;
  partial: boolean;
  aborted: boolean;
}

const IS_WIN = process.platform === 'win32';
const IS_MAC = process.platform === 'darwin';

let cachedOui: Record<string, string> | null = null;
let ouiWarming = false;
let macPortMapCache: Record<string, string> | null = null;

export function warmOuiCache(): void {
  if (cachedOui || ouiWarming) return;
  ouiWarming = true;
  try {
    const ouiPath = require.resolve('oui-data');
    void fs.promises
      .readFile(ouiPath, 'utf8')
      .then((raw) => {
        if (!cachedOui) {
          cachedOui = JSON.parse(raw) as Record<string, string>;
        }
      })
      .catch(() => {
        // fallback handled lazily in lookupVendor
      })
      .finally(() => {
        ouiWarming = false;
      });
  } catch {
    ouiWarming = false;
  }
}

export function ipToInt(ip: string): number {
  const parts = ip.trim().split('.');
  if (parts.length !== 4) {
    throw new Error(`Invalid IPv4 address: ${ip}`);
  }
  let acc = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) {
      throw new Error(`Invalid IPv4 octet in ${ip}`);
    }
    const num = Number(part);
    if (!Number.isInteger(num) || num < 0 || num > 255) {
      throw new Error(`Invalid IPv4 octet in ${ip}`);
    }
    acc = ((acc << 8) >>> 0) + num;
  }
  return acc >>> 0;
}

export function intToIp(num: number): string {
  const unsigned = num >>> 0;
  return [
    (unsigned >>> 24) & 255,
    (unsigned >>> 16) & 255,
    (unsigned >>> 8) & 255,
    unsigned & 255,
  ].join('.');
}

export function isValidIpv4(ip: string): boolean {
  try {
    ipToInt(ip);
    return true;
  } catch {
    return false;
  }
}

export function isLoopbackIp(ip: string): boolean {
  if (!isValidIpv4(ip)) return false;
  return Number(ip.trim().split('.')[0]) === 127;
}

export function isUsablePeerIpv4(ip: string): boolean {
  if (!isValidIpv4(ip)) return false;
  const first = Number(ip.trim().split('.')[0]);
  return first >= 1 && first < 224 && first !== 127;
}

export function maskToPrefix(netmask: string): number {
  const maskInt = ipToInt(netmask);
  let bits = 0;
  for (let i = 31; i >= 0; i--) {
    if ((maskInt & (1 << i)) !== 0) {
      bits++;
    }
  }
  return bits;
}

export function prefixToMaskInt(prefix: number): number {
  if (prefix <= 0) return 0;
  if (prefix >= 32) return 0xffffffff;
  return (0xffffffff << (32 - prefix)) >>> 0;
}

export function networkAddress(ip: string, netmask: string): string {
  const mask = ipToInt(netmask);
  return intToIp((ipToInt(ip) & mask) >>> 0);
}

export function broadcastAddress(ip: string, netmask: string): string {
  const mask = ipToInt(netmask);
  return intToIp(((ipToInt(ip) & mask) | (~mask >>> 0)) >>> 0);
}

export function sameSubnet(ipA: string, ipB: string, netmask: string): boolean {
  try {
    const mask = ipToInt(netmask);
    return ((ipToInt(ipA) & mask) >>> 0) === ((ipToInt(ipB) & mask) >>> 0);
  } catch {
    return false;
  }
}

export function enumerateSweepHosts(address: string, netmask: string): SweepPlan {
  const actualPrefix = maskToPrefix(netmask);
  const sweepPrefix = Math.max(actualPrefix, 24);
  const partial = actualPrefix < 24;
  const selfInt = ipToInt(address);
  const sweepMask = prefixToMaskInt(sweepPrefix);
  const netInt = (selfInt & sweepMask) >>> 0;
  const hostSpace = Math.pow(2, 32 - sweepPrefix);
  const scannedRange = `${intToIp(netInt)}/${sweepPrefix}`;

  if (hostSpace <= 2) {
    return { targets: [], scannedRange, partial };
  }

  const targets: string[] = [];
  for (let offset = 1; offset < hostSpace - 1; offset++) {
    const candidate = (netInt + offset) >>> 0;
    if (candidate !== selfInt) {
      targets.push(intToIp(candidate));
    }
  }

  return { targets, scannedRange, partial };
}

export function hostsAroundForAddress(address: string, netmask: string): string[] {
  return enumerateSweepHosts(address, netmask).targets;
}

export function normalizeMac(raw: string): string | null {
  const cleaned = raw.trim().toLowerCase();
  const parts = cleaned.split(/[:-]/);
  if (parts.length !== 6) return null;
  for (const part of parts) {
    if (!/^[0-9a-f]{1,2}$/.test(part)) return null;
  }
  const normalized = parts.map((p) => p.padStart(2, '0')).join(':');
  if (normalized === '00:00:00:00:00:00' || normalized === 'ff:ff:ff:ff:ff:ff') {
    return null;
  }
  return normalized;
}

/**
 * Normalizes a MAC override map key into either a 3-byte OUI prefix (`xx:xx:xx`)
 * or a full 6-byte MAC address (`xx:xx:xx:xx:xx:xx`).
 */
export function normalizeMacOverrideKey(raw: string): string | null {
  const full = normalizeMac(raw);
  if (full) return full;
  const cleaned = raw.trim().toLowerCase();
  const hexOnly = cleaned.replace(/[:-]/g, '');
  if (!/^[0-9a-f]{6}$/.test(hexOnly)) return null;
  if (hexOnly === '000000' || hexOnly === 'ffffff') return null;
  if (cleaned.includes(':') || cleaned.includes('-')) {
    const parts = cleaned.split(/[:-]/);
    if (parts.length !== 3 || !parts.every((p) => /^[0-9a-f]{2}$/.test(p))) {
      return null;
    }
  }
  return `${hexOnly.slice(0, 2)}:${hexOnly.slice(2, 4)}:${hexOnly.slice(4, 6)}`;
}

/**
 * Resolves a device's vendor name with custom exact-MAC and 3-byte OUI prefix
 * overrides taking precedence over randomized-MAC markers and IEEE `oui-data`.
 */
export function resolveDeviceVendor(
  mac: string | null | undefined,
  vendorOverrides?: Map<string, string> | Record<string, string>,
  isSelf = false,
): { vendor: string | null; isRandomMac: boolean; overridden: boolean } {
  if (!mac) return { vendor: null, isRandomMac: false, overridden: false };
  const norm = normalizeMac(mac);
  const isRandomMac = isLocallyAdministeredMac(norm);

  if (norm && vendorOverrides) {
    const getOverride = (key: string): string | undefined =>
      vendorOverrides instanceof Map ? vendorOverrides.get(key) : vendorOverrides[key];
    const exact = getOverride(norm);
    if (exact) {
      return { vendor: exact, isRandomMac, overridden: true };
    }
    const ouiPrefix = norm.slice(0, 8);
    const prefix = getOverride(ouiPrefix);
    if (prefix) {
      return { vendor: prefix, isRandomMac, overridden: true };
    }
  }

  const vendor = isRandomMac
    ? isSelf
      ? 'Locally administered MAC'
      : 'Private / Randomized MAC'
    : lookupVendor(norm);
  return { vendor, isRandomMac, overridden: false };
}

export function isLocallyAdministeredMac(mac: string | null | undefined): boolean {
  if (!mac) return false;
  const norm = normalizeMac(mac);
  if (!norm) return false;
  const firstOctet = parseInt(norm.slice(0, 2), 16);
  return (firstOctet & 0x02) !== 0;
}

export function lookupVendor(mac: string | null | undefined): string | null {
  if (!mac) return null;
  const norm = normalizeMac(mac);
  if (!norm) return null;
  if (!cachedOui) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      cachedOui = require('oui-data') as Record<string, string>;
    } catch {
      cachedOui = {};
    }
  }
  const key = norm.replace(/:/g, '').slice(0, 6).toUpperCase();
  const entry = cachedOui[key];
  if (!entry) return null;
  return String(entry).split('\n')[0].trim() || null;
}

function execCommand(cmd: string, args: string[], timeoutMs = 8000): Promise<string> {
  return new Promise((resolve) => {
    execFile(
      cmd,
      args,
      { timeout: timeoutMs, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout) => {
        if (err && !stdout) {
          resolve('');
          return;
        }
        resolve(String(stdout || ''));
      },
    );
  });
}

async function getMacHardwarePorts(): Promise<Record<string, string>> {
  if (!IS_MAC) return {};
  if (macPortMapCache) return macPortMapCache;
  const map: Record<string, string> = {};
  const output = await execCommand('networksetup', ['-listallhardwareports'], 5000);
  let currentPort: string | null = null;
  for (const line of output.split(/\r?\n/)) {
    const portMatch = line.match(/^Hardware Port:\s*(.+)$/);
    if (portMatch) {
      currentPort = portMatch[1].trim();
      continue;
    }
    const devMatch = line.match(/^Device:\s*(.+)$/);
    if (devMatch && currentPort) {
      map[devMatch[1].trim()] = currentPort;
    }
  }
  if (Object.keys(map).length > 0) {
    macPortMapCache = map;
  }
  return map;
}

export async function listInterfaces(): Promise<NetworkInterfaceInfo[]> {
  const macPorts = await getMacHardwarePorts();
  const rawIfaces = os.networkInterfaces();
  const entriesByAdapter = new Map<string, NetworkInterfaceInfo[]>();

  for (const [name, addrs] of Object.entries(rawIfaces)) {
    if (!addrs) continue;
    for (const addr of addrs) {
      const isIpv4 = addr.family === 'IPv4' || (addr.family as unknown) === 4;
      if (!isIpv4 || addr.internal) continue;

      const label = macPorts[name] || name;
      const combined = `${label} ${name}`;
      const isWifi = /wi-?fi|wlan|wireless|airport/i.test(combined) || /^wl/i.test(name);
      const isVirtual =
        /vmnet|vbox|virtualbox|docker|veth|utun|bridge|tailscale|zerotier|hyper-v|vethernet|loopback|awdl|llw|wsl|npcap|tap|tun/i.test(
          combined,
        );
      const isLinkLocal = addr.address.startsWith('169.254.');
      const prefix = maskToPrefix(addr.netmask);
      const info: NetworkInterfaceInfo = {
        name,
        label,
        address: addr.address,
        netmask: addr.netmask,
        prefix,
        mac: normalizeMac(addr.mac) || addr.mac,
        network: networkAddress(addr.address, addr.netmask),
        broadcast: broadcastAddress(addr.address, addr.netmask),
        isWifi,
        isVirtual,
        isLinkLocal,
        extraSubnets: [],
      };

      const existing = entriesByAdapter.get(name) || [];
      existing.push(info);
      entriesByAdapter.set(name, existing);
    }
  }

  const all: NetworkInterfaceInfo[] = [];
  for (const group of entriesByAdapter.values()) {
    for (const item of group) {
      const extras: SubnetEntry[] = group
        .filter((other) => other.address !== item.address)
        .map((other) => ({
          address: other.address,
          netmask: other.netmask,
          prefix: other.prefix,
          network: other.network,
          broadcast: other.broadcast,
        }));
      item.extraSubnets = extras;
      all.push(item);
    }
  }

  // Prefer wired, physical, routable/non-link-local interfaces at the top.
  all.sort((a, b) => {
    return (
      Number(a.isVirtual) - Number(b.isVirtual) ||
      Number(a.isWifi) - Number(b.isWifi) ||
      Number(a.isLinkLocal) - Number(b.isLinkLocal) ||
      a.label.localeCompare(b.label)
    );
  });

  return all;
}

export function parsePingLatency(stdout: string): number | null {
  // Support English (time), Indonesian (waktu), German (Zeit), French (temps), Spanish/Italian, etc.
  const ltMatch = stdout.match(/(?:time|waktu|zeit|temps|tiempo|tempo)?\s*<\s*1\s*(?:ms|md)\b/i);
  if (ltMatch) return 1;
  const namedMatch = stdout.match(
    /(?:time|waktu|zeit|temps|tiempo|tempo)\s*[=:]\s*([\d.,]+)\s*(?:ms|md)\b/i,
  );
  const genericMatch = namedMatch || stdout.match(/[=:]\s*([\d.,]+)\s*(?:ms|md)\b/i);
  if (!genericMatch) return null;
  const value = Number(genericMatch[1].replace(',', '.'));
  return Number.isFinite(value) ? Math.round(value * 10) / 10 : null;
}

export function pingOnce(ip: string, timeoutMs = 600): Promise<PingResult> {
  const clampedTimeout = Math.max(150, Math.min(5000, Math.round(timeoutMs)));
  const args = IS_WIN
    ? ['-n', '1', '-w', String(clampedTimeout), ip]
    : IS_MAC
      ? ['-c', '1', '-W', String(clampedTimeout), ip]
      : ['-c', '1', '-W', String(Math.max(1, Math.ceil(clampedTimeout / 1000))), ip];

  return new Promise((resolve) => {
    execFile(
      'ping',
      args,
      { timeout: clampedTimeout + 2000, windowsHide: true },
      (err, stdout) => {
        const text = String(stdout || '');
        const alive = !err && /ttl=/i.test(text);
        resolve({
          alive,
          latencyMs: alive ? parsePingLatency(text) : null,
        });
      },
    );
  });
}

export async function pingSweep(
  address: string,
  netmask: string,
  onProgress?: (fraction: number, aliveSoFar: number) => void,
  options?: { timeoutMs?: number; signal?: AbortSignal; concurrency?: number },
): Promise<SweepResult> {
  const plan = enumerateSweepHosts(address, netmask);
  const alive: Array<{ ip: string; latencyMs: number | null }> = [];
  if (plan.targets.length === 0) {
    onProgress?.(1, 0);
    return {
      alive,
      scannedRange: plan.scannedRange,
      partial: plan.partial,
      aborted: Boolean(options?.signal?.aborted),
    };
  }

  const concurrency = options?.concurrency ?? (IS_WIN ? 24 : 64);
  const timeoutMs = options?.timeoutMs ?? 600;
  const signal = options?.signal;
  let index = 0;
  let completed = 0;

  const worker = async (): Promise<void> => {
    while (index < plan.targets.length) {
      if (signal?.aborted) return;
      const ip = plan.targets[index++];
      const res = await pingOnce(ip, timeoutMs);
      if (signal?.aborted) return;
      if (res.alive) {
        alive.push({ ip, latencyMs: res.latencyMs });
      }
      completed++;
      if (completed % 8 === 0 || completed === plan.targets.length) {
        onProgress?.(completed / plan.targets.length, alive.length);
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, plan.targets.length) }, worker));

  return {
    alive,
    scannedRange: plan.scannedRange,
    partial: plan.partial,
    aborted: Boolean(signal?.aborted),
  };
}

export function parseArpOutput(stdout: string): ArpEntry[] {
  const entries: ArpEntry[] = [];
  const seenPairs = new Set<string>();
  let currentIfaceIp: string | undefined;

  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    // Windows section header (any OS locale, e.g. "Interface: 192.168.1.50 --- 0xc" or "Schnittstelle: ...")
    const ifaceMatch = line.match(/^[^:]+:\s*(\d{1,3}(?:\.\d{1,3}){3})\s+---/i);
    if (ifaceMatch && isValidIpv4(ifaceMatch[1])) {
      currentIfaceIp = ifaceMatch[1];
      continue;
    }

    // Unix format: "? (192.168.1.1) at aa:bb:cc:dd:ee:ff [ether] on en0"
    const unixMatch = line.match(
      /\((\d{1,3}(?:\.\d{1,3}){3})\)\s+at\s+([0-9a-f]{1,2}(?::[0-9a-f]{1,2}){5})(?:.*?\bon\s+(\S+))?/i,
    );
    if (unixMatch) {
      const mac = normalizeMac(unixMatch[2]);
      if (mac) {
        const key = `${unixMatch[3] || ''}|${unixMatch[1]}|${mac}`;
        if (!seenPairs.has(key)) {
          seenPairs.add(key);
          entries.push({
            ip: unixMatch[1],
            mac,
            interfaceName: unixMatch[3] || undefined,
          });
        }
      }
      continue;
    }

    // Windows row: "192.168.1.1           aa-bb-cc-dd-ee-ff     dynamic"
    const winMatch = line.match(
      /^(\d{1,3}(?:\.\d{1,3}){3})\s+([0-9a-f]{2}(?:-[0-9a-f]{2}){5})\s+/i,
    );
    if (winMatch) {
      const mac = normalizeMac(winMatch[2]);
      if (mac) {
        const key = `${currentIfaceIp || ''}|${winMatch[1]}|${mac}`;
        if (!seenPairs.has(key)) {
          seenPairs.add(key);
          entries.push({ ip: winMatch[1], mac, interfaceIp: currentIfaceIp });
        }
      }
    }
  }

  return entries;
}

export async function readArp(): Promise<ArpEntry[]> {
  let out = await execCommand('arp', IS_WIN ? ['-a'] : ['-an'], 12000);
  if (!out && !IS_WIN) {
    out = await execCommand('/usr/sbin/arp', ['-an'], 12000);
  }
  return parseArpOutput(out);
}
