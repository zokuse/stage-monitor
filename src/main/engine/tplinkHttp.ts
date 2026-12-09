import http from 'http';
import type { SwitchPortState, SwitchState } from '../../shared/types';
import { isValidIpv4 } from './netinfo';

const REQUEST_TIMEOUT_MS = 3500;
const MAX_HTTP_BODY_BYTES = 1024 * 1024;
const sessionCookies = new Map<string, string>();
const lastCredKeys = new Map<string, string>();

/** Clear cached TP-Link HTTP session cookies and credential keys for one IP or all IPs. */
export function clearTpLinkSessionCache(ip?: string): void {
  if (ip) {
    sessionCookies.delete(ip);
    lastCredKeys.delete(ip);
  } else {
    sessionCookies.clear();
    lastCredKeys.clear();
  }
}

const NUMERIC_LINK_SPEED: Record<number, { up: boolean; speed: number | null }> = {
  0: { up: false, speed: null }, // Link Down
  1: { up: true, speed: null },  // Connected (unspecified / Auto)
  2: { up: true, speed: 10 },    // 10Half
  3: { up: true, speed: 10 },    // 10Full
  4: { up: true, speed: 100 },   // 100Half
  5: { up: true, speed: 100 },   // 100Full
  6: { up: true, speed: 1000 },  // 1000Full
  7: { up: true, speed: 2500 },  // 2.5G
  8: { up: true, speed: 10000 }, // 10G
};

