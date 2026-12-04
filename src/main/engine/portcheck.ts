import dgram from 'dgram';
import type { PortCheckResult } from '../../shared/types';

export interface ShowPortDefinition {
  port: number;
  protocol: string;
  label: string;
}

export const DEFAULT_SHOW_PORTS: ShowPortDefinition[] = [
  { port: 6454, protocol: 'Art-Net', label: 'Lighting DMX / Discovery' },
  { port: 5568, protocol: 'sACN (E1.31)', label: 'Streaming ACN Lighting' },
  { port: 319, protocol: 'PTP Event', label: 'Dante / AES67 Clock Sync' },
  { port: 320, protocol: 'PTP General', label: 'Dante / AES67 Clock Follow-Up' },
  { port: 5353, protocol: 'mDNS', label: 'Dante / NDI / QLab Discovery' },
  { port: 4809, protocol: 'CITP', label: 'Console & Media Server Discovery' },
  { port: 6038, protocol: 'KiNET', label: 'Color Kinetics LED' },
  { port: 56565, protocol: 'PosiStageNet', label: 'Stage Tracking Data' },
  { port: 7000, protocol: 'OSC (7000)', label: 'Show Control / Resolume' },
  { port: 8000, protocol: 'OSC (8000)', label: 'Show Control / Console' },
  { port: 9000, protocol: 'OSC (9000)', label: 'Show Control / General' },
];

function probeSingleUdpPort(def: ShowPortDefinition): Promise<PortCheckResult> {
  return new Promise((resolve) => {
    const socket = dgram.createSocket({ type: 'udp4', reuseAddr: false });
    let settled = false;

    const finish = (result: PortCheckResult) => {
      if (settled) return;
      settled = true;
      try {
        socket.close();
      } catch {
        // ignore close errors
      }
      resolve(result);
    };

    const timer = setTimeout(() => {
      finish({
        port: def.port,
        protocol: def.protocol,
        label: def.label,
        status: 'error',
        detail: 'Timed out while binding UDP port',
      });
    }, 1500);

    socket.once('error', (err: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      if (err.code === 'EADDRINUSE') {
        finish({
          port: def.port,
          protocol: def.protocol,
          label: def.label,
          status: 'busy',
          detail: 'Another application on this computer is exclusively using this port',
        });
      } else if (err.code === 'EACCES' || err.code === 'EPERM') {
        finish({
          port: def.port,
          protocol: def.protocol,
          label: def.label,
          status: 'denied',
          detail: 'OS permissions or firewall denied binding to this port',
        });
      } else {
        finish({
          port: def.port,
          protocol: def.protocol,
          label: def.label,
          status: 'error',
          detail: err.message,
        });
      }
    });

    socket.bind(def.port, '0.0.0.0', () => {
      clearTimeout(timer);
      finish({
        port: def.port,
        protocol: def.protocol,
        label: def.label,
        status: 'free',
      });
    });
  });
}

export async function checkShowPorts(extraPorts: number[] = []): Promise<PortCheckResult[]> {
  const seen = new Set<number>();
  const defs: ShowPortDefinition[] = [];

  for (const item of DEFAULT_SHOW_PORTS) {
    seen.add(item.port);
    defs.push(item);
  }

  for (const rawPort of extraPorts) {
    const port = Number(rawPort);
    if (Number.isInteger(port) && port > 0 && port < 65536 && !seen.has(port)) {
      seen.add(port);
      defs.push({
        port,
        protocol: `Custom UDP ${port}`,
        label: 'User-configured show port',
      });
    }
  }

  return Promise.all(defs.map((d) => probeSingleUdpPort(d)));
}

export function checkBroadcastAccess(localIp: string): Promise<string | null> {
  return new Promise((resolve) => {
    const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    let settled = false;

    const finish = (errorMessage: string | null) => {
      if (settled) return;
      settled = true;
      try {
        socket.close();
      } catch {
        // ignore
      }
      resolve(errorMessage);
    };

    const timer = setTimeout(() => finish(null), 1500);

    socket.once('error', (err: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      if (
        err.code === 'EACCES' ||
        err.code === 'EPERM' ||
        err.code === 'EHOSTUNREACH' ||
        err.code === 'ENETUNREACH'
      ) {
        finish(`${err.code}: ${err.message}`);
        return;
      }
      finish(null);
    });

    socket.bind(0, localIp, () => {
      clearTimeout(timer);
      try {
        socket.setBroadcast(true);
        finish(null);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        finish(msg);
      }
    });
  });
}
