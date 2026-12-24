import dgram, { type Socket } from 'dgram';
import { EventEmitter } from 'events';
import mdnsFactory from 'multicast-dns';
import type {
  ArtNetDmxTestConfig,
  ArtNetFlow,
  ArtNetIpConfigPatch,
  ArtNetNodeConfigPatch,
  ArtNetNodeApplyResult,
  ArtNetPortInfo,
  ArtTimecodeInfo,
  CheckOptions,
  CheckProgress,
  CitpPeer,
  DiscoveredDevice,
  DiscoveredSwitch,
  DmxFrame,
  DmxSubscription,
  EngineEvent,
  KinetFlow,
  MonitorSnapshot,
  NetworkInterfaceInfo,
  OscFlow,
  PortCheckResult,
  ProtocolStat,
  PsnFlow,
  PtpClockInfo,
  RdmFixture,
  SacnDiscoveryInfo,
  SacnFlow,
  SapStream,
  ScanMeta,
  SwitchTarget,
  TimecodeSnapshot,
} from '../../shared/types';
import { classifyDevice, isLightingConsoleDevice } from './classifier';
import { evaluateDiagnostics } from './diagnostics';
import {
  hostsAroundForAddress,
  isLoopbackIp,
  isUsablePeerIpv4,
  isValidIpv4,
  listInterfaces,
  normalizeMac,
  normalizeMacOverrideKey,
  pingOnce,
  pingSweep,
  readArp,
  resolveDeviceVendor,
  sameSubnet,
} from './netinfo';
import {
  ARTNET_ADDRESS_CMD,
  ARTNET_OP_NAMES,
  ARTNET_STYLE_MAP,
  artNetOpCode,
  buildArtAddress,
  buildArtDmx,
  buildArtInput,
  buildArtIpProg,
  buildArtIpProgQuery,
  buildArtPoll,
  buildArtRdmPacket,
  buildArtTodControl,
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
  readCString,
  sacnMulticastGroup,
} from './protocols';
import { probeSnmpHello, SwitchWatcher } from './snmp';

const DEFAULT_OSC_PORTS = [7000, 7001, 8000, 8001, 9000, 9001, 53000, 53001];
const RESERVED_UDP_PORTS = new Set([6454, 5568, 319, 320, 5353, 4809, 6038, 9875, 56565]);
const STOP_AFTER_MS = 3000;
const OFFLINE_AFTER_MS = 7000;
const DANTE_OFFLINE_MS = 15000;
const PROBE_INTERVAL_MS = 3000;
const PROBE_MISS_THRESHOLD = 2;
const PROBE_CONCURRENCY = 8;

const DANTE_MDNS_SERVICES = ['_netaudio-arc._udp.local', '_netaudio-chan._udp.local'];
const OTHER_MDNS_SERVICES = [
  '_apple-midi._udp.local',
  '_osc._udp.local',
  '_ndi._tcp.local',
  '_qlab._tcp.local',
  '_ravenna_session._sub._rtsp._tcp.local',
];
const MDNS_SERVICE_RX =
  /(?:^|\.)_(netaudio-[a-z]+|apple-midi|osc)\._udp\.local$|(?:^|\.)_(ndi|qlab)\._tcp\.local$|_ravenna_session\._sub\._rtsp\._tcp\.local$/;

interface ProtocolCatalogEntry {
  key: string;
  where: string;
  listen: string[] | null;
  dept: MonitorSnapshot['protocols'][number]['dept'];
  port?: number;
  label?: string;
}

const PROTOCOL_CATALOG: ProtocolCatalogEntry[] = [
  { key: 'Art-Net', where: 'UDP 6454 · broadcast + unicast', listen: ['artnet'], dept: 'lighting', port: 6454, label: 'Lighting DMX / Discovery' },
  { key: 'sACN', where: 'UDP 5568 · multicast 239.255.x.x', listen: ['sacn'], dept: 'lighting', port: 5568, label: 'Streaming ACN Lighting' },
  { key: 'KiNET', where: 'UDP 6038 · broadcast', listen: ['kinet'], dept: 'lighting', port: 6038, label: 'Color Kinetics LED' },
  { key: 'PSN', where: 'UDP 56565 · 236.10.10.10', listen: ['psn'], dept: 'video', port: 56565, label: 'PosiStageNet Tracking' },
  { key: 'CITP', where: 'UDP 4809 · 224.0.0.180', listen: ['citp'], dept: 'video', port: 4809, label: 'Console & Media Server Discovery' },
  { key: 'OSC', where: 'UDP to this computer', listen: null, dept: 'video' },
  { key: 'Dante clock (PTPv1)', where: 'UDP 319/320 · 224.0.1.129', listen: ['ptp319', 'ptp320'], dept: 'sound', port: 319, label: 'PTP Event' },
  { key: 'AES67 clock (PTPv2)', where: 'UDP 319/320 · 224.0.1.129', listen: ['ptp319', 'ptp320'], dept: 'sound', port: 320, label: 'PTP General' },
  { key: 'AES67 / Ravenna (SAP)', where: 'UDP 9875 · 239.255.255.255', listen: ['sap'], dept: 'sound', port: 9875, label: 'SAP/SDP Audio Streams' },
  { key: 'mDNS (Dante, NDI, QLab, MIDI)', where: 'UDP 5353 · 224.0.0.251', listen: ['mdns'], dept: 'network', port: 5353, label: 'mDNS Discovery' },
];

interface InternalStat {
  count: number;
  rate: number;
  total: number;
  last: number;
  sources: Set<string>;
  ops: Record<string, number>;
}

interface InternalArtNetFlow extends Omit<ArtNetFlow, 'age'> {
  lastSeq: number | null;
}

interface InternalSacnFlow extends Omit<SacnFlow, 'age'> {}
interface InternalOscFlow extends Omit<OscFlow, 'age'> {}
interface InternalPtpClock extends Omit<PtpClockInfo, 'age'> {}

interface InternalArtNetPortWatch {
  everActive: boolean;
  lastActiveAt: number;
  dropped: boolean;
  universe: number;
  rawOutputActive?: boolean;
  ignoreBcastBefore?: number;
}

interface InternalDevice extends Omit<DiscoveredDevice, 'department' | 'kind' | 'displayName'> {
  artnetPortsMap?: Record<string, ArtNetPortInfo>;
  artnetPortWatch?: Record<string, InternalArtNetPortWatch>;
  artnetLastReply?: number;
  consoleLastDmxAt?: number;
  consoleDmxStopLogged?: boolean;
  nameTries?: number;
  snmpAt?: number;
  snmpTries?: number;
  probeHistory?: Array<number | null>;
}

function sortArtNetPorts(portsMap: Record<string, ArtNetPortInfo>): ArtNetPortInfo[] {
  return Object.entries(portsMap)
    .map(([key, port]) => ({ key, port }))
    .sort((a, b) => a.port.bindIndex - b.port.bindIndex || a.port.port - b.port.port)
    .map((x) => x.port);
}

export class NetworkMonitor extends EventEmitter {
  private running = false;
  private sessionGen = 0;
  private abortedControllers = new WeakSet<AbortController>();
  private startedAt: number | null = null;
  private iface: NetworkInterfaceInfo | null = null;
  private allInterfaces: NetworkInterfaceInfo[] = [];
  private localIps = new Set<string>();
  private localMacs = new Set<string>();
  private devices = new Map<string, InternalDevice>();
  private scan: ScanMeta | null = null;
  private events: EngineEvent[] = [];
  private timers: NodeJS.Timeout[] = [];
  private timeouts: NodeJS.Timeout[] = [];
  private lastSnapshotEmitAt = 0;
  private sockets: Socket[] = [];
  private artSock: Socket | null = null;
  private sacnSock: Socket | null = null;
  private ptpSocks: Socket[] = [];
  private psnSock: Socket | null = null;
  private citpSock: Socket | null = null;
  private sapSock: Socket | null = null;
  private mdns: ReturnType<typeof mdnsFactory> | null = null;
  private mdnsInstances = new Map<
    string,
    { service: string; target?: string; port?: number; txt?: Record<string, string>; lastSeen: number }
  >();
  private mdnsHosts = new Map<string, { ip: string; lastSeen: number }>();
  private sacnDesiredUniverses = new Set<number>();
  private sacnJoined = new Set<number>();
  private multicastRetryTimer: NodeJS.Timeout | null = null;
  private oscPorts: number[] = [...DEFAULT_OSC_PORTS];
  private sacnUniverseLimit = 256;

  private listening: Record<string, boolean> = {};
  private listenErrorCodes: Record<string, string> = {};
  private listenErrors: Record<string, string> = {};
  private stats = new Map<string, InternalStat>();

  private artnetFlows = new Map<string, InternalArtNetFlow>();
  private artTimecode = new Map<string, { src: string; tc: string; fps: string; last: number; stopped: boolean }>();
  private sacnFlows = new Map<string, InternalSacnFlow>();
  private sacnDiscovery = new Map<string, { ip: string; cid: string; name: string; universes: number[]; t: number }>();
  private oscFlows = new Map<string, InternalOscFlow>();
  private ptpClocks = new Map<string, InternalPtpClock>();
  private psnFlows = new Map<string, { src: string; name: string | null; trackers: number; last: number }>();
  private citpPeers = new Map<string, { src: string; kind: string; name: string; state: string; last: number }>();
  private kinetFlows = new Map<string, { src: string; types: Record<string, number>; last: number }>();
  private sapStreams = new Map<string, { origin: string; name: string; group: string | null; port: number | null; format: string | null; last: number }>();

  private watchedIps = new Set<string>();
  private rackLinkedIps = new Set<string>();
  private customLabels = new Map<string, string>();
  private vendorOverrides = new Map<string, string>();
  private showMode = false;
  private checkController: AbortController | null = null;
  private arpBusy = false;
  private probeBusy = false;
  private sweepBusy = false;
  private namesBusy = false;
  private ifaceBusy = false;
  private adapterOffline = false;
  private eventSeq = 0;

  private dmxSub: DmxSubscription | null = null;
  private dmxLatestFrame: DmxFrame | null = null;
  private dmxLastEmittedChannels: Uint8Array | null = null;
  private dmxLastEmitAt = 0;
  private dmxDirty = false;
  private dmxEmitTimer: NodeJS.Timeout | null = null;
  private dmxEmittedOnce = false;

  private nodeRdmFixtures = new Map<string, Map<string, RdmFixture>>();
  private rdmCapableIps = new Set<string>();
  private artnetIpProgReplied = new Set<string>();
  private artReplyWaiters = new Map<string, Array<() => void>>();
  private ipProgReplyWaiters = new Map<string, Array<() => void>>();
  private rdmInfoQueriedAt = new Map<string, number>();
  private rdmTxSeq = 1;

  private artDmxTestTimer: NodeJS.Timeout | null = null;
  private artDmxTestCfg: ArtNetDmxTestConfig | null = null;
  private artDmxTestSeq = 1;
  private artDmxTestPhase = 0;
  private artDmxTestBuf = new Uint8Array(512);

  private timecode: TimecodeSnapshot = {
    mtc: [],
    midiInputs: [],
    midiError: null,
    ltc: null,
  };

  private switchWatch = new SwitchWatcher(
    () => this.emitSnapshot(),
    (sev, msg) => this.log(sev, msg),
    (ip, state) => {
      if (this.running && state.ok) {
        this.recordSnmpDevice(ip, {
          name: state.name || '',
          descr: state.descr || '',
          isHttp: state.mode === 'tplink-http',
        });
      }
    },
  );

  public setShowMode(enabled: boolean): void {
    this.showMode = Boolean(enabled);
    this.emitSnapshot();
  }

  public isShowMode(): boolean {
    return this.showMode;
  }

  private timecodeStructuralKey(tc: TimecodeSnapshot): string {
    const mtc = tc.mtc.map(
      (m) => `${m.name}|${m.seen ? 1 : 0}|${m.running ? 1 : 0}|${m.fps ?? ''}|${m.jumpsRecent}`,
    );
    const l = tc.ltc;
    const ltcKey = l
      ? `${l.enabled ? 1 : 0}|${l.deviceId}|${l.channel}|${l.running ? 1 : 0}|${l.fps ?? ''}|${l.df ? 1 : 0}|${l.jumpsRecent}|${l.level > 0.01 ? 1 : 0}|${l.listenSecs > 3 ? 1 : 0}`
      : 'none';
    return `${tc.midiError ?? ''};${tc.midiInputs.join(',')};${mtc.join(',')};${ltcKey}`;
  }

  public setTimecodeState(tc: TimecodeSnapshot): void {
    const prevKey = this.timecodeStructuralKey(this.timecode);
    const nextKey = this.timecodeStructuralKey(tc);
    this.timecode = tc;
    if (this.running && prevKey !== nextKey) {
      this.emitSnapshot();
    }
  }

  public setSwitches(list: SwitchTarget[]): void {
    this.switchWatch.setTargets(list);
  }

  public acknowledgeSwitchPort(ip: string, portNum?: number): boolean {
    return this.switchWatch.acknowledgePortDown(ip, portNum);
  }

  public log(severity: EngineEvent['severity'], message: string, emitNow = false): void {
    const entry: EngineEvent = {
      id: `ev-${Date.now()}-${++this.eventSeq}`,
      timestamp: Date.now(),
      severity,
      message,
    };
    this.events.push(entry);
    if (this.events.length > 500) {
      this.events.shift();
    }
    if (emitNow) {
      this.emitSnapshot();
    }
  }

  public clearEvents(): void {
    this.events = [];
    this.emitSnapshot();
  }

  private emitDmxFrameNow(frame: DmxFrame): void {
    const ch = frame.channels;
    if (!this.dmxLastEmittedChannels) {
      this.dmxLastEmittedChannels = new Uint8Array(512);
    }
    for (let i = 0; i < 512; i++) {
      this.dmxLastEmittedChannels[i] = ch[i] || 0;
    }
    this.dmxLastEmitAt = Date.now();
    this.dmxDirty = false;
    this.emit('dmxFrame', frame);
  }

  private pushDmxTap(frame: DmxFrame): void {
    this.dmxLatestFrame = frame;
    if (!this.dmxEmittedOnce) {
      this.dmxEmittedOnce = true;
      this.emitDmxFrameNow(frame);
    } else {
      this.dmxDirty = true;
    }
  }

  public subscribeDmx(sub: DmxSubscription): void {
    this.dmxSub = { ...sub };
    this.dmxLatestFrame = null;
    this.dmxLastEmittedChannels = null;
    this.dmxLastEmitAt = 0;
    this.dmxDirty = false;
    this.dmxEmittedOnce = false;
    if (sub.protocol === 'sacn' && this.running) {
      this.joinSacnUniverse(sub.universe);
    }
    if (!this.dmxEmitTimer) {
      this.dmxEmitTimer = setInterval(() => {
        if (!this.dmxDirty || !this.dmxLatestFrame) return;
        const frame = this.dmxLatestFrame;
        const prev = this.dmxLastEmittedChannels;
        let changed = !prev;
        if (prev) {
          const ch = frame.channels;
          for (let i = 0; i < 512; i++) {
            if (prev[i] !== (ch[i] || 0)) {
              changed = true;
              break;
            }
          }
        }
        if (!changed && Date.now() - this.dmxLastEmitAt < 500) {
          this.dmxDirty = false;
          return;
        }
        this.emitDmxFrameNow(frame);
      }, 50);
    }
  }

  public unsubscribeDmx(): void {
    this.dmxSub = null;
    this.dmxLatestFrame = null;
    this.dmxLastEmittedChannels = null;
    this.dmxLastEmitAt = 0;
    this.dmxDirty = false;
    this.dmxEmittedOnce = false;
    if (this.dmxEmitTimer) {
      clearInterval(this.dmxEmitTimer);
      this.dmxEmitTimer = null;
    }
  }

