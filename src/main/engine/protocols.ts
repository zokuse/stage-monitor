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

export function buildArtPoll(talkToMe = 0x02): Buffer {
  const packet = Buffer.alloc(14);
  ARTNET_HEADER.copy(packet, 0);
  packet.writeUInt16LE(0x2000, 8);
  packet[10] = 0;
  packet[11] = 14; // ProtVer = 14
  packet[12] = talkToMe & 0xff; // 0x02 = send ArtPollReply on change
  packet[13] = 0x10; // Priority low
  return packet;
}

/** Build an ArtDmx (0x5000) 512-channel DMX512 frame (530 bytes, ProtVer 14). */
export function buildArtDmx(
  universe: number,
  sequence: number,
  channels: Uint8Array | number[],
  physical = 0,
): Buffer {
  const packet = Buffer.alloc(18 + 512);
  ARTNET_HEADER.copy(packet, 0);
  packet.writeUInt16LE(0x5000, 8);
  packet[10] = 0;
  packet[11] = 14;
  packet[12] = sequence & 0xff;
  packet[13] = physical & 0xff;
  packet[14] = universe & 0xff;
  packet[15] = (universe >> 8) & 0x7f;
  packet.writeUInt16BE(512, 16);
  const count = Math.min(512, channels.length);
  for (let i = 0; i < count; i++) {
    packet[18 + i] = channels[i] & 0xff;
  }
  return packet;
}

/** ArtAddress Command constants (Art-Net 4 spec). */
export const ARTNET_ADDRESS_CMD = {
  AcNone: 0x00,
  AcCancelMerge: 0x01,
  AcLedNormal: 0x02,
  AcLedMute: 0x03,
  AcLedLocate: 0x04,
  AcResetRxFlags: 0x05,
  AcMergeLtpBase: 0x10,
  AcDirectionTxBase: 0x20,
  AcDirectionRxBase: 0x30,
  AcMergeHtpBase: 0x50,
  AcArtNetSelBase: 0x60,
  AcAcnSelBase: 0x70,
  AcClearOpBase: 0x90,
  AcStyleDeltaBase: 0xa0,
  AcStyleConstBase: 0xb0,
  AcRdmEnableBase: 0xc0,
  AcRdmDisableBase: 0xd0,
} as const;

export interface BuildArtAddressOptions {
  bindIndex?: number;
  netSwitch?: number;
  subSwitch?: number;
  shortName?: string;
  longName?: string;
  swIn?: Array<number | undefined>;
  swOut?: Array<number | undefined>;
  command?: number;
}

/** Build an ArtAddress (0x6000) configuration packet (107 bytes, ProtVer 14). */
export function buildArtAddress(opts: BuildArtAddressOptions): Buffer {
  const packet = Buffer.alloc(107);
  ARTNET_HEADER.copy(packet, 0);
  packet.writeUInt16LE(0x6000, 8);
  packet[10] = 0;
  packet[11] = 14;
  packet[12] = opts.netSwitch !== undefined ? 0x80 | (opts.netSwitch & 0x7f) : 0x7f;
  packet[13] = (opts.bindIndex ?? 1) & 0xff;
  if (opts.shortName !== undefined) {
    const clean = opts.shortName.slice(0, 17);
    packet.write(clean, 14, 17, 'latin1');
  }
  if (opts.longName !== undefined) {
    const clean = opts.longName.slice(0, 63);
    packet.write(clean, 32, 63, 'latin1');
  }
  for (let i = 0; i < 4; i++) {
    const inVal = opts.swIn?.[i];
    packet[96 + i] = inVal !== undefined ? 0x80 | (inVal & 0x0f) : 0x7f;
    const outVal = opts.swOut?.[i];
    packet[100 + i] = outVal !== undefined ? 0x80 | (outVal & 0x0f) : 0x7f;
  }
  packet[104] = opts.subSwitch !== undefined ? 0x80 | (opts.subSwitch & 0x0f) : 0x7f;
  packet[105] = 0xff; // AcnPriority no change
  packet[106] = (opts.command ?? ARTNET_ADDRESS_CMD.AcNone) & 0xff;
  return packet;
}

