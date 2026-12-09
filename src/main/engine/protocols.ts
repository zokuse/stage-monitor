import type { ArtNetPortInfo } from '../../shared/types';

const ARTNET_HEADER = Buffer.from('Art-Net\0', 'ascii');
const SACN_ACN_ID = Buffer.from('ASC-E1.17\0\0\0', 'ascii');

export const ARTNET_OP_NAMES: Record<number, string> = {
  0x2000: 'ArtPoll',
  0x2100: 'ArtPollReply',
  0x2300: 'ArtDiagData',
  0x2400: 'ArtCommand',
  0x5000: 'ArtDmx',
  0x5100: 'ArtNzs',
  0x5200: 'ArtSync',
  0x6000: 'ArtAddress',
  0x7000: 'ArtInput',
  0x8000: 'ArtTodRequest',
  0x8100: 'ArtTodData',
  0x8200: 'ArtTodControl',
  0x8300: 'ArtRdm',
  0x8400: 'ArtRdmSub',
  0x9700: 'ArtTimeCode',
  0x9800: 'ArtTimeSync',
  0x9900: 'ArtTrigger',
  0x9a00: 'ArtDirectory',
  0xf200: 'ArtFirmwareMaster',
  0xf800: 'ArtIpProg',
  0xf900: 'ArtIpProgReply',
};

export const ARTNET_STYLE_MAP: Record<number, string> = {
  0: 'node',
  1: 'console',
  2: 'media',
  3: 'route',
  4: 'backup',
  5: 'config',
  6: 'visual',
};

export function readCString(buf: Buffer, start: number, maxLen: number): string {
  const endLimit = Math.min(buf.length, start + maxLen);
  if (start >= endLimit) return '';
  const slice = buf.subarray(start, endLimit);
  const zeroIndex = slice.indexOf(0);
  const effective = zeroIndex === -1 ? slice : slice.subarray(0, zeroIndex);
  return effective.toString('latin1').trim();
}

// ---------- Art-Net ----------

export function buildArtPoll(): Buffer {
  const packet = Buffer.alloc(14);
  ARTNET_HEADER.copy(packet, 0);
  packet.writeUInt16LE(0x2000, 8);
  packet[10] = 0;
  packet[11] = 14; // ProtVer = 14
  packet[12] = 0x02; // TalkToMe: send ArtPollReply on change
  packet[13] = 0x10; // Priority low
  return packet;
}

export function buildArtIpProgQuery(): Buffer {
  // Command = 0: strictly read-only query asking node to report current IP/mask/DHCP/gateway.
  const packet = Buffer.alloc(34);
  ARTNET_HEADER.copy(packet, 0);
  packet.writeUInt16LE(0xf800, 8);
  packet[10] = 0;
  packet[11] = 14;
  packet[14] = 0;
  return packet;
}

export function artNetOpCode(buf: Buffer): number | null {
  if (buf.length < 10 || !buf.subarray(0, 8).equals(ARTNET_HEADER)) {
    return null;
  }
  return buf.readUInt16LE(8);
}

export type ParsedArtNet =
  | { type: 'poll' }
  | { type: 'dmx'; sequence: number; universe: number; length: number }
  | {
      type: 'pollreply';
      ip: string;
      oem: number;
      esta: number;
      shortName: string;
      longName: string;
      nodeReport: string;
      style: number;
      mac: string | null;
      bindIndex: number;
      ports: ArtNetPortInfo[];
    }
  | {
      type: 'ipprogreply';
      ip: string;
      mask: string;
      dhcp: boolean | null;
      gateway: string | null;
    }
  | {
      type: 'timecode';
      frames: number;
      seconds: number;
      minutes: number;
      hours: number;
      tcType: number;
    }
  | { type: 'nzs'; startCode: number; universe: number }
  | { type: 'address'; shortName: string }
  | { type: 'ipprog'; command: number }
  | { type: 'diag'; text: string }
  | { type: 'other'; op: number };