  private resetRuntimeState(): void {
    this.devices.clear();
    this.scan = null;
    this.listening = {};
    this.listenErrorCodes = {};
    this.listenErrors = {};
    this.stats.clear();
    this.artnetFlows.clear();
    this.artTimecode.clear();
    this.sacnFlows.clear();
    this.sacnDiscovery.clear();
    this.oscFlows.clear();
    this.ptpClocks.clear();
    this.psnFlows.clear();
    this.citpPeers.clear();
    this.kinetFlows.clear();
    this.sapStreams.clear();
    this.mdnsInstances.clear();
    this.mdnsHosts.clear();
    this.sacnDesiredUniverses.clear();
    this.sacnJoined.clear();
    this.artSock = null;
    this.sacnSock = null;
    this.ptpSocks = [];
    this.psnSock = null;
    this.citpSock = null;
    this.sapSock = null;
    this.prevArtCounts.clear();
    this.prevSacnCounts.clear();
    this.prevOscCounts.clear();
    this.arpBusy = false;
    this.probeBusy = false;
    this.sweepBusy = false;
    this.namesBusy = false;
    this.ifaceBusy = false;
    this.adapterOffline = false;
    this.stopArtNetDmxTest(false);
    this.nodeRdmFixtures.clear();
    this.rdmCapableIps.clear();
    this.artnetIpProgReplied.clear();
    this.rdmInfoQueriedAt.clear();
    for (const list of this.artReplyWaiters.values()) {
      for (const resolve of list) resolve();
    }
    this.artReplyWaiters.clear();
    for (const list of this.ipProgReplyWaiters.values()) {
      for (const resolve of list) resolve();
    }
    this.ipProgReplyWaiters.clear();
    this.unsubscribeDmx();
  }

  private refreshLocalIdentities(interfaces: NetworkInterfaceInfo[]): void {
    const ips = new Set<string>();
    const macs = new Set<string>();
    for (const i of interfaces) {
      ips.add(i.address);
      for (const sub of i.extraSubnets) ips.add(sub.address);
      const norm = normalizeMac(i.mac);
      if (norm) macs.add(norm);
    }
    this.localIps = ips;
    this.localMacs = macs;
  }

  private normalizePeerIp(rawIp: string): string | null {
    if (!rawIp || !isValidIpv4(rawIp)) return null;
    if (isLoopbackIp(rawIp) || this.localIps.has(rawIp)) {
      return this.iface ? this.iface.address : null;
    }
    if (!isUsablePeerIpv4(rawIp)) return null;
    return rawIp;
  }

  private normalizePayloadIp(payloadIp: string, rinfoAddr: string): string | null {
    const senderLocal = isLoopbackIp(rinfoAddr) || this.localIps.has(rinfoAddr);
    if (payloadIp && payloadIp !== '0.0.0.0' && isValidIpv4(payloadIp)) {
      if (isLoopbackIp(payloadIp) || this.localIps.has(payloadIp)) {
        return senderLocal && this.iface ? this.iface.address : this.normalizePeerIp(rinfoAddr);
      }
      if (isUsablePeerIpv4(payloadIp)) return payloadIp;
    }
    return this.normalizePeerIp(rinfoAddr);
  }

  public async start(
    ifaceName: string,
    options?: CheckOptions,
  ): Promise<{ ok: boolean; iface?: NetworkInterfaceInfo; error?: string }> {
    await this.stop();
    const gen = ++this.sessionGen;
    this.resetRuntimeState();
    this.switchWatch.resetData();

    const interfaces = await listInterfaces();
    if (this.sessionGen !== gen) {
      return { ok: false, error: 'Monitor start superseded.' };
    }
    this.allInterfaces = interfaces;
    this.refreshLocalIdentities(interfaces);

    const sepIdx = ifaceName.indexOf('|');
    const keyName = sepIdx >= 0 ? ifaceName.slice(0, sepIdx) : ifaceName;
    const keyAddr = sepIdx >= 0 ? ifaceName.slice(sepIdx + 1) : '';
    const selected =
      (keyAddr
        ? interfaces.find((i) => i.name === keyName && i.address === keyAddr) ||
          interfaces.find((i) => i.address === keyAddr)
        : undefined) ||
      interfaces.find((i) => i.name === keyName && !i.isLinkLocal) ||
      interfaces.find((i) => i.name === keyName) ||
      interfaces[0];

    if (!selected) {
      this.log('problem', 'No usable IPv4 network interface found.');
      return {
        ok: false,
        error: 'No active IPv4 network adapter was found. Connect an Ethernet cable or Wi-Fi network and refresh.',
      };
    }

    this.iface = selected;
    this.running = true;
    this.startedAt = Date.now();
    this.sacnUniverseLimit = Math.max(1, Math.min(1000, Number(options?.sacnUniverses) || 256));

    const extraOsc = [...(options?.oscPorts || []), ...(options?.extraPorts || [])];
    this.oscPorts = Array.from(new Set([...DEFAULT_OSC_PORTS, ...extraOsc])).filter(
      (p) => Number.isInteger(p) && p > 0 && p < 65536 && !RESERVED_UDP_PORTS.has(p),
    );

    this.ensureSelfDevice(selected);
    this.openListeners();
    this.switchWatch.setAdapterOffline(false);
    this.switchWatch.start();

    this.timers.push(setInterval(() => this.sendArtPoll(), 2500));
    this.timers.push(setInterval(() => this.queryMdns(), 3000));
    this.timers.push(setInterval(() => this.tick(), 1000));
    this.timers.push(setInterval(() => void this.pollArp(), 15000));
    this.timers.push(setInterval(() => void this.probeDevices(), PROBE_INTERVAL_MS));
    this.timers.push(setInterval(() => void this.readSnmpNames(), 30000));
    this.timers.push(setInterval(() => void this.refreshInterfaces(), 1500));
    this.timers.push(
      setInterval(() => {
        if (this.adapterOffline) return;
        for (const d of this.devices.values()) {
          if (d.artnet && !d.mask && !d.isSelf) {
            this.askArtIpProg(d.ip);
          }
        }
      }, 15000),
    );

    this.timeouts.push(
      setTimeout(() => {
        if (this.running && !this.adapterOffline) {
          this.sendArtPoll();
          this.queryMdns();
        }
      }, 150),
    );

    this.timeouts.push(
      setTimeout(() => {
        if (this.running && !this.adapterOffline) {
          void this.readSnmpNames();
        }
      }, 6000),
    );

    this.log('info', `Listening on ${selected.label} (${selected.address}/${selected.prefix})`);
    this.emitSnapshot();
    return { ok: true, iface: selected };
  }

  public async stop(): Promise<void> {
    this.sessionGen++;
    this.cancelCheck();
    this.running = false;
    if (this.multicastRetryTimer) {
      clearTimeout(this.multicastRetryTimer);
      this.multicastRetryTimer = null;
    }
    for (const t of this.timers) {
      clearInterval(t);
    }
    this.timers = [];
    for (const t of this.timeouts) {
      clearTimeout(t);
    }
    this.timeouts = [];
    for (const s of this.sockets) {
      try {
        s.close();
      } catch {
        // ignore
      }
    }
    this.sockets = [];
    if (this.mdns) {
      try {
        this.mdns.destroy();
      } catch {
        // ignore
      }
      this.mdns = null;
    }
    this.switchWatch.stop();
    this.unsubscribeDmx();
  }

  public cancelCheck(): void {
    if (this.checkController) {
      this.abortedControllers.add(this.checkController);
      this.checkController.abort();
      this.checkController = null;
    }
  }

  public setDeviceWatched(ip: string, watched: boolean): boolean {
    if (!isValidIpv4(ip)) return false;
    if (watched) {
      this.watchedIps.add(ip);
    } else {
      this.watchedIps.delete(ip);
    }
    const dev = this.devices.get(ip);
    if (dev) {
      dev.watched = watched;
      if (!watched) {
        dev.missedProbes = 0;
      }
      this.log('info', `${watched ? 'Pinned' : 'Unpinned'} ${dev.label || ip} ${watched ? 'to' : 'from'} watchlist`);
      this.emitSnapshot();
    }
    return true;
  }

  public setRackIps(ips: string[]): boolean {
    const next = new Set(
      (ips || []).filter((ip) => typeof ip === 'string' && isValidIpv4(ip)),
    );
    let added = false;
    for (const ip of next) {
      if (!this.rackLinkedIps.has(ip)) added = true;
    }
    this.rackLinkedIps = next;
    if (added && this.running) {
      void this.probeDevices();
    }
    return true;
  }

  public setDeviceLabel(ip: string, label: string): boolean {
    const clean = label.trim().slice(0, 64);
    if (clean) {
      this.customLabels.set(ip, clean);
    } else {
      this.customLabels.delete(ip);
    }
    const dev = this.devices.get(ip);
    if (dev) {
      dev.label = clean;
      this.emitSnapshot();
    }
    return true;
  }

  public syncShowMeta(
    watchedIps: string[],
    deviceLabels: Record<string, string>,
    vendorOverrides?: Record<string, string>,
  ): void {
    this.watchedIps = new Set(
      (watchedIps || []).filter((ip) => typeof ip === 'string' && isValidIpv4(ip)),
    );
    const nextLabels = new Map<string, string>();
    if (deviceLabels && typeof deviceLabels === 'object') {
      for (const [ip, raw] of Object.entries(deviceLabels)) {
        if (typeof ip === 'string' && typeof raw === 'string') {
          const clean = raw.trim().slice(0, 64);
          if (clean) nextLabels.set(ip, clean);
        }
      }
    }
    this.customLabels = nextLabels;

    if (vendorOverrides !== undefined) {
      const nextOverrides = new Map<string, string>();
      if (vendorOverrides && typeof vendorOverrides === 'object') {
        for (const [rawKey, rawVal] of Object.entries(vendorOverrides)) {
          if (typeof rawKey !== 'string' || typeof rawVal !== 'string') continue;
          const key = normalizeMacOverrideKey(rawKey);
          const val = rawVal.trim().slice(0, 64);
          if (key && val) nextOverrides.set(key, val);
        }
      }
      this.vendorOverrides = nextOverrides;
    }

    for (const dev of this.devices.values()) {
      dev.watched = this.watchedIps.has(dev.ip);
      if (!dev.watched) dev.missedProbes = 0;
      if (!dev.isSelf) {
        dev.label = this.customLabels.get(dev.ip) ?? '';
      } else {
        dev.label = this.customLabels.get(dev.ip) ?? (dev.label || 'This Computer');
      }
      if (dev.mac) {
        const res = resolveDeviceVendor(dev.mac, this.vendorOverrides, dev.isSelf);
        dev.isRandomMac = res.isRandomMac;
        dev.vendor = res.vendor;
      }
    }
    if (this.running) {
      this.emitSnapshot();
    }
  }

  public async sweepSnmp(force = true, community?: string): Promise<DiscoveredSwitch[]> {
    if (!this.running || !this.iface || this.sweepBusy) return [];
    const gen = this.sessionGen;
    this.sweepBusy = true;
    const foundIps: string[] = [];
    const customComm = String(community || '').trim().slice(0, 64) || undefined;

    try {
      const candidates = new Set<string>();
      for (const ip of hostsAroundForAddress(this.iface.address, this.iface.netmask)) {
        if (!this.localIps.has(ip)) candidates.add(ip);
      }
      for (const extra of this.iface.extraSubnets) {
        if (extra.address.startsWith('169.254.')) continue;
        for (const ip of hostsAroundForAddress(extra.address, extra.netmask)) {
          if (!this.localIps.has(ip)) candidates.add(ip);
        }
      }

      const targets = Array.from(candidates);
      let idx = 0;

      const worker = async (): Promise<void> => {
        while (idx < targets.length && this.running && this.sessionGen === gen) {
          const ip = targets[idx++];
          const existing = this.devices.get(ip);
          if (!force && existing?.snmpName && Date.now() - (existing.snmpAt || 0) < 120000) {
            foundIps.push(ip);
            continue;
          }
          const hit = await probeSnmpHello(ip, customComm, (errIp, err) => {
            if (this.running && this.sessionGen === gen) {
              this.recordBadSnmp(errIp, err);
            }
          });
          if (!this.running || this.sessionGen !== gen) return;
          if (hit) {
            this.recordSnmpDevice(ip, hit);
            foundIps.push(ip);
          }
        }
      };

      await Promise.all(Array.from({ length: 48 }, worker));
    } finally {
      if (this.sessionGen === gen) {
        this.sweepBusy = false;
      }
    }

    if (!this.running || this.sessionGen !== gen) return [];

    return foundIps.map((ip) => {
      const d = this.devices.get(ip);
      return {
        ip,
        name: d?.snmpName || null,
        descr: d?.snmpDescr || null,
        community: d?.snmpCommunity || 'public',
      };
    });
  }

  public async runCheck(
    onProgress?: (progress: CheckProgress) => void,
    options?: CheckOptions,
  ): Promise<MonitorSnapshot> {
    const res = await this.runCheckChecked(onProgress, options);
    return res.snapshot;
  }

  public async runCheckChecked(
    onProgress?: (progress: CheckProgress) => void,
    options?: CheckOptions,
  ): Promise<{ snapshot: MonitorSnapshot; canceled: boolean }> {
    if (!this.running || !this.iface) {
      throw new Error('Monitor has not been started');
    }

    this.cancelCheck();
    const gen = this.sessionGen;
    const controller = new AbortController();
    this.checkController = controller;

    const isAborted = () =>
      this.abortedControllers.has(controller) ||
      controller.signal.aborted ||
      !this.running ||
      this.sessionGen !== gen;

    const report = (p: CheckProgress) => onProgress?.(p);
    const startedAt = Date.now();

    // Step 1: Adapter & UDP status
    report({ step: 'adapter', status: 'running', detail: `Checking ${this.iface.label}...` });
    this.allInterfaces = await listInterfaces();
    if (isAborted()) {
      return { snapshot: this.snapshot(), canceled: true };
    }
    const prevIfaceIp = this.iface.address;
    const prevIfaceMask = this.iface.netmask;
    const refreshed =
      this.allInterfaces.find(
        (i) => i.name === this.iface?.name && i.address === this.iface?.address,
      ) ||
      this.allInterfaces.find((i) => i.name === this.iface?.name) ||
      this.iface;
    this.iface = refreshed;
    this.refreshLocalIdentities(this.allInterfaces);
    if (refreshed.address !== prevIfaceIp || refreshed.netmask !== prevIfaceMask) {
      if (refreshed.address !== prevIfaceIp) {
        this.devices.delete(prevIfaceIp);
      }
      this.rejoinAllMulticast(refreshed.address);
      this.openMdns(refreshed.address);
    }
    this.ensureSelfDevice(this.iface);
    this.sendArtPoll();
    this.queryMdns();

    report({
      step: 'adapter',
      status: 'done',
      detail: `${this.iface.address}/${this.iface.prefix}`,
    });

    // Step 2: Port listeners summary (derived from live bound sockets)
    report({ step: 'ports', status: 'running', detail: 'Verifying show-protocol UDP listeners...' });
    const ports = this.buildPortChecks();
    const issuesCount = ports.filter((p) => p.status !== 'free').length;
    report({
      step: 'ports',
      status: 'done',
      detail: issuesCount > 0 ? `${issuesCount} port notice(s)` : 'All show listeners active',
    });

    // Step 3: Concurrent Ping Sweep
    report({
      step: 'sweep',
      status: 'running',
      fraction: 0,
      detail: `Sweeping ${this.iface.network}/${Math.max(this.iface.prefix, 24)}...`,
      foundCount: 0,
    });

    const scannedRanges: string[] = [];
    let partialSubnet = false;
    let pingAliveCount = 0;

    const primarySweep = await pingSweep(
      this.iface.address,
      this.iface.netmask,
      (fraction, aliveSoFar) => {
        report({
          step: 'sweep',
          status: 'running',
          fraction,
          detail: `Sweeping ${this.iface?.network}/${Math.max(this.iface?.prefix ?? 24, 24)}`,
          foundCount: aliveSoFar,
        });
      },
      { timeoutMs: options?.pingTimeoutMs ?? 600, signal: controller.signal },
    );

    if (isAborted()) {
      return { snapshot: this.snapshot(), canceled: true };
    }

    scannedRanges.push(primarySweep.scannedRange);
    partialSubnet = partialSubnet || primarySweep.partial;
    pingAliveCount += primarySweep.alive.length;

    for (const hit of primarySweep.alive) {
      this.recordPingHit(hit.ip, hit.latencyMs);
    }

    if (!isAborted()) {
      for (const extra of this.iface.extraSubnets) {
        if (extra.address.startsWith('169.254.')) continue;
        const extraSweep = await pingSweep(extra.address, extra.netmask, undefined, {
          timeoutMs: options?.pingTimeoutMs ?? 600,
          signal: controller.signal,
        });
        if (isAborted()) break;
        scannedRanges.push(extraSweep.scannedRange);
        partialSubnet = partialSubnet || extraSweep.partial;
        pingAliveCount += extraSweep.alive.length;
        for (const hit of extraSweep.alive) {
          this.recordPingHit(hit.ip, hit.latencyMs);
        }
      }
    }

    report({
      step: 'sweep',
      status: 'done',
      fraction: 1,
      foundCount: pingAliveCount,
      detail: `${pingAliveCount} host(s) answered ping`,
    });

    if (isAborted()) {
      return { snapshot: this.snapshot(), canceled: true };
    }

    // Step 4: ARP, passive protocol collection window & analysis
    report({
      step: 'analyze',
      status: 'running',
      detail: 'Reading ARP cache & finishing passive protocol listen...',
    });

    const arpEntries = await readArp();
    if (isAborted()) {
      return { snapshot: this.snapshot(), canceled: true };
    }
    this.mergeArpEntries(arpEntries);

    const abortableWait = (ms: number) =>
      new Promise<void>((resolve) => {
        if (controller.signal.aborted || ms <= 0) {
          resolve();
          return;
        }
        const t = setTimeout(() => {
          controller.signal.removeEventListener('abort', onAbort);
          resolve();
        }, ms);
        const onAbort = () => {
          clearTimeout(t);
          resolve();
        };
        controller.signal.addEventListener('abort', onAbort, { once: true });
      });

    if (!isAborted() && this.startedAt) {
      const minListenElapsed = Date.now() - this.startedAt;
      if (minListenElapsed < 4000) {
        await abortableWait(4000 - minListenElapsed);
      }
      if (!isAborted()) {
        this.sendArtPoll();
        this.queryMdns();
        await abortableWait(800);
      }
    }

    if (isAborted()) {
      return { snapshot: this.snapshot(), canceled: true };
    }

    this.scan = {
      startedAt,
      completedAt: Date.now(),
      scannedRanges,
      partialSubnet,
      pingAliveCount,
      arpEntryCount: arpEntries.length,
      broadcastBlocked: this.listenErrors.localNetwork || null,
    };

    const finalSnap = this.snapshot();
    const peerCount = finalSnap.devices.filter((d) => !d.isSelf).length;
    this.log(
      finalSnap.overallSeverity,
      `Pre-show check completed: ${peerCount} peer device(s) mapped across ${scannedRanges.join(', ')}`,
    );

    report({
      step: 'analyze',
      status: 'done',
      foundCount: peerCount,
      detail: `${peerCount} peer device(s) analyzed`,
    });

    if (this.checkController === controller) {
      this.checkController = null;
    }

    const updatedSnap = this.snapshot();
    this.emit('snapshot', updatedSnap);
    return { snapshot: updatedSnap, canceled: false };
  }

