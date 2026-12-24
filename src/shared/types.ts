export interface SubnetEntry {
  address: string;
  netmask: string;
  prefix: number;
  network: string;
  broadcast: string;
}

export interface NetworkInterfaceInfo {
  name: string;
  label: string;
  address: string;
  netmask: string;
  prefix: number;
  mac: string;
  network: string;
  broadcast: string;
  isWifi: boolean;
  isVirtual: boolean;
  isLinkLocal: boolean;
  extraSubnets: SubnetEntry[];
}

export type Department = 'lighting' | 'sound' | 'video' | 'timecode' | 'network';

export type DeviceKind =
  | 'console'
  | 'consoleLaptop'
  | 'node'
  | 'audioConsole'
  | 'stagebox'
  | 'amp'
  | 'media'
  | 'led'
  | 'projector'
  | 'switch'
  | 'laptop'
  | 'midi'
  | 'iface'
  | 'device';

export interface ArtNetPortInfo {
  port: number;
  bindIndex: number;
  canOutput: boolean;
  canInput: boolean;
  portType: number;
  outUniverse: number;
  inUniverse: number;
  outputActive: boolean;
  outputDropped?: boolean;
  merging: boolean;
  mergeLtp?: boolean;
  outputSacn: boolean;
  inputActive: boolean;
  inputDisabled?: boolean;
  rdmDisabled?: boolean;
}

export interface RdmFixture {
  uid: string;
  bindIndex: number;
  port: number; // 1-based physical port within device or relative port
  universe: number;
  manufacturer?: string;
  model?: string;
  dmxAddress?: number;
  footprint?: number;
  identifying?: boolean;
  lastSeen: number;
}

export interface ArtNetPortPatch {
  bindIndex: number;
  port: number; // 0..3 within bindIndex
  direction?: 'out' | 'in';
  universeLow?: number; // 0..15
  protocol?: 'artnet' | 'sacn';
  merge?: 'htp' | 'ltp';
  rdmEnabled?: boolean;
}

export interface ArtNetNodeConfigPatch {
  ip: string;
  shortName?: string;
  longName?: string;
  netSwitch?: number;
  subSwitch?: number;
  ports?: ArtNetPortPatch[];
}

export interface ArtNetIpConfigPatch {
  targetIp: string;
  dhcp: boolean;
  ip?: string;
  mask?: string;
  gateway?: string;
}

export interface ArtNetNodeApplyResult {
  ok: boolean;
  verified: boolean;
  warnings: string[];
  error?: string;
  updatedIp?: string;
}

export interface ArtNetDmxTestConfig {
  ip: string;
  universe: number;
  mode: 'manual' | 'chase' | 'sine';
  startChannel: number; // 1..512
  channelCount: number; // 1..512
  level: number; // 0..255
  speedHz: number; // 0.5..10
}

export interface ArtNetDeviceInfo {
  shortName: string;
  longName: string;
  nodeReport: string;
  style: string;
  oem: number;
  esta: number;
  mac: string | null;
  ports: ArtNetPortInfo[];
  lastReply: number;
  netSwitch?: number;
  subSwitch?: number;
  indicatorState?: 'unknown' | 'locate' | 'mute' | 'normal';
  rdmCapable?: boolean;
  supportsSacn?: boolean;
  supportsDhcp?: boolean;
  supports15Bit?: boolean;
  supportsWebUi?: boolean;
  supportsIpProg?: boolean;
}

export interface DanteDeviceInfo {
  name: string;
  model: string | null;
  manufacturer: string | null;
  lastSeen: number;
}

export interface CitpDeviceInfo {
  kind: string;
  name: string;
  state: string;
}

export interface DeviceSeenBy {
  self?: boolean;
  ping?: boolean;
  arp?: boolean;
  artnetReply?: boolean;
  artnetDmx?: boolean;
  artPoll?: boolean;
  artTc?: boolean;
  sacn?: boolean;
  osc?: boolean;
  ptp?: boolean;
  dante?: boolean;
  netMidi?: boolean;
  oscService?: boolean;
  ndi?: boolean;
  qlab?: boolean;
  ravenna?: boolean;
  psn?: boolean;
  citp?: boolean;
  kinet?: boolean;
  sap?: boolean;
  snmp?: boolean;
}