export function parseArtNet(buf: Buffer): ParsedArtNet | null {
  const op = artNetOpCode(buf);
  if (op === null || buf.length < 12) return null;

  if (op === 0x5000 && buf.length >= 18) {
    return {
      type: 'dmx',
      sequence: buf[12],
      universe: buf[14] | ((buf[15] & 0x7f) << 8),
      length: buf.readUInt16BE(16),
    };
  }

  if (op === 0x2100 && buf.length >= 207) {
    const netSwitch = buf[18] & 0x7f;
    const subSwitch = buf[19] & 0x0f;
    let numPorts = Math.min(4, buf[173]);
    if (numPorts === 0) {
      for (let i = 0; i < 4; i++) {
        if (buf[174 + i] !== 0 || buf[182 + i] !== 0) {
          numPorts = i + 1;
        }
      }
    }
    const bindIndex = buf.length > 211 ? buf[211] : 0;
    const ports: ArtNetPortInfo[] = [];
    for (let i = 0; i < numPorts; i++) {
      const portType = buf[174 + i];
      const goodIn = buf[178 + i];
      const goodOut = buf[182 + i];
      const hasOutBit = (portType & 0x80) !== 0;
      const hasInBit = (portType & 0x40) !== 0;
      const outputActive = (goodOut & 0x80) !== 0;
      const inputActive = (goodIn & 0x80) !== 0;
      const inputDisabled = (goodIn & 0x08) !== 0;
      // Only treat bidirectional (0xC0) ports as input-only statelessly when input is actively
      // receiving signal (inputActive) while output is idle; nodes leaving GoodInput=0x00 in
      // output mode continue to report outputDropped when DMX stops. Mode switches (0x80->0xC0 or
      // inputDisabled 1->0) are handled statefully in NetworkMonitor.
      const bidirOperatingAsInput =
        hasOutBit && hasInBit && !outputActive && inputActive;
      const canOutput =
        !(inputActive && !outputActive) &&
        ((hasOutBit && !bidirOperatingAsInput) || (!hasInBit && goodOut !== 0));
      const canInput = hasInBit || inputActive;
      ports.push({
        port: i,
        bindIndex,
        canOutput,
        canInput,
        portType: portType & 0x3f,
        outUniverse: (netSwitch << 8) | (subSwitch << 4) | (buf[190 + i] & 0x0f),
        inUniverse: (netSwitch << 8) | (subSwitch << 4) | (buf[186 + i] & 0x0f),
        outputActive,
        merging: (goodOut & 0x08) !== 0,
        outputSacn: (goodOut & 0x01) !== 0,
        inputActive,
        inputDisabled,
      });
    }

    const macStr = Array.from(buf.subarray(201, 207))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join(':');

    return {
      type: 'pollreply',
      ip: `${buf[10]}.${buf[11]}.${buf[12]}.${buf[13]}`,
      oem: buf.readUInt16BE(20),
      esta: buf.readUInt16LE(24),
      shortName: readCString(buf, 26, 18),
      longName: readCString(buf, 44, 64),
      nodeReport: readCString(buf, 108, 64),
      style: buf[200],
      mac: macStr === '00:00:00:00:00:00' ? null : macStr,
      bindIndex,
      ports,
    };
  }

  if (op === 0xf900 && buf.length >= 26) {
    return {
      type: 'ipprogreply',
      ip: `${buf[16]}.${buf[17]}.${buf[18]}.${buf[19]}`,
      mask: `${buf[20]}.${buf[21]}.${buf[22]}.${buf[23]}`,
      dhcp: buf.length > 26 ? (buf[26] & 0x40) !== 0 : null,
      gateway: buf.length >= 32 ? `${buf[28]}.${buf[29]}.${buf[30]}.${buf[31]}` : null,
    };
  }

  if (op === 0x2000) return { type: 'poll' };

  if (op === 0x9700 && buf.length >= 19) {
    return {
      type: 'timecode',
      frames: buf[14],
      seconds: buf[15],
      minutes: buf[16],
      hours: buf[17],
      tcType: buf[18] & 0x03,
    };
  }

  if (op === 0x5100 && buf.length >= 18) {
    return {
      type: 'nzs',
      startCode: buf[13],
      universe: buf[14] | ((buf[15] & 0x7f) << 8),
    };
  }

  if (op === 0x6000) {
    return { type: 'address', shortName: readCString(buf, 14, 18) };
  }

  if (op === 0xf800 && buf.length >= 15) {
    return { type: 'ipprog', command: buf[14] };
  }

  if (op === 0x2300 && buf.length >= 18) {
    return { type: 'diag', text: readCString(buf, 18, 512) };
  }

  return { type: 'other', op };
}

/** Extract up to 512 DMX512 channel values from an ArtDMX packet into a 512-byte buffer. */
export function extractArtNetDmxChannels(buf: Buffer): Uint8Array | null {
  if (artNetOpCode(buf) !== 0x5000 || buf.length < 18) return null;
  const declaredLen = buf.readUInt16BE(16);
  const available = buf.length - 18;
  const count = Math.min(512, declaredLen > 0 ? declaredLen : available, available);
  const out = new Uint8Array(512);
  if (count > 0) {
    buf.copy(out, 0, 18, 18 + count);
  }
  return out;
}

// ---------- sACN (E1.31) ----------

export function sacnMulticastGroup(universe: number): string {
  return `239.255.${(universe >> 8) & 0xff}.${universe & 0xff}`;
}

export type ParsedSacn =
  | {
      type: 'data';
      cid: string;
      sourceName: string;
      priority: number;
      sequence: number;
      options: number;
      universe: number;
      startCode: number;
    }
  | {
      type: 'discovery';
      cid: string;
      sourceName: string;
      universes: number[];
    }
  | { type: 'other'; cid: string };

