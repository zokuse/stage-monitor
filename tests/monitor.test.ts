import { describe, expect, it } from 'vitest';
import { classifyDevice } from '../src/main/engine/classifier';
import { NetworkMonitor } from '../src/main/engine/monitor';
import { parseArpOutput } from '../src/main/engine/netinfo';
import type { NetworkInterfaceInfo } from '../src/shared/types';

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
});
