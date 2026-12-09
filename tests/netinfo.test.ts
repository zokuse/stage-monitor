import { describe, expect, it } from 'vitest';
import {
  broadcastAddress,
  enumerateSweepHosts,
  intToIp,
  ipToInt,
  isLocallyAdministeredMac,
  isLoopbackIp,
  isUsablePeerIpv4,
  isValidIpv4,
  maskToPrefix,
  networkAddress,
  normalizeMac,
  normalizeMacOverrideKey,
  parseArpOutput,
  parsePingLatency,
  resolveDeviceVendor,
  sameSubnet,
} from '../src/main/engine/netinfo';

describe('IPv4 & subnet helpers', () => {
  it('converts between dotted IPv4 and unsigned 32-bit int', () => {
    expect(ipToInt('192.168.1.10')).toBe(0xc0a8010a);
    expect(intToIp(0xc0a8010a)).toBe('192.168.1.10');
    expect(ipToInt('255.255.255.0')).toBe(0xffffff00);
  });

  it('computes CIDR prefix, network, broadcast, and subnet equality', () => {
    expect(maskToPrefix('255.255.255.0')).toBe(24);
    expect(maskToPrefix('255.255.0.0')).toBe(16);
    expect(maskToPrefix('255.0.0.0')).toBe(8);
    expect(networkAddress('10.12.34.56', '255.255.255.0')).toBe('10.12.34.0');
    expect(broadcastAddress('10.12.34.56', '255.255.255.0')).toBe('10.12.34.255');
    expect(sameSubnet('10.12.34.56', '10.12.34.99', '255.255.255.0')).toBe(true);
    expect(sameSubnet('10.12.34.56', '10.12.35.99', '255.255.255.0')).toBe(false);
  });

  it('enumerates sweep hosts for /24, /28, and clamps /16 to local /24', () => {
    const slash24 = enumerateSweepHosts('192.168.10.5', '255.255.255.0');
    expect(slash24.partial).toBe(false);
    expect(slash24.scannedRange).toBe('192.168.10.0/24');
    expect(slash24.targets).toHaveLength(253); // 254 minus self
    expect(slash24.targets).not.toContain('192.168.10.5');
    expect(slash24.targets).not.toContain('192.168.10.0');
    expect(slash24.targets).not.toContain('192.168.10.255');

    const slash28 = enumerateSweepHosts('10.0.0.18', '255.255.255.240');
    expect(slash28.partial).toBe(false);
    expect(slash28.scannedRange).toBe('10.0.0.16/28');
    expect(slash28.targets).toHaveLength(13); // 14 hosts minus self

    const slash16 = enumerateSweepHosts('10.20.30.40', '255.255.0.0');
    expect(slash16.partial).toBe(true);
    expect(slash16.scannedRange).toBe('10.20.30.0/24');
    expect(slash16.targets).toHaveLength(253);
  });
});