export function parseSacn(buf: Buffer): ParsedSacn | null {
  if (buf.length < 44 || !buf.subarray(4, 16).equals(SACN_ACN_ID)) {
    return null;
  }
  const rootVector = buf.readUInt32BE(18);
  const cid = buf.subarray(22, 38).toString('hex');

  if (rootVector === 0x00000004 && buf.length >= 126) {
    return {
      type: 'data',
      cid,
      sourceName: readCString(buf, 44, 64),
      priority: buf[108],
      sequence: buf[111],
      options: buf[112],
      universe: buf.readUInt16BE(113),
      startCode: buf[125],
    };
  }

  if (rootVector === 0x00000008 && buf.length >= 120 && buf.readUInt32BE(40) === 0x00000002) {
    const universes: number[] = [];
    for (let offset = 120; offset + 1 < buf.length; offset += 2) {
      universes.push(buf.readUInt16BE(offset));
    }
    return {
      type: 'discovery',
      cid,
      sourceName: readCString(buf, 44, 64),
      universes,
    };
  }

  return { type: 'other', cid };
}

/** Extract up to 512 DMX512 channel values (start code 0) from an sACN E1.31 data packet. */
export function extractSacnDmxChannels(buf: Buffer): Uint8Array | null {
  if (
    buf.length < 126 ||
    !buf.subarray(4, 16).equals(SACN_ACN_ID) ||
    buf.readUInt32BE(18) !== 0x00000004 ||
    buf[125] !== 0
  ) {
    return null;
  }
  const propCount = buf.readUInt16BE(123);
  const available = buf.length - 126;
  const dmxCount = propCount > 0 ? propCount - 1 : available;
  const count = Math.min(512, dmxCount, available);
  const out = new Uint8Array(512);
  if (count > 0) {
    buf.copy(out, 0, 126, 126 + count);
  }
  return out;
}

// ---------- OSC ----------

export interface ParsedOsc {
  type: 'message' | 'bundle';
  address: string;
}

export function parseOsc(buf: Buffer): ParsedOsc | null {
  if (buf.length === 0) return null;

  if (buf.subarray(0, 8).toString('latin1') === '#bundle\0') {
    if (buf.length < 24) {
      return { type: 'bundle', address: '(bundle)' };
    }
    const inner = parseOsc(buf.subarray(20));
    return {
      type: 'bundle',
      address: inner ? inner.address : '(bundle)',
    };
  }

  if (buf[0] !== 0x2f) return null; // '/'
  const zeroIdx = buf.indexOf(0, 0);
  if (zeroIdx === -1) return null;
  const addr = buf.subarray(0, zeroIdx).toString('utf8');
  if (/[^\x20-\x7e]/.test(addr)) return null;
  return { type: 'message', address: addr };
}

// ---------- PTP (PTPv1 Dante & PTPv2 AES67) ----------

export type ParsedPtp =
  | { version: 1; isSync: boolean; domain: string }
  | {
      version: 2;
      isSync: boolean;
      isAnnounce: boolean;
      domain: string;
      grandmaster: string | null;
    };

export function parsePtp(buf: Buffer): ParsedPtp | null {
  if (buf.length < 34) return null;

  // PTPv1 (IEEE 1588-2002)
  if (buf[0] === 0 && buf[1] === 1) {
    return {
      version: 1,
      isSync: buf[32] === 0,
      domain: readCString(buf, 4, 16) || '_DFLT',
    };
  }

  // PTPv2 (IEEE 1588-2008)
  if ((buf[1] & 0x0f) === 2) {
    const msgType = buf[0] & 0x0f;
    return {
      version: 2,
      isSync: msgType === 0x0,
      isAnnounce: msgType === 0xb,
      domain: String(buf[4]),
      grandmaster:
        msgType === 0xb && buf.length >= 61 ? buf.subarray(53, 61).toString('hex') : null,
    };
  }

  return null;
}

// ---------- PosiStageNet (PSN) ----------

export interface ParsedPsn {
  type: 'info' | 'data';
  systemName: string | null;
  trackers: number;
}

