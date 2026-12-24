import { describe, expect, it } from 'vitest';
import { classifyDevice } from '../src/main/engine/classifier';
import { NetworkMonitor } from '../src/main/engine/monitor';
import { parseArpOutput } from '../src/main/engine/netinfo';
import type { NetworkInterfaceInfo } from '../src/shared/types';
import { buildArtRdmPacket } from '../src/main/engine/protocols';

function makeSelfIface(): NetworkInterfaceInfo {
  return {
    name: 'eth0',
    label: 'USB Ethernet',
    address: '2.0.0.3',
    netmask: '255.0.0.0',
    prefix: 8,
    mac: '00:11:22:33:44:55',
    network: '2.0.0.0',
    broadcast: '2.255.255.255',
    isWifi: false,
    isVirtual: false,
    isLinkLocal: false,
    extraSubnets: [],
  };
}

function makeArtPollReply(ip: string, mac: number[], shortName = 'MA2-OnPC'): Buffer {
  const buf = Buffer.alloc(212);
  buf.write('Art-Net\0', 0, 'ascii');
  buf.writeUInt16LE(0x2100, 8);
  const octets = ip.split('.').map(Number);
  buf[10] = octets[0];
  buf[11] = octets[1];
  buf[12] = octets[2];
  buf[13] = octets[3];
  buf.write(shortName, 26, 'ascii');
  buf.write(shortName, 44, 'ascii');
  buf[200] = 5; // console
  for (let i = 0; i < 6; i++) {
    buf[201 + i] = mac[i];
  }
  return buf;
}