describe('MAC normalization and ARP parsing', () => {
  it('normalizes MAC addresses and flags locally administered MACs', () => {
    expect(normalizeMac('AA-BB-CC-DD-EE-FF')).toBe('aa:bb:cc:dd:ee:ff');
    expect(normalizeMac('00:00:00:00:00:00')).toBeNull();
    expect(normalizeMac('ff:ff:ff:ff:ff:ff')).toBeNull();

    // 0x02 bit set in first octet => locally administered / random
    expect(isLocallyAdministeredMac('02:11:22:33:44:55')).toBe(true);
    expect(isLocallyAdministeredMac('da:a1:19:00:11:22')).toBe(true);
    expect(isLocallyAdministeredMac('00:11:22:33:44:55')).toBe(false);
  });

  it('parses Windows arp -a and Unix arp -an including duplicate IP entries', () => {
    const winSample = `
Interface: 192.168.1.50 --- 0xc
  Internet Address      Physical Address      Type
  192.168.1.1           00-11-22-33-44-55     dynamic
  192.168.1.20          aa-bb-cc-dd-ee-01     dynamic
  192.168.1.20          aa-bb-cc-dd-ee-02     dynamic
  192.168.1.255         ff-ff-ff-ff-ff-ff     static
`;
    const winParsed = parseArpOutput(winSample);
    expect(winParsed).toEqual([
      { ip: '192.168.1.1', mac: '00:11:22:33:44:55', interfaceIp: '192.168.1.50' },
      { ip: '192.168.1.20', mac: 'aa:bb:cc:dd:ee:01', interfaceIp: '192.168.1.50' },
      { ip: '192.168.1.20', mac: 'aa:bb:cc:dd:ee:02', interfaceIp: '192.168.1.50' },
    ]);

    const multiNicWin = `
Interface: 192.168.1.50 --- 0xa
  192.168.1.1           00-11-22-33-44-55     dynamic
Interface: 192.168.1.51 --- 0xb
  192.168.1.1           00-11-22-33-44-55     dynamic
`;
    expect(parseArpOutput(multiNicWin)).toEqual([
      { ip: '192.168.1.1', mac: '00:11:22:33:44:55', interfaceIp: '192.168.1.50' },
      { ip: '192.168.1.1', mac: '00:11:22:33:44:55', interfaceIp: '192.168.1.51' },
    ]);

    const unixSample = `
? (10.0.0.1) at 0:1a:2b:3c:4d:5e on en0 ifscope [ethernet]
? (10.0.0.2) at (incomplete) on en0 ifscope [ethernet]
? (10.0.0.5) at 00:50:c2:11:22:33 [ether] on eth0
`;
    const unixParsed = parseArpOutput(unixSample);
    expect(unixParsed).toEqual([
      { ip: '10.0.0.1', mac: '00:1a:2b:3c:4d:5e', interfaceName: 'en0' },
      { ip: '10.0.0.5', mac: '00:50:c2:11:22:33', interfaceName: 'eth0' },
    ]);
  });

  it('validates IPv4 octets strictly and parses localized ping latencies', () => {
    expect(isValidIpv4('2.0.0.1')).toBe(true);
    expect(isValidIpv4('255.255.255.255')).toBe(true);
    expect(isValidIpv4('999.0.0.1')).toBe(false);
    expect(isValidIpv4('2.0.0')).toBe(false);
    expect(isValidIpv4('1.2..4')).toBe(false);
    expect(isValidIpv4('1. 2.3.4')).toBe(false);

    expect(isLoopbackIp('127.0.0.1')).toBe(true);
    expect(isLoopbackIp('127.10.0.1')).toBe(true);
    expect(isLoopbackIp('10.0.0.1')).toBe(false);
    expect(isUsablePeerIpv4('2.0.0.4')).toBe(true);
    expect(isUsablePeerIpv4('127.0.0.1')).toBe(false);
    expect(isUsablePeerIpv4('0.0.0.0')).toBe(false);
    expect(isUsablePeerIpv4('224.0.0.251')).toBe(false);
    expect(isUsablePeerIpv4('255.255.255.255')).toBe(false);

    expect(parsePingLatency('Reply from 2.0.0.1: bytes=32 time=12ms TTL=64')).toBe(12);
    expect(parsePingLatency('Reply from 2.0.0.1: bytes=32 time<1ms TTL=64')).toBe(1);
    expect(parsePingLatency('Balasan dari 2.0.0.1: bita=32 waktu=3ms TTL=64')).toBe(3);
    expect(parsePingLatency('Balasan dari 2.0.0.1: bita=32 waktu<1md TTL=64')).toBe(1);
    expect(parsePingLatency('Antwort von 2.0.0.1: Bytes=32 Zeit=5ms TTL=64')).toBe(5);
    expect(parsePingLatency('Request timed out.')).toBeNull();
  });

  it('normalizes MAC and OUI override keys and resolves custom vendor precedence', () => {
    expect(normalizeMacOverrideKey('00-00-ED')).toBe('00:00:ed');
    expect(normalizeMacOverrideKey('0000ed')).toBe('00:00:ed');
    expect(normalizeMacOverrideKey('00:00:ED:12:34:56')).toBe('00:00:ed:12:34:56');
    expect(normalizeMacOverrideKey('invalid')).toBeNull();
    expect(normalizeMacOverrideKey('00:00:00:00:00:00')).toBeNull();

    // Without overrides, 00:00:ed:* resolves via oui-data to APRIL
    const baseline = resolveDeviceVendor('00:00:ed:12:34:56');
    expect(baseline.vendor).toBe('APRIL');
    expect(baseline.overridden).toBe(false);

    // 3-byte OUI prefix overrides APRIL for all matching nodes
    const overrides = {
      '00:00:ed': 'ShowLED OEM Art-Net Node',
      '00:00:ed:aa:bb:cc': 'Stage Right Node #2',
      '02:11:22': 'Custom Virtual NIC',
    };
    expect(resolveDeviceVendor('00:00:ed:12:34:56', overrides)).toEqual({
      vendor: 'ShowLED OEM Art-Net Node',
      isRandomMac: false,
      overridden: true,
    });

    // Exact 6-byte MAC takes precedence over 3-byte OUI prefix
    expect(resolveDeviceVendor('00:00:ed:aa:bb:cc', overrides)).toEqual({
      vendor: 'Stage Right Node #2',
      isRandomMac: false,
      overridden: true,
    });

    // Override supersedes "Private / Randomized MAC" label on locally administered MACs
    expect(resolveDeviceVendor('02:11:22:33:44:55', overrides)).toEqual({
      vendor: 'Custom Virtual NIC',
      isRandomMac: true,
      overridden: true,
    });
    expect(resolveDeviceVendor('02:99:88:77:66:55', overrides)).toEqual({
      vendor: 'Private / Randomized MAC',
      isRandomMac: true,
      overridden: false,
    });
  });

  it('parses European comma-decimal ping latencies accurately', () => {
    expect(parsePingLatency('Réponse de 10.0.0.5 : octets=32 temps=0,42 ms TTL=64')).toBeCloseTo(0.4, 2);
    expect(parsePingLatency('64 bytes from 10.0.0.5: icmp_seq=1 ttl=64 time=12,8 ms')).toBeCloseTo(12.8, 2);
  });
});