export interface DiscoveredDevice {
  ip: string;
  mac: string | null;
  macHistory: string[];
  vendor: string | null;
  isRandomMac: boolean;
  isSelf: boolean;
  onPrimarySubnet: boolean;
  onAnyAdapterSubnet: boolean;
  latencyMs: number | null;
  latencyHistory?: Array<number | null>;
  packetLossPct?: number;
  firstSeen: number;
  lastSeen: number;
  online: boolean;
  watched: boolean;
  missedProbes: number;
  label: string;
  seenBy: DeviceSeenBy;

  // Protocol & metadata enrichment
  hostName?: string | null;
  mask?: string | null;
  maskSource?: 'device' | 'assumed';
  dhcp?: boolean | null;
  gateway?: string | null;
  artnet?: ArtNetDeviceInfo | null;
  dante?: DanteDeviceInfo | null;
  danteOffline?: boolean;
  sacnName?: string | null;
  ndi?: string[];
  qlab?: string | null;
  networkMidi?: string | null;
  ravenna?: string[];
  citp?: CitpDeviceInfo | null;
  psnName?: string | null;
  snmpName?: string | null;
  snmpDescr?: string | null;
  snmpCommunity?: string | null;
  snmpBad?: { at: number; msg: string } | null;
  rdmFixtures?: RdmFixture[];

  // Classification
  department: Department;
  kind: DeviceKind;
  displayName: string;
}

// Live protocol flows
export interface ArtNetFlow {
  src: string;
  universe: number;
  rate: number;
  total: number;
  active: boolean;
  firstSeen: number;
  lastSeen: number;
  age: number;
  seqJumps: number;
}

export interface ArtTimecodeInfo {
  src: string;
  tc: string;
  fps: string;
  age: number;
}

export interface SacnFlow {
  src: string;
  cid: string;
  name: string;
  universe: number;
  priority: number;
  rate: number;
  total: number;
  active: boolean;
  terminated: boolean;
  firstSeen: number;
  lastSeen: number;
  age: number;
}

export interface SacnDiscoveryInfo {
  ip: string;
  cid: string;
  name: string;
  universes: number[];
  age: number;
}

export interface OscFlow {
  src: string;
  port: number;
  rate: number;
  total: number;
  active: boolean;
  addresses: string[];
  firstSeen: number;
  lastSeen: number;
  age: number;
}

export interface PtpClockInfo {
  version: 1 | 2;
  domain: string;
  src: string;
  grandmaster: string | null;
  stopped: boolean;
  count: number;
  firstSeen: number;
  lastSeen: number;
  age: number;
}

export interface PsnFlow {
  src: string;
  name: string | null;
  trackers: number;
  age: number;
}

export interface CitpPeer {
  src: string;
  kind: string;
  name: string;
  state: string;
  age: number;
}

export interface KinetFlow {
  src: string;
  types: Record<string, number>;
  age: number;
}

export interface SapStream {
  origin: string;
  name: string;
  group: string | null;
  port: number | null;
  format: string | null;
  age: number;
}

export interface ProtocolStat {
  key: string;
  where: string;
  dept: Department;
  listening: boolean;
  errors: string[];
  rate: number;
  total: number;
  age: number | null;
  sources: string[];
  ops: Record<string, number>;
}

// Switch monitoring (SNMP & TP-Link Easy Smart HTTP)
export type SwitchPollMode = 'snmp' | 'tplink-http';

export interface SwitchTarget {
  ip: string;
  community: string;
  mode?: SwitchPollMode;
  username?: string;
  password?: string;
}

export interface SwitchPortState {
  n: number;
  name: string;
  up: boolean;
  speed: number | null;
  prevSpeed: number | null;
  inErrors: number;
  errorsRising: boolean;
  poe: boolean;
  macs: string[];
  downSince: number | null;
}

export interface SwitchState {
  ip: string;
  ok: boolean;
  mode?: SwitchPollMode;
  name?: string;
  descr?: string;
  ports: SwitchPortState[];
  at?: number;
  stale?: boolean;
  misses?: number;
  error?: string;
}

export interface DiscoveredSwitch {
  ip: string;
  name: string | null;
  descr: string | null;
  community: string;
}