export function parsePsn(buf: Buffer): ParsedPsn | null {
  if (buf.length < 4) return null;
  const packetId = buf.readUInt16LE(0);
  if (packetId !== 0x6756 && packetId !== 0x6755) return null;

  const out: ParsedPsn = {
    type: packetId === 0x6756 ? 'info' : 'data',
    systemName: null,
    trackers: 0,
  };

  const endLimit = Math.min(buf.length, 4 + (buf.readUInt16LE(2) & 0x7fff));
  let offset = 4;
  while (offset + 4 <= endLimit) {
    const chunkId = buf.readUInt16LE(offset);
    const raw = buf.readUInt16LE(offset + 2);
    const len = raw & 0x7fff;
    const hasSubchunks = (raw & 0x8000) !== 0;
    const body = offset + 4;
    const next = body + len;
    if (next > endLimit) break;

    if (out.type === 'info' && chunkId === 0x0001) {
      out.systemName = buf.subarray(body, next).toString('utf8');
    } else if (
      hasSubchunks &&
      ((out.type === 'info' && chunkId === 0x0002) || (out.type === 'data' && chunkId === 0x0001))
    ) {
      let trackerOffset = body;
      while (trackerOffset + 4 <= next) {
        const subLen = buf.readUInt16LE(trackerOffset + 2) & 0x7fff;
        if (trackerOffset + 4 + subLen > next) break;
        out.trackers++;
        trackerOffset += 4 + subLen;
      }
    }
    offset = next;
  }

  return out;
}

// ---------- CITP ----------

export type ParsedCitp =
  | { type: 'ploc'; kind: string; name: string; state: string }
  | { type: 'other'; content: string };

export function parseCitp(buf: Buffer): ParsedCitp | null {
  if (buf.length < 24 || buf.toString('latin1', 0, 4) !== 'CITP') return null;
  const contentType = buf.toString('latin1', 16, 20);
  if (contentType !== 'PINF') return { type: 'other', content: contentType };

  const msgType = buf.toString('latin1', 20, 24);
  if (msgType === 'PLoc' && buf.length > 26) {
    const strings: string[] = [];
    let offset = 26;
    while (strings.length < 3 && offset < buf.length) {
      const zeroIdx = buf.indexOf(0, offset);
      if (zeroIdx === -1) break;
      strings.push(buf.toString('latin1', offset, zeroIdx));
      offset = zeroIdx + 1;
    }
    return {
      type: 'ploc',
      kind: strings[0] || '',
      name: strings[1] || '',
      state: strings[2] || '',
    };
  }

  if (msgType === 'PNam' && buf.length > 24) {
    return {
      type: 'ploc',
      kind: '',
      name: readCString(buf, 24, 128),
      state: '',
    };
  }

  return { type: 'other', content: msgType };
}

// ---------- KiNET (Color Kinetics) ----------

const KINET_TYPE_NAMES: Record<number, string> = {
  0x0001: 'Discover',
  0x0002: 'Discover reply',
  0x000a: 'Set IP',
  0x0101: 'DMX out',
  0x0108: 'Port out',
};

export interface ParsedKinet {
  type: string;
}

export function parseKinet(buf: Buffer): ParsedKinet | null {
  if (buf.length < 8 || buf.readUInt32LE(0) !== 0x4adc0104) return null;
  const msgType = buf.readUInt16LE(6);
  return {
    type: KINET_TYPE_NAMES[msgType] || `type 0x${msgType.toString(16)}`,
  };
}

// ---------- SAP / SDP (AES67 / Ravenna) ----------

export interface ParsedSap {
  deletion: boolean;
  origin: string;
  name: string;
  group: string | null;
  port: number | null;
  format: string | null;
}

export function parseSap(buf: Buffer): ParsedSap | null {
  if (
    buf.length < 8 ||
    (buf[0] >> 5) !== 1 ||
    (buf[0] & 0x10) !== 0 ||
    (buf[0] & 0x03) !== 0
  ) {
    return null;
  }
  const deletion = (buf[0] & 0x04) !== 0;
  const authLen = buf[1] * 4;
  const origin = `${buf[4]}.${buf[5]}.${buf[6]}.${buf[7]}`;
  const offset = 8 + authLen;
  if (offset >= buf.length) return null;

  let text = buf.toString('utf8', offset);
  if (!text.startsWith('v=')) {
    const nulIdx = buf.indexOf(0, offset);
    if (nulIdx === -1) return null;
    text = buf.toString('utf8', nulIdx + 1);
    if (!text.startsWith('v=')) return null;
  }

  const getLine = (key: string): string | null => {
    const m = new RegExp(`^${key}=(.*)$`, 'm').exec(text);
    return m ? m[1].trim() : null;
  };

  const connLine = getLine('c');
  const mediaLine = getLine('m');
  const group = connLine ? (connLine.split(' ')[2] || '').split('/')[0] || null : null;
  const rtpmap = /a=rtpmap:\d+\s+([^/\s]+)\/(\d+)(?:\/(\d+))?/.exec(text);

  return {
    deletion,
    origin,
    name: getLine('s') || '(unnamed stream)',
    group,
    port: mediaLine ? Number(mediaLine.split(' ')[1]) || null : null,
    format: rtpmap
      ? `${rtpmap[1]} ${Math.round(Number(rtpmap[2]) / 1000)} kHz${rtpmap[3] ? ` · ${rtpmap[3]} ch` : ''}`
      : null,
  };
}
