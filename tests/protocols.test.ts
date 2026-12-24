import { describe, expect, it } from 'vitest';
import {
  ARTNET_ADDRESS_CMD,
  buildArtAddress,
  buildArtDmx,
  buildArtInput,
  buildArtIpProg,
  buildArtIpProgQuery,
  buildArtPoll,
  buildArtRdmPacket,
  buildArtTodRequest,
  extractArtNetDmxChannels,
  extractSacnDmxChannels,
  parseArtNet,
  parseCitp,
  parseKinet,
  parseOsc,
  parsePsn,
  parsePtp,
  parseSacn,
  parseSap,
} from '../src/main/engine/protocols';

describe('Art-Net builders and parsers', () => {
  it('builds valid ArtPoll and read-only ArtIpProg query packets', () => {
    const poll = buildArtPoll();
    expect(poll.subarray(0, 8).toString('ascii')).toBe('Art-Net\0');
    expect(poll.readUInt16LE(8)).toBe(0x2000);
    expect(parseArtNet(poll)).toEqual({ type: 'poll' });

    const ipq = buildArtIpProgQuery();
    expect(ipq.readUInt16LE(8)).toBe(0xf800);
    expect(ipq[14]).toBe(0); // Command=0 (query only)
    expect(parseArtNet(ipq)).toEqual({ type: 'ipprog', command: 0 });
  });

  it('parses ArtDmx, ArtPollReply, ArtTimeCode, and ArtIpProgReply', () => {
    const dmx = Buffer.alloc(22);
    Buffer.from('Art-Net\0', 'ascii').copy(dmx, 0);
    dmx.writeUInt16LE(0x5000, 8);
    dmx[12] = 42; // sequence
    dmx[14] = 5; // subUni
    dmx[15] = 1; // net
    dmx.writeUInt16BE(512, 16);
    expect(parseArtNet(dmx)).toEqual({
      type: 'dmx',
      sequence: 42,
      universe: (1 << 8) | 5,
      length: 512,
    });

    const reply = Buffer.alloc(212);
    Buffer.from('Art-Net\0', 'ascii').copy(reply, 0);
    reply.writeUInt16LE(0x2100, 8);
    reply[10] = 10;
    reply[11] = 0;
    reply[12] = 0;
    reply[13] = 55;
    reply[18] = 0; // net
    reply[19] = 1; // sub
    Buffer.from('NodeA\0', 'ascii').copy(reply, 26);
    Buffer.from('Stage DMX Node\0', 'ascii').copy(reply, 44);
    reply[173] = 1;
    reply[174] = 0x80; // output port
    reply[182] = 0x80; // goodOut active
    reply[190] = 2; // universe low nibble
    reply[200] = 0; // node style
    reply.set([0x00, 0x11, 0x22, 0x33, 0x44, 0x55], 201);

    const parsedReply = parseArtNet(reply);
    expect(parsedReply?.type).toBe('pollreply');
    if (parsedReply?.type === 'pollreply') {
      expect(parsedReply.ip).toBe('10.0.0.55');
      expect(parsedReply.shortName).toBe('NodeA');
      expect(parsedReply.mac).toBe('00:11:22:33:44:55');
      expect(parsedReply.ports[0].outUniverse).toBe(0x12);
      expect(parsedReply.ports[0].outputActive).toBe(true);
    }

    const tc = Buffer.alloc(19);
    Buffer.from('Art-Net\0', 'ascii').copy(tc, 0);
    tc.writeUInt16LE(0x9700, 8);
    tc[14] = 15;
    tc[15] = 30;
    tc[16] = 45;
    tc[17] = 1;
    tc[18] = 1; // 25 fps
    expect(parseArtNet(tc)).toEqual({
      type: 'timecode',
      frames: 15,
      seconds: 30,
      minutes: 45,
      hours: 1,
      tcType: 1,
    });
  });

  it('distinguishes DMX Input, bidirectional Input-mode, disabled slots, and genuine Output ports in ArtPollReply', () => {
    const reply = Buffer.alloc(212);
    Buffer.from('Art-Net\0', 'ascii').copy(reply, 0);
    reply.writeUInt16LE(0x2100, 8);
    reply[10] = 2;
    reply[11] = 0;
    reply[12] = 0;
    reply[13] = 10;
    reply[173] = 4;
    // Port 0: Input-only (0x40), idle input
    reply[174] = 0x40;
    reply[178] = 0x00;
    reply[182] = 0x00;
    // Port 1: Bidirectional (0xC0) switched to DMX Input (input enabled / active, output off)
    reply[175] = 0xc0;
    reply[179] = 0x80;
    reply[183] = 0x00;
    // Port 2: Bidirectional (0xC0) configured as Output with Input disabled (0x08), currently idle
    reply[176] = 0xc0;
    reply[180] = 0x08;
    reply[184] = 0x00;
    // Port 3: Disabled/unused slot (0x00 with zero GoodOut/GoodIn)
    reply[177] = 0x00;
    reply[181] = 0x00;
    reply[185] = 0x00;

    const parsed = parseArtNet(reply);
    expect(parsed?.type).toBe('pollreply');
    if (parsed?.type === 'pollreply') {
      expect(parsed.ports[0]).toMatchObject({ canOutput: false, canInput: true });
      expect(parsed.ports[1]).toMatchObject({ canOutput: false, canInput: true, inputActive: true });
      expect(parsed.ports[2]).toMatchObject({ canOutput: true, outputActive: false });
      expect(parsed.ports[3]).toMatchObject({ canOutput: false, canInput: false });
    }
  });
});