/** Build an ArtInput (0x7000) packet to enable/disable DMX inputs (bit 0 = 1 disables). */
export function buildArtInput(bindIndex: number, inputsEnabled: boolean[]): Buffer {
  const packet = Buffer.alloc(20);
  ARTNET_HEADER.copy(packet, 0);
  packet.writeUInt16LE(0x7000, 8);
  packet[10] = 0;
  packet[11] = 14;
  packet[12] = 0;
  packet[13] = bindIndex & 0xff;
  packet[14] = 0;
  const count = Math.max(1, Math.min(4, inputsEnabled.length));
  packet[15] = count;
  for (let i = 0; i < 4; i++) {
    packet[16 + i] = i < inputsEnabled.length && !inputsEnabled[i] ? 0x01 : 0x00;
  }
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

export interface BuildArtIpProgOptions {
  dhcp: boolean;
  ip?: string;
  mask?: string;
  gateway?: string;
}

function writeIpv4Bytes(buf: Buffer, offset: number, ip: string): void {
  const parts = ip.split('.').map((p) => Number.parseInt(p, 10) & 0xff);
  for (let i = 0; i < 4; i++) {
    buf[offset + i] = parts[i] ?? 0;
  }
}

/** Build an ArtIpProg (0xf800) write packet (34 bytes) with master enable bit (0x80). */
export function buildArtIpProg(opts: BuildArtIpProgOptions): Buffer {
  const packet = Buffer.alloc(34);
  ARTNET_HEADER.copy(packet, 0);
  packet.writeUInt16LE(0xf800, 8);
  packet[10] = 0;
  packet[11] = 14;
  let cmd = 0x80; // ProgEnable
  if (opts.dhcp) {
    cmd |= 0x40; // EnableDHCP
  } else {
    if (opts.ip) {
      cmd |= 0x04; // ProgIp
      writeIpv4Bytes(packet, 16, opts.ip);
    }
    if (opts.mask) {
      cmd |= 0x02; // ProgSm
      writeIpv4Bytes(packet, 20, opts.mask);
    }
    packet.writeUInt16BE(6454, 24);
    if (opts.gateway) {
      cmd |= 0x10; // ProgGw
      writeIpv4Bytes(packet, 26, opts.gateway);
    }
  }
  packet[14] = cmd;
  return packet;
}

/** Build an ArtTodRequest (0x8000) for up to 32 universe addresses. */
export function buildArtTodRequest(net: number, addresses: number[]): Buffer {
  const cleanAddrs = addresses.slice(0, 32);
  const packet = Buffer.alloc(24 + cleanAddrs.length);
  ARTNET_HEADER.copy(packet, 0);
  packet.writeUInt16LE(0x8000, 8);
  packet[10] = 0;
  packet[11] = 14;
  packet[21] = net & 0x7f;
  packet[22] = 0x00; // TodFull
  packet[23] = cleanAddrs.length & 0xff;
  cleanAddrs.forEach((a, idx) => {
    packet[24 + idx] = a & 0xff;
  });
  return packet;
}

/** Build an ArtTodControl (0x8200) to flush & re-run RDM discovery on one universe. */
export function buildArtTodControl(net: number, address: number, flush = true): Buffer {
  const packet = Buffer.alloc(24);
  ARTNET_HEADER.copy(packet, 0);
  packet.writeUInt16LE(0x8200, 8);
  packet[10] = 0;
  packet[11] = 14;
  packet[21] = net & 0x7f;
  packet[22] = flush ? 0x01 : 0x00; // AtcFlush
  packet[23] = address & 0xff;
  return packet;
}

export function formatRdmUid(buf: Buffer, offset: number): string {
  const hi = buf.readUInt16BE(offset).toString(16).padStart(4, '0');
  const lo = buf.readUInt32BE(offset + 2).toString(16).padStart(8, '0');
  return `${hi}:${lo}`;
}

export function parseRdmUidBytes(uid: string): Buffer | null {
  const m = /^([0-9a-f]{4}):([0-9a-f]{8})$/i.exec(uid.trim());
  if (!m) return null;
  const out = Buffer.alloc(6);
  out.writeUInt16BE(Number.parseInt(m[1], 16), 0);
  out.writeUInt32BE(Number.parseInt(m[2], 16) >>> 0, 2);
  return out;
}

export interface BuildArtRdmOptions {
  net: number;
  address: number;
  destUid: string;
  srcUid?: string;
  commandClass: number; // 0x20 GET, 0x30 SET
  pid: number;
  paramData?: Buffer;
  transactionNum?: number;
  subDevice?: number;
}

/** Build an ArtRdm (0x8300) packet carrying an ANSI E1.20 RDM PDU (without 0xCC start code). */
export function buildArtRdmPacket(opts: BuildArtRdmOptions): Buffer | null {
  const dst = parseRdmUidBytes(opts.destUid);
  const src = parseRdmUidBytes(opts.srcUid ?? '7a70:00000001');
  if (!dst || !src) return null;
  const pd = opts.paramData ?? Buffer.alloc(0);
  const pdl = Math.min(231, pd.length);
  // E1.20 Message Length = 24 bytes header (incl. virtual 0xCC start code) + pdl
  const rdmMsgLen = 24 + pdl;
  // ArtRdm payload starts at byte 17 without 0xCC: (rdmMsgLen - 1) body bytes + 2 checksum bytes
  const rdmPayloadLen = rdmMsgLen - 1 + 2;
  const packet = Buffer.alloc(17 + rdmPayloadLen);
  ARTNET_HEADER.copy(packet, 0);
  packet.writeUInt16LE(0x8300, 8);
  packet[10] = 0;
  packet[11] = 14;
  packet[12] = 0x01; // RdmVer Std 1.0
  packet[13] = 0;
  packet[14] = opts.net & 0x7f;
  packet[15] = 0x00; // ArProcess
  packet[16] = opts.address & 0xff;

  packet[17] = 0x01; // Sub-Start Code
  packet[18] = rdmMsgLen & 0xff;
  dst.copy(packet, 19);
  src.copy(packet, 25);
  packet[31] = (opts.transactionNum ?? 1) & 0xff;
  packet[32] = 0x01; // Port ID
  packet[33] = 0x00; // Message Count
  packet.writeUInt16BE(opts.subDevice ?? 0, 34);
  packet[36] = opts.commandClass & 0xff;
  packet.writeUInt16BE(opts.pid & 0xffff, 37);
  packet[39] = pdl & 0xff;
  if (pdl > 0) {
    pd.copy(packet, 40, 0, pdl);
  }
  // Checksum sums virtual 0xCC start code + bytes[17..40+pdl)
  let sum = 0xcc;
  for (let i = 17; i < 40 + pdl; i++) {
    sum = (sum + packet[i]) & 0xffff;
  }
  packet.writeUInt16BE(sum, 40 + pdl);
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
      netSwitch: number;
      subSwitch: number;
      indicatorState: 'unknown' | 'locate' | 'mute' | 'normal';
      rdmCapable: boolean;
      supportsWebUi: boolean;
      supportsDhcp: boolean;
      supports15Bit: boolean;
      supportsSacn: boolean;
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
      type: 'toddata';
      port: number;
      bindIndex: number;
      net: number;
      address: number;
      universe: number;
      uidTotal: number;
      blockCount: number;
      uids: string[];
    }
  | {
      type: 'rdm';
      net: number;
      address: number;
      universe: number;
      srcUid: string;
      destUid: string;
      transactionNum: number;
      responseType: number;
      commandClass: number;
      pid: number;
      paramData: Buffer;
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
    const status1 = buf[23];
    const indBits = (status1 >> 6) & 0x03;
    const indicatorState: 'unknown' | 'locate' | 'mute' | 'normal' =
      indBits === 1 ? 'locate' : indBits === 2 ? 'mute' : indBits === 3 ? 'normal' : 'unknown';
    const rdmCapable = (status1 & 0x02) !== 0;
    const status2 = buf.length >= 213 ? buf[212] : 0;
    const supportsWebUi = (status2 & 0x01) !== 0;
    const supportsDhcp = (status2 & 0x04) !== 0;
    const supports15Bit = (status2 & 0x08) !== 0;
    const supportsSacn = (status2 & 0x10) !== 0;
    const hasGoodOutputB = buf.length >= 217;

    const ports: ArtNetPortInfo[] = [];
    for (let i = 0; i < numPorts; i++) {
      const portType = buf[174 + i];
      const goodIn = buf[178 + i];
      const goodOut = buf[182 + i];
      const goodOutB = hasGoodOutputB ? buf[213 + i] : 0;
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
        mergeLtp: (goodOut & 0x02) !== 0,
        outputSacn: (goodOut & 0x01) !== 0,
        inputActive,
        inputDisabled,
        ...(hasGoodOutputB ? { rdmDisabled: (goodOutB & 0x80) !== 0 } : {}),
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
      netSwitch,
      subSwitch,
      indicatorState,
      rdmCapable,
      supportsWebUi,
      supportsDhcp,
      supports15Bit,
      supportsSacn: supportsSacn || ports.some((p) => p.outputSacn),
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

  if (op === 0x8100 && buf.length >= 28) {
    const net = buf[21] & 0x7f;
    const address = buf[23];
    const uidCount = Math.min(200, buf[27], Math.floor((buf.length - 28) / 6));
    const uids: string[] = [];
    for (let i = 0; i < uidCount; i++) {
      uids.push(formatRdmUid(buf, 28 + i * 6));
    }
    return {
      type: 'toddata',
      port: buf[13],
      bindIndex: buf[20],
      net,
      address,
      universe: (net << 8) | address,
      uidTotal: buf.readUInt16BE(24),
      blockCount: buf[26],
      uids,
    };
  }

  if (op === 0x8300 && buf.length >= 42) {
    // Byte 17 is E1.20 Sub-Start Code (0x01) because 0xCC start code is omitted in ArtRdm.
    if (buf[17] !== 0x01) return { type: 'other', op };
    const rdmMsgLen = buf[18];
    const pdl = buf[39];
    const bodyEnd = 40 + pdl;
    if (rdmMsgLen < 24 || bodyEnd + 2 > buf.length) return { type: 'other', op };
    let sum = 0xcc;
    for (let i = 17; i < bodyEnd; i++) {
      sum = (sum + buf[i]) & 0xffff;
    }
    if (sum !== buf.readUInt16BE(bodyEnd)) return { type: 'other', op };
    const net = buf[14] & 0x7f;
    const address = buf[16];
    return {
      type: 'rdm',
      net,
      address,
      universe: (net << 8) | address,
      destUid: formatRdmUid(buf, 19),
      srcUid: formatRdmUid(buf, 25),
      transactionNum: buf[31],
      responseType: buf[32],
      commandClass: buf[36],
      pid: buf.readUInt16BE(37),
      paramData: Buffer.from(buf.subarray(40, bodyEnd)),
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