  public snapshot(): MonitorSnapshot {
    const now = Date.now();
    const devices: DiscoveredDevice[] = Array.from(this.devices.values())
      .map((d) => {
        if (d.mac && !d.vendor) {
          const res = resolveDeviceVendor(d.mac, this.vendorOverrides, d.isSelf);
          d.isRandomMac = res.isRandomMac;
          d.vendor = res.vendor;
        }
        const artnet = d.artnet
          ? {
              ...d.artnet,
              supportsIpProg: d.artnet.supportsIpProg || this.artnetIpProgReplied.has(d.ip),
              rdmCapable: d.artnet.rdmCapable || this.rdmCapableIps.has(d.ip),
              ports: d.artnetPortsMap ? sortArtNetPorts(d.artnetPortsMap) : d.artnet.ports,
            }
          : null;
        const rdmMap = this.nodeRdmFixtures.get(d.ip);
        const rdmFixtures =
          rdmMap && rdmMap.size > 0
            ? Array.from(rdmMap.values()).sort(
                (a, b) => a.bindIndex - b.bindIndex || a.port - b.port || a.uid.localeCompare(b.uid),
              )
            : undefined;
        const hist = d.probeHistory ? [...d.probeHistory] : [];
        const lossPct =
          hist.length > 0
            ? Math.round((hist.filter((x) => x === null).length / hist.length) * 100)
            : undefined;
        const enriched: DiscoveredDevice = {
          ...d,
          artnet,
          ...(rdmFixtures ? { rdmFixtures } : {}),
          macHistory: [...d.macHistory],
          latencyHistory: hist.length > 0 ? hist : undefined,
          packetLossPct: lossPct,
          seenBy: { ...d.seenBy },
          department: 'network',
          kind: 'device',
          displayName: d.label || d.ip,
        };
        const cls = classifyDevice(enriched);
        enriched.department = cls.department;
        enriched.kind = cls.kind;
        enriched.displayName = cls.displayName;
        return enriched;
      })
      .sort((a, b) => {
        if (a.isSelf !== b.isSelf) return a.isSelf ? -1 : 1;
        if (a.watched !== b.watched) return a.watched ? -1 : 1;
        return a.ip.localeCompare(b.ip, undefined, { numeric: true });
      });

    const artnetFlows: ArtNetFlow[] = Array.from(this.artnetFlows.values())
      .map((f) => ({
        src: f.src,
        universe: f.universe,
        rate: f.rate,
        total: f.total,
        active: f.active,
        firstSeen: f.firstSeen,
        lastSeen: f.lastSeen,
        age: now - f.lastSeen,
        seqJumps: f.seqJumps,
      }))
      .sort((a, b) => a.universe - b.universe || a.src.localeCompare(b.src));

    const sacnFlows: SacnFlow[] = Array.from(this.sacnFlows.values())
      .map((f) => ({
        ...f,
        age: now - f.lastSeen,
      }))
      .sort((a, b) => a.universe - b.universe || a.src.localeCompare(b.src));

    const sacnDiscovery: SacnDiscoveryInfo[] = Array.from(this.sacnDiscovery.values()).map((d) => ({
      ip: d.ip,
      cid: d.cid,
      name: d.name,
      universes: d.universes,
      age: now - d.t,
    }));

    const oscFlows: OscFlow[] = Array.from(this.oscFlows.values())
      .map((f) => ({
        ...f,
        age: now - f.lastSeen,
      }))
      .sort((a, b) => a.port - b.port || a.src.localeCompare(b.src));

    const ptpClocks: PtpClockInfo[] = Array.from(this.ptpClocks.values()).map((c) => ({
      ...c,
      age: now - c.lastSeen,
    }));

    const artTimecode: ArtTimecodeInfo[] = Array.from(this.artTimecode.values()).map((t) => ({
      src: t.src,
      tc: t.tc,
      fps: t.fps,
      age: now - t.last,
    }));

    const psnFlows: PsnFlow[] = Array.from(this.psnFlows.values()).map((p) => ({
      src: p.src,
      name: p.name,
      trackers: p.trackers,
      age: now - p.last,
    }));

    const citpPeers: CitpPeer[] = Array.from(this.citpPeers.values()).map((c) => ({
      src: c.src,
      kind: c.kind,
      name: c.name,
      state: c.state,
      age: now - c.last,
    }));

    const kinetFlows: KinetFlow[] = Array.from(this.kinetFlows.values()).map((k) => ({
      src: k.src,
      types: k.types,
      age: now - k.last,
    }));

    const sapStreams: SapStream[] = Array.from(this.sapStreams.values()).map((s) => ({
      origin: s.origin,
      name: s.name,
      group: s.group,
      port: s.port,
      format: s.format,
      age: now - s.last,
    }));

    const protocols: ProtocolStat[] = PROTOCOL_CATALOG.map((pr) => {
      const st = this.stats.get(pr.key);
      const labels = pr.listen || this.oscPorts.map((p) => `osc${p}`);
      const ok = labels.some((l) => Boolean(this.listening[l]));
      const errs = labels
        .filter((l) => Boolean(this.listenErrors[l]))
        .map((l) => `${l.replace(/^osc/, 'port ')}: ${this.listenErrors[l]}`);

      return {
        key: pr.key,
        where:
          pr.key === 'OSC'
            ? `UDP ${this.oscPorts.join(', ')} · to this computer`
            : pr.where,
        dept: pr.dept,
        listening: ok,
        errors: errs,
        rate: st ? st.rate : 0,
        total: st ? st.total : 0,
        age: st ? now - st.last : null,
        sources: st ? Array.from(st.sources).slice(0, 30) : [],
        ops: st ? { ...st.ops } : {},
      };
    });

    const switches = this.switchWatch.list();
    const portChecks = this.buildPortChecks();

    const diag = evaluateDiagnostics({
      iface: this.iface,
      adapterOffline: this.adapterOffline,
      allInterfaces: this.allInterfaces,
      devices,
      portChecks,
      scan: this.scan,
      artnetFlows,
      sacnFlows,
      oscFlows,
      ptpClocks,
      artTimecode,
      switches,
      timecode: this.timecode,
      liveMode: this.showMode,
    });

    return {
      running: this.running,
      startedAt: this.startedAt,
      now,
      iface: this.iface,
      adapterOffline: this.adapterOffline,
      allInterfaces: this.allInterfaces,
      devices,
      portChecks,
      categories: diag.categories,
      findings: diag.findings,
      overallSeverity: diag.overallSeverity,
      scan: this.scan,
      events: [...this.events],
      showMode: this.showMode,
      artnetFlows,
      sacnFlows,
      sacnDiscovery,
      oscFlows,
      ptpClocks,
      artTimecode,
      psnFlows,
      citpPeers,
      kinetFlows,
      sapStreams,
      protocols,
      switches,
      timecode: this.timecode,
    };
  }

  private buildPortChecks(): PortCheckResult[] {
    const out: PortCheckResult[] = [];
    const mapSocketStatus = (label: string): Pick<PortCheckResult, 'status' | 'detail'> => {
      if (this.listening[label]) return { status: 'free' };
      const code = this.listenErrorCodes[label];
      if (code === 'EADDRINUSE') {
        return { status: 'busy', detail: this.listenErrors[label] };
      }
      if (code === 'EACCES' || code === 'EPERM') {
        return { status: 'denied', detail: this.listenErrors[label] };
      }
      if (this.listenErrors[label]) {
        return { status: 'error', detail: this.listenErrors[label] };
      }
      return { status: 'free' };
    };

    for (const pr of PROTOCOL_CATALOG) {
      if (pr.port && pr.listen) {
        const label =
          pr.port === 320 && pr.listen.includes('ptp320') ? 'ptp320' : pr.listen[0];
        const st = mapSocketStatus(label);
        out.push({
          port: pr.port,
          protocol: pr.key,
          label: pr.label || pr.where,
          ...st,
        });
      }
    }

    for (const port of this.oscPorts) {
      const st = mapSocketStatus(`osc${port}`);
      out.push({
        port,
        protocol: `OSC (${port})`,
        label: 'Show Control / OSC',
        ...st,
      });
    }

    return out;
  }

  private emitSnapshot(): void {
    this.lastSnapshotEmitAt = Date.now();
    this.emit('snapshot', this.snapshot());
  }

  private recordStat(proto: string, src: string, op?: string): void {
    let st = this.stats.get(proto);
    if (!st) {
      st = { count: 0, rate: 0, total: 0, last: 0, sources: new Set(), ops: {} };
      this.stats.set(proto, st);
      this.log('info', `${proto} heard from ${src}`);
    }
    st.count++;
    st.total++;
    st.last = Date.now();
    if (src) st.sources.add(src);
    if (op) st.ops[op] = (st.ops[op] || 0) + 1;
  }

  private ensureSelfDevice(iface: NetworkInterfaceInfo): void {
    const now = Date.now();
    const existing = this.devices.get(iface.address);
    const mac = iface.mac || null;
    const { vendor, isRandomMac: isRandom } = resolveDeviceVendor(mac, this.vendorOverrides, true);

    if (existing) {
      existing.isSelf = true;
      existing.mac = mac;
      if (existing.macHistory.length <= 1) {
        existing.macHistory = mac ? [mac] : [];
      } else if (mac && !existing.macHistory.includes(mac)) {
        existing.macHistory.push(mac);
      }
      existing.vendor = vendor;
      existing.isRandomMac = isRandom;
      existing.onPrimarySubnet = true;
      existing.onAnyAdapterSubnet = true;
      existing.online = !this.adapterOffline;
      existing.lastSeen = now;
      existing.mask = iface.netmask;
      existing.maskSource = 'device';
      existing.seenBy.self = true;
      return;
    }

    this.devices.set(iface.address, {
      ip: iface.address,
      mac,
      macHistory: mac ? [mac] : [],
      vendor,
      isRandomMac: isRandom,
      isSelf: true,
      onPrimarySubnet: true,
      onAnyAdapterSubnet: true,
      latencyMs: 0,
      firstSeen: now,
      lastSeen: now,
      online: !this.adapterOffline,
      watched: false,
      missedProbes: 0,
      label: this.customLabels.get(iface.address) || 'This Computer',
      mask: iface.netmask,
      maskSource: 'device',
      seenBy: { self: true },
    });
  }

  private upsertDevice(rawIp: string): InternalDevice {
    const ip =
      this.iface && (isLoopbackIp(rawIp) || (rawIp !== this.iface.address && this.localIps.has(rawIp)))
        ? this.iface.address
        : rawIp;
    const now = Date.now();
    let dev = this.devices.get(ip);

    if (!dev) {
      const isSelf = Boolean(this.iface && ip === this.iface.address);
      dev = {
        ip,
        mac: null,
        macHistory: [],
        vendor: null,
        isRandomMac: false,
        isSelf,
        onPrimarySubnet: this.isOnPrimarySubnet(ip),
        onAnyAdapterSubnet: this.isOnAnyAdapterSubnet(ip),
        latencyMs: null,
        firstSeen: now,
        lastSeen: now,
        online: isSelf ? !this.adapterOffline : true,
        watched: this.watchedIps.has(ip),
        missedProbes: 0,
        label: this.customLabels.get(ip) || '',
        seenBy: {},
      };
      this.devices.set(ip, dev);
    } else {
      dev.onPrimarySubnet = this.isOnPrimarySubnet(ip);
      dev.onAnyAdapterSubnet = this.isOnAnyAdapterSubnet(ip);
      dev.lastSeen = now;
    }
    return dev;
  }

  private getArtNetBroadcastState(
    universe: number,
    now: number,
  ): { seen: boolean; active: boolean; timedOut: boolean; latestAt: number } {
    let seen = false;
    let active = false;
    let latestAt = 0;
    for (const f of this.artnetFlows.values()) {
      if (f.universe !== universe) continue;
      seen = true;
      if (f.lastSeen > latestAt) latestAt = f.lastSeen;
      if (f.active || now - f.lastSeen < STOP_AFTER_MS) {
        active = true;
      }
    }
    return {
      seen,
      active,
      timedOut: seen && !active && now - latestAt >= 5000,
      latestAt,
    };
  }

  private isOnPrimarySubnet(ip: string): boolean {
    return Boolean(this.iface && sameSubnet(ip, this.iface.address, this.iface.netmask));
  }

  private isOnAnyAdapterSubnet(ip: string): boolean {
    if (!this.iface) return false;
    if (sameSubnet(ip, this.iface.address, this.iface.netmask)) return true;
    return this.iface.extraSubnets.some((sub) => sameSubnet(ip, sub.address, sub.netmask));
  }

  private isAllowedMdnsIp(ip: string): boolean {
    if (this.isOnAnyAdapterSubnet(ip)) return true;
    // Allow link-local 169.254.x.x (default Dante/AES67 on wired show VLANs when laptop uses static 10.x/192.168.x)
    // unless a different non-selected adapter is explicitly configured on link-local.
    if (ip.startsWith('169.254.')) {
      const ownedByOtherAdapter = this.allInterfaces.some(
        (other) => other.name !== this.iface?.name && sameSubnet(ip, other.address, other.netmask),
      );
      return !ownedByOtherAdapter;
    }
    return false;
  }