describe('sACN, OSC, PTP, PSN, CITP, KiNET, SAP parsers', () => {
  it('parses sACN data and universe discovery packets', () => {
    const sacn = Buffer.alloc(130);
    Buffer.from('ASC-E1.17\0\0\0', 'ascii').copy(sacn, 4);
    sacn.writeUInt32BE(0x00000004, 18);
    Buffer.from('Console1\0', 'ascii').copy(sacn, 44);
    sacn[108] = 120;
    sacn[111] = 7;
    sacn.writeUInt16BE(4, 113);
    sacn[125] = 0;
    const p = parseSacn(sacn);
    expect(p?.type).toBe('data');
    if (p?.type === 'data') {
      expect(p.sourceName).toBe('Console1');
      expect(p.priority).toBe(120);
      expect(p.universe).toBe(4);
    }

    const disc = Buffer.alloc(124);
    Buffer.from('ASC-E1.17\0\0\0', 'ascii').copy(disc, 4);
    disc.writeUInt32BE(0x00000008, 18);
    disc.writeUInt32BE(0x00000002, 40);
    Buffer.from('Desk\0', 'ascii').copy(disc, 44);
    disc.writeUInt16BE(1, 120);
    disc.writeUInt16BE(2, 122);
    expect(parseSacn(disc)).toMatchObject({
      type: 'discovery',
      sourceName: 'Desk',
      universes: [1, 2],
    });
  });

  it('parses OSC messages and bundles', () => {
    const msg = Buffer.from('/cue/1/start\0\0\0\0,');
    expect(parseOsc(msg)).toEqual({ type: 'message', address: '/cue/1/start' });

    const bundle = Buffer.alloc(36);
    Buffer.from('#bundle\0', 'ascii').copy(bundle, 0);
    Buffer.from('/go\0', 'ascii').copy(bundle, 20);
    expect(parseOsc(bundle)).toEqual({ type: 'bundle', address: '/go' });
  });

  it('parses PTPv1 and PTPv2 headers', () => {
    const ptp1 = Buffer.alloc(40);
    ptp1[0] = 0;
    ptp1[1] = 1;
    Buffer.from('_DFLT\0', 'ascii').copy(ptp1, 4);
    ptp1[32] = 0; // Sync
    expect(parsePtp(ptp1)).toEqual({ version: 1, isSync: true, domain: '_DFLT' });

    const ptp2 = Buffer.alloc(64);
    ptp2[0] = 0x0b; // Announce
    ptp2[1] = 0x02;
    ptp2[4] = 0;
    ptp2.set([1, 2, 3, 4, 5, 6, 7, 8], 53);
    expect(parsePtp(ptp2)).toEqual({
      version: 2,
      isSync: false,
      isAnnounce: true,
      domain: '0',
      grandmaster: '0102030405060708',
    });
  });

  it('parses PSN, CITP, KiNET, and SAP packets', () => {
    // PSN Info with systemName = "StageTrack"
    const nameBuf = Buffer.from('StageTrack', 'utf8');
    const psn = Buffer.alloc(4 + 4 + nameBuf.length);
    psn.writeUInt16LE(0x6756, 0);
    psn.writeUInt16LE(4 + nameBuf.length, 2);
    psn.writeUInt16LE(0x0001, 4);
    psn.writeUInt16LE(nameBuf.length, 6);
    nameBuf.copy(psn, 8);
    expect(parsePsn(psn)).toEqual({ type: 'info', systemName: 'StageTrack', trackers: 0 });

    // CITP PINF/PLoc
    const citp = Buffer.concat([
      Buffer.from('CITP', 'ascii'),
      Buffer.alloc(12),
      Buffer.from('PINFPLoc', 'ascii'),
      Buffer.from([0, 0]),
      Buffer.from('MediaServer\0Disguise\0Running\0', 'ascii'),
    ]);
    expect(parseCitp(citp)).toEqual({
      type: 'ploc',
      kind: 'MediaServer',
      name: 'Disguise',
      state: 'Running',
    });

    // KiNET
    const kinet = Buffer.alloc(12);
    kinet.writeUInt32LE(0x4adc0104, 0);
    kinet.writeUInt16LE(0x0101, 6);
    expect(parseKinet(kinet)).toEqual({ type: 'DMX out' });

    // SAP
    const sdp = 'v=0\ns=FOH AES67\nc=IN IP4 239.69.1.10/32\nm=audio 5004 RTP/AVP 96\na=rtpmap:96 L24/48000/2\n';
    const sap = Buffer.concat([Buffer.from([0x20, 0x00, 0x12, 0x34, 10, 0, 0, 21]), Buffer.from(sdp, 'utf8')]);
    expect(parseSap(sap)).toEqual({
      deletion: false,
      origin: '10.0.0.21',
      name: 'FOH AES67',
      group: '239.69.1.10',
      port: 5004,
      format: 'L24 48 kHz · 2 ch',
    });
  });
});