// Timecode (MTC + LTC)
export interface MtcSourceState {
  name: string;
  seen: boolean;
  running: boolean;
  tc: string | null;
  fps: number | null;
  fpsLabel: string | null;
  jumpsRecent: number;
  lastJump: string | null;
}

export interface LtcState {
  enabled: boolean;
  deviceId: string;
  deviceLabel: string;
  channel: number;
  level: number;
  running: boolean;
  tc: string | null;
  fps: number | null;
  fpsLabel: string | null;
  df: boolean;
  jumpsRecent: number;
  lastJump: string | null;
  listenSecs: number;
}

export interface TimecodeSnapshot {
  mtc: MtcSourceState[];
  midiInputs: string[];
  midiError: string | null;
  ltc: LtcState | null;
}

// Signal Map, Racks, Cables & Multi-Show Layouts
export interface CardLayout {
  x: number;
  y: number;
  color?: string;
  customName?: string;
  hidden?: boolean;
  size?: number;
  photo?: string | null;
  icon?: DeviceKind;
}

export interface FloorplanBackground {
  dataUrl: string;
  name?: string;
  opacity: number;
  scale: number;
  x: number;
  y: number;
}

export interface ZoneLayout {
  id: string;
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
}

export type RackUnitType =
  | 'switch'
  | 'node'
  | 'splitter'
  | 'merger'
  | 'booster'
  | 'wireless'
  | 'patch'
  | 'distro'
  | 'blank'
  | 'device';

export interface RackUnit {
  id: string;
  type: RackUnitType;
  name: string;
  model?: string;
  ports?: number;
  ways?: number;
  linkedIp?: string;
  community?: string;
  httpUser?: string;
  httpPass?: string;
  color?: string;
}

export interface RackLayout {
  id: string;
  name: string;
  x: number;
  y: number;
  size: number;
  units: RackUnit[];
}

export type CableSignal = 'network' | 'dmx' | 'audio' | 'video' | 'timecode' | 'power';

export interface CableLayout {
  id: string;
  fromId: string;
  fromPort?: number;
  toId: string;
  toPort?: number;
  label?: string;
  signal: CableSignal;
  color: string;
}

export interface MapLabel {
  id: string;
  x: number;
  y: number;
  text: string;
  size: 's' | 'm' | 'l' | 'xl';
  color: string;
}

export interface PlannedDevice {
  ip: string;
  name: string;
  dept: Department;
  kind: DeviceKind;
}

export interface BaselineDevice {
  ip: string;
  mac: string | null;
  name: string;
}

export interface ShowBaseline {
  lockedAt: number;
  devices: BaselineDevice[];
  artnetUniverses: number[];
  sacnUniverses: number[];
}

export interface ShowLayout {
  version: 1;
  cards: Record<string, CardLayout>;
  zones: ZoneLayout[];
  racks: RackLayout[];
  cables: CableLayout[];
  labels: MapLabel[];
  cardScale?: number;
  snapGrid?: boolean;
  bg?: FloorplanBackground | null;
  colors?: Partial<Record<Department, string>>;
  cableLabels?: 'issues' | 'all';
  watchedIps?: string[];
  deviceLabels?: Record<string, string>;
  vendorOverrides?: Record<string, string>;
  plannedDevices?: PlannedDevice[];
  baseline?: ShowBaseline | null;
  dismissedWarnings?: string[];
}

export interface ShowSummary {
  id: string;
  name: string;
  updated: number;
  network: string | null;
  rackCount: number;
  switchCount: number;
  cableCount: number;
}

export interface ShowRecord {
  id: string;
  name: string;
  created: number;
  updated: number;
  network?: string | null;
  layout: ShowLayout;
}

export interface TemplateSummary {
  id: string;
  name: string;
  rackCount: number;
  cableCount: number;
}

export interface ShowListResponse {
  currentId: string;
  shows: ShowSummary[];
  templates: TemplateSummary[];
}

// Diagnostics & Ports
export interface PortCheckResult {
  port: number;
  protocol: string;
  label: string;
  status: 'free' | 'busy' | 'denied' | 'error';
  detail?: string;
}

export type DiagnosticSeverity = 'ok' | 'info' | 'warn' | 'problem';

export type DiagnosticCategoryId =
  | 'adapter'
  | 'devices'
  | 'lighting'
  | 'sound'
  | 'timecode'
  | 'control'
  | 'switches';