  private openUdpSocket(
    port: number,
    label: string,
    onMessage: (msg: Buffer, rinfo: dgram.RemoteInfo) => void,
    onReady?: (sock: Socket) => void,
  ): Socket {
    const gen = this.sessionGen;
    const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    sock.on('error', (err: NodeJS.ErrnoException) => {
      if (this.sessionGen !== gen) {
        try {
          sock.close();
        } catch {
          // ignore
        }
        return;
      }
      this.listenErrorCodes[label] = err.code || 'ERR';
      this.listenErrors[label] =
        err.code === 'EADDRINUSE'
          ? 'Port busy (another application is using it)'
          : err.code === 'EACCES' || err.code === 'EPERM'
            ? 'No OS permission'
            : err.message;
      this.listening[label] = false;
      try {
        sock.close();
      } catch {
        // ignore
      }
    });
    sock.on('message', (msg, rinfo) => {
      if (!this.running || this.sessionGen !== gen) return;
      try {
        onMessage(msg, rinfo);
      } catch {
        // ignore malformed packets
      }
    });
    try {
      sock.bind(port, '0.0.0.0', () => {
        if (!this.running || this.sessionGen !== gen) {
          try {
            sock.close();
          } catch {
            // ignore
          }
          return;
        }
        this.listening[label] = true;
        delete this.listenErrorCodes[label];
        delete this.listenErrors[label];
        try {
          onReady?.(sock);
        } catch (err) {
          this.listenErrors[label] = err instanceof Error ? err.message : String(err);
        }
      });
    } catch (err) {
      const e = err as NodeJS.ErrnoException;
      this.listenErrorCodes[label] = e.code || 'ERR';
      this.listenErrors[label] = e.message || String(err);
      this.listening[label] = false;
      try {
        sock.close();
      } catch {
        // ignore
      }
    }
    this.sockets.push(sock);
    return sock;
  }

  private openListeners(): void {
    if (!this.iface) return;
    const nicIp = this.iface.address;

    // Art-Net (UDP 6454)
    this.artSock = this.openUdpSocket(
      6454,
      'artnet',
      (msg, r) => this.onArtNetPacket(msg, r),
      (s) => s.setBroadcast(true),
    );

    // sACN (UDP 5568)
    this.sacnSock = this.openUdpSocket(
      5568,
      'sacn',
      (msg, r) => this.onSacnPacket(msg, r),
      () => {
        this.joinSacnUniverse(64214);
        for (let u = 1; u <= this.sacnUniverseLimit; u++) {
          this.joinSacnUniverse(u);
        }
      },
    );

    // OSC
    for (const port of this.oscPorts) {
      this.openUdpSocket(port, `osc${port}`, (msg, r) => {
        const parsed = parseOsc(msg);
        if (!parsed) return;
        const srcIp = this.normalizePeerIp(r.address);
        if (!srcIp) return;
        this.recordStat('OSC', srcIp, `port ${port}`);
        const key = `${srcIp}|${port}`;
        let flow = this.oscFlows.get(key);
        if (!flow) {
          flow = {
            src: srcIp,
            port,
            rate: 0,
            total: 0,
            active: true,
            addresses: [],
            firstSeen: Date.now(),
            lastSeen: 0,
          };
          this.oscFlows.set(key, flow);
          this.log('info', `OSC from ${srcIp} on port ${port}`);
        }
        if (!flow.addresses.includes(parsed.address)) {
          flow.addresses.unshift(parsed.address);
          flow.addresses = flow.addresses.slice(0, 6);
        }
        flow.total++;
        flow.lastSeen = Date.now();
        this.upsertDevice(srcIp).seenBy.osc = true;
      });
    }

    // PTP (319 / 320)
    for (const ptpPort of [319, 320]) {
      const sock = this.openUdpSocket(
        ptpPort,
        `ptp${ptpPort}`,
        (msg, r) => {
          const parsed = parsePtp(msg);
          if (!parsed) return;
          const srcIp = this.normalizePeerIp(r.address);
          if (!srcIp) return;
          const protoName = parsed.version === 1 ? 'Dante clock (PTPv1)' : 'AES67 clock (PTPv2)';
          const opLabel = parsed.isSync ? 'Sync' : parsed.version === 2 && parsed.isAnnounce ? 'Announce' : 'other';
          this.recordStat(protoName, srcIp, opLabel);
          if (!(parsed.isSync || (parsed.version === 2 && parsed.isAnnounce))) return;
          const key = `${parsed.version}|${parsed.domain}|${srcIp}`;
          let clock = this.ptpClocks.get(key);
          if (!clock) {
            clock = {
              version: parsed.version,
              domain: parsed.domain,
              src: srcIp,
              grandmaster: null,
              stopped: false,
              count: 0,
              firstSeen: Date.now(),
              lastSeen: 0,
            };
            this.ptpClocks.set(key, clock);
            this.log('info', `PTPv${parsed.version} clock leader seen at ${srcIp}`);
          }
          if (parsed.version === 2 && parsed.grandmaster) {
            clock.grandmaster = parsed.grandmaster;
          }
          clock.count++;
          clock.lastSeen = Date.now();
          this.upsertDevice(srcIp).seenBy.ptp = true;
        },
        (s) => this.joinGroups(s, ['224.0.1.129', '224.0.1.130', '224.0.1.131', '224.0.1.132']),
      );
      this.ptpSocks.push(sock);
    }

    // PSN (56565)
    this.psnSock = this.openUdpSocket(
      56565,
      'psn',
      (msg, r) => {
        const p = parsePsn(msg);
        if (!p) return;
        const srcIp = this.normalizePeerIp(r.address);
        if (!srcIp) return;
        this.recordStat('PSN', srcIp, p.type);
        const cur = this.psnFlows.get(srcIp) || { src: srcIp, name: null, trackers: 0, last: 0 };
        if (p.systemName) cur.name = p.systemName;
        if (p.trackers) cur.trackers = p.trackers;
        cur.last = Date.now();
        this.psnFlows.set(srcIp, cur);
        const d = this.upsertDevice(srcIp);
        d.seenBy.psn = true;
        if (cur.name) d.psnName = cur.name;
      },
      (s) => this.joinGroups(s, ['236.10.10.10']),
    );

    // CITP (4809)
    this.citpSock = this.openUdpSocket(
      4809,
      'citp',
      (msg, r) => {
        const p = parseCitp(msg);
        if (!p) return;
        const srcIp = this.normalizePeerIp(r.address);
        if (!srcIp) return;
        this.recordStat('CITP', srcIp, p.type === 'ploc' ? 'PINF/PLoc' : p.content);
        if (p.type !== 'ploc') return;
        if (!this.citpPeers.has(srcIp)) {
          this.log('info', `CITP: ${p.name || 'device'} (${p.kind || 'peer'}) at ${srcIp}`);
        }
        this.citpPeers.set(srcIp, { src: srcIp, kind: p.kind, name: p.name, state: p.state, last: Date.now() });
        const d = this.upsertDevice(srcIp);
        d.seenBy.citp = true;
        d.citp = { kind: p.kind, name: p.name, state: p.state };
      },
      (s) => this.joinGroups(s, ['224.0.0.180', '239.224.0.180']),
    );

    // KiNET (6038)
    this.openUdpSocket(
      6038,
      'kinet',
      (msg, r) => {
        const p = parseKinet(msg);
        if (!p) return;
        const srcIp = this.normalizePeerIp(r.address);
        if (!srcIp) return;
        this.recordStat('KiNET', srcIp, p.type);
        const cur = this.kinetFlows.get(srcIp) || { src: srcIp, types: {}, last: 0 };
        cur.types[p.type] = (cur.types[p.type] || 0) + 1;
        cur.last = Date.now();
        this.kinetFlows.set(srcIp, cur);
        this.upsertDevice(srcIp).seenBy.kinet = true;
      },
      (s) => s.setBroadcast(true),
    );

    // SAP / SDP (9875)
    this.sapSock = this.openUdpSocket(
      9875,
      'sap',
      (msg, r) => {
        const p = parseSap(msg);
        if (!p) return;
        const senderIp = this.normalizePeerIp(r.address);
        const originIp = this.normalizePayloadIp(p.origin, r.address) || senderIp;
        if (!originIp) return;
        this.recordStat('AES67 / Ravenna (SAP)', senderIp || originIp, p.deletion ? 'stream removed' : 'stream announced');
        const key = `${originIp}|${p.name}`;
        if (p.deletion) {
          if (this.sapStreams.delete(key)) {
            this.log('warn', `Audio stream "${p.name}" from ${originIp} removed`);
          }
          return;
        }
        if (!this.sapStreams.has(key)) {
          this.log('info', `Audio stream "${p.name}" from ${originIp}${p.group ? ` on ${p.group}` : ''}`);
        }
        this.sapStreams.set(key, {
          origin: originIp,
          name: p.name,
          group: p.group,
          port: p.port,
          format: p.format,
          last: Date.now(),
        });
        this.upsertDevice(originIp).seenBy.sap = true;
      },
      (s) => this.joinGroups(s, ['239.255.255.255', '224.2.127.254']),
    );

    // mDNS
    this.openMdns(nicIp);
  }

  private joinGroups(sock: Socket, groups: string[], nicIp = this.iface?.address): boolean {
    if (!nicIp) return false;
    let allJoined = true;
    for (const g of groups) {
      try {
        sock.dropMembership(g, nicIp);
      } catch {
        // ignore if not currently joined
      }
      try {
        sock.addMembership(g, nicIp);
      } catch {
        allJoined = false;
      }
    }
    return allJoined;
  }

  private openMdns(nicIp: string): void {
    const gen = this.sessionGen;
    if (this.mdns) {
      try {
        this.mdns.destroy();
      } catch {
        // ignore
      }
      this.mdns = null;
    }
    delete this.listenErrors.mdns;
    delete this.listenErrorCodes.mdns;
    try {
      this.mdns = mdnsFactory({ interface: nicIp, reuseAddr: true, loopback: false });
      this.mdns.on('response', (res, rinfo) => {
        if (!this.running || this.sessionGen !== gen) return;
        this.recordStat('mDNS (Dante, NDI, QLab, MIDI)', rinfo?.address || '');
        this.onMdnsResponse(res, rinfo?.address);
      });
      this.mdns.on('error', (err) => {
        if (!this.running || this.sessionGen !== gen) return;
        const e = err as NodeJS.ErrnoException;
        this.listening.mdns = false;
        this.listenErrorCodes.mdns = e.code || 'ERR';
        this.listenErrors.mdns = err.message;
      });
      this.listening.mdns = true;
    } catch (err) {
      const e = err as NodeJS.ErrnoException;
      this.listening.mdns = false;
      this.listenErrorCodes.mdns = e.code || 'ERR';
      this.listenErrors.mdns = err instanceof Error ? err.message : String(err);
    }
  }

  private joinSacnUniverse(universe: number, forceRejoin = false): boolean {
    this.sacnDesiredUniverses.add(universe);
    if (!this.sacnSock || !this.iface) return false;
    if (!forceRejoin && this.sacnJoined.has(universe)) return true;
    if (!this.sacnJoined.has(universe) && this.sacnJoined.size > 1100) {
      return false;
    }
    const group = universe === 64214 ? '239.255.250.214' : sacnMulticastGroup(universe);
    if (forceRejoin) {
      try {
        this.sacnSock.dropMembership(group, this.iface.address);
      } catch {
        // ignore
      }
      this.sacnJoined.delete(universe);
    }
    try {
      this.sacnSock.addMembership(group, this.iface.address);
      this.sacnJoined.add(universe);
      return true;
    } catch {
      return false;
    }
  }

  private sendArtPoll(): void {
    if (!this.artSock || !this.listening.artnet || !this.iface || this.adapterOffline) return;
    const poll = buildArtPoll();
    for (const target of ['255.255.255.255', '2.255.255.255', '10.255.255.255']) {
      if (target !== this.iface.broadcast) {
        try {
          this.artSock.send(poll, 6454, target, () => {});
        } catch {
          // ignore unreachable routes
        }
      }
    }
    try {
      this.artSock.send(poll, 6454, this.iface.broadcast, (err: NodeJS.ErrnoException | null) => {
        if (err && /EHOSTUNREACH|ENETUNREACH|EPERM|EACCES|ENOBUFS/.test(err.code || '')) {
          if (!this.listenErrors.localNetwork) {
            this.log('problem', `Local network broadcast blocked (${err.code})`);
          }
          this.listenErrors.localNetwork = err.code || err.message;
          if (this.scan) this.scan.broadcastBlocked = this.listenErrors.localNetwork;
        } else if (!err && this.listenErrors.localNetwork) {
          delete this.listenErrors.localNetwork;
          if (this.scan) this.scan.broadcastBlocked = null;
          this.log('ok', 'Local network broadcast access is working');
        }
      });
    } catch {
      // ignore if socket closed mid-tick
    }
  }

  private askArtIpProg(ip: string): void {
    if (!this.artSock || !this.listening.artnet || !this.iface || ip === this.iface.address) return;
    try {
      this.artSock.send(buildArtIpProgQuery(), 6454, ip, () => {});
    } catch {
      // ignore
    }
  }

  private sendArtNetUdp(ip: string, packet: Buffer): boolean {
    if (!this.artSock || !this.listening.artnet) return false;
    try {
      this.artSock.send(packet, 6454, ip, () => {});
      return true;
    } catch {
      return false;
    }
  }

  private resolveWaiters(map: Map<string, Array<() => void>>, ip: string): void {
    const list = map.get(ip);
    if (!list || list.length === 0) return;
    map.delete(ip);
    for (const fn of list) fn();
  }

  private waitForReply(map: Map<string, Array<() => void>>, ip: string, timeoutMs: number): Promise<boolean> {
    return new Promise((resolve) => {
      let settled = false;
      const done = (ok: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(ok);
      };
      const timer = setTimeout(() => {
        const list = map.get(ip);
        if (list) {
          const filtered = list.filter((fn) => fn !== onHit);
          if (filtered.length > 0) map.set(ip, filtered);
          else map.delete(ip);
        }
        done(false);
      }, timeoutMs);
      const onHit = () => done(true);
      const existing = map.get(ip) || [];
      existing.push(onHit);
      map.set(ip, existing);
    });
  }

  public async pollArtNetNode(
    ip: string,
  ): Promise<{ ok: boolean; rttMs?: number; ipProgReplied?: boolean }> {
    if (!this.artSock || !this.listening.artnet) return { ok: false };
    const t0 = Date.now();
    const waitPoll = this.waitForReply(this.artReplyWaiters, ip, 950);
    const waitIp = this.waitForReply(this.ipProgReplyWaiters, ip, 950);
    const sent = this.sendArtNetUdp(ip, buildArtPoll(0x02));
    if (!sent) return { ok: false };
    this.askArtIpProg(ip);
    const [ok, ipProgReplied] = await Promise.all([waitPoll, waitIp]);
    return {
      ok,
      rttMs: ok ? Math.max(1, Date.now() - t0) : undefined,
      ipProgReplied: ipProgReplied || this.artnetIpProgReplied.has(ip),
    };
  }

  public async setArtNetNodeLed(
    ip: string,
    mode: 'normal' | 'locate' | 'mute',
    bindIndex?: number,
  ): Promise<boolean> {
    const dev = this.devices.get(ip);
    if (!dev?.artnet || !this.artSock) return false;
    const cmd =
      mode === 'locate'
        ? ARTNET_ADDRESS_CMD.AcLedLocate
        : mode === 'mute'
          ? ARTNET_ADDRESS_CMD.AcLedMute
          : ARTNET_ADDRESS_CMD.AcLedNormal;
    const binds = bindIndex !== undefined
      ? [bindIndex]
      : Array.from(new Set(dev.artnet.ports.map((p) => p.bindIndex || 1)));
    const targets = binds.length > 0 ? binds : [1];
    for (const bi of targets) {
      this.sendArtNetUdp(ip, buildArtAddress({ bindIndex: bi, command: cmd }));
    }
    const wait = this.waitForReply(this.artReplyWaiters, ip, 700);
    this.sendArtNetUdp(ip, buildArtPoll(0x02));
    await wait;
    this.emitSnapshot();
    return true;
  }