describe('DMX channel extractors', () => {
  it('extracts Art-Net DMX512 channel payloads cleanly', () => {
    const full = Buffer.alloc(18 + 512);
    Buffer.from('Art-Net\0', 'ascii').copy(full, 0);
    full.writeUInt16LE(0x5000, 8);
    full.writeUInt16BE(512, 16);
    full[18] = 255;
    full[18 + 5] = 128;
    full[18 + 511] = 64;

    const chFull = extractArtNetDmxChannels(full);
    expect(chFull).not.toBeNull();
    expect(chFull?.length).toBe(512);
    expect(chFull?.[0]).toBe(255);
    expect(chFull?.[5]).toBe(128);
    expect(chFull?.[511]).toBe(64);

    const partial = Buffer.alloc(18 + 10);
    Buffer.from('Art-Net\0', 'ascii').copy(partial, 0);
    partial.writeUInt16LE(0x5000, 8);
    partial.writeUInt16BE(4, 16);
    partial[18] = 100;
    partial[18 + 3] = 200;
    partial[18 + 4] = 99; // past declared length
    const chPartial = extractArtNetDmxChannels(partial);
    expect(chPartial?.[0]).toBe(100);
    expect(chPartial?.[3]).toBe(200);
    expect(chPartial?.[4]).toBe(0);

    expect(extractArtNetDmxChannels(buildArtPoll())).toBeNull();
    expect(extractArtNetDmxChannels(Buffer.alloc(12))).toBeNull();
  });

  it('extracts sACN start-code-0 DMX512 channel payloads and skips non-DMX packets', () => {
    const sacn = Buffer.alloc(126 + 8);
    Buffer.from('ASC-E1.17\0\0\0', 'ascii').copy(sacn, 4);
    sacn.writeUInt32BE(0x00000004, 18);
    sacn.writeUInt16BE(9, 123); // 1 start code + 8 channels
    sacn[125] = 0; // DMX start code
    sacn[126] = 250;
    sacn[126 + 7] = 77;

    const ch = extractSacnDmxChannels(sacn);
    expect(ch).not.toBeNull();
    expect(ch?.length).toBe(512);
    expect(ch?.[0]).toBe(250);
    expect(ch?.[7]).toBe(77);
    expect(ch?.[8]).toBe(0);

    // Non-zero start code (per-channel priority = 0xdd) should be ignored
    const prioPkt = Buffer.from(sacn);
    prioPkt[125] = 0xdd;
    expect(extractSacnDmxChannels(prioPkt)).toBeNull();
    expect(extractSacnDmxChannels(Buffer.alloc(80))).toBeNull();
  });

  it('keeps bidirectional (0xC0) ArtPollReply ports eligible for output monitoring unless inputActive', () => {
    const reply = Buffer.alloc(212);
    Buffer.from('Art-Net\0', 'ascii').copy(reply, 0);
    reply.writeUInt16LE(0x2100, 8);
    reply[10] = 2;
    reply[11] = 0;
    reply[12] = 0;
    reply[13] = 20;
    reply[173] = 2;
    // Port 0: 0xC0 leaving GoodInput=0x00 with idle GoodOutput=0x00 -> still monitorable as output
    reply[174] = 0xc0;
    reply[178] = 0x00;
    reply[182] = 0x00;
    // Port 1: 0xC0 actively receiving DMX input (GoodInput=0x80) -> input-only
    reply[175] = 0xc0;
    reply[179] = 0x80;
    reply[183] = 0x00;
    const parsed = parseArtNet(reply);
    expect(parsed?.type).toBe('pollreply');
    if (parsed?.type === 'pollreply') {
      expect(parsed.ports[0]).toMatchObject({ canOutput: true, canInput: true, outputActive: false });
      expect(parsed.ports[1]).toMatchObject({ canOutput: false, canInput: true, inputActive: true });
    }
  });

  it('requires compatible PSN subchunk IDs when hasSubchunks is set', () => {
    const validData = Buffer.alloc(12);
    validData.writeUInt16LE(0x6755, 0);
    validData.writeUInt16LE(0x8008, 2); // root header len = 8 bytes (bytes 4..11)
    validData.writeUInt16LE(0x0001, 4); // tracker list subchunk (valid for data 0x6755)
    validData.writeUInt16LE(0x8004, 6); // subchunk len = 4, hasSubchunks = true
    validData.writeUInt16LE(0x0000, 8); // tracker 0 id
    validData.writeUInt16LE(0x0000, 10); // tracker 0 len = 0
    expect(parsePsn(validData)).toMatchObject({ type: 'data', trackers: 1 });

    const mismatched = Buffer.from(validData);
    mismatched.writeUInt16LE(0x0002, 4); // info subchunk ID inside 0x6755 data packet -> trackers skipped
    expect(parsePsn(mismatched)).toMatchObject({ type: 'data', trackers: 0 });
  });
});