describe('NetworkMonitor Batch A stability & false-positive fixes', () => {
  it('collapses 127.0.0.1 traffic to self and never triggers IP conflict from ArtPollReply MACs', () => {
    const mon = new NetworkMonitor();
    const iface = makeSelfIface();
    const m = mon as unknown as {
      iface: NetworkInterfaceInfo;
      localIps: Set<string>;
      localMacs: Set<string>;
      ensureSelfDevice: (i: NetworkInterfaceInfo) => void;
      onArtNetPacket: (msg: Buffer, rinfo: { address: string; port: number }) => void;
      devices: Map<string, { macHistory: string[]; isSelf: boolean }>;
    };
    m.iface = iface;
    m.localIps = new Set(['2.0.0.3', '192.168.1.50']);
    m.localMacs = new Set(['00:11:22:33:44:55', 'aa:bb:cc:dd:ee:99']);
    m.ensureSelfDevice(iface);

    // Simulate grandMA2 onPC sending ArtPollReply from 127.0.0.1 with a different local NIC MAC
    const reply = makeArtPollReply('2.0.0.3', [0xaa, 0xbb, 0xcc, 0xdd, 0xee, 0x99]);
    m.onArtNetPacket(reply, { address: '127.0.0.1', port: 6454 });

    expect(m.devices.has('127.0.0.1')).toBe(false);
    const selfDev = m.devices.get('2.0.0.3');
    expect(selfDev).toBeDefined();
    expect(selfDev?.macHistory).toEqual(['00:11:22:33:44:55']);
  });

  it('filters foreign-subnet mDNS A records and only refreshes instances mentioned in current packet', () => {
    const mon = new NetworkMonitor();
    const iface = makeSelfIface();
    const m = mon as unknown as {
      iface: NetworkInterfaceInfo;
      localIps: Set<string>;
      ensureSelfDevice: (i: NetworkInterfaceInfo) => void;
      onMdnsResponse: (
        res: { answers?: Array<{ name: string; type: string; data: unknown }>; additionals?: Array<{ name: string; type: string; data: unknown }> },
        senderAddr?: string,
      ) => void;
      devices: Map<string, { dante?: { name: string; lastSeen: number } }>;
    };
    m.iface = iface;
    m.localIps = new Set(['2.0.0.3']);
    m.ensureSelfDevice(iface);

    // Valid Dante unit on 2.0.0.10
    m.onMdnsResponse(
      {
        answers: [
          { name: '_netaudio-arc._udp.local', type: 'PTR', data: 'QL5._netaudio-arc._udp.local' },
          { name: 'QL5._netaudio-arc._udp.local', type: 'SRV', data: { target: 'ql5.local', port: 4455 } },
          { name: 'ql5.local', type: 'A', data: '2.0.0.10' },
        ],
      },
      '2.0.0.10',
    );
    expect(m.devices.get('2.0.0.10')?.dante?.name).toBe('QL5');
    // Force old lastSeen timestamp on QL5
    m.devices.get('2.0.0.10')!.dante!.lastSeen = 1000;

    // Unrelated mDNS packet from another device + loopback/off-subnet ghost A record
    m.onMdnsResponse(
      {
        answers: [
          { name: '_osc._udp.local', type: 'PTR', data: 'Ghost._osc._udp.local' },
          { name: 'Ghost._osc._udp.local', type: 'SRV', data: { target: 'ghost.local', port: 8000 } },
          { name: 'ghost.local', type: 'A', data: '192.168.50.99' },
        ],
      },
      '2.0.0.2',
    );

    expect(m.devices.has('192.168.50.99')).toBe(false);
    // Unrelated packet must NOT refresh QL5's dante.lastSeen
    expect(m.devices.get('2.0.0.10')?.dante?.lastSeen).toBe(1000);
  });

  it('classifies Luminex/SNMP switches as switch even when SNMP descr mentions LED/enabled', () => {
    const res = classifyDevice({
      ip: '2.0.0.1',
      isSelf: false,
      label: '',
      vendor: 'Luminex Network Intelligence',
      hostName: 'gigacore-16',
      artnet: null,
      dante: null,
      sacnName: null,
      ndi: undefined,
      qlab: null,
      networkMidi: null,
      citp: null,
      psnName: null,
      snmpName: 'GigaCore16-FOH',
      snmpDescr: 'Luminex GigaCore 16RFO LED panel enabled',
      seenBy: { snmp: true },
    });
    expect(res.kind).toBe('switch');
    expect(res.department).toBe('network');
  });

  it('keeps Luminex DMX nodes, Resolume Arena, and standalone amplifiers in their true departments', () => {
    const base = {
      ip: '2.0.0.20',
      isSelf: false,
      label: '',
      hostName: null,
      dante: null,
      sacnName: null,
      ndi: undefined,
      qlab: null,
      networkMidi: null,
      citp: null,
      psnName: null,
      snmpName: null,
      snmpDescr: null,
    };

    const lumiNode = classifyDevice({
      ...base,
      vendor: 'Luminex Network Intelligence',
      artnet: {
        shortName: 'LumiNode 4',
        longName: 'Luminex LumiNode 4',
        nodeReport: '',
        style: 'node',
        oem: 0,
        esta: 0,
        mac: '00:11:22:33:44:66',
        ports: [],
        lastReply: 1000,
      },
      seenBy: { artnetReply: true },
    });
    expect(lumiNode.kind).toBe('node');
    expect(lumiNode.department).toBe('lighting');

    const arena = classifyDevice({
      ...base,
      vendor: 'Dell',
      artnet: {
        shortName: 'Resolume Arena',
        longName: 'Resolume Arena',
        nodeReport: '',
        style: 'node',
        oem: 0,
        esta: 0,
        mac: '00:11:22:33:44:77',
        ports: [],
        lastReply: 1000,
      },
      seenBy: { artnetReply: true },
    });
    expect(arena.kind).toBe('media');
    expect(arena.department).toBe('video');

    const amp = classifyDevice({
      ...base,
      vendor: 'Powersoft S.p.A.',
      artnet: null,
      seenBy: { ping: true },
    });
    expect(amp.kind).toBe('amp');
    expect(amp.department).toBe('sound');
  });

  it('allows link-local 169.254.x.x Dante mDNS on static NICs and prevents _netaudio-chan from overwriting device name', () => {
    const mon = new NetworkMonitor();
    const iface = makeSelfIface();
    const m = mon as unknown as {
      iface: NetworkInterfaceInfo;
      allInterfaces: NetworkInterfaceInfo[];
      localIps: Set<string>;
      ensureSelfDevice: (i: NetworkInterfaceInfo) => void;
      onMdnsResponse: (
        res: { answers?: Array<{ name: string; type: string; data: unknown }>; additionals?: Array<{ name: string; type: string; data: unknown }> },
        senderAddr?: string,
      ) => void;
      devices: Map<string, { dante?: { name: string; lastSeen: number } }>;
    };
    m.iface = iface;
    m.allInterfaces = [iface];
    m.localIps = new Set(['2.0.0.3']);
    m.ensureSelfDevice(iface);

    m.onMdnsResponse(
      {
        answers: [
          { name: '_netaudio-arc._udp.local', type: 'PTR', data: 'FOH-Rio32._netaudio-arc._udp.local' },
          { name: 'FOH-Rio32._netaudio-arc._udp.local', type: 'SRV', data: { target: 'rio32.local', port: 4455 } },
          { name: 'rio32.local', type: 'A', data: '169.254.12.34' },
          { name: '_netaudio-chan._udp.local', type: 'PTR', data: '0001@FOH-Rio32._netaudio-chan._udp.local' },
          { name: '0001@FOH-Rio32._netaudio-chan._udp.local', type: 'SRV', data: { target: 'rio32.local', port: 4455 } },
        ],
      },
      '169.254.12.34',
    );

    expect(m.devices.get('169.254.12.34')?.dante?.name).toBe('FOH-Rio32');
  });

  it('prevents remote ArtPollReply with 127.0.0.1 payload from overwriting This Computer and parses localized/Unix ARP headers', () => {
    const mon = new NetworkMonitor();
    const iface = makeSelfIface();
    const m = mon as unknown as {
      iface: NetworkInterfaceInfo;
      localIps: Set<string>;
      ensureSelfDevice: (i: NetworkInterfaceInfo) => void;
      onArtNetPacket: (msg: Buffer, rinfo: { address: string; port: number }) => void;
      devices: Map<string, { artnet?: { shortName: string } | null; isSelf: boolean }>;
    };
    m.iface = iface;
    m.localIps = new Set(['2.0.0.3']);
    m.ensureSelfDevice(iface);

    const spoofReply = makeArtPollReply('127.0.0.1', [0xaa, 0xbb, 0xcc, 0xdd, 0xee, 0x11], 'RemoteNode');
    m.onArtNetPacket(spoofReply, { address: '2.0.0.44', port: 6454 });

    expect(m.devices.get('2.0.0.3')?.artnet).toBeUndefined();
    expect(m.devices.get('2.0.0.44')?.artnet?.shortName).toBe('RemoteNode');

    const arp = parseArpOutput([
      'Schnittstelle: 2.0.0.3 --- 0x5',
      '  2.0.0.10              00-11-22-33-44-66     dynamisch',
      '? (2.0.0.11) at 00:11:22:33:44:77 [ether] on eth0',
    ].join('\n'));
    expect(arp).toEqual([
      { ip: '2.0.0.10', mac: '00:11:22:33:44:66', interfaceIp: '2.0.0.3' },
      { ip: '2.0.0.11', mac: '00:11:22:33:44:77', interfaceName: 'eth0' },
    ]);
  });

  it('flags Art-Net node outputDropped when broadcast ArtDMX stops even if node keeps GoodOutput=0x80, while leaving Unicast ports green', () => {
    const makeNodeReply = (ip: string, universes: number[]): Buffer => {
      const buf = Buffer.alloc(212);
      buf.write('Art-Net\0', 0, 'ascii');
      buf.writeUInt16LE(0x2100, 8);
      const octets = ip.split('.').map(Number);
      buf[10] = octets[0];
      buf[11] = octets[1];
      buf[12] = octets[2];
      buf[13] = octets[3];
      buf.write('ArtNet8', 26, 'ascii');
      buf.write('ArtNet8 Node', 44, 'ascii');
      buf[173] = universes.length;
      universes.forEach((u, i) => {
        buf[174 + i] = 0x80; // canOutput
        buf[182 + i] = 0x80; // GoodOutput: outputActive always 1 (like APRIL hardware)
        buf[190 + i] = u & 0x0f;
      });
      buf[200] = 0; // node
      buf[211] = 1; // bindIndex
      return buf;
    };

    const makeArtDmx = (universe: number): Buffer => {
      const buf = Buffer.alloc(18);
      buf.write('Art-Net\0', 0, 'ascii');
      buf.writeUInt16LE(0x5000, 8);
      buf[12] = 1;
      buf[14] = universe & 0xff;
      buf[15] = (universe >> 8) & 0x7f;
      return buf;
    };

    const mon = new NetworkMonitor();
    const iface = makeSelfIface();
    const m = mon as unknown as {
      running: boolean;
      iface: NetworkInterfaceInfo;
      localIps: Set<string>;
      ensureSelfDevice: (i: NetworkInterfaceInfo) => void;
      onArtNetPacket: (msg: Buffer, rinfo: { address: string; port: number }) => void;
      tick: () => void;
      artnetFlows: Map<string, { lastSeen: number; active: boolean }>;
      devices: Map<string, { artnetPortWatch?: Record<string, { lastActiveAt: number }> }>;
    };
    m.running = true;
    m.iface = iface;
    m.localIps = new Set(['2.0.0.3']);
    m.ensureSelfDevice(iface);

    // Ports: U0 (Broadcast active), U1 (Broadcast later turned off), U5 (pure Unicast, no ArtDMX seen)
    const nodeReply = makeNodeReply('2.0.0.10', [0, 1, 5]);
    m.onArtNetPacket(nodeReply, { address: '2.0.0.10', port: 6454 });
    m.onArtNetPacket(makeArtDmx(0), { address: '2.0.0.2', port: 6454 });
    m.onArtNetPacket(makeArtDmx(1), { address: '2.0.0.2', port: 6454 });
    m.onArtNetPacket(nodeReply, { address: '2.0.0.10', port: 6454 });

    // Console disables U1 while U0 keeps transmitting and node still reports GoodOutput=0x80
    const oldTime = Date.now() - 6000;
    const flowU1 = m.artnetFlows.get('2.0.0.2|1')!;
    flowU1.lastSeen = oldTime;
    flowU1.active = false;
    m.devices.get('2.0.0.10')!.artnetPortWatch!['1:1'].lastActiveAt = oldTime;

    // Even if node sends a fresh ArtPollReply claiming GoodOutput=0x80, U1 stays dropped at >=5s
    m.onArtNetPacket(nodeReply, { address: '2.0.0.10', port: 6454 });
    m.tick();

    const snap1 = mon.snapshot().devices.find((d) => d.ip === '2.0.0.10')!.artnet!;
    expect(snap1.ports[0]).toMatchObject({ outUniverse: 0, outputActive: true, outputDropped: false });
    expect(snap1.ports[1]).toMatchObject({ outUniverse: 1, outputActive: false, outputDropped: true });
    expect(snap1.ports[2]).toMatchObject({ outUniverse: 5, outputActive: true, outputDropped: false });

    // Resuming U1 Broadcast DMX clears drop immediately on tick()
    m.onArtNetPacket(makeArtDmx(1), { address: '2.0.0.2', port: 6454 });
    m.tick();
    const snap2 = mon.snapshot().devices.find((d) => d.ip === '2.0.0.10')!.artnet!;
    expect(snap2.ports[1]).toMatchObject({ outUniverse: 1, outputActive: true, outputDropped: false });

    // Reconfiguring port P1 (U0) to DMX Input (even with bidirectional 0xC0 or 0x40) clears drop state cleanly
    const reconfigInputReply = Buffer.from(nodeReply);
    reconfigInputReply[174] = 0xc0; // bi-dir port now operating as DMX Input
    reconfigInputReply[178] = 0x00; // input enabled (0x08 cleared)
    reconfigInputReply[182] = 0x00; // output off
    m.onArtNetPacket(reconfigInputReply, { address: '2.0.0.10', port: 6454 });
    m.tick();
    const snapInput = mon.snapshot().devices.find((d) => d.ip === '2.0.0.10')!.artnet!;
    expect(snapInput.ports[0]).toMatchObject({ canOutput: false, canInput: true, outputDropped: false });
  });

  it('never logs duplicate "is back online" bursts across multi-bind ArtPollReply packets or while adapterOffline is true', () => {
    const mon = new NetworkMonitor();
    const iface = makeSelfIface();
    const m = mon as unknown as {
      adapterOffline: boolean;
      iface: NetworkInterfaceInfo;
      localIps: Set<string>;
      ensureSelfDevice: (i: NetworkInterfaceInfo) => void;
      onArtNetPacket: (msg: Buffer, rinfo: { address: string; port: number }) => void;
      devices: Map<string, { online: boolean; artnetLastReply?: number }>;
    };
    m.iface = iface;
    m.localIps = new Set(['2.0.0.3']);
    m.ensureSelfDevice(iface);

    const selfReply = makeArtPollReply('2.0.0.3', [0x00, 0x11, 0x22, 0x33, 0x44, 0x55], 'zks');
    m.onArtNetPacket(selfReply, { address: '127.0.0.1', port: 6454 });
    m.adapterOffline = true;
    m.devices.get('2.0.0.3')!.online = false;
    for (let bind = 1; bind <= 4; bind++) {
      const p = Buffer.from(selfReply);
      p[211] = bind;
      m.onArtNetPacket(p, { address: '127.0.0.1', port: 6454 });
    }
    expect(mon.snapshot().events.filter((e) => e.message.includes('is back online'))).toHaveLength(0);

    m.adapterOffline = false;
    const remoteReply = makeArtPollReply('2.0.0.2', [0x00, 0x11, 0x22, 0x33, 0x44, 0x99], 'RemoteDesk');
    m.onArtNetPacket(remoteReply, { address: '2.0.0.2', port: 6454 });
    m.devices.get('2.0.0.2')!.online = false;
    for (let bind = 1; bind <= 4; bind++) {
      const p = Buffer.from(remoteReply);
      p[211] = bind;
      m.onArtNetPacket(p, { address: '2.0.0.2', port: 6454 });
    }
    expect(mon.snapshot().events.filter((e) => e.message === 'RemoteDesk is back online')).toHaveLength(1);
  });

  it('re-resolves existing device OUI vendor live when vendorOverrides change via syncShowMeta', () => {
    const mon = new NetworkMonitor();
    const m = mon as unknown as {
      devices: Map<string, {
        id: string;
        ip: string;
        mac: string | null;
        macHistory: Set<string>;
        vendor: string | null;
        isRandomMac?: boolean;
        hostname: string | null;
        label: string | null;
        online: boolean;
        latencyMs: number | null;
        firstSeen: number;
        lastSeen: number;
        seenBy: Set<string>;
      }>;
    };
    const now = Date.now();
    m.devices.set('dev-oem', {
      id: 'dev-oem',
      ip: '2.0.0.10',
      mac: '00:00:ed:01:02:03',
      macHistory: new Set(['00:00:ed:01:02:03']),
      vendor: 'APRIL',
      hostname: null,
      label: null,
      online: true,
      latencyMs: 1,
      firstSeen: now,
      lastSeen: now,
      seenBy: new Set(['artnet']),
    });

    // Apply 3-byte OUI override (e.g. overriding APRIL -> OEM Art-Net8)
    mon.syncShowMeta([], {}, { '00:00:ed': 'OEM Art-Net8' });
    expect(mon.snapshot().devices.find((d) => d.ip === '2.0.0.10')?.vendor).toBe('OEM Art-Net8');

    // Exact MAC override supersedes OUI prefix
    mon.syncShowMeta([], {}, { '00:00:ed': 'OEM Art-Net8', '00:00:ed:01:02:03': 'FOH Node A' });
    expect(mon.snapshot().devices.find((d) => d.ip === '2.0.0.10')?.vendor).toBe('FOH Node A');

    // Clearing overrides falls back cleanly to IEEE lookupVendor
    mon.syncShowMeta([], {}, {});
    expect(mon.snapshot().devices.find((d) => d.ip === '2.0.0.10')?.vendor).toBe('APRIL');
  });

  it('preserves IEEE vendor substrings in shortVendor, clears busy flags on resetRuntimeState, recovers multi-bind Art-Net drops, and guards recordSnmpDevice', () => {
    for (const [vendor, expected] of [
      ['Intel Corporation', 'Intel'],
      ['Cisco Systems, Inc.', 'Cisco'],
      ['Samsung Electronics', 'Samsung'],
      ['Yamaha Corporation', 'Yamaha'],
      ['DiGiCo', 'DiGiCo'],
      ['Electronic Theatre Controls', 'Electronic Theatre Controls'],
    ]) {
      const c = classifyDevice({
        ip: '10.0.0.2',
        isSelf: false,
        label: '',
        vendor,
        hostName: null,
        artnet: null,
        dante: null,
        snmpName: null,
        snmpDescr: null,
        seenBy: { ping: true },
      });
      expect(c.displayName).toBe(expected);
    }

    const mon = new NetworkMonitor();
    const iface = makeSelfIface();
    const m = mon as unknown as {
      running: boolean;
      iface: NetworkInterfaceInfo;
      localIps: Set<string>;
      arpBusy: boolean;
      probeBusy: boolean;
      namesBusy: boolean;
      sweepBusy: boolean;
      resetRuntimeState: () => void;
      ensureSelfDevice: (i: NetworkInterfaceInfo) => void;
      onArtNetPacket: (msg: Buffer, rinfo: { address: string; port: number }) => void;
      recordSnmpDevice: (ip: string, r: { name: string; descr: string }) => void;
      tick: () => void;
      devices: Map<
        string,
        {
          online: boolean;
          artnetLastReply?: number;
          artnetPortWatch?: Record<string, { lastActiveAt: number; dropped: boolean }>;
        }
      >;
    };

    m.arpBusy = true;
    m.probeBusy = true;
    m.namesBusy = true;
    m.sweepBusy = true;
    m.resetRuntimeState();
    expect(m.arpBusy).toBe(false);
    expect(m.probeBusy).toBe(false);
    expect(m.namesBusy).toBe(false);
    expect(m.sweepBusy).toBe(false);

    m.running = true;
    m.iface = iface;
    m.localIps = new Set(['2.0.0.3']);
    m.ensureSelfDevice(iface);

    // Multi-bind node (bindIndex 1 and 2) goes offline while dropped -> coming back online clears ALL binds
    for (const bindIdx of [1, 2]) {
      const r = makeArtPollReply('2.0.0.10', [0x00, 0x11, 0x22, 0x33, 0x44, 0x66], 'MultiNode');
      r[173] = 1;
      r[174] = 0x80;
      r[182] = 0x80;
      r[190] = bindIdx - 1;
      r[211] = bindIdx;
      m.onArtNetPacket(r, { address: '2.0.0.10', port: 6454 });
    }
    const dev = m.devices.get('2.0.0.10')!;
    const oldTime = Date.now() - 20000;
    dev.artnetPortWatch!['1:0'].lastActiveAt = oldTime;
    dev.artnetPortWatch!['1:0'].dropped = true;
    dev.artnetPortWatch!['2:0'].lastActiveAt = oldTime;
    dev.artnetPortWatch!['2:0'].dropped = true;
    dev.artnetLastReply = oldTime;
    m.tick();
    expect(dev.online).toBe(false);

    // While waiting on ArtPoll recovery, recordSnmpDevice must NOT flip device online
    m.recordSnmpDevice('2.0.0.10', { name: 'MultiNode', descr: 'Luminex Node' });
    expect(dev.online).toBe(false);

    // Only bindIndex=1 arrives first (idle GoodOutput=0x00): BOTH bind 1 and bind 2 must clear dropped!
    const recover1 = makeArtPollReply('2.0.0.10', [0x00, 0x11, 0x22, 0x33, 0x44, 0x66], 'MultiNode');
    recover1[173] = 1;
    recover1[174] = 0x80;
    recover1[182] = 0x00;
    recover1[190] = 0;
    recover1[211] = 1;
    m.onArtNetPacket(recover1, { address: '2.0.0.10', port: 6454 });
    expect(dev.online).toBe(true);
    expect(dev.artnetPortWatch!['1:0'].dropped).toBe(false);
    expect(dev.artnetPortWatch!['2:0'].dropped).toBe(false);
  });

  it('ignores sACN Preview_Data, terminates Stream_Terminated cleanly, preserves This Computer label, and resets stale watch on repatch', () => {
    const mon = new NetworkMonitor();
    const iface = makeSelfIface();
    const m = mon as unknown as {
      running: boolean;
      iface: NetworkInterfaceInfo;
      localIps: Set<string>;
      ensureSelfDevice: (i: NetworkInterfaceInfo) => void;
      onSacnPacket: (msg: Buffer, rinfo: { address: string; port: number }) => void;
      onArtNetPacket: (msg: Buffer, rinfo: { address: string; port: number }) => void;
      sacnFlows: Map<string, { lastSeen: number; active: boolean; terminated?: boolean }>;
      devices: Map<string, { label: string | null; artnetPortWatch?: Record<string, { universe: number; lastActiveAt: number; dropped: boolean }> }>;
      tick: () => void;
    };
    m.running = true;
    m.iface = iface;
    m.localIps = new Set(['2.0.0.3']);
    m.ensureSelfDevice(iface);

    mon.syncShowMeta([], {});
    expect(m.devices.get('2.0.0.3')!.label).toBe('This Computer');

    const makeSacn = (universe: number, options: number, seq = 1) => {
      const p = Buffer.alloc(126 + 4);
      Buffer.from('ASC-E1.17\0\0\0', 'ascii').copy(p, 4);
      p.writeUInt32BE(0x00000004, 18);
      Buffer.from('CID0123456789ABC', 'ascii').copy(p, 22);
      p.writeUInt32BE(0x00000002, 40);
      Buffer.from('Console', 'utf8').copy(p, 44);
      p[108] = 100;
      p[111] = seq;
      p[112] = options;
      p.writeUInt16BE(universe, 113);
      p.writeUInt16BE(5, 123);
      return p;
    };

    // Preview_Data (0x80) must be ignored completely
    m.onSacnPacket(makeSacn(10, 0x80, 1), { address: '2.0.0.2', port: 5568 });
    expect(m.sacnFlows.size).toBe(0);

    // Live DMX followed by Stream_Terminated (0x40) marks terminated without dropped problem
    m.onSacnPacket(makeSacn(10, 0x00, 1), { address: '2.0.0.2', port: 5568 });
    m.onSacnPacket(makeSacn(10, 0x40, 2), { address: '2.0.0.2', port: 5568 });
    const f = Array.from(m.sacnFlows.values())[0];
    expect(f.active).toBe(false);
    expect(f.terminated).toBe(true);
    f.lastSeen = Date.now() - 10000;
    m.tick();
    expect(mon.snapshot().events.some((e) => e.severity === 'problem' && e.message.includes('U10'))).toBe(false);

    // Repatching Art-Net port universe resets stale dropped state from prior universe
    const makeArtDmx = (universe: number): Buffer => {
      const buf = Buffer.alloc(18);
      buf.write('Art-Net\0', 0, 'ascii');
      buf.writeUInt16LE(0x5000, 8);
      buf[12] = 1;
      buf[14] = universe & 0xff;
      buf[15] = (universe >> 8) & 0x7f;
      return buf;
    };
    const mFull = mon as unknown as { onArtNetPacket: (b: Buffer, r: { address: string; port: number }) => void };
    mFull.onArtNetPacket(makeArtDmx(1), { address: '2.0.0.2', port: 6454 });
    const nodeReply = makeArtPollReply('2.0.0.10', [0x00, 0x11, 0x22, 0x33, 0x44, 0x55], 'Node1');
    nodeReply[173] = 1;
    nodeReply[174] = 0x80;
    nodeReply[182] = 0x80;
    nodeReply[190] = 1; // U1
    nodeReply[211] = 1; // bindIndex 1
    m.onArtNetPacket(nodeReply, { address: '2.0.0.10', port: 6454 });
    const nDev = m.devices.get('2.0.0.10')!;
    nDev.artnetPortWatch!['1:0'].lastActiveAt = Date.now() - 8000;
    nDev.artnetPortWatch!['1:0'].dropped = true;

    const repatched = Buffer.from(nodeReply);
    repatched[190] = 9; // repatch port 0 to U9
    m.onArtNetPacket(repatched, { address: '2.0.0.10', port: 6454 });
    expect(nDev.artnetPortWatch!['1:0'].universe).toBe(9);
    expect(nDev.artnetPortWatch!['1:0'].dropped).toBe(false);
  });

  it('tracks ArtTodData/ArtRdm fixtures and verifies Art-Net node config apply-after-write', async () => {
    const mon = new NetworkMonitor();
    const iface = makeSelfIface();
    const sentPayloads: Buffer[] = [];
    const m = mon as unknown as {
      running: boolean;
      iface: NetworkInterfaceInfo;
      localIps: Set<string>;
      listening: Record<string, boolean>;
      artSock: { send: (buf: Buffer, port: number, ip: string, cb?: () => void) => void } | null;
      ensureSelfDevice: (i: NetworkInterfaceInfo) => void;
      onArtNetPacket: (msg: Buffer, rinfo: { address: string; port: number }) => void;
    };
    m.running = true;
    m.iface = iface;
    m.localIps = new Set(['2.0.0.3']);
    m.listening = { artnet: true };
    m.ensureSelfDevice(iface);

    const nodeReply = Buffer.alloc(239);
    Buffer.from('Art-Net\0', 'ascii').copy(nodeReply, 0);
    nodeReply.writeUInt16LE(0x2100, 8);
    nodeReply[10] = 2;
    nodeReply[11] = 0;
    nodeReply[12] = 0;
    nodeReply[13] = 10;
    nodeReply[23] = 0x02; // RDM capable
    Buffer.from('CR061R-D\0', 'ascii').copy(nodeReply, 26);
    nodeReply[173] = 2;
    nodeReply[174] = 0x80;
    nodeReply[175] = 0x80;
    nodeReply[182] = 0x80;
    nodeReply[183] = 0x80;
    nodeReply[190] = 0;
    nodeReply[191] = 1;
    nodeReply[200] = 0;
    nodeReply[211] = 1;
    nodeReply[212] = 0x08; // 15-bit, no sACN
    m.onArtNetPacket(nodeReply, { address: '2.0.0.10', port: 6454 });

    // Simulate incoming ArtTodData + ArtRdm DEVICE_INFO + MODEL_DESC
    const todData = Buffer.alloc(28 + 6);
    Buffer.from('Art-Net\0', 'ascii').copy(todData, 0);
    todData.writeUInt16LE(0x8100, 8);
    todData[13] = 1;
    todData[20] = 1;
    todData[23] = 0;
    todData[27] = 1;
    Buffer.from([0x4d, 0x41, 0x01, 0x02, 0x03, 0x04]).copy(todData, 28);
    m.onArtNetPacket(todData, { address: '2.0.0.10', port: 6454 });

    const devInfoPd = Buffer.alloc(19);
    devInfoPd.writeUInt16BE(16, 10); // footprint
    devInfoPd.writeUInt16BE(33, 14); // DMX start address
    const rdmInfo = buildArtRdmPacket({
      net: 0,
      address: 0,
      destUid: '7a70:00000001',
      srcUid: '4d41:01020304',
      commandClass: 0x21, // GET_RESPONSE
      pid: 0x0060,
      paramData: devInfoPd,
    })!;
    m.onArtNetPacket(rdmInfo, { address: '2.0.0.10', port: 6454 });

    const devModel = buildArtRdmPacket({
      net: 0,
      address: 0,
      destUid: '7a70:00000001',
      srcUid: '4d41:01020304',
      commandClass: 0x21,
      pid: 0x0080,
      paramData: Buffer.from('Beam 230 7R\0', 'ascii'),
    })!;
    m.onArtNetPacket(devModel, { address: '2.0.0.10', port: 6454 });

    const nodeSnap = mon.snapshot().devices.find((d) => d.ip === '2.0.0.10')!;
    expect(nodeSnap.rdmFixtures).toHaveLength(1);
    expect(nodeSnap.rdmFixtures![0]).toMatchObject({
      uid: '4d41:01020304',
      port: 1,
      dmxAddress: 33,
      footprint: 16,
      model: 'Beam 230 7R',
    });

    // Mock socket: respond to final ArtPoll with updated universe & RDM disabled, but reject IN direction on P2
    m.artSock = {
      send: (buf, _port, _ip, cb) => {
        sentPayloads.push(Buffer.from(buf));
        if (buf.readUInt16LE(8) === 0x2000) {
          const updated = Buffer.from(nodeReply);
          updated[190] = 5; // P1 updated to U5
          updated[213] = 0x80; // P1 RDM disabled
          // P2 kept as OUT (0x80) even though IN was requested -> verify warning!
          setImmediate(() => m.onArtNetPacket(updated, { address: '2.0.0.10', port: 6454 }));
        }
        cb?.();
      },
    };

    const res = await mon.configureArtNetNode({
      ip: '2.0.0.10',
      ports: [
        { bindIndex: 1, port: 0, universeLow: 5, rdmEnabled: false },
        { bindIndex: 1, port: 1, direction: 'in', universeLow: 6 },
      ],
    });
    expect(res.ok).toBe(true);
    expect(res.verified).toBe(false);
    expect(res.warnings.some((w) => w.includes('P2 stayed OUT'))).toBe(true);
    expect(sentPayloads.some((b) => b.readUInt16LE(8) === 0x6000 && b[106] === 0xd0)).toBe(true); // AcRdmDisable0

    // DMX Test signal generator sends ArtDmx frames on target universe and sends a 0-level blackout frame on stop
    sentPayloads.length = 0;
    const started = mon.startArtNetDmxTest({
      ip: '2.0.0.10',
      universe: 5,
      mode: 'manual',
      startChannel: 1,
      channelCount: 4,
      level: 200,
      speedHz: 2,
    });
    expect(started).toBe(true);
    expect(sentPayloads.length).toBeGreaterThanOrEqual(1);
    const firstFrame = sentPayloads[0];
    expect(firstFrame.readUInt16LE(8)).toBe(0x5000);
    expect(firstFrame[14]).toBe(5);
    expect(firstFrame[18]).toBe(200);
    expect(firstFrame[21]).toBe(200);
    expect(firstFrame[22]).toBe(0);

    mon.stopArtNetDmxTest(true);
    const blackoutFrame = sentPayloads[sentPayloads.length - 1];
    expect(blackoutFrame.readUInt16LE(8)).toBe(0x5000);
    expect(blackoutFrame[18]).toBe(0);
    expect(blackoutFrame[21]).toBe(0);
  });
});