  public async configureArtNetNode(patch: ArtNetNodeConfigPatch): Promise<ArtNetNodeApplyResult> {
    const dev = this.devices.get(patch.ip);
    if (!dev?.artnet || !this.artSock || !this.listening.artnet) {
      return {
        ok: false,
        verified: false,
        warnings: [],
        error: 'Art-Net node is not online or UDP 6454 listener is inactive.',
      };
    }

    const allBindIndices = Array.from(new Set(dev.artnet.ports.map((p) => p.bindIndex || 1))).sort(
      (a, b) => a - b,
    );
    const bindTargets = allBindIndices.length > 0 ? allBindIndices : [1];
    const portsByBind = new Map<number, typeof patch.ports>();
    for (const p of patch.ports || []) {
      const bi = p.bindIndex || 1;
      const arr = portsByBind.get(bi) || [];
      arr.push(p);
      portsByBind.set(bi, arr);
    }

    const packets: Buffer[] = [];
    for (let idx = 0; idx < bindTargets.length; idx++) {
      const bi = bindTargets[idx];
      const biPatches = portsByBind.get(bi) || [];
      const swIn: Array<number | undefined> = [undefined, undefined, undefined, undefined];
      const swOut: Array<number | undefined> = [undefined, undefined, undefined, undefined];
      for (const p of biPatches) {
        if (p.port < 0 || p.port > 3 || p.universeLow === undefined) continue;
        const low = p.universeLow & 0x0f;
        const targetDir = p.direction;
        if (targetDir === 'in') {
          swIn[p.port] = low;
        } else if (targetDir === 'out') {
          swOut[p.port] = low;
        } else {
          // Preserve existing direction when only universe changes
          const curPort = dev.artnet.ports.find(
            (x) => (x.bindIndex || 1) === bi && x.port === p.port,
          );
          if (curPort && !curPort.canOutput && curPort.canInput) swIn[p.port] = low;
          else swOut[p.port] = low;
        }
      }

      const sendIdentity = idx === 0;
      const hasAddrFields =
        (sendIdentity && (patch.shortName !== undefined || patch.longName !== undefined)) ||
        patch.netSwitch !== undefined ||
        patch.subSwitch !== undefined ||
        swIn.some((v) => v !== undefined) ||
        swOut.some((v) => v !== undefined);

      if (hasAddrFields) {
        packets.push(
          buildArtAddress({
            bindIndex: bi,
            netSwitch: patch.netSwitch,
            subSwitch: patch.subSwitch,
            shortName: sendIdentity ? patch.shortName : undefined,
            longName: sendIdentity ? patch.longName : undefined,
            swIn,
            swOut,
          }),
        );
      }

      let sendInputEnablePacket = false;
      const inputsEnabled = [0, 1, 2, 3].map((portIdx) => {
        const cur = dev.artnet?.ports.find((x) => (x.bindIndex || 1) === bi && x.port === portIdx);
        return cur ? !cur.inputDisabled : true;
      });

      for (const p of biPatches) {
        if (p.port < 0 || p.port > 3) continue;
        const cur = dev.artnet.ports.find((x) => (x.bindIndex || 1) === bi && x.port === p.port);
        const curDir: 'out' | 'in' = cur && !cur.canOutput && cur.canInput ? 'in' : 'out';
        if (p.direction && p.direction !== curDir) {
          packets.push(
            buildArtAddress({
              bindIndex: bi,
              command:
                p.direction === 'in'
                  ? ARTNET_ADDRESS_CMD.AcDirectionRxBase + p.port
                  : ARTNET_ADDRESS_CMD.AcDirectionTxBase + p.port,
            }),
          );
          if (p.direction === 'in') {
            inputsEnabled[p.port] = true;
            sendInputEnablePacket = true;
          }
        }
        if (p.protocol && p.direction !== 'in') {
          const curProto = cur?.outputSacn ? 'sacn' : 'artnet';
          if (p.protocol !== curProto) {
            packets.push(
              buildArtAddress({
                bindIndex: bi,
                command:
                  p.protocol === 'sacn'
                    ? ARTNET_ADDRESS_CMD.AcAcnSelBase + p.port
                    : ARTNET_ADDRESS_CMD.AcArtNetSelBase + p.port,
              }),
            );
          }
        }
        if (p.merge && p.direction !== 'in') {
          const curMerge = cur?.mergeLtp ? 'ltp' : 'htp';
          if (p.merge !== curMerge) {
            packets.push(
              buildArtAddress({
                bindIndex: bi,
                command:
                  p.merge === 'ltp'
                    ? ARTNET_ADDRESS_CMD.AcMergeLtpBase + p.port
                    : ARTNET_ADDRESS_CMD.AcMergeHtpBase + p.port,
              }),
            );
          }
        }
        if (p.rdmEnabled !== undefined) {
          const curRdmEnabled = cur ? !cur.rdmDisabled : true;
          if (p.rdmEnabled !== curRdmEnabled) {
            packets.push(
              buildArtAddress({
                bindIndex: bi,
                command: p.rdmEnabled
                  ? ARTNET_ADDRESS_CMD.AcRdmEnableBase + p.port
                  : ARTNET_ADDRESS_CMD.AcRdmDisableBase + p.port,
              }),
            );
          }
        }
      }

      if (sendInputEnablePacket) {
        packets.push(buildArtInput(bi, inputsEnabled));
      }
    }

    for (let i = 0; i < packets.length; i++) {
      this.sendArtNetUdp(patch.ip, packets[i]);
      if (i + 1 < packets.length) {
        await new Promise((r) => setTimeout(r, 20));
      }
    }

    // Give embedded node MCU time to persist config before re-polling for verification
    if (packets.length > 0) {
      await new Promise((r) => setTimeout(r, 150));
    }
    const wait = this.waitForReply(this.artReplyWaiters, patch.ip, 1000);
    this.sendArtNetUdp(patch.ip, buildArtPoll(0x02));
    const replied = await wait;

    const warnings: string[] = [];
    const updated = this.devices.get(patch.ip)?.artnet;
    if (!replied || !updated) {
      warnings.push('No verification ArtPollReply received within timeout.');
      return { ok: true, verified: false, warnings };
    }

    if (patch.shortName !== undefined && updated.shortName !== patch.shortName.slice(0, 17).trim()) {
      warnings.push(`ShortName stayed "${updated.shortName}" (node ignored rename).`);
    }
    if (patch.netSwitch !== undefined && updated.netSwitch !== (patch.netSwitch & 0x7f)) {
      warnings.push(`Net remained ${updated.netSwitch ?? '?'} instead of ${patch.netSwitch}.`);
    }
    if (patch.subSwitch !== undefined && updated.subSwitch !== (patch.subSwitch & 0x0f)) {
      warnings.push(`Sub-Net remained ${updated.subSwitch ?? '?'} instead of ${patch.subSwitch}.`);
    }
    for (const p of patch.ports || []) {
      const actual = updated.ports.find(
        (x) => (x.bindIndex || 1) === (p.bindIndex || 1) && x.port === p.port,
      );
      if (!actual) continue;
      const label = `P${p.port + 1 + ((p.bindIndex || 1) - 1) * 4}`;
      const actualDir: 'out' | 'in' = !actual.canOutput && actual.canInput ? 'in' : 'out';
      if (p.direction && actualDir !== p.direction && !(p.direction === 'in' && actual.canInput)) {
        warnings.push(`${label} stayed ${actualDir.toUpperCase()} (firmware may require hardware menu for IN/OUT).`);
      }
      if (p.universeLow !== undefined) {
        const expectedLow = p.universeLow & 0x0f;
        const actualLow =
          (p.direction ?? actualDir) === 'in' ? actual.inUniverse & 0x0f : actual.outUniverse & 0x0f;
        if (actualLow !== expectedLow) {
          warnings.push(`${label} universe low nibble stayed ${actualLow} instead of ${expectedLow}.`);
        }
      }
      if (p.protocol === 'sacn' && !actual.outputSacn) {
        warnings.push(`${label} remained on Art-Net (node ignored sACN switch).`);
      }
      if (p.rdmEnabled === false && actual.rdmDisabled === false) {
        warnings.push(`${label} kept RDM enabled (firmware did not report RDM disable).`);
      }
    }

    this.log(
      warnings.length > 0 ? 'warn' : 'ok',
      warnings.length > 0
        ? `Configured ${updated.shortName || patch.ip} with ${warnings.length} verification notice(s)`
        : `Verified Art-Net configuration applied to ${updated.shortName || patch.ip}`,
    );
    this.emitSnapshot();
    return { ok: true, verified: warnings.length === 0, warnings };
  }

  public async configureArtNetNodeIp(patch: ArtNetIpConfigPatch): Promise<ArtNetNodeApplyResult> {
    if (!this.artSock || !this.listening.artnet) {
      return { ok: false, verified: false, warnings: [], error: 'Art-Net UDP 6454 listener offline.' };
    }
    if (!patch.dhcp && (!patch.ip || !isValidIpv4(patch.ip) || (patch.mask && !isValidIpv4(patch.mask)) || (patch.gateway && !isValidIpv4(patch.gateway)))) {
      return { ok: false, verified: false, warnings: [], error: 'Invalid IPv4 network configuration.' };
    }
    const pkt = buildArtIpProg({
      dhcp: patch.dhcp,
      ip: patch.ip,
      mask: patch.mask,
      gateway: patch.gateway,
    });
    const replyTarget = !patch.dhcp && patch.ip ? patch.ip : patch.targetIp;
    const waitNew = this.waitForReply(this.ipProgReplyWaiters, replyTarget, 1200);
    const waitOld =
      replyTarget !== patch.targetIp
        ? this.waitForReply(this.ipProgReplyWaiters, patch.targetIp, 1200)
        : Promise.resolve(false);
    this.sendArtNetUdp(patch.targetIp, pkt);
    const [repliedNew, repliedOld] = await Promise.all([waitNew, waitOld]);
    const verified = repliedNew || repliedOld;
    this.log(
      verified ? 'ok' : 'warn',
      verified
        ? `ArtIpProg applied on ${patch.targetIp}${!patch.dhcp && patch.ip ? ` → ${patch.ip}` : ' (DHCP)'}`
        : `Sent ArtIpProg to ${patch.targetIp} (no ArtIpProgReply confirmation — IP may have moved off-subnet or node ignored write)`,
    );
    this.emitSnapshot();
    return {
      ok: true,
      verified,
      updatedIp: !patch.dhcp && patch.ip ? patch.ip : patch.targetIp,
      warnings: verified
        ? []
        : ['No ArtIpProgReply received (node may have moved to another subnet or does not support IP programming).'],
    };
  }

  public scanArtNetRdm(ip: string): boolean {
    const dev = this.devices.get(ip);
    if (!dev?.artnet || !this.artSock || !this.listening.artnet) return false;
    const net = dev.artnet.netSwitch ?? 0;
    const addrs = new Set<number>();
    for (const p of dev.artnet.ports) {
      if (p.canOutput) {
        addrs.add(p.outUniverse & 0xff);
      }
    }
    if (addrs.size === 0) addrs.add((dev.artnet.subSwitch ?? 0) << 4);
    for (const addr of addrs) {
      this.sendArtNetUdp(ip, buildArtTodControl(net, addr, true));
    }
    this.sendArtNetUdp(ip, buildArtTodRequest(net, Array.from(addrs)));
    this.log('info', `Requested RDM discovery (TOD) from ${dev.artnet.shortName || ip}`);
    return true;
  }

  public identifyRdmDevice(
    ip: string,
    _bindIndex: number,
    _port: number,
    universe: number,
    uid: string,
    identify: boolean,
  ): boolean {
    if (!this.artSock || !this.listening.artnet) return false;
    const pkt = buildArtRdmPacket({
      net: (universe >> 8) & 0x7f,
      address: universe & 0xff,
      destUid: uid,
      commandClass: 0x30, // SET_COMMAND
      pid: 0x1000, // IDENTIFY_DEVICE
      paramData: Buffer.from([identify ? 1 : 0]),
      transactionNum: this.rdmTxSeq++ & 0xff,
    });
    if (!pkt) return false;
    this.sendArtNetUdp(ip, pkt);
    const map = this.nodeRdmFixtures.get(ip);
    if (map) {
      let changed = false;
      for (const fix of map.values()) {
        if (fix.uid === uid) {
          fix.identifying = identify;
          changed = true;
        }
      }
      if (changed) this.emitSnapshot();
    }
    return true;
  }

  private queueRdmFixtureQueries(ip: string, universe: number, uid: string): void {
    const key = `${ip}|${uid}`;
    const now = Date.now();
    const lastAt = this.rdmInfoQueriedAt.get(key) ?? 0;
    if (now - lastAt < 30_000) return;
    this.rdmInfoQueriedAt.set(key, now);
    const pids = [0x0060, 0x0080, 0x0081]; // DEVICE_INFO, MODEL_DESC, MANUFACTURER_LABEL
    pids.forEach((pid, idx) => {
      const t = setTimeout(() => {
        if (!this.running || !this.artSock) return;
        const pkt = buildArtRdmPacket({
          net: (universe >> 8) & 0x7f,
          address: universe & 0xff,
          destUid: uid,
          commandClass: 0x20, // GET_COMMAND
          pid,
          transactionNum: this.rdmTxSeq++ & 0xff,
        });
        if (pkt) this.sendArtNetUdp(ip, pkt);
      }, idx * 45);
      this.timeouts.push(t);
    });
  }

  private pushArtNetDmxTestFrame(): void {
    const cfg = this.artDmxTestCfg;
    if (!cfg || !this.artSock || !this.listening.artnet) return;
    this.artDmxTestBuf.fill(0);
    const startIdx = Math.max(0, Math.min(511, cfg.startChannel - 1));
    const endIdx = Math.min(512, startIdx + Math.max(1, cfg.channelCount));
    const span = Math.max(1, endIdx - startIdx);
    const level = Math.max(0, Math.min(255, Math.round(cfg.level)));

    if (cfg.mode === 'manual') {
      for (let i = startIdx; i < endIdx; i++) {
        this.artDmxTestBuf[i] = level;
      }
    } else if (cfg.mode === 'chase') {
      const step = Math.floor(this.artDmxTestPhase) % span;
      this.artDmxTestBuf[startIdx + step] = level;
      this.artDmxTestPhase += cfg.speedHz / 30;
    } else {
      // Sine wave across selected channels
      for (let i = 0; i < span; i++) {
        const wave = 0.5 + 0.5 * Math.sin(this.artDmxTestPhase * Math.PI * 2 + (i / span) * Math.PI * 2);
        this.artDmxTestBuf[startIdx + i] = Math.round(wave * level);
      }
      this.artDmxTestPhase += cfg.speedHz / 30;
    }

    const seq = this.artDmxTestSeq;
    this.artDmxTestSeq = seq >= 255 ? 1 : seq + 1;
    this.sendArtNetUdp(cfg.ip, buildArtDmx(cfg.universe, seq, this.artDmxTestBuf));
  }

  public startArtNetDmxTest(cfg: ArtNetDmxTestConfig): boolean {
    if (!this.artSock || !this.listening.artnet) return false;
    const isNew = !this.artDmxTestTimer;
    this.artDmxTestCfg = { ...cfg };
    if (isNew) {
      this.artDmxTestPhase = 0;
      this.artDmxTestSeq = 1;
      this.log(
        'info',
        `Started DMX test signal to ${cfg.ip} (U${cfg.universe}, ${cfg.mode})`,
      );
      this.pushArtNetDmxTestFrame();
      this.artDmxTestTimer = setInterval(() => {
        this.pushArtNetDmxTestFrame();
      }, 33);
    } else {
      this.pushArtNetDmxTestFrame();
    }
    return true;
  }