export interface DiagnosticFinding {
  id: string;
  category: DiagnosticCategoryId;
  severity: DiagnosticSeverity;
  title: string;
  summary: string;
  why: string;
  remediation: string[];
  affectedIps?: string[];
}

export interface CategorySummary {
  id: DiagnosticCategoryId;
  title: string;
  subtitle: string;
  severity: DiagnosticSeverity;
  headline: string;
  findingCount: number;
}

export type CheckStepId = 'adapter' | 'ports' | 'sweep' | 'analyze';

export interface CheckProgress {
  step: CheckStepId;
  status: 'pending' | 'running' | 'done' | 'error';
  fraction?: number;
  detail?: string;
  foundCount?: number;
}

export type DmxProtocol = 'artnet' | 'sacn';

export interface DmxSubscription {
  protocol: DmxProtocol;
  universe: number;
  src?: string;
  cid?: string;
}

export interface DmxFrame {
  protocol: DmxProtocol;
  universe: number;
  src: string;
  cid?: string;
  sourceName?: string;
  priority?: number;
  sequence: number;
  rate: number;
  channels: Uint8Array | number[];
  timestamp: number;
}

export interface EngineEvent {
  id: string;
  timestamp: number;
  severity: DiagnosticSeverity;
  message: string;
}

export interface ScanMeta {
  startedAt: number;
  completedAt: number | null;
  scannedRanges: string[];
  partialSubnet: boolean;
  pingAliveCount: number;
  arpEntryCount: number;
  broadcastBlocked: string | null;
}

export interface CheckOptions {
  extraPorts?: number[];
  oscPorts?: number[];
  sacnUniverses?: number;
  pingTimeoutMs?: number;
}

export interface MonitorSnapshot {
  running: boolean;
  startedAt: number | null;
  now: number;
  iface: NetworkInterfaceInfo | null;
  adapterOffline?: boolean;
  allInterfaces: NetworkInterfaceInfo[];
  devices: DiscoveredDevice[];
  portChecks: PortCheckResult[];
  categories: CategorySummary[];
  findings: DiagnosticFinding[];
  overallSeverity: DiagnosticSeverity;
  scan: ScanMeta | null;
  events: EngineEvent[];
  showMode: boolean;

  // Live protocol & switch state
  artnetFlows: ArtNetFlow[];
  sacnFlows: SacnFlow[];
  sacnDiscovery: SacnDiscoveryInfo[];
  oscFlows: OscFlow[];
  ptpClocks: PtpClockInfo[];
  artTimecode: ArtTimecodeInfo[];
  psnFlows: PsnFlow[];
  citpPeers: CitpPeer[];
  kinetFlows: KinetFlow[];
  sapStreams: SapStream[];
  protocols: ProtocolStat[];
  switches: SwitchState[];
  timecode: TimecodeSnapshot;
}

export interface AppInfo {
  name: string;
  version: string;
  platform: string;
}

export type ReportFormat = 'json' | 'txt' | 'pdf';

export interface ExportResult {
  saved: boolean;
  filePath?: string;
  error?: string;
}

export interface StartCheckResult {
  ok: boolean;
  canceled?: boolean;
  snapshot?: MonitorSnapshot;
  error?: string;
}

export interface PickedImageResult {
  dataUrl?: string;
  name?: string;
  error?: string;
}

export type UpdateStatus =
  | 'idle'
  | 'checking'
  | 'available'
  | 'not-available'
  | 'downloading'
  | 'downloaded'
  | 'error';

export interface UpdateState {
  status: UpdateStatus;
  currentVersion: string;
  availableVersion?: string;
  releaseNotes?: string;
  progressPercent?: number;
  bytesPerSecond?: number;
  transferred?: number;
  total?: number;
  error?: string;
  checkedAt?: number;
  isPackaged: boolean;
}

