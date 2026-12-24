import { contextBridge, ipcRenderer } from 'electron';
import type {
  ArtNetDmxTestConfig,
  ArtNetIpConfigPatch,
  ArtNetNodeConfigPatch,
  ArtTimecodeInfo,
  CheckOptions,
  CheckProgress,
  DiagnosticSeverity,
  DmxFrame,
  DmxSubscription,
  MonitorSnapshot,
  ReportFormat,
  ShowLayout,
  StageMonitorApi,
  SwitchTarget,
  TimecodeSnapshot,
  UpdateState,
} from '../shared/types';

const api: StageMonitorApi = {
  getAppInfo: () => ipcRenderer.invoke('app:info'),
  listInterfaces: () => ipcRenderer.invoke('net:interfaces'),
  startMonitor: (ifaceName: string, options?: CheckOptions) =>
    ipcRenderer.invoke('monitor:start', ifaceName, options),
  stopMonitor: () => ipcRenderer.invoke('monitor:stop'),
  runCheck: (options?: CheckOptions) => ipcRenderer.invoke('monitor:check', options),
  cancelCheck: () => ipcRenderer.invoke('monitor:cancel'),
  getSnapshot: () => ipcRenderer.invoke('monitor:snapshot'),
  setDeviceWatched: (ip: string, watched: boolean) =>
    ipcRenderer.invoke('device:watch', ip, watched),
  setDeviceLabel: (ip: string, label: string) =>
    ipcRenderer.invoke('device:label', ip, label),
  syncShowMeta: (
    watchedIps: string[],
    deviceLabels: Record<string, string>,
    vendorOverrides?: Record<string, string>,
  ) => ipcRenderer.invoke('device:syncMeta', watchedIps, deviceLabels, vendorOverrides),
  setRackIps: (ips: string[]) => ipcRenderer.invoke('device:rackIps', ips),
  setShowMode: (enabled: boolean) => ipcRenderer.invoke('app:showMode', enabled),
  setTimecodeState: (tc: TimecodeSnapshot) => ipcRenderer.invoke('timecode:update', tc),
  onArtTimecode: (cb: (info: ArtTimecodeInfo) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, info: ArtTimecodeInfo) => cb(info);
    ipcRenderer.on('timecode:arttc', handler);
    return () => {
      ipcRenderer.removeListener('timecode:arttc', handler);
    };
  },
  setSwitches: (list: SwitchTarget[]) => ipcRenderer.invoke('snmp:set', list),
  sweepSnmp: (community?: string) => ipcRenderer.invoke('snmp:sweep', community),
  acknowledgeSwitchPort: (ip: string, portNum?: number) =>
    ipcRenderer.invoke('snmp:ackPort', ip, portNum),
  openDeviceWebUi: (ip: string) => ipcRenderer.invoke('device:openWebUi', ip),
  requestMicAccess: () => ipcRenderer.invoke('mic:access'),
  pickImage: () => ipcRenderer.invoke('image:pick'),
  exportMapImage: (pngDataUrl: string) => ipcRenderer.invoke('map:exportPng', pngDataUrl),
  exportLog: (text: string, format?: 'txt' | 'csv') =>
    ipcRenderer.invoke('log:export', text, format),
  appendLog: (severity: DiagnosticSeverity, message: string) =>
    ipcRenderer.invoke('log:append', severity, message),
  clearLog: () => ipcRenderer.invoke('log:clear'),
  subscribeDmx: (sub: DmxSubscription) => ipcRenderer.invoke('dmx:subscribe', sub),
  unsubscribeDmx: () => ipcRenderer.invoke('dmx:unsubscribe'),
  onDmxFrame: (cb: (frame: DmxFrame) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, frame: DmxFrame) => cb(frame);
    ipcRenderer.on('dmx:frame', handler);
    return () => {
      ipcRenderer.removeListener('dmx:frame', handler);
    };
  },
  artnetConfigureNode: (patch: ArtNetNodeConfigPatch) =>
    ipcRenderer.invoke('artnet:configureNode', patch),
  artnetConfigureIp: (patch: ArtNetIpConfigPatch) => ipcRenderer.invoke('artnet:configureIp', patch),
  artnetSetLed: (ip: string, mode: 'normal' | 'locate' | 'mute', bindIndex?: number) =>
    ipcRenderer.invoke('artnet:setLed', ip, mode, bindIndex),
  artnetPollNode: (ip: string) => ipcRenderer.invoke('artnet:pollNode', ip),
  artnetScanRdm: (ip: string) => ipcRenderer.invoke('artnet:scanRdm', ip),
  artnetIdentifyRdm: (
    ip: string,
    bindIndex: number,
    port: number,
    universe: number,
    uid: string,
    identify: boolean,
  ) => ipcRenderer.invoke('artnet:identifyRdm', ip, bindIndex, port, universe, uid, identify),
  artnetStartDmxTest: (cfg: ArtNetDmxTestConfig) =>
    ipcRenderer.invoke('artnet:startDmxTest', cfg),
  artnetStopDmxTest: (sendBlackout?: boolean) =>
    ipcRenderer.invoke('artnet:stopDmxTest', sendBlackout),
  exportReport: (format: ReportFormat) => ipcRenderer.invoke('report:export', format),
  shows: {
    list: () => ipcRenderer.invoke('shows:list'),
    create: (name: string, layout?: ShowLayout | null) =>
      ipcRenderer.invoke('shows:create', name, layout),
    open: (id: string) => ipcRenderer.invoke('shows:open', id),
    rename: (id: string, name: string) => ipcRenderer.invoke('shows:rename', id, name),
    remove: (id: string) => ipcRenderer.invoke('shows:delete', id),
    setNetwork: (network: string, showId?: string) =>
      ipcRenderer.invoke('shows:network', network, showId),
    loadLayout: () => ipcRenderer.invoke('layout:load'),
    saveLayout: (layout: ShowLayout, showId?: string) =>
      ipcRenderer.invoke('layout:save', layout, showId),
    exportShow: () => ipcRenderer.invoke('shows:export'),
    importShow: () => ipcRenderer.invoke('shows:import'),
    saveTemplate: (name: string, layout: ShowLayout) =>
      ipcRenderer.invoke('templates:save', name, layout),
    getTemplate: (id: string) => ipcRenderer.invoke('templates:get', id),
    deleteTemplate: (id: string) => ipcRenderer.invoke('templates:delete', id),
  },
  onSnapshot: (cb: (snapshot: MonitorSnapshot) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, snapshot: MonitorSnapshot) => cb(snapshot);
    ipcRenderer.on('monitor:snapshot', handler);
    return () => {
      ipcRenderer.removeListener('monitor:snapshot', handler);
    };
  },
  onProgress: (cb: (progress: CheckProgress) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, progress: CheckProgress) => cb(progress);
    ipcRenderer.on('monitor:progress', handler);
    return () => {
      ipcRenderer.removeListener('monitor:progress', handler);
    };
  },
  onFullscreen: (cb: (isFullscreen: boolean) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, isFullscreen: boolean) => cb(isFullscreen);
    ipcRenderer.on('app:fullscreen', handler);
    return () => {
      ipcRenderer.removeListener('app:fullscreen', handler);
    };
  },
  updater: {
    getState: () => ipcRenderer.invoke('updater:state'),
    check: () => ipcRenderer.invoke('updater:check'),
    download: () => ipcRenderer.invoke('updater:download'),
    install: () => ipcRenderer.invoke('updater:install'),
    onState: (cb: (state: UpdateState) => void) => {
      const handler = (_event: Electron.IpcRendererEvent, state: UpdateState) => cb(state);
      ipcRenderer.on('updater:changed', handler);
      return () => {
        ipcRenderer.removeListener('updater:changed', handler);
      };
    },
  },
};

contextBridge.exposeInMainWorld('stageMonitor', api);