  public stopArtNetDmxTest(sendBlackout = true): boolean {
    const prevCfg = this.artDmxTestCfg;
    if (this.artDmxTestTimer) {
      clearInterval(this.artDmxTestTimer);
      this.artDmxTestTimer = null;
    }
    this.artDmxTestCfg = null;
    if (sendBlackout && prevCfg && this.artSock && this.listening.artnet) {
      this.artDmxTestBuf.fill(0);
      const seq = this.artDmxTestSeq;
      this.artDmxTestSeq = seq >= 255 ? 1 : seq + 1;
      this.sendArtNetUdp(prevCfg.ip, buildArtDmx(prevCfg.universe, seq, this.artDmxTestBuf));
      this.log('info', `Stopped DMX test signal to ${prevCfg.ip} (U${prevCfg.universe})`);
    }
    return true;
  }

  private onArtNetPacket(msg: Buffer, rinfo: dgram.RemoteInfo): void {
    const op = artNetOpCode(msg);
    if (op === null) return;
    const srcIp = this.normalizePeerIp(rinfo.address);
    if (!srcIp) return;
    const isSelf = Boolean(
      this.iface &&
        (srcIp === this.iface.address ||
          rinfo.address === this.iface.address ||
          this.localIps.has(rinfo.address) ||
          isLoopbackIp(rinfo.address)),
    );
    if (!(isSelf && op === 0x2000)) {
      this.recordStat('Art-Net', srcIp, ARTNET_OP_NAMES[op] || `Op 0x${op.toString(16)}`);
    }

    const parsed = parseArtNet(msg);
    if (!parsed || parsed.type === 'other') return;

    if (parsed.type === 'poll') {
      if (!isSelf) this.upsertDevice(srcIp).seenBy.artPoll = true;
      return;
    }

    if (parsed.type === 'timecode') {
      const fps = ['24', '25', '29.97 drop', '30'][parsed.tcType] || '30';
      const pad = (n: number) => String(n).padStart(2, '0');
      const tc = `${pad(parsed.hours)}:${pad(parsed.minutes)}:${pad(parsed.seconds)}:${pad(parsed.frames)}`;
      const dev = this.upsertDevice(srcIp);
      dev.seenBy.artTc = true;
      const prev = this.artTimecode.get(dev.ip);
      const isNew = !prev;
      const wasStopped = Boolean(prev?.stopped);
      if (isNew) {
        this.log('info', `Art-Net timecode ${fps} fps from ${dev.ip}`);
      } else if (wasStopped) {
        this.log('ok', `Art-Net timecode from ${dev.ip} resumed`);
      }
      this.artTimecode.set(dev.ip, { src: dev.ip, tc, fps, last: Date.now(), stopped: false });
      this.emit('artTimecode', { src: dev.ip, tc, fps, age: 0 } as ArtTimecodeInfo);
      if (isNew || wasStopped) {
        this.emitSnapshot();
      }
      return;
    }

    if (parsed.type === 'nzs') {
      this.upsertDevice(srcIp).seenBy.artnetDmx = true;
      return;
    }

    if (parsed.type === 'address') {
      if (!isSelf) this.log('warn', `${srcIp} sent ArtAddress (remote node configuration change)`);
      return;
    }

    if (parsed.type === 'ipprog') {
      if (!isSelf && (parsed.command & 0x80) !== 0) {
        this.log('warn', `${srcIp} is reprogramming a node IP address (ArtIpProg)`);
      }
      return;
    }

    if (parsed.type === 'diag') {
      if (parsed.text) this.log('info', `Art-Net diag from ${srcIp}: ${parsed.text.slice(0, 120)}`);
      return;
    }

    if (parsed.type === 'dmx') {
      const key = `${srcIp}|${parsed.universe}`;
      let flow = this.artnetFlows.get(key);
      if (!flow) {
        flow = {
          src: srcIp,
          universe: parsed.universe,
          rate: 0,
          total: 0,
          active: true,
          firstSeen: Date.now(),
          lastSeen: 0,
          lastSeq: null,
          seqJumps: 0,
        };
        this.artnetFlows.set(key, flow);
        this.log('info', `Art-Net universe ${parsed.universe} from ${srcIp}`);
      }
      if (parsed.sequence && flow.lastSeq !== null && flow.lastSeq !== 0) {
        const expected = flow.lastSeq === 255 ? 1 : flow.lastSeq + 1;
        if (parsed.sequence !== expected && parsed.sequence !== flow.lastSeq) {
          flow.seqJumps++;
        }
      }
      flow.lastSeq = parsed.sequence;
      flow.total++;
      flow.lastSeen = Date.now();
      this.upsertDevice(srcIp).seenBy.artnetDmx = true;

      if (
        this.dmxSub &&
        this.dmxSub.protocol === 'artnet' &&
        this.dmxSub.universe === parsed.universe &&
        (!this.dmxSub.src || this.dmxSub.src === srcIp)
      ) {
        const channels = extractArtNetDmxChannels(msg);
        if (channels) {
          this.pushDmxTap({
            protocol: 'artnet',
            universe: parsed.universe,
            src: srcIp,
            sequence: parsed.sequence,
            rate: flow.rate,
            channels,
            timestamp: flow.lastSeen,
          });
        }
      }
      return;
    }

    if (parsed.type === 'ipprogreply') {
      const targetIp = this.normalizePayloadIp(parsed.ip, rinfo.address) || srcIp;
      const d = this.upsertDevice(targetIp);
      this.artnetIpProgReplied.add(d.ip);
      if (d.artnet) d.artnet.supportsIpProg = true;
      if (!d.isSelf && isValidIpv4(parsed.mask) && parsed.mask !== '0.0.0.0') {
        d.mask = parsed.mask;
        d.maskSource = 'device';
      }
      if (parsed.dhcp !== null) d.dhcp = parsed.dhcp;
      if (parsed.gateway && parsed.gateway !== '0.0.0.0') d.gateway = parsed.gateway;
      this.resolveWaiters(this.ipProgReplyWaiters, d.ip);
      this.resolveWaiters(this.ipProgReplyWaiters, srcIp);
      return;
    }

    if (parsed.type === 'toddata') {
      const d = this.upsertDevice(srcIp);
      this.rdmCapableIps.add(d.ip);
      if (d.artnet) d.artnet.rdmCapable = true;
      let map = this.nodeRdmFixtures.get(d.ip);
      if (!map) {
        map = new Map<string, RdmFixture>();
        this.nodeRdmFixtures.set(d.ip, map);
      }
      const now = Date.now();
      const bi = parsed.bindIndex || 1;
      const portNum = parsed.port || 1;
      let changed = false;
      for (const uid of parsed.uids) {
        const key = `${bi}:${portNum}:${uid}`;
        const prev = map.get(key);
        if (!prev) changed = true;
        map.set(key, {
          ...(prev || {}),
          uid,
          bindIndex: bi,
          port: portNum,
          universe: parsed.universe,
          lastSeen: now,
        });
        this.queueRdmFixtureQueries(d.ip, parsed.universe, uid);
      }
      if (changed) this.emitSnapshot();
      return;
    }

    if (parsed.type === 'rdm') {
      // Handle GET_COMMAND_RESPONSE (0x21) and SET_COMMAND_RESPONSE (0x31)
      if (parsed.commandClass !== 0x21 && parsed.commandClass !== 0x31) return;
      const map = this.nodeRdmFixtures.get(srcIp);
      if (!map) return;
      let updated = false;
      for (const fix of map.values()) {
        if (fix.uid !== parsed.srcUid) continue;
        fix.lastSeen = Date.now();
        if (parsed.pid === 0x0060 && parsed.paramData.length >= 19) {
          fix.footprint = parsed.paramData.readUInt16BE(10);
          fix.dmxAddress = parsed.paramData.readUInt16BE(14);
          updated = true;
        } else if (parsed.pid === 0x0080 && parsed.paramData.length > 0) {
          const model = readCString(parsed.paramData, 0, parsed.paramData.length);
          if (model) {
            fix.model = model;
            updated = true;
          }
        } else if (parsed.pid === 0x0081 && parsed.paramData.length > 0) {
          const mfr = readCString(parsed.paramData, 0, parsed.paramData.length);
          if (mfr) {
            fix.manufacturer = mfr;
            updated = true;
          }
        } else if (parsed.pid === 0x1000 && parsed.paramData.length >= 1) {
          fix.identifying = parsed.paramData[0] !== 0;
          updated = true;
        }
      }
      if (updated) this.emitSnapshot();
      return;
    }

    if (parsed.type === 'pollreply') {
      const ip = this.normalizePayloadIp(parsed.ip, rinfo.address) || srcIp;
      const d = this.upsertDevice(ip);
      const artMac = normalizeMac(parsed.mac || '');
      if (artMac && !d.mac) {
        // Store software-reported MAC for vendor info only; never push into macHistory
        // (multi-NIC hosts running grandMA2 onPC etc. often report a secondary NIC MAC here).
        d.mac = artMac;
        const res = resolveDeviceVendor(artMac, this.vendorOverrides, d.isSelf);
        d.isRandomMac = res.isRandomMac;
        d.vendor = res.vendor;
      }
      const nowReply = Date.now();
      const isNew = !d.artnetLastReply;
      const wasOffline = Boolean(!this.adapterOffline && !d.isSelf && d.artnetLastReply && !d.online);
      const portsMap = d.artnetPortsMap || {};
      const portWatch = d.artnetPortWatch || {};
      const bindPrefix = `${parsed.bindIndex}:`;

      // Prune stale port keys for this bindIndex if the node reduced its port count
      for (const existingKey of Object.keys(portsMap)) {
        if (existingKey.startsWith(bindPrefix)) {
          const idxStr = existingKey.slice(bindPrefix.length);
          if (Number(idxStr) >= parsed.ports.length) {
            delete portsMap[existingKey];
            delete portWatch[existingKey];
          }
        }
      }

      // When a multi-bind Art-Net node comes back online, clear drop state across all bind indexes
      if (wasOffline) {
        for (const w of Object.values(portWatch)) {
          w.dropped = false;
          w.lastActiveAt = nowReply;
        }
        for (const p of Object.values(portsMap)) {
          p.outputDropped = false;
        }
      }

      parsed.ports.forEach((port, idx) => {
        const key = `${parsed.bindIndex}:${idx}`;
        const prevPort = portsMap[key];
        const rawPrevWatch = portWatch[key];
        const prevWatch =
          rawPrevWatch && rawPrevWatch.universe === port.outUniverse ? rawPrevWatch : undefined;
        const modeSwitchedToInput = Boolean(
          prevPort &&
            !port.outputActive &&
            port.canInput &&
            (!prevPort.canInput || (prevPort.inputDisabled && !port.inputDisabled)),
        );
        if (!port.canOutput || modeSwitchedToInput) {
          delete portWatch[key];
          portsMap[key] = { ...port, canOutput: false, outputDropped: false };
          return;
        }
        const rawBcast = port.outputSacn
          ? { seen: false, active: false, timedOut: false, latestAt: 0 }
          : this.getArtNetBroadcastState(port.outUniverse, nowReply);
        const turnedOnAfterOldBcast = Boolean(
          rawBcast.timedOut &&
            port.outputActive &&
            ((prevWatch && !prevWatch.rawOutputActive) || !prevWatch),
        );
        const ignoreBcastBefore = turnedOnAfterOldBcast
          ? rawBcast.latestAt
          : prevWatch?.ignoreBcastBefore && rawBcast.latestAt > prevWatch.ignoreBcastBefore
            ? undefined
            : prevWatch?.ignoreBcastBefore;
        const bcastApplies =
          rawBcast.seen && (!ignoreBcastBefore || rawBcast.latestAt > ignoreBcastBefore);
        const bcast = bcastApplies
          ? rawBcast
          : { seen: false, active: false, timedOut: false, latestAt: 0 };
        const effectiveActive = port.outputActive && (!bcast.seen || !bcast.timedOut);

        if (effectiveActive) {
          if (prevWatch?.dropped) {
            this.log(
              'ok',
              `${parsed.shortName || d.ip}: Art-Net port (U${port.outUniverse}) DMX output resumed`,
            );
          }
          portWatch[key] = {
            everActive: true,
            lastActiveAt:
              bcast.seen && bcast.latestAt > 0
                ? Math.max(prevWatch?.lastActiveAt ?? 0, bcast.latestAt)
                : nowReply,
            dropped: false,
            universe: port.outUniverse,
            rawOutputActive: port.outputActive,
            ignoreBcastBefore,
          };
        } else if (prevWatch) {
          portWatch[key] = wasOffline
            ? {
                everActive: prevWatch.everActive,
                lastActiveAt: nowReply,
                dropped: false,
                universe: port.outUniverse,
                rawOutputActive: port.outputActive,
                ignoreBcastBefore,
              }
            : {
                ...prevWatch,
                universe: port.outUniverse,
                rawOutputActive: port.outputActive,
                ignoreBcastBefore,
              };
        } else if (port.outputActive && bcast.seen) {
          portWatch[key] = {
            everActive: true,
            lastActiveAt: bcast.latestAt || nowReply,
            dropped: bcast.timedOut,
            universe: port.outUniverse,
            rawOutputActive: port.outputActive,
            ignoreBcastBefore,
          };
        }
        portsMap[key] = {
          ...port,
          outputActive: effectiveActive,
          outputDropped: Boolean(portWatch[key]?.dropped && !effectiveActive),
        };
      });
      d.artnetPortsMap = portsMap;
      d.artnetPortWatch = portWatch;
      const sortedPorts = sortArtNetPorts(portsMap);

      d.artnetLastReply = nowReply;
      if (!d.isSelf || !this.adapterOffline) {
        d.online = true;
      }
      d.missedProbes = 0;
      d.artnet = {
        shortName: parsed.shortName,
        longName: parsed.longName,
        nodeReport: parsed.nodeReport,
        style: ARTNET_STYLE_MAP[parsed.style] || 'node',
        oem: parsed.oem,
        esta: parsed.esta,
        mac: artMac || parsed.mac,
        ports: sortedPorts,
        lastReply: d.artnetLastReply,
        netSwitch: parsed.netSwitch,
        subSwitch: parsed.subSwitch,
        indicatorState: parsed.indicatorState,
        rdmCapable: parsed.rdmCapable || this.rdmCapableIps.has(d.ip),
        supportsSacn: parsed.supportsSacn,
        supportsDhcp: parsed.supportsDhcp,
        supports15Bit: parsed.supports15Bit,
        supportsWebUi: parsed.supportsWebUi,
        supportsIpProg: this.artnetIpProgReplied.has(d.ip),
      };
      d.seenBy.artnetReply = true;
      this.resolveWaiters(this.artReplyWaiters, d.ip);

      if (isNew) {
        this.log('info', `Found ${parsed.shortName || 'Art-Net device'} at ${d.ip}`);
        this.askArtIpProg(d.ip);
        if (parsed.rdmCapable && (ARTNET_STYLE_MAP[parsed.style] || 'node') === 'node' && !d.isSelf) {
          const addrs = sortedPorts.filter((p) => p.canOutput).map((p) => p.outUniverse & 0xff);
          if (addrs.length > 0) {
            this.sendArtNetUdp(d.ip, buildArtTodRequest(parsed.netSwitch, addrs));
          }
        }
      }
      if (wasOffline) {
        this.log('ok', `${parsed.shortName || d.ip} is back online`);
      }
    }
  }