export interface StageMonitorApi {
  getAppInfo: () => Promise<AppInfo>;
  listInterfaces: () => Promise<NetworkInterfaceInfo[]>;
  startMonitor: (
    ifaceName: string,
    options?: CheckOptions,
  ) => Promise<{ ok: boolean; iface?: NetworkInterfaceInfo; error?: string }>;
  stopMonitor: () => Promise<boolean>;
  runCheck: (options?: CheckOptions) => Promise<StartCheckResult>;
  cancelCheck: () => Promise<boolean>;
  getSnapshot: () => Promise<MonitorSnapshot>;
  setDeviceWatched: (ip: string, watched: boolean) => Promise<boolean>;
  setDeviceLabel: (ip: string, label: string) => Promise<boolean>;
  syncShowMeta: (
    watchedIps: string[],
    deviceLabels: Record<string, string>,
    vendorOverrides?: Record<string, string>,
  ) => Promise<boolean>;
  setRackIps: (ips: string[]) => Promise<boolean>;
  setShowMode: (enabled: boolean) => Promise<boolean>;
  setTimecodeState: (tc: TimecodeSnapshot) => Promise<boolean>;
  onArtTimecode: (cb: (info: ArtTimecodeInfo) => void) => () => void;
  setSwitches: (list: SwitchTarget[]) => Promise<boolean>;
  sweepSnmp: (community?: string) => Promise<DiscoveredSwitch[]>;
  acknowledgeSwitchPort: (ip: string, portNum?: number) => Promise<boolean>;
  openDeviceWebUi: (ip: string) => Promise<boolean>;
  requestMicAccess: () => Promise<boolean>;
  pickImage: () => Promise<PickedImageResult | null>;
  exportMapImage: (pngDataUrl: string) => Promise<ExportResult>;
  exportLog: (text: string, format?: 'txt' | 'csv') => Promise<ExportResult>;
  appendLog: (severity: DiagnosticSeverity, message: string) => Promise<boolean>;
  clearLog: () => Promise<boolean>;
  subscribeDmx: (sub: DmxSubscription) => Promise<boolean>;
  unsubscribeDmx: () => Promise<boolean>;
  onDmxFrame: (cb: (frame: DmxFrame) => void) => () => void;
  artnetConfigureNode: (patch: ArtNetNodeConfigPatch) => Promise<ArtNetNodeApplyResult>;
  artnetConfigureIp: (patch: ArtNetIpConfigPatch) => Promise<ArtNetNodeApplyResult>;
  artnetSetLed: (
    ip: string,
    mode: 'normal' | 'locate' | 'mute',
    bindIndex?: number,
  ) => Promise<boolean>;
  artnetPollNode: (ip: string) => Promise<{ ok: boolean; rttMs?: number; ipProgReplied?: boolean }>;
  artnetScanRdm: (ip: string) => Promise<boolean>;
  artnetIdentifyRdm: (
    ip: string,
    bindIndex: number,
    port: number,
    universe: number,
    uid: string,
    identify: boolean,
  ) => Promise<boolean>;
  artnetStartDmxTest: (cfg: ArtNetDmxTestConfig) => Promise<boolean>;
  artnetStopDmxTest: (sendBlackout?: boolean) => Promise<boolean>;
  exportReport: (format: ReportFormat) => Promise<ExportResult>;
  shows: {
    list: () => Promise<ShowListResponse>;
    create: (name: string, layout?: ShowLayout | null) => Promise<string>;
    open: (id: string) => Promise<boolean>;
    rename: (id: string, name: string) => Promise<boolean>;
    remove: (id: string) => Promise<boolean>;
    setNetwork: (network: string, showId?: string) => Promise<boolean>;
    loadLayout: () => Promise<ShowLayout | null>;
    saveLayout: (layout: ShowLayout, showId?: string) => Promise<boolean>;
    exportShow: () => Promise<ExportResult>;
    importShow: () => Promise<{ id?: string; error?: string } | null>;
    saveTemplate: (name: string, layout: ShowLayout) => Promise<string>;
    getTemplate: (id: string) => Promise<ShowLayout | null>;
    deleteTemplate: (id: string) => Promise<boolean>;
  };
  onSnapshot: (cb: (snapshot: MonitorSnapshot) => void) => () => void;
  onProgress: (cb: (progress: CheckProgress) => void) => () => void;
  onFullscreen: (cb: (isFullscreen: boolean) => void) => () => void;
  updater: {
    getState: () => Promise<UpdateState>;
    check: () => Promise<UpdateState>;
    download: () => Promise<boolean>;
    install: () => Promise<boolean>;
    onState: (cb: (state: UpdateState) => void) => () => void;
  };
}