describe('Art-Net 4 node control & RDM packets', () => {
  it('builds ArtAddress, ArtInput, and ArtIpProg packets with spec bitfields', () => {
    const addr = buildArtAddress({
      bindIndex: 2,
      netSwitch: 1,
      subSwitch: 3,
      shortName: 'CR061R-D',
      longName: 'Backstage 8-Port Node',
      swOut: [4, undefined, 6, undefined],
      swIn: [undefined, 5, undefined, undefined],
      command: ARTNET_ADDRESS_CMD.AcRdmDisableBase + 2,
    });
    expect(addr.length).toBe(107);
    expect(addr.readUInt16LE(8)).toBe(0x6000);
    expect(addr[12]).toBe(0x81); // Net 1 with write bit
    expect(addr[13]).toBe(2); // BindIndex 2
    expect(addr.subarray(14, 22).toString('latin1')).toBe('CR061R-D');
    expect(addr[96]).toBe(0x7f); // swIn[0] unchanged
    expect(addr[97]).toBe(0x85); // swIn[1] = 5
    expect(addr[100]).toBe(0x84); // swOut[0] = 4
    expect(addr[101]).toBe(0x7f); // swOut[1] unchanged
    expect(addr[104]).toBe(0x83); // SubSwitch 3
    expect(addr[106]).toBe(0xd2); // AcRdmDisable2

    const artIn = buildArtInput(2, [true, false, true, false]);
    expect(artIn.length).toBe(20);
    expect(artIn.readUInt16LE(8)).toBe(0x7000);
    expect(artIn[13]).toBe(2); // BindIndex
    expect(artIn.subarray(16, 20)).toEqual(Buffer.from([0x00, 0x01, 0x00, 0x01])); // 1 = disable

    const ipProg = buildArtIpProg({
      dhcp: false,
      ip: '2.0.0.50',
      mask: '255.0.0.0',
      gateway: '2.0.0.1',
    });
    expect(ipProg.length).toBe(34);
    expect(ipProg.readUInt16LE(8)).toBe(0xf800);
    expect(ipProg[14]).toBe(0x80 | 0x04 | 0x02 | 0x10);
    expect(Array.from(ipProg.subarray(16, 20))).toEqual([2, 0, 0, 50]);
    expect(Array.from(ipProg.subarray(20, 24))).toEqual([255, 0, 0, 0]);
    expect(Array.from(ipProg.subarray(26, 30))).toEqual([2, 0, 0, 1]);

    const dhcpProg = buildArtIpProg({ dhcp: true });
    expect(dhcpProg[14]).toBe(0x80 | 0x40);
  });

  it('parses Art-Net 4 extended ArtPollReply flags (Status1/Status2/GoodOutputB) & ArtTodData/ArtRdm', () => {
    const reply = Buffer.alloc(239);
    Buffer.from('Art-Net\0', 'ascii').copy(reply, 0);
    reply.writeUInt16LE(0x2100, 8);
    reply[10] = 2;
    reply[11] = 0;
    reply[12] = 0;
    reply[13] = 10;
    reply[18] = 1; // net
    reply[19] = 2; // sub
    reply[23] = (1 << 6) | 0x02; // Locate indicator + RDM capable
    reply[173] = 2;
    reply[174] = 0x80;
    reply[175] = 0x80;
    reply[182] = 0x80;
    reply[183] = 0x82; // active + LTP merge
    reply[200] = 0;
    reply[211] = 1;
    reply[212] = 0x01 | 0x04 | 0x08 | 0x10; // WebUI + DHCP + 15bit + sACN
    reply[213] = 0x00; // Port 0 RDM enabled
    reply[214] = 0x80; // Port 1 RDM disabled

    const parsed = parseArtNet(reply);
    expect(parsed?.type).toBe('pollreply');
    if (parsed?.type === 'pollreply') {
      expect(parsed.indicatorState).toBe('locate');
      expect(parsed.rdmCapable).toBe(true);
      expect(parsed.supportsSacn).toBe(true);
      expect(parsed.supportsDhcp).toBe(true);
      expect(parsed.supports15Bit).toBe(true);
      expect(parsed.supportsWebUi).toBe(true);
      expect(parsed.ports[0].rdmDisabled).toBe(false);
      expect(parsed.ports[1].rdmDisabled).toBe(true);
      expect(parsed.ports[1].mergeLtp).toBe(true);
    }

    const todReq = buildArtTodRequest(1, [0x20, 0x21]);
    expect(todReq.readUInt16LE(8)).toBe(0x8000);
    expect(todReq[21]).toBe(1);
    expect(todReq[23]).toBe(2);

    const todData = Buffer.alloc(28 + 12);
    Buffer.from('Art-Net\0', 'ascii').copy(todData, 0);
    todData.writeUInt16LE(0x8100, 8);
    todData[13] = 2; // Port 2
    todData[20] = 1; // BindIndex 1
    todData[21] = 0; // Net
    todData[23] = 1; // Address
    todData.writeUInt16BE(2, 24);
    todData[27] = 2;
    Buffer.from([0x4d, 0x41, 0x01, 0x02, 0xa3, 0xb4]).copy(todData, 28);
    Buffer.from([0x4d, 0x41, 0x01, 0x02, 0xa3, 0xb5]).copy(todData, 34);
    expect(parseArtNet(todData)).toMatchObject({
      type: 'toddata',
      port: 2,
      bindIndex: 1,
      uids: ['4d41:0102a3b4', '4d41:0102a3b5'],
    });

    const rdmPkt = buildArtRdmPacket({
      net: 0,
      address: 1,
      destUid: '4d41:0102a3b4',
      srcUid: '7a70:00000001',
      commandClass: 0x30,
      pid: 0x1000,
      paramData: Buffer.from([1]),
      transactionNum: 7,
    })!;
    expect(rdmPkt).not.toBeNull();
    const parsedRdm = parseArtNet(rdmPkt);
    expect(parsedRdm).toMatchObject({
      type: 'rdm',
      destUid: '4d41:0102a3b4',
      srcUid: '7a70:00000001',
      commandClass: 0x30,
      pid: 0x1000,
      transactionNum: 7,
    });

    // Corrupted RDM checksum must be rejected safely
    const badRdm = Buffer.from(rdmPkt);
    badRdm[badRdm.length - 1] ^= 0xff;
    expect(parseArtNet(badRdm)).toEqual({ type: 'other', op: 0x8300 });
  });

  it('builds valid ArtDmx 512-channel packets roundtripping through parseArtNet and extractArtNetDmxChannels', () => {
    const ch = new Uint8Array(512);
    ch[0] = 255;
    ch[15] = 128;
    ch[511] = 42;
    const pkt = buildArtDmx(261, 19, ch);
    expect(pkt.length).toBe(530);
    expect(parseArtNet(pkt)).toEqual({
      type: 'dmx',
      sequence: 19,
      universe: 261,
      length: 512,
    });
    const decoded = extractArtNetDmxChannels(pkt)!;
    expect(decoded[0]).toBe(255);
    expect(decoded[15]).toBe(128);
    expect(decoded[511]).toBe(42);
  });
});