  private onSacnPacket(msg: Buffer, rinfo: dgram.RemoteInfo): void {
    const parsed = parseSacn(msg);
    if (!parsed) return;
    const srcIp = this.normalizePeerIp(rinfo.address);
    if (!srcIp) return;

    if (parsed.type === 'discovery') {
      this.sacnDiscovery.set(parsed.cid, {
        ip: srcIp,
        cid: parsed.cid,
        name: parsed.sourceName,
        universes: parsed.universes,
        t: Date.now(),
      });
      parsed.universes.forEach((u) => this.joinSacnUniverse(u));
      this.upsertDevice(srcIp).seenBy.sacn = true;
      return;
    }

    const op =
      parsed.type === 'data'
        ? parsed.startCode === 0xdd
          ? 'per-channel priority'
          : parsed.startCode === 0
            ? 'DMX data'
            : `start code ${parsed.startCode}`
        : parsed.type;
    this.recordStat('sACN', srcIp, op);

    if (parsed.type !== 'data' || parsed.startCode !== 0) return;
    // Ignore E1.31 Preview_Data frames (options bit 7) so blind/preview feeds do not trigger live conflicts
    if ((parsed.options & 0x80) !== 0) return;

    const isTerminated = (parsed.options & 0x40) !== 0;
    const key = `${parsed.cid}|${parsed.universe}`;
    let flow = this.sacnFlows.get(key);
    if (!flow) {
      flow = {
        src: srcIp,
        cid: parsed.cid,
        name: parsed.sourceName,
        universe: parsed.universe,
        priority: parsed.priority,
        rate: 0,
        total: 0,
        active: !isTerminated,
        terminated: isTerminated,
        firstSeen: Date.now(),
        lastSeen: 0,
      };
      this.sacnFlows.set(key, flow);
      if (!isTerminated) {
        this.log('info', `sACN universe ${parsed.universe} from ${parsed.sourceName || srcIp}`);
      }
    }

    const wasActive = flow.active;
    flow.priority = parsed.priority;
    flow.name = parsed.sourceName;
    flow.src = srcIp;
    flow.total++;
    flow.lastSeen = Date.now();
    flow.terminated = isTerminated;
    if (isTerminated) {
      flow.active = false;
      if (wasActive) {
        this.log('info', `sACN universe ${parsed.universe} from ${parsed.sourceName || srcIp} closed cleanly`);
      }
    }

    const d = this.upsertDevice(srcIp);
    d.seenBy.sacn = true;
    d.sacnName = parsed.sourceName;

    if (
      this.dmxSub &&
      this.dmxSub.protocol === 'sacn' &&
      this.dmxSub.universe === parsed.universe &&
      (!this.dmxSub.src || this.dmxSub.src === srcIp) &&
      (!this.dmxSub.cid || this.dmxSub.cid === parsed.cid)
    ) {
      const channels = extractSacnDmxChannels(msg);
      if (channels) {
        this.pushDmxTap({
          protocol: 'sacn',
          universe: parsed.universe,
          src: srcIp,
          cid: parsed.cid,
          sourceName: parsed.sourceName,
          priority: parsed.priority,
          sequence: parsed.sequence,
          rate: flow.rate,
          channels,
          timestamp: flow.lastSeen,
        });
      }
    }
  }

  private queryMdns(): void {
    if (!this.mdns || this.adapterOffline) return;
    try {
      this.mdns.query({
        questions: [...DANTE_MDNS_SERVICES, ...OTHER_MDNS_SERVICES].map((name) => ({
          name,
          type: 'PTR',
        })),
      });

      let asked = 0;
      for (const d of this.devices.values()) {
        if (d.isSelf || d.hostName || (d.nameTries || 0) >= 3 || asked >= 24) continue;
        d.nameTries = (d.nameTries || 0) + 1;
        asked++;
        this.mdns.query({
          questions: [{ name: `${d.ip.split('.').reverse().join('.')}.in-addr.arpa`, type: 'PTR' }],
        });
      }

      for (const [inst, info] of this.mdnsInstances) {
        if (!info.target) {
          this.mdns.query({ questions: [{ name: inst, type: 'SRV' }] });
        } else if (!this.mdnsHosts.has(info.target)) {
          this.mdns.query({ questions: [{ name: info.target, type: 'A' }] });
        }
      }
    } catch {
      // ignore if socket not ready
    }
  }

  private onMdnsResponse(
    res: {
      answers?: Array<{ name: string; type: string; data: unknown }>;
      additionals?: Array<{ name: string; type: string; data: unknown }>;
    },
    senderAddr?: string,
  ): void {
    // Ignore foreign-subnet mDNS packets leaked across unrelated OS adapters
    if (
      senderAddr &&
      isValidIpv4(senderAddr) &&
      !isLoopbackIp(senderAddr) &&
      !this.localIps.has(senderAddr) &&
      this.iface &&
      !this.isAllowedMdnsIp(senderAddr)
    ) {
      return;
    }

    const now = Date.now();
    const records = [...(res.answers || []), ...(res.additionals || [])];
    const touchedInstances = new Set<string>();
    const touchedTargets = new Set<string>();

    for (const rec of records) {
      if (rec.type === 'PTR' && MDNS_SERVICE_RX.test(rec.name)) {
        const inst = String(rec.data);
        const existing = this.mdnsInstances.get(inst);
        if (!existing) {
          this.mdnsInstances.set(inst, { service: rec.name, lastSeen: now });
        } else {
          existing.lastSeen = now;
        }
        touchedInstances.add(inst);
      }
    }

    for (const rec of records) {
      if (rec.type === 'PTR' && /\.in-addr\.arpa$/i.test(rec.name)) {
        const ip = rec.name.replace(/\.in-addr\.arpa$/i, '').split('.').reverse().join('.');
        if (!isUsablePeerIpv4(ip) || !this.isAllowedMdnsIp(ip)) continue;
        const d = this.devices.get(ip);
        if (d && !d.isSelf) {
          d.hostName = String(rec.data).replace(/\.local\.?$/i, '');
        }
      } else if (rec.type === 'A' && /\.local$/i.test(rec.name)) {
        const ip = String(rec.data);
        if (!isUsablePeerIpv4(ip) || !this.isAllowedMdnsIp(ip)) continue;
        const d = this.devices.get(ip);
        if (d && !d.isSelf && !d.hostName) {
          d.hostName = rec.name.replace(/\.local$/i, '');
        }
      }
    }

    for (const rec of records) {
      if (rec.type === 'SRV' && this.mdnsInstances.has(rec.name)) {
        const srv = rec.data as { target?: string; port?: number };
        Object.assign(this.mdnsInstances.get(rec.name)!, {
          target: srv.target,
          port: srv.port,
          lastSeen: now,
        });
        touchedInstances.add(rec.name);
        if (srv.target) touchedTargets.add(srv.target);
      } else if (rec.type === 'TXT' && this.mdnsInstances.has(rec.name)) {
        const txt: Record<string, string> = {};
        const items = Array.isArray(rec.data) ? rec.data : [rec.data];
        for (const item of items) {
          const s = Buffer.isBuffer(item) ? item.toString() : String(item);
          const idx = s.indexOf('=');
          if (idx > 0) txt[s.slice(0, idx)] = s.slice(idx + 1);
        }
        const entry = this.mdnsInstances.get(rec.name)!;
        entry.txt = txt;
        entry.lastSeen = now;
        touchedInstances.add(rec.name);
      } else if (rec.type === 'A') {
        const ip = String(rec.data);
        if (
          (isUsablePeerIpv4(ip) && this.isAllowedMdnsIp(ip)) ||
          this.localIps.has(ip)
        ) {
          this.mdnsHosts.set(rec.name, { ip, lastSeen: now });
          touchedTargets.add(rec.name);
        }
      }
    }

    for (const [inst, info] of this.mdnsInstances) {
      const instTouched = touchedInstances.has(inst);
      const targetTouched = Boolean(info.target && touchedTargets.has(info.target));
      if (!instTouched && !targetTouched) {
        continue;
      }
      const hostEntry = info.target ? this.mdnsHosts.get(info.target) : undefined;
      if (!hostEntry) continue;
      if (instTouched) {
        hostEntry.lastSeen = now;
      }
      if (isLoopbackIp(hostEntry.ip)) continue;
      const resolvedIp = this.normalizePeerIp(hostEntry.ip);
      if (!resolvedIp || !this.isAllowedMdnsIp(resolvedIp)) continue;

      if (/netaudio/.test(info.service) && !instTouched && this.devices.get(resolvedIp)?.dante) {
        continue;
      }
      const d = this.upsertDevice(resolvedIp);
      const name = inst.split('._')[0];

      if (/netaudio/.test(info.service)) {
        const isChannel = /_netaudio-chan\b/.test(info.service);
        const isNew = !d.dante;
        const wasOffline = Boolean(d.danteOffline);
        const preferredName = isChannel
          ? d.dante?.name || (name.includes('@') ? name.split('@').slice(1).join('@') || name : name)
          : name;
        d.dante = {
          name: preferredName,
          model: info.txt?.model || info.txt?.model_id || d.dante?.model || null,
          manufacturer: info.txt?.mf || info.txt?.manufacturer || d.dante?.manufacturer || null,
          lastSeen: now,
        };
        d.seenBy.dante = true;
        d.danteOffline = false;
        if (isNew) {
          this.log('info', `Dante device ${preferredName} at ${resolvedIp}`);
        } else if (wasOffline) {
          this.log('ok', `Dante device ${preferredName} is back`);
        }
      } else if (/apple-midi/.test(info.service)) {
        d.networkMidi = name;
        d.seenBy.netMidi = true;
      } else if (/_osc\./.test(info.service)) {
        d.seenBy.oscService = true;
      } else if (/_ndi\./.test(info.service)) {
        d.ndi = d.ndi || [];
        if (!d.ndi.includes(name)) {
          d.ndi.push(name);
          this.log('info', `NDI source ${name} at ${resolvedIp}`);
        }
        d.seenBy.ndi = true;
      } else if (/_qlab\./.test(info.service)) {
        d.qlab = name;
        d.seenBy.qlab = true;
      } else if (/ravenna/.test(info.service)) {
        d.ravenna = d.ravenna || [];
        if (!d.ravenna.includes(name)) d.ravenna.push(name);
        d.seenBy.ravenna = true;
      }
    }
  }

  private tick(): void {
    const now = Date.now();
    let dirty = false;

    // Update packet-per-second rates and check timeouts for Art-Net, sACN, OSC
    const updateFlowMap = <
      T extends { total: number; rate: number; lastSeen: number; active: boolean; terminated?: boolean },
    >(
      map: Map<string, T>,
      prevCounts: Map<string, number>,
      protoName: string,
      describe: (f: T) => string,
      idleSeverity: 'problem' | 'warn' | 'info' = 'problem',
    ) => {
      for (const [k, f] of map.entries()) {
        const prev = prevCounts.get(k) || 0;
        const nextRate = Math.max(0, f.total - prev);
        if (nextRate !== f.rate) {
          f.rate = nextRate;
          dirty = true;
        }
        prevCounts.set(k, f.total);

        if (this.adapterOffline || f.terminated) continue;
        const stopped = now - f.lastSeen > STOP_AFTER_MS;
        if (stopped && f.active) {
          f.active = false;
          dirty = true;
          this.log(idleSeverity, `${protoName} ${describe(f)} ${idleSeverity === 'info' ? 'idle' : 'stopped'}`);
        } else if (!stopped && !f.active) {
          f.active = true;
          dirty = true;
          this.log('ok', `${protoName} ${describe(f)} resumed`);
        }
      }
    };

    // Reuse prevTotal attached dynamically or via count delta
    for (const st of this.stats.values()) {
      if (st.count > 0 || st.rate > 0) dirty = true;
      st.rate = st.count;
      st.count = 0;
    }

    for (const [k, v] of this.sapStreams.entries()) {
      if (now - v.last > 300000) {
        this.sapStreams.delete(k);
        dirty = true;
      }
    }

    for (const [k, v] of this.mdnsInstances.entries()) {
      if (now - v.lastSeen > 300000) {
        this.mdnsInstances.delete(k);
      }
    }
    for (const [k, v] of this.mdnsHosts.entries()) {
      if (now - v.lastSeen > 300000) {
        this.mdnsHosts.delete(k);
      }
    }

    updateFlowMap(this.artnetFlows, this.prevArtCounts, 'Art-Net', (f) => `universe ${f.universe} from ${f.src}`);
    updateFlowMap(this.sacnFlows, this.prevSacnCounts, 'sACN', (f) => `universe ${f.universe} from ${f.name || f.src}`);
    updateFlowMap(this.oscFlows, this.prevOscCounts, 'OSC', (f) => `from ${f.src} (port ${f.port})`, 'info');

    if (!this.adapterOffline) {
      for (const c of this.ptpClocks.values()) {
        const stopped = now - c.lastSeen > 5000;
        if (stopped && !c.stopped) {
          c.stopped = true;
          dirty = true;
          this.log('warn', `PTPv${c.version} clock from ${c.src} stopped`);
        } else if (!stopped && c.stopped) {
          c.stopped = false;
          dirty = true;
          this.log('ok', `PTPv${c.version} clock from ${c.src} resumed`);
        }
      }

      for (const a of this.artTimecode.values()) {
        const stopped = now - a.last >= STOP_AFTER_MS;
        if (stopped && !a.stopped) {
          a.stopped = true;
          dirty = true;
          this.log('warn', `Art-Net timecode from ${a.src} stopped`);
        }
      }

      for (const d of this.devices.values()) {
        if (d.isSelf) continue;
        if (d.artnetLastReply && now - d.artnetLastReply > OFFLINE_AFTER_MS && d.online) {
          d.online = false;
          dirty = true;
          this.log('problem', `${d.artnet?.shortName || d.ip} stopped answering ArtPoll`);
        }

        // ArtPollReply + Broadcast flow per-port output drop detection (Active -> Idle for >= 5s while node online)
        if (d.online && d.artnetPortsMap && d.artnetPortWatch && d.artnet) {
          let portChanged = false;
          const entries = Object.entries(d.artnetPortsMap).sort(
            ([, a], [, b]) => a.bindIndex - b.bindIndex || a.port - b.port,
          );
          let outIdx = 0;
          for (const [key, port] of entries) {
            if (!port.canOutput) continue;
            outIdx++;
            const watch = d.artnetPortWatch[key];
            if (!watch) continue;
            const rawBcast = port.outputSacn
              ? { seen: false, active: false, timedOut: false, latestAt: 0 }
              : this.getArtNetBroadcastState(port.outUniverse, now);
            const bcastApplies =
              rawBcast.seen && (!watch.ignoreBcastBefore || rawBcast.latestAt > watch.ignoreBcastBefore);
            const bcast = bcastApplies
              ? rawBcast
              : { seen: false, active: false, timedOut: false, latestAt: 0 };
            const rawActive = watch.rawOutputActive ?? port.outputActive;
            // When Broadcast Art-Net was observed on this universe, trust live ArtDMX frame activity
            // as well as GoodOutput so hardware nodes that keep GoodOutput=0x80 still turn red on stop.
            const effectiveActive = bcast.seen ? rawActive && !bcast.timedOut : rawActive;

            if (effectiveActive) {
              watch.lastActiveAt = bcast.seen && bcast.latestAt > 0 ? Math.max(watch.lastActiveAt, bcast.latestAt) : now;
              if (watch.dropped || !port.outputActive || port.outputDropped) {
                const wasDropped = watch.dropped;
                watch.dropped = false;
                port.outputDropped = false;
                port.outputActive = true;
                portChanged = true;
                dirty = true;
                if (wasDropped) {
                  this.log(
                    'ok',
                    `${d.artnet.shortName || d.label || d.ip}: Art-Net port (U${port.outUniverse}) DMX output resumed`,
                  );
                }
              }
            } else if (watch.everActive && !watch.dropped && now - watch.lastActiveAt >= 5000) {
              watch.dropped = true;
              port.outputDropped = true;
              port.outputActive = false;
              portChanged = true;
              dirty = true;
              this.log(
                'warn',
                `${d.artnet.shortName || d.label || d.ip} Port ${outIdx} (U${port.outUniverse}) stopped outputting DMX`,
              );
            }
          }
          if (portChanged) {
            d.artnet.ports = sortArtNetPorts(d.artnetPortsMap);
          }
        }

        // Console output watchdog: detect when lighting console/onPC stops all DMX while PC remains reachable
        if (isLightingConsoleDevice(d)) {
          const artList = Array.from(this.artnetFlows.values()).filter((f) => f.src === d.ip);
          const sacnList = Array.from(this.sacnFlows.values()).filter(
            (f) => f.src === d.ip && !f.terminated,
          );
          const totalConsoleFlows = artList.length + sacnList.length;
          const activeConsoleFlows =
            artList.filter((f) => f.active).length + sacnList.filter((f) => f.active).length;

          if (activeConsoleFlows > 0) {
            d.consoleLastDmxAt = now;
            if (d.consoleDmxStopLogged) {
              d.consoleDmxStopLogged = false;
              this.log('ok', `${d.artnet?.shortName || d.label || d.ip} resumed DMX output`);
            }
          } else if (
            d.online &&
            d.missedProbes === 0 &&
            totalConsoleFlows > 0 &&
            d.consoleLastDmxAt &&
            !d.consoleDmxStopLogged &&
            now - d.consoleLastDmxAt >= 5000
          ) {
            d.consoleDmxStopLogged = true;
            dirty = true;
            this.log(
              'problem',
              `${d.artnet?.shortName || d.label || d.ip} stopped all DMX output while PC is still online`,
            );
          }
        }

        if (d.dante && now - d.dante.lastSeen > DANTE_OFFLINE_MS && !d.danteOffline) {
          d.danteOffline = true;
          dirty = true;
          this.log('problem', `Dante device ${d.dante.name} disappeared`);
        } else if (d.dante && now - d.dante.lastSeen <= DANTE_OFFLINE_MS && d.danteOffline) {
          d.danteOffline = false;
          dirty = true;
          this.log('ok', `Dante device ${d.dante.name} is back`);
        }
      }
    }

    const hasLiveActivity =
      dirty ||
      Array.from(this.artnetFlows.values()).some((f) => f.active) ||
      Array.from(this.sacnFlows.values()).some((f) => f.active) ||
      Array.from(this.oscFlows.values()).some((f) => f.active) ||
      Array.from(this.ptpClocks.values()).some((c) => !c.stopped) ||
      Array.from(this.artTimecode.values()).some((a) => !a.stopped) ||
      this.timecode.mtc.some((m) => m.running) ||
      Boolean(this.timecode.ltc?.running);

    if (hasLiveActivity || now - this.lastSnapshotEmitAt >= 3000) {
      this.emitSnapshot();
    }
  }