function parseJsNumberArray(body: string, name: string): number[] | null {
  const rx = new RegExp(`(?:\\bvar\\s+)?\\b${name}\\s*(?:=|:)\\s*(?:new\\s+Array\\s*\\(([\\s\\S]*?)\\)|\\[([\\s\\S]*?)\\])`, 'i');
  const m = rx.exec(body);
  if (!m) return null;
  const inner = (m[1] ?? m[2] ?? '').trim();
  if (!inner) return [];
  const tokens = inner.split(',');
  if (tokens.length > 0 && tokens[tokens.length - 1].trim() === '') {
    tokens.pop();
  }
  return tokens.map((tok) => {
    const clean = tok.replace(/['"\s]/g, '');
    if (!clean) return 0;
    const n = Number(clean);
    return Number.isFinite(n) ? n : 0;
  });
}

function parseJsMixedArray(body: string, name: string): Array<string | number> | null {
  const rx = new RegExp(`(?:\\bvar\\s+)?\\b${name}\\s*(?:=|:)\\s*(?:new\\s+Array\\s*\\(([\\s\\S]*?)\\)|\\[([\\s\\S]*?)\\])`, 'i');
  const m = rx.exec(body);
  if (!m) return null;
  const inner = (m[1] ?? m[2] ?? '').trim();
  if (!inner) return [];
  const rawTokens = inner.split(',');
  if (rawTokens.length > 0 && rawTokens[rawTokens.length - 1].trim() === '') {
    rawTokens.pop();
  }
  return rawTokens.map((raw) => {
    const t = raw.trim();
    const quoted = /^['"](.*)['"]$/.exec(t);
    if (quoted) return quoted[1];
    const n = Number(t);
    return Number.isFinite(n) ? n : t;
  });
}

function parseLinkToken(token: string | number | undefined): { up: boolean; speed: number | null } {
  if (typeof token === 'number') {
    return NUMERIC_LINK_SPEED[token] ?? { up: token > 0, speed: null };
  }
  const s = String(token ?? '').trim();
  if (!s || /^(-+|down|link\s*down|disconnected|disabled|off|0)$/i.test(s)) {
    return { up: false, speed: null };
  }
  if (/^\d+$/.test(s)) {
    const code = Number(s);
    return NUMERIC_LINK_SPEED[code] ?? { up: code > 0, speed: null };
  }
  if (/10g|10000/i.test(s)) return { up: true, speed: 10000 };
  if (/2\.?5g|2500/i.test(s)) return { up: true, speed: 2500 };
  if (/1000|1g/i.test(s)) return { up: true, speed: 1000 };
  if (/100/i.test(s)) return { up: true, speed: 100 };
  if (/10/i.test(s)) return { up: true, speed: 10 };
  return { up: true, speed: null };
}

export function isTpLinkLoginWall(html: string): boolean {
  if (!html) return true;
  if (
    /logon\.cgi|logon\.htm|logonrpm|var\s+logonInfo|(?:top|parent)\.location|id=["']?pwd["']?|name=["']?password["']?/i.test(
      html,
    ) &&
    !/link_status|pkts\s*(?:=|:)/i.test(html)
  ) {
    return true;
  }
  return false;
}

export function parseTpLinkPortStatsHtml(html: string): { ports: SwitchPortState[] } | null {
  if (!html || isTpLinkLoginWall(html)) return null;

  const hasLinkStatus = /\blink_status\b/i.test(html);
  const pktsArr = parseJsNumberArray(html, 'pkts');
  let linkArr = parseJsMixedArray(html, 'link_status');
  if (!linkArr && !hasLinkStatus && pktsArr && pktsArr.length >= 4) {
    const candidate = parseJsMixedArray(html, 'link_info');
    // Guard against TP-Link's 7-entry speed legend array (e.g. ["Link Down","Auto","10Half",...,"1000Full"])
    const looksLikeLegend =
      candidate !== null &&
      candidate.some((tok) => typeof tok === 'string' && /half|full|auto/i.test(tok) && /link\s*down/i.test(String(candidate[0] ?? '')));
    if (candidate && !looksLikeLegend) {
      linkArr = candidate;
    }
  }
  if (!linkArr) return null;
  const maxMatch = /(?:\bvar\s+)?\bmax_port_num\s*(?:=|:)\s*(\d+)/i.exec(html);

  let portCount = maxMatch ? Number(maxMatch[1]) : 0;
  if (!portCount && linkArr && linkArr.length > 0) {
    portCount = linkArr.length;
  }
  if (!portCount && pktsArr && pktsArr.length >= 4) {
    portCount = Math.floor(pktsArr.length / 4);
  }
  if (portCount <= 0 || portCount > 52) return null;

  const ports: SwitchPortState[] = [];
  for (let i = 0; i < portCount; i++) {
    const link = parseLinkToken(linkArr?.[i]);
    // TP-Link PortStatisticsRpm.htm packs 4 counters per port: txGood, txBad, rxGood, rxBad
    const base = i * 4;
    const txBad = pktsArr && base + 1 < pktsArr.length ? pktsArr[base + 1] : 0;
    const rxBad = pktsArr && base + 3 < pktsArr.length ? pktsArr[base + 3] : 0;
    ports.push({
      n: i + 1,
      name: `Port ${i + 1}`,
      up: link.up,
      speed: link.up ? link.speed : null,
      prevSpeed: null,
      inErrors: Math.max(0, txBad + rxBad),
      errorsRising: false,
      poe: false,
      macs: [],
      downSince: null,
    });
  }

  return { ports };
}

function requestHttp(
  ip: string,
  method: 'GET' | 'POST',
  path: string,
  options?: { cookie?: string; body?: string; contentType?: string },
): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finishResolve = (val: { status: number; headers: http.IncomingHttpHeaders; body: string }) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };
    const finishReject = (err: unknown) => {
      if (settled) return;
      settled = true;
      reject(err instanceof Error ? err : new Error(String(err)));
    };

    const req = http.request(
      {
        host: ip,
        port: 80,
        method,
        path,
        agent: false,
        timeout: REQUEST_TIMEOUT_MS,
        headers: {
          Connection: 'close',
          Referer: `http://${ip}/`,
          Origin: `http://${ip}`,
          ...(options?.cookie ? { Cookie: options.cookie } : {}),
          ...(options?.contentType ? { 'Content-Type': options.contentType } : {}),
          ...(options?.body ? { 'Content-Length': Buffer.byteLength(options.body) } : {}),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        let totalBytes = 0;
        let overflowed = false;
        res.on('data', (chunk: Buffer) => {
          totalBytes += chunk.length;
          if (totalBytes <= MAX_HTTP_BODY_BYTES) {
            chunks.push(chunk);
          } else {
            overflowed = true;
            req.destroy();
            res.destroy();
            finishReject(new Error('TP-Link HTTP response exceeded 1 MB limit.'));
          }
        });
        res.on('end', () => {
          if (overflowed) return;
          finishResolve({
            status: res.statusCode || 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
        res.on('close', () => {
          if (!settled) {
            finishReject(new Error('TP-Link HTTP response closed prematurely.'));
          }
        });
        res.on('error', (err) => finishReject(err));
      },
    );
    req.on('timeout', () => {
      req.destroy(new Error('TP-Link HTTP request timed out'));
    });
    req.on('error', (err) => finishReject(err));
    if (options?.body) req.write(options.body);
    req.end();
  });
}

function mergeCookies(existing: string | undefined, setCookie: string[] | string | undefined): string | undefined {
  if (!setCookie) return existing;
  const arr = Array.isArray(setCookie) ? setCookie : [setCookie];
  const pairs = new Map<string, string>();
  if (existing) {
    for (const part of existing.split(';')) {
      const idx = part.indexOf('=');
      if (idx > 0) pairs.set(part.slice(0, idx).trim(), part.slice(idx + 1).trim());
    }
  }
  for (const item of arr) {
    const first = item.split(';')[0];
    const idx = first.indexOf('=');
    if (idx > 0) pairs.set(first.slice(0, idx).trim(), first.slice(idx + 1).trim());
  }
  return Array.from(pairs.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

async function loginTpLink(ip: string, username: string, password: string): Promise<string | undefined> {
  sessionCookies.delete(ip);
  const form = new URLSearchParams({
    username: username || 'admin',
    password: password || '',
    cpassword: '',
    logon: 'Login',
  }).toString();

  const res = await requestHttp(ip, 'POST', '/logon.cgi', {
    body: form,
    contentType: 'application/x-www-form-urlencoded',
  });
  const nextCookie = mergeCookies(undefined, res.headers['set-cookie']);
  if (nextCookie) {
    sessionCookies.set(ip, nextCookie);
  }
  return nextCookie;
}

function isLoginRedirect(res: { status: number; headers: http.IncomingHttpHeaders }): boolean {
  if (res.status < 300 || res.status >= 400) return false;
  const loc = String(res.headers.location || '');
  return /logon|login|index|auth/i.test(loc) || loc === '/';
}

export async function readTpLinkSwitch(
  ip: string,
  username = 'admin',
  password = '',
): Promise<SwitchState> {
  if (!isValidIpv4(ip)) {
    return {
      ip,
      ok: false,
      mode: 'tplink-http',
      ports: [],
      error: 'Invalid switch IPv4 address.',
    };
  }
  const credKey = `${username}\0${password}`;
  if (lastCredKeys.get(ip) !== credKey) {
    lastCredKeys.set(ip, credKey);
    sessionCookies.delete(ip);
  }
  try {
    let cookie = sessionCookies.get(ip);
    let res = await requestHttp(ip, 'GET', '/PortStatisticsRpm.htm', { cookie });
    cookie = mergeCookies(cookie, res.headers['set-cookie']);
    if (cookie) sessionCookies.set(ip, cookie);

    let parsed = isLoginRedirect(res) ? null : parseTpLinkPortStatsHtml(res.body);
    const needsLogin = res.status === 401 || res.status === 403 || isLoginRedirect(res) || isTpLinkLoginWall(res.body);
    if (!parsed && needsLogin) {
      cookie = await loginTpLink(ip, username, password);
      res = await requestHttp(ip, 'GET', '/PortStatisticsRpm.htm', { cookie });
      cookie = mergeCookies(cookie, res.headers['set-cookie']);
      if (cookie) sessionCookies.set(ip, cookie);
      parsed = isLoginRedirect(res) ? null : parseTpLinkPortStatsHtml(res.body);
    }

    if (!parsed) {
      sessionCookies.delete(ip);
      const authBlocked =
        res.status === 401 ||
        res.status === 403 ||
        isLoginRedirect(res) ||
        isTpLinkLoginWall(res.body);
      return {
        ip,
        ok: false,
        mode: 'tplink-http',
        ports: [],
        error: authBlocked
          ? 'TP-Link Web UI authentication failed or another browser session is logged in.'
          : 'Could not parse PortStatisticsRpm.htm from TP-Link switch.',
      };
    }

    return {
      ip,
      ok: true,
      mode: 'tplink-http',
      name: `TP-Link (${ip})`,
      descr: 'TP-Link Easy Smart HTTP Monitor',
      ports: parsed.ports,
      at: Date.now(),
    };
  } catch (err) {
    return {
      ip,
      ok: false,
      mode: 'tplink-http',
      ports: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