  private prevArtCounts = new Map<string, number>();
  private prevSacnCounts = new Map<string, number>();
  private prevOscCounts = new Map<string, number>();

  private pushProbeSample(dev: InternalDevice, sample: number | null): void {
    const hist = dev.probeHistory || (dev.probeHistory = []);
    hist.push(sample);
    if (hist.length > 24) {
      hist.splice(0, hist.length - 24);
    }
  }

  private recordPingHit(ip: string, latencyMs: number | null): void {
    const dev = this.upsertDevice(ip);
    const waitingArtPoll = Boolean(
      dev.artnetLastReply && Date.now() - dev.artnetLastReply > OFFLINE_AFTER_MS,
    );
    const wasOffline = !dev.online && !waitingArtPoll;
    dev.seenBy.ping = true;
    if (!waitingArtPoll) {
      dev.online = true;
    }
    dev.missedProbes = 0;
    if (latencyMs !== null) {
      dev.latencyMs = latencyMs;
      this.pushProbeSample(dev, latencyMs);
    } else {
      this.pushProbeSample(dev, dev.latencyMs ?? 1);
    }
    if (wasOffline) this.log('ok', `${dev.label || ip} is back online`);
  }

  private mergeArpEntries(
    entries: Array<{ ip: string; mac: string; interfaceIp?: string; interfaceName?: string }>,
  ): void {
    if (!this.iface) return;
    const allowedInterfaceIps = new Set([
      this.iface.address,
      ...this.iface.extraSubnets.map((s) => s.address),
    ]);
    const broadcastIps = new Set([
      this.iface.broadcast,
      ...this.iface.extraSubnets.map((s) => s.broadcast),
      '255.255.255.255',
    ]);

    for (const entry of entries) {
      if (entry.interfaceIp && !allowedInterfaceIps.has(entry.interfaceIp)) continue;
      if (entry.interfaceName && entry.interfaceName !== this.iface.name) continue;
      if (entry.ip !== this.iface.address && this.localIps.has(entry.ip)) continue;
      const ip = this.normalizePeerIp(entry.ip);
      if (!ip || broadcastIps.has(ip)) continue;

      const dev = this.upsertDevice(ip);
      dev.seenBy.arp = true;
      const macLower = entry.mac.toLowerCase();
      if (!dev.macHistory.includes(entry.mac)) {
        // Ignore secondary NIC MACs belonging to this same host on self IP
        if (!(dev.isSelf && this.localMacs.has(macLower))) {
          dev.macHistory.push(entry.mac);
          if (dev.macHistory.length > 1) {
            this.log('problem', `IP conflict detected on ${ip}: MACs ${dev.macHistory.join(' vs ')}`);
          }
        }
      }
      if (!dev.isSelf && (!dev.mac || dev.mac !== entry.mac)) {
        dev.mac = entry.mac;
        const res = resolveDeviceVendor(dev.mac, this.vendorOverrides, false);
        dev.isRandomMac = res.isRandomMac;
        dev.vendor = res.vendor;
      }
    }
  }

  private recordSnmpDevice(
    ip: string,
    r: { name: string; descr: string; community?: string; isHttp?: boolean },
  ): void {
    const d = this.upsertDevice(ip);
    const waitingArtPoll = Boolean(
      d.artnetLastReply && Date.now() - d.artnetLastReply > OFFLINE_AFTER_MS,
    );
    const wasOffline = !d.online && !waitingArtPoll;
    if (r.name && r.name !== d.snmpName) {
      this.log('ok', `${ip} identified via ${r.isHttp ? 'HTTP' : 'SNMP'} as "${r.name}"`);
    }
    d.snmpName = r.name || d.snmpName || null;
    d.snmpDescr = r.descr || d.snmpDescr || null;
    d.snmpAt = Date.now();
    if (r.community) d.snmpCommunity = r.community;
    if (!r.isHttp) {
      d.seenBy.snmp = true;
    }
    if (!waitingArtPoll) {
      d.online = true;
    }
    d.missedProbes = 0;
    if (wasOffline) {
      this.log('ok', `${d.snmpName || ip} is answering again`);
    }
  }

  private recordBadSnmp(ip: string, err: Error): void {
    const d = this.upsertDevice(ip);
    const first = !d.snmpBad || Date.now() - d.snmpBad.at > 600000;
    d.snmpBad = { at: Date.now(), msg: String(err?.message || err).slice(0, 160) };
    if (first) {
      this.log('warn', `${d.snmpName || ip} sent an unreadable SNMP reply (${d.snmpBad.msg}).`);
    }
  }

  private async readSnmpNames(): Promise<void> {
    if (!this.running || this.adapterOffline || this.namesBusy) return;
    const gen = this.sessionGen;
    this.namesBusy = true;
    try {
      const now = Date.now();
      const todo = Array.from(this.devices.values())
        .filter(
          (d) =>
            !d.isSelf &&
            !d.dante &&
            !d.artnet &&
            this.isOnAnyAdapterSubnet(d.ip) &&
            (!d.snmpAt || (d.snmpName ? now - d.snmpAt > 120000 : (d.snmpTries || 0) < 3 && now - d.snmpAt > 60000)),
        )
        .slice(0, 24);

      await Promise.all(
        todo.map(async (d) => {
          d.snmpAt = Date.now();
          const hit = await probeSnmpHello(d.ip, undefined, (errIp, err) => {
            if (this.running && this.sessionGen === gen) {
              this.recordBadSnmp(errIp, err);
            }
          });
          if (!this.running || this.sessionGen !== gen) return;
          if (hit) {
            this.recordSnmpDevice(d.ip, hit);
          } else {
            d.snmpTries = (d.snmpTries || 0) + 1;
          }
        }),
      );
    } finally {
      if (this.sessionGen === gen) this.namesBusy = false;
    }
  }

  private async pollArp(): Promise<void> {
    if (!this.running || this.adapterOffline || this.arpBusy) return;
    const gen = this.sessionGen;
    this.arpBusy = true;
    try {
      const entries = await readArp();
      if (!this.running || this.sessionGen !== gen) return;
      this.mergeArpEntries(entries);
    } catch {
      // ignore
    } finally {
      if (this.sessionGen === gen) this.arpBusy = false;
    }
  }

  private async probeDevices(): Promise<void> {
    if (!this.running || this.adapterOffline || this.probeBusy) return;
    const gen = this.sessionGen;
    this.probeBusy = true;
    try {
      const now = Date.now();
      const swByIp = new Map(this.switchWatch.list().map((s) => [s.ip, s]));
      const targetSet = new Set<string>();

      const addTarget = (ip: string) => {
        if (targetSet.size >= 64) return;
        if (!ip || (this.iface && ip === this.iface.address)) return;
        const d = this.devices.get(ip);
        if (d?.artnetLastReply && now - d.artnetLastReply < 4000) return;
        const sw = swByIp.get(ip);
        if (sw?.ok && sw.at && now - sw.at < 10000) return;
        targetSet.add(ip);
      };

      for (const ip of this.watchedIps) addTarget(ip);
      for (const ip of this.rackLinkedIps) addTarget(ip);
      for (const d of this.devices.values()) {
        if (
          !d.isSelf &&
          this.isOnAnyAdapterSubnet(d.ip) &&
          (d.seenBy.ping || d.watched || this.rackLinkedIps.has(d.ip))
        ) {
          addTarget(d.ip);
        }
      }

      const targets = Array.from(targetSet);
      if (targets.length === 0) return;

      let stateChanged = false;
      let idx = 0;

      const worker = async (): Promise<void> => {
        while (idx < targets.length && this.running && this.sessionGen === gen && !this.adapterOffline) {
          const ip = targets[idx++];
          const res = await pingOnce(ip, 500);
          if (!this.running || this.sessionGen !== gen || this.adapterOffline) return;

          if (res.alive) {
            const existing = this.devices.get(ip);
            if (!existing && !this.rackLinkedIps.has(ip) && !this.watchedIps.has(ip)) continue;
            const dev = existing || this.upsertDevice(ip);
            // If an ArtPoll device timed out on ArtPoll, log latency without flapping online=true
            // every 3s until ArtPollReply resumes.
            const waitingArtPoll = Boolean(
              dev.artnetLastReply && Date.now() - dev.artnetLastReply > OFFLINE_AFTER_MS,
            );
            const recovered = !dev.online && !waitingArtPoll;
            if (!waitingArtPoll) {
              dev.online = true;
            }
            dev.missedProbes = 0;
            dev.lastSeen = Date.now();
            if (res.latencyMs !== null) dev.latencyMs = res.latencyMs;
            this.pushProbeSample(dev, res.latencyMs ?? dev.latencyMs ?? 1);
            dev.seenBy.ping = true;
            if (recovered) {
              stateChanged = true;
              this.log('ok', `${dev.label || dev.snmpName || ip} is back online`);
            }
          } else {
            const dev = this.devices.get(ip);
            if (!dev) continue;
            if (!dev.seenBy.ping && !dev.watched) continue;
            this.pushProbeSample(dev, null);
            dev.missedProbes += 1;
            if (dev.missedProbes >= PROBE_MISS_THRESHOLD && dev.online) {
              dev.online = false;
              dev.latencyMs = null;
              stateChanged = true;
              this.log(
                'problem',
                `${dev.label || dev.snmpName || ip} disconnected (missed ${PROBE_MISS_THRESHOLD} pings)`,
              );
            }
          }
        }
      };

      await Promise.all(
        Array.from({ length: Math.min(PROBE_CONCURRENCY, targets.length) }, worker),
      );

      if (stateChanged && this.running && this.sessionGen === gen) {
        this.emitSnapshot();
      }
    } finally {
      if (this.sessionGen === gen) this.probeBusy = false;
    }
  }

  private rejoinAllMulticast(nicIp: string): boolean {
    let allJoined = true;
    for (const u of Array.from(this.sacnDesiredUniverses)) {
      if (this.listening.sacn && !this.joinSacnUniverse(u, true)) allJoined = false;
    }
    for (let idx = 0; idx < this.ptpSocks.length; idx++) {
      const ptpLabel = idx === 0 ? 'ptp319' : 'ptp320';
      if (!this.listening[ptpLabel]) continue;
      if (!this.joinGroups(this.ptpSocks[idx], ['224.0.1.129', '224.0.1.130', '224.0.1.131', '224.0.1.132'], nicIp)) {
        allJoined = false;
      }
    }
    if (this.psnSock && this.listening.psn && !this.joinGroups(this.psnSock, ['236.10.10.10'], nicIp)) allJoined = false;
    if (this.citpSock && this.listening.citp && !this.joinGroups(this.citpSock, ['224.0.0.180', '239.224.0.180'], nicIp)) allJoined = false;
    if (this.sapSock && this.listening.sap && !this.joinGroups(this.sapSock, ['239.255.255.255', '224.2.127.254'], nicIp)) allJoined = false;
    return allJoined;
  }

  private bumpRecoveryGraceTimestamps(now: number): void {
    for (const d of this.devices.values()) {
      d.lastSeen = now;
      if (d.artnetLastReply && d.online) d.artnetLastReply = now;
      if (d.artnetPortWatch) {
        for (const watch of Object.values(d.artnetPortWatch)) {
          if (!watch.dropped) {
            watch.lastActiveAt = now;
          }
        }
      }
      if (d.consoleLastDmxAt && !d.consoleDmxStopLogged) {
        d.consoleLastDmxAt = now;
      }
      if (d.dante && !d.danteOffline) d.dante.lastSeen = now;
      d.missedProbes = 0;
    }
    for (const f of this.artnetFlows.values()) if (f.active) f.lastSeen = now;
    for (const f of this.sacnFlows.values()) if (f.active) f.lastSeen = now;
    for (const f of this.oscFlows.values()) if (f.active) f.lastSeen = now;
    for (const c of this.ptpClocks.values()) if (!c.stopped) c.lastSeen = now;
    for (const a of this.artTimecode.values()) if (!a.stopped) a.last = now;
  }

  private async refreshInterfaces(): Promise<void> {
    if (!this.running || !this.iface || this.ifaceBusy) return;
    const gen = this.sessionGen;
    this.ifaceBusy = true;
    try {
      const list = await listInterfaces();
      if (!this.running || this.sessionGen !== gen || !this.iface) return;
      this.allInterfaces = list;
      this.refreshLocalIdentities(list);

      const match =
        list.find((i) => i.name === this.iface?.name && i.address === this.iface?.address) ||
        list.find((i) => i.name === this.iface?.name && !i.isLinkLocal) ||
        list.find((i) => i.name === this.iface?.name);

      if (!match) {
        if (!this.adapterOffline) {
          this.adapterOffline = true;
          for (const d of this.devices.values()) {
            if (d.isSelf) d.online = false;
          }
          this.switchWatch.setAdapterOffline(true);
          this.log('problem', `Network adapter ${this.iface.label} link lost`);
          this.emitSnapshot();
        }
        return;
      }

      const prevIp = this.iface.address;
      const prevSubKey = JSON.stringify(this.iface.extraSubnets);
      const nextSubKey = JSON.stringify(match.extraSubnets);
      const ipChanged = match.address !== prevIp || match.netmask !== this.iface.netmask;
      const extraChanged = prevSubKey !== nextSubKey;
      const wasOffline = this.adapterOffline;

      if (wasOffline || ipChanged || extraChanged) {
        this.iface = match;
        this.adapterOffline = false;
        this.switchWatch.setAdapterOffline(false);
        if (ipChanged && prevIp !== match.address) {
          this.devices.delete(prevIp);
        }
        this.ensureSelfDevice(match);
        for (const d of this.devices.values()) {
          if (d.isSelf) d.online = true;
        }

        if (wasOffline || ipChanged) {
          if (wasOffline) {
            this.bumpRecoveryGraceTimestamps(Date.now());
          }
          const joinedOk = this.rejoinAllMulticast(match.address);
          this.openMdns(match.address);
          if (!joinedOk && !this.multicastRetryTimer) {
            this.multicastRetryTimer = setTimeout(() => {
              this.multicastRetryTimer = null;
              if (this.running && this.sessionGen === gen && !this.adapterOffline && this.iface) {
                this.rejoinAllMulticast(this.iface.address);
                this.openMdns(this.iface.address);
                this.sendArtPoll();
                this.queryMdns();
              }
            }, 1500);
          }
          this.sendArtPoll();
          this.queryMdns();
          this.log('ok', `Network adapter ${match.label} (${match.address}/${match.prefix}) ready`);
        }
        this.emitSnapshot();
      }
    } catch {
      // ignore
    } finally {
      if (this.sessionGen === gen) this.ifaceBusy = false;
    }
  }
}
