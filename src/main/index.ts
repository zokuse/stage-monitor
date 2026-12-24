import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  powerSaveBlocker,
  session,
  shell,
  systemPreferences,
} from 'electron';
import fs from 'fs';
import path from 'path';
import type {
  ArtNetDmxTestConfig,
  ArtNetIpConfigPatch,
  ArtNetNodeConfigPatch,
  CheckOptions,
  DiagnosticSeverity,
  DmxSubscription,
  ReportFormat,
  ShowLayout,
  SwitchTarget,
  TimecodeSnapshot,
} from '../shared/types';
import { NetworkMonitor } from './engine/monitor';
import { isUsablePeerIpv4, isValidIpv4, listInterfaces, warmOuiCache } from './engine/netinfo';
import { buildPdfHtmlReport, buildTextReport } from './report';
import { ShowStore, stripLayoutSecrets } from './shows';
import { AppUpdaterManager } from './updater';

app.setName('StageMonitor');
app.commandLine.appendSwitch('disable-gpu-shader-disk-cache');

function getErrorLogPath(): string | null {
  try {
    return path.join(app.getPath('userData'), 'errors.log');
  } catch {
    return null;
  }
}

function logRuntimeError(kind: string, err: unknown): void {
  try {
    const file = getErrorLogPath();
    if (!file) return;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    try {
      if (fs.statSync(file).size > 256 * 1024) {
        fs.renameSync(file, `${file}.old`);
      }
    } catch {
      // ignore if file does not exist yet
    }
    const text = err instanceof Error ? err.stack || err.message : String(err);
    fs.appendFileSync(
      file,
      `${new Date().toISOString()} [${kind}] (v${app.getVersion()} ${process.platform})\n${text}\n\n`,
    );
  } catch {
    // never throw from logger
  }
}

function timestampSlug(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

function errorFallbackDataUrl(title: string, detail: string): string {
  const esc = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>StageMonitor Error</title><style>body{margin:0;background:#07090E;color:#F8FAFC;font-family:system-ui,-apple-system,sans-serif;display:grid;place-items:center;height:100vh}main{max-width:520px;padding:28px;border-radius:14px;background:#0F141F;border:1px solid #334155}h1{margin:0 0 10px;font-size:18px;color:#F87171}p{margin:0;color:#CBD5E1;font-size:13px;line-height:1.5;word-break:break-word}</style></head><body><main><h1>${esc(title)}</h1><p>${esc(detail)}</p></main></body></html>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}

function bootstrapMain(): void {
  process.on('uncaughtException', (err) => logRuntimeError('uncaughtException', err));
  process.on('unhandledRejection', (err) => logRuntimeError('unhandledRejection', err));

  const monitor = new NetworkMonitor();
  let showStore: ShowStore | null = null;
  let mainWindow: BrowserWindow | null = null;
  let powerBlockerId: number | null = null;
  let quitting = false;

  const getStore = (): ShowStore => {
    if (!showStore) {
      showStore = new ShowStore(app.getPath('userData'));
    }
    return showStore;
  };

  const applyShowMode = (enabled: boolean): void => {
    monitor.setShowMode(enabled);
    try {
      if (enabled) {
        if (powerBlockerId === null || !powerSaveBlocker.isStarted(powerBlockerId)) {
          powerBlockerId = powerSaveBlocker.start('prevent-display-sleep');
        }
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.setFullScreen(true);
        }
      } else {
        if (powerBlockerId !== null && powerSaveBlocker.isStarted(powerBlockerId)) {
          powerSaveBlocker.stop(powerBlockerId);
        }
        powerBlockerId = null;
        if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isFullScreen()) {
          mainWindow.setFullScreen(false);
        }
      }
    } catch (err) {
      logRuntimeError('showMode', err);
    }
  };

  const updater = new AppUpdaterManager({
    currentVersion: app.getVersion(),
    isPackaged: app.isPackaged,
    onState: (state) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('updater:changed', state);
      }
    },
    onErrorLog: (err) => logRuntimeError('updater', err),
    onBeforeInstall: async () => {
      applyShowMode(false);
      await monitor.stop();
    },
    isShowMode: () => monitor.isShowMode(),
  });

  const createWindow = (): void => {
    const isWin = process.platform === 'win32';
    const isMac = process.platform === 'darwin';
    const devUrl = process.env.VITE_DEV_SERVER_URL;
    const indexPath = path.join(__dirname, '../../dist/index.html');
    const iconPath = path.join(__dirname, '../../build/icon.ico');
    let reloadAttempts = 0;

    const win = new BrowserWindow({
      width: 1440,
      height: 900,
      minWidth: 980,
      minHeight: 640,
      backgroundColor: '#07090E',
      title: 'StageMonitor',
      show: true,
      ...(fs.existsSync(iconPath) ? { icon: iconPath } : {}),
      ...(isWin
        ? {
            titleBarStyle: 'hidden' as const,
            titleBarOverlay: {
              color: '#090C12',
              symbolColor: '#94A3B8',
              height: 55,
            },
          }
        : isMac
          ? { titleBarStyle: 'hiddenInset' as const }
          : {}),
      webPreferences: {
        preload: path.join(__dirname, '../preload/index.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        devTools: !app.isPackaged,
      },
    });
    mainWindow = win;

    const ensureVisible = () => {
      if (!win.isDestroyed() && !win.isVisible()) {
        win.show();
      }
    };

    win.once('ready-to-show', ensureVisible);

    win.on('closed', () => {
      if (mainWindow === win) {
        mainWindow = null;
      }
    });

    win.webContents.setWindowOpenHandler(({ url }) => {
      try {
        const parsed = new URL(url);
        if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
          void shell.openExternal(parsed.toString()).catch(() => {});
        }
      } catch {
        // ignore invalid URL
      }
      return { action: 'deny' };
    });

    win.webContents.on('will-navigate', (event) => {
      event.preventDefault();
    });

    win.webContents.on('did-start-navigation', (_e, _url, _isInPlace, isMainFrame) => {
      if (isMainFrame) {
        monitor.unsubscribeDmx();
      }
    });

    win.webContents.on('preload-error', (_e, preloadPath, err) => {
      logRuntimeError('preload-error', `${preloadPath}: ${err?.stack || err?.message || err}`);
    });

    win.webContents.on('did-fail-load', (_e, code, desc, url, isMainFrame) => {
      if (!isMainFrame || code === -3) return; // only handle main-frame non-aborted navigation errors
      logRuntimeError('did-fail-load', `${code} ${desc} (${url})`);
      if (!devUrl && reloadAttempts < 1 && !win.isDestroyed()) {
        reloadAttempts++;
        if (fs.existsSync(indexPath)) {
          void win.loadFile(indexPath);
          return;
        }
      }
      if (!win.isDestroyed()) {
        void win.loadURL(
          errorFallbackDataUrl(
            'StageMonitor failed to load UI',
            `Code ${code}: ${desc || 'Unknown load error'} (${url || indexPath})`,
          ),
        );
      }
    });

    win.webContents.on('render-process-gone', (_e, details) => {
      monitor.unsubscribeDmx();
      logRuntimeError('render-process-gone', JSON.stringify(details));
      if (details.reason !== 'clean-exit' && reloadAttempts < 2 && !win.isDestroyed()) {
        reloadAttempts++;
        win.reload();
      }
    });

    win.webContents.on('did-finish-load', () => {
      reloadAttempts = 0;
      ensureVisible();
    });

    win.on('enter-full-screen', () => {
      if (!win.isDestroyed()) {
        win.webContents.send('app:fullscreen', true);
      }
    });

    win.on('leave-full-screen', () => {
      if (monitor.isShowMode()) {
        applyShowMode(false);
      }
      if (!win.isDestroyed()) {
        win.webContents.send('app:fullscreen', false);
      }
    });

    if (devUrl) {
      void win.loadURL(devUrl);
    } else if (!fs.existsSync(indexPath)) {
      logRuntimeError('missing-dist', `Missing renderer bundle at ${indexPath}`);
      void win.loadURL(
        errorFallbackDataUrl(
          'Renderer build not found',
          `Missing ${indexPath}. Run "npm run build" in stage-monitor first.`,
        ),
      );
    } else {
      void win.loadFile(indexPath);
    }
  };

  monitor.on('snapshot', (snapshot) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('monitor:snapshot', snapshot);
    }
  });

  monitor.on('dmxFrame', (frame) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('dmx:frame', frame);
    }
  });

  monitor.on('artTimecode', (info) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('timecode:arttc', info);
    }
  });

  app.on('second-instance', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (!mainWindow.isVisible()) mainWindow.show();
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    } else if (app.isReady()) {
      createWindow();
    }
  });

  app.whenReady().then(() => {
    // Permit MIDI (MTC) and microphone/audio-only input (LTC) strictly on the main window.
    const midiPerms = new Set(['midi', 'midiSysex']);
    session.defaultSession.setPermissionRequestHandler((wc, permission, callback, details) => {
      if (wc !== mainWindow?.webContents) {
        callback(false);
        return;
      }
      if (midiPerms.has(permission)) {
        callback(true);
        return;
      }
      if (permission === 'media') {
        const types = (details as { mediaTypes?: string[] } | undefined)?.mediaTypes;
        callback(Array.isArray(types) ? types.length > 0 && types.every((t) => t === 'audio') : false);
        return;
      }
      callback(false);
    });
    session.defaultSession.setPermissionCheckHandler((wc, permission, _origin, details) => {
      if (wc !== mainWindow?.webContents) return false;
      if (midiPerms.has(permission)) return true;
      if (permission === 'media') {
        const mediaType = (details as { mediaType?: string } | undefined)?.mediaType;
        return mediaType === undefined || mediaType === 'audio';
      }
      return false;
    });

    const devUrl = process.env.VITE_DEV_SERVER_URL;
    let devHttpOrigin = '';
    let devWsOrigin = '';
    if (devUrl) {
      try {
        const u = new URL(devUrl);
        devHttpOrigin = u.origin;
        devWsOrigin = `${u.protocol === 'https:' ? 'wss:' : 'ws:'}//${u.host}`;
      } catch {
        // ignore invalid VITE_DEV_SERVER_URL
      }
    }
    session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
      if (!/^(?:https?:|file:)/i.test(details.url)) {
        callback({ responseHeaders: details.responseHeaders });
        return;
      }
      const isDevServer = Boolean(devUrl && details.url.startsWith(devUrl) && devHttpOrigin);
      const csp = isDevServer
        ? `default-src 'self' ${devHttpOrigin} ${devWsOrigin}; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline' blob:; worker-src blob:; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self' blob: ${devHttpOrigin} ${devWsOrigin}`
        : "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' blob:; worker-src blob:; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self' blob:";
      callback({
        responseHeaders: {
          ...details.responseHeaders,
          'Content-Security-Policy': [csp],
        },
      });
    });

    if (process.platform !== 'darwin') {
      Menu.setApplicationMenu(null);
    }
    createWindow();
    setTimeout(() => warmOuiCache(), 800);
    updater.scheduleStartupCheck(4000);

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createWindow();
      }
    });
  });

  app.on('before-quit', () => {
    quitting = true;
    updater.dispose();
    applyShowMode(false);
    void monitor.stop();
  });

  app.on('window-all-closed', async () => {
    applyShowMode(false);
    await monitor.stop();
    if (process.platform !== 'darwin' && !quitting) {
      app.quit();
    }
  });

  // Core IPC Handlers
  ipcMain.handle('app:info', () => ({
    name: 'StageMonitor',
    version: app.getVersion(),
    platform: process.platform,
  }));

  ipcMain.handle('net:interfaces', () => listInterfaces());

  ipcMain.handle('monitor:start', (_event, ifaceName: string, options?: CheckOptions) =>
    monitor.start(ifaceName, options),
  );

  ipcMain.handle('monitor:stop', async () => {
    await monitor.stop();
    return true;
  });

  ipcMain.handle('monitor:check', async (_event, options?: CheckOptions) => {
    try {
      const { snapshot, canceled } = await monitor.runCheckChecked((progress) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('monitor:progress', progress);
        }
      }, options);
      if (canceled) {
        return { ok: false, canceled: true, snapshot };
      }
      return { ok: true, snapshot };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  });

  ipcMain.handle('monitor:cancel', () => {
    monitor.cancelCheck();
    return true;
  });

  ipcMain.handle('monitor:snapshot', () => monitor.snapshot());

  ipcMain.handle('device:watch', (_event, ip: string, watched: boolean) =>
    monitor.setDeviceWatched(String(ip || ''), Boolean(watched)),
  );

  ipcMain.handle('device:label', (_event, ip: string, label: string) =>
    monitor.setDeviceLabel(String(ip || ''), String(label || '')),
  );

  ipcMain.handle(
    'device:syncMeta',
    (
      _event,
      watchedIps: string[],
      deviceLabels: Record<string, string>,
      vendorOverrides?: Record<string, string>,
    ) => {
      monitor.syncShowMeta(
        Array.isArray(watchedIps) ? watchedIps : [],
        deviceLabels && typeof deviceLabels === 'object' ? deviceLabels : {},
        vendorOverrides && typeof vendorOverrides === 'object' ? vendorOverrides : undefined,
      );
      return true;
    },
  );

  ipcMain.handle('device:rackIps', (_event, ips: string[]) =>
    monitor.setRackIps(Array.isArray(ips) ? ips : []),
  );

  ipcMain.handle('device:openWebUi', async (_event, rawIp: string) => {
    const ip = String(rawIp || '').trim();
    if (!isValidIpv4(ip) || !isUsablePeerIpv4(ip)) return false;
    try {
      await shell.openExternal(`http://${ip}`);
      return true;
    } catch {
      return false;
    }
  });

  ipcMain.handle('app:showMode', (_event, enabled: boolean) => {
    applyShowMode(Boolean(enabled));
    return true;
  });

  ipcMain.handle('timecode:update', (_event, tc: TimecodeSnapshot) => {
    if (
      !tc ||
      typeof tc !== 'object' ||
      !Array.isArray(tc.mtc) ||
      !Array.isArray(tc.midiInputs)
    ) {
      return false;
    }
    monitor.setTimecodeState(tc);
    return true;
  });

  ipcMain.handle('snmp:set', (_event, list: SwitchTarget[]) => {
    monitor.setSwitches(Array.isArray(list) ? list : []);
    return true;
  });

  ipcMain.handle('snmp:sweep', async (_event, community?: string) => {
    try {
      return await monitor.sweepSnmp(true, typeof community === 'string' ? community : undefined);
    } catch {
      return [];
    }
  });

  ipcMain.handle('snmp:ackPort', (_event, ip: string, portNum?: number) => {
    if (typeof ip !== 'string' || !ip) return false;
    const p = typeof portNum === 'number' && Number.isInteger(portNum) ? portNum : undefined;
    return monitor.acknowledgeSwitchPort(ip, p);
  });

  ipcMain.handle('mic:access', async () => {
    if (process.platform !== 'darwin') return true;
    const status = systemPreferences.getMediaAccessStatus('microphone');
    if (status === 'granted') return true;
    return systemPreferences.askForMediaAccess('microphone');
  });

  ipcMain.handle('image:pick', async () => {
    if (!mainWindow || mainWindow.isDestroyed()) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Choose an image',
      properties: ['openFile'],
      filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg'] }],
    });
    if (res.canceled || !res.filePaths[0]) return null;
    const filePath = res.filePaths[0];
    try {
      const stat = fs.statSync(filePath);
      if (stat.size > 8 * 1024 * 1024) {
        return { error: 'Image is larger than 8 MB. Please choose a smaller file.' };
      }
      const ext = path.extname(filePath).toLowerCase().slice(1);
      const mimeMap: Record<string, string> = {
        png: 'image/png',
        jpg: 'image/jpeg',
        jpeg: 'image/jpeg',
        webp: 'image/webp',
        gif: 'image/gif',
        svg: 'image/svg+xml',
      };
      const mime = mimeMap[ext] || 'image/png';
      const b64 = fs.readFileSync(filePath).toString('base64');
      return {
        dataUrl: `data:${mime};base64,${b64}`,
        name: path.basename(filePath),
      };
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  });

  // Show & Template Management
  ipcMain.handle('shows:list', () => getStore().list());
  ipcMain.handle('shows:create', (_e, name: string, layout?: ShowLayout | null) =>
    getStore().create(name, layout),
  );
  ipcMain.handle('shows:open', (_e, id: string) => getStore().open(id));
  ipcMain.handle('shows:rename', (_e, id: string, name: string) => getStore().rename(id, name));
  ipcMain.handle('shows:delete', (_e, id: string) => getStore().remove(id));
  ipcMain.handle('shows:network', (_e, network: string, showId?: string) =>
    getStore().setNetwork(network, typeof showId === 'string' ? showId : undefined),
  );
  ipcMain.handle('layout:load', () => getStore().loadLayout());
  ipcMain.handle('layout:save', (_e, layout: ShowLayout, showId?: string) =>
    getStore().saveLayout(layout, typeof showId === 'string' ? showId : undefined),
  );
  ipcMain.handle('shows:export', () => getStore().exportCurrentShow(mainWindow));
  ipcMain.handle('shows:import', () => getStore().importShow(mainWindow));
  ipcMain.handle('templates:save', (_e, name: string, layout: ShowLayout) =>
    getStore().saveTemplate(name, layout),
  );
  ipcMain.handle('templates:get', (_e, id: string) => getStore().getTemplate(id));
  ipcMain.handle('templates:delete', (_e, id: string) => getStore().deleteTemplate(id));

  ipcMain.handle('map:exportPng', async (_event, pngDataUrl: string) => {
    if (!mainWindow || mainWindow.isDestroyed()) {
      return { saved: false, error: 'Window unavailable' };
    }
    const raw = String(pngDataUrl || '');
    const match = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(raw);
    if (!match) {
      return { saved: false, error: 'Invalid PNG image data' };
    }
    const result = await dialog.showSaveDialog(mainWindow, {
      title: 'Export Signal Map PNG',
      defaultPath: `StageMonitor-map-${timestampSlug()}.png`,
      filters: [{ name: 'PNG Image', extensions: ['png'] }],
    });
    if (result.canceled || !result.filePath) {
      return { saved: false };
    }
    try {
      fs.writeFileSync(result.filePath, Buffer.from(match[1], 'base64'));
      shell.showItemInFolder(result.filePath);
      return { saved: true, filePath: result.filePath };
    } catch (err) {
      return { saved: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  ipcMain.handle('dmx:subscribe', (_event, sub: DmxSubscription) => {
    if (!sub || (sub.protocol !== 'artnet' && sub.protocol !== 'sacn')) return false;
    const uni = Number(sub.universe);
    const minUni = sub.protocol === 'sacn' ? 1 : 0;
    const maxUni = sub.protocol === 'sacn' ? 63999 : 32767;
    if (!Number.isInteger(uni) || uni < minUni || uni > maxUni) return false;
    const src = typeof sub.src === 'string' && sub.src.trim() ? sub.src.trim() : undefined;
    const cid = typeof sub.cid === 'string' && sub.cid.trim() ? sub.cid.trim() : undefined;
    monitor.subscribeDmx({ protocol: sub.protocol, universe: uni, src, cid });
    return true;
  });

  ipcMain.handle('dmx:unsubscribe', () => {
    monitor.unsubscribeDmx();
    return true;
  });

  ipcMain.handle('artnet:pollNode', (_event, rawIp: string) => {
    const ip = String(rawIp || '').trim();
    if (!isValidIpv4(ip) || !isUsablePeerIpv4(ip)) return { ok: false };
    return monitor.pollArtNetNode(ip);
  });

  ipcMain.handle(
    'artnet:setLed',
    (_event, rawIp: string, mode: 'normal' | 'locate' | 'mute', bindIndex?: number) => {
      const ip = String(rawIp || '').trim();
      if (!isValidIpv4(ip) || !isUsablePeerIpv4(ip)) return false;
      const cleanMode = mode === 'locate' || mode === 'mute' ? mode : 'normal';
      const bi =
        typeof bindIndex === 'number' && Number.isInteger(bindIndex) && bindIndex >= 1 && bindIndex <= 255
          ? bindIndex
          : undefined;
      return monitor.setArtNetNodeLed(ip, cleanMode, bi);
    },
  );

  ipcMain.handle('artnet:configureNode', (_event, rawPatch: ArtNetNodeConfigPatch) => {
    if (!rawPatch || typeof rawPatch !== 'object') {
      return { ok: false, verified: false, warnings: [], error: 'Invalid configuration payload.' };
    }
    const ip = String(rawPatch.ip || '').trim();
    if (!isValidIpv4(ip) || !isUsablePeerIpv4(ip)) {
      return { ok: false, verified: false, warnings: [], error: 'Invalid target node IP address.' };
    }
    const patch: ArtNetNodeConfigPatch = {
      ip,
      ...(typeof rawPatch.shortName === 'string'
        ? { shortName: rawPatch.shortName.slice(0, 17) }
        : {}),
      ...(typeof rawPatch.longName === 'string'
        ? { longName: rawPatch.longName.slice(0, 63) }
        : {}),
      ...(typeof rawPatch.netSwitch === 'number' &&
      Number.isInteger(rawPatch.netSwitch) &&
      rawPatch.netSwitch >= 0 &&
      rawPatch.netSwitch <= 127
        ? { netSwitch: rawPatch.netSwitch }
        : {}),
      ...(typeof rawPatch.subSwitch === 'number' &&
      Number.isInteger(rawPatch.subSwitch) &&
      rawPatch.subSwitch >= 0 &&
      rawPatch.subSwitch <= 15
        ? { subSwitch: rawPatch.subSwitch }
        : {}),
      ports: Array.isArray(rawPatch.ports)
        ? rawPatch.ports
            .filter(
              (p) =>
                p &&
                typeof p === 'object' &&
                Number.isInteger(p.port) &&
                p.port >= 0 &&
                p.port <= 3 &&
                Number.isInteger(p.bindIndex) &&
                p.bindIndex >= 0 &&
                p.bindIndex <= 255,
            )
            .slice(0, 32)
            .map((p) => ({
              bindIndex: p.bindIndex || 1,
              port: p.port,
              ...(p.direction === 'out' || p.direction === 'in' ? { direction: p.direction } : {}),
              ...(typeof p.universeLow === 'number' &&
              Number.isInteger(p.universeLow) &&
              p.universeLow >= 0 &&
              p.universeLow <= 15
                ? { universeLow: p.universeLow }
                : {}),
              ...(p.protocol === 'artnet' || p.protocol === 'sacn' ? { protocol: p.protocol } : {}),
              ...(p.merge === 'htp' || p.merge === 'ltp' ? { merge: p.merge } : {}),
              ...(typeof p.rdmEnabled === 'boolean' ? { rdmEnabled: p.rdmEnabled } : {}),
            }))
        : [],
    };
    return monitor.configureArtNetNode(patch);
  });

  ipcMain.handle('artnet:configureIp', (_event, rawPatch: ArtNetIpConfigPatch) => {
    if (!rawPatch || typeof rawPatch !== 'object') {
      return { ok: false, verified: false, warnings: [], error: 'Invalid IP configuration payload.' };
    }
    const targetIp = String(rawPatch.targetIp || '').trim();
    if (!isValidIpv4(targetIp) || !isUsablePeerIpv4(targetIp)) {
      return { ok: false, verified: false, warnings: [], error: 'Invalid target node IP address.' };
    }
    const dhcp = Boolean(rawPatch.dhcp);
    const ip = typeof rawPatch.ip === 'string' ? rawPatch.ip.trim() : undefined;
    const mask = typeof rawPatch.mask === 'string' ? rawPatch.mask.trim() : undefined;
    const gateway = typeof rawPatch.gateway === 'string' ? rawPatch.gateway.trim() : undefined;
    if (!dhcp && (!ip || !isValidIpv4(ip))) {
      return { ok: false, verified: false, warnings: [], error: 'Valid static IPv4 address is required.' };
    }
    if (mask && !isValidIpv4(mask)) {
      return { ok: false, verified: false, warnings: [], error: 'Invalid subnet mask.' };
    }
    if (gateway && !isValidIpv4(gateway)) {
      return { ok: false, verified: false, warnings: [], error: 'Invalid gateway IPv4 address.' };
    }
    return monitor.configureArtNetNodeIp({ targetIp, dhcp, ip, mask, gateway });
  });

  ipcMain.handle('artnet:scanRdm', (_event, rawIp: string) => {
    const ip = String(rawIp || '').trim();
    if (!isValidIpv4(ip) || !isUsablePeerIpv4(ip)) return false;
    return monitor.scanArtNetRdm(ip);
  });

  ipcMain.handle(
    'artnet:identifyRdm',
    (
      _event,
      rawIp: string,
      bindIndex: number,
      port: number,
      universe: number,
      rawUid: string,
      identify: boolean,
    ) => {
      const ip = String(rawIp || '').trim();
      const uid = String(rawUid || '').trim();
      if (!isValidIpv4(ip) || !isUsablePeerIpv4(ip)) return false;
      if (!/^[0-9a-f]{4}:[0-9a-f]{8}$/i.test(uid)) return false;
      if (!Number.isInteger(universe) || universe < 0 || universe > 32767) return false;
      return monitor.identifyRdmDevice(
        ip,
        Number.isInteger(bindIndex) ? bindIndex : 1,
        Number.isInteger(port) ? port : 1,
        universe,
        uid,
        Boolean(identify),
      );
    },
  );

  ipcMain.handle('artnet:startDmxTest', (_event, rawCfg: ArtNetDmxTestConfig) => {
    if (!rawCfg || typeof rawCfg !== 'object') return false;
    const ip = String(rawCfg.ip || '').trim();
    if (!isValidIpv4(ip) || !isUsablePeerIpv4(ip)) return false;
    const universe = Number(rawCfg.universe);
    if (!Number.isInteger(universe) || universe < 0 || universe > 32767) return false;
    const mode =
      rawCfg.mode === 'chase' || rawCfg.mode === 'sine' ? rawCfg.mode : 'manual';
    const startChannel = Math.max(1, Math.min(512, Math.round(Number(rawCfg.startChannel) || 1)));
    const channelCount = Math.max(1, Math.min(512, Math.round(Number(rawCfg.channelCount) || 1)));
    const level = Math.max(0, Math.min(255, Math.round(Number(rawCfg.level) || 0)));
    const speedHz = Math.max(0.5, Math.min(10, Number(rawCfg.speedHz) || 2));
    return monitor.startArtNetDmxTest({
      ip,
      universe,
      mode,
      startChannel,
      channelCount,
      level,
      speedHz,
    });
  });

  ipcMain.handle('artnet:stopDmxTest', (_event, sendBlackout?: boolean) => {
    return monitor.stopArtNetDmxTest(sendBlackout !== false);
  });

  ipcMain.handle('log:append', (_event, severity: DiagnosticSeverity, message: string) => {
    const validSevs = new Set<DiagnosticSeverity>(['ok', 'info', 'warn', 'problem']);
    const sev: DiagnosticSeverity = validSevs.has(severity) ? severity : 'info';
    const clean = String(message || '').trim().slice(0, 300);
    if (!clean) return false;
    monitor.log(sev, clean, true);
    return true;
  });

  ipcMain.handle('log:clear', () => {
    monitor.clearEvents();
    return true;
  });

  ipcMain.handle('log:export', async (_event, text: string, format?: 'txt' | 'csv') => {
    if (!mainWindow || mainWindow.isDestroyed()) {
      return { saved: false, error: 'Window unavailable' };
    }
    const isCsv = format === 'csv';
    const result = await dialog.showSaveDialog(mainWindow, {
      title: isCsv ? 'Save StageMonitor Event Log (CSV)' : 'Save StageMonitor Event Log',
      defaultPath: `StageMonitor-log-${timestampSlug()}.${isCsv ? 'csv' : 'txt'}`,
      filters: [
        isCsv
          ? { name: 'CSV File', extensions: ['csv'] }
          : { name: 'Text Log', extensions: ['txt'] },
      ],
    });
    if (result.canceled || !result.filePath) {
      return { saved: false };
    }
    try {
      fs.writeFileSync(result.filePath, String(text || ''), 'utf8');
      shell.showItemInFolder(result.filePath);
      return { saved: true, filePath: result.filePath };
    } catch (err) {
      return { saved: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  let pdfTempSeq = 0;
  ipcMain.handle('report:export', async (_event, format: ReportFormat) => {
    if (!mainWindow || mainWindow.isDestroyed()) {
      return { saved: false, error: 'Window unavailable' };
    }

    const fmt: ReportFormat = format === 'pdf' || format === 'json' ? format : 'txt';
    const rawSnap = monitor.snapshot();
    const snap = {
      ...rawSnap,
      devices: rawSnap.devices.map(({ snmpCommunity: _omitted, ...d }) => d),
    };
    const layout = stripLayoutSecrets(getStore().loadLayout());
    const ext = fmt;
    const filterName =
      fmt === 'pdf' ? 'PDF Document' : fmt === 'json' ? 'JSON Data' : 'Text Report';

    const result = await dialog.showSaveDialog(mainWindow, {
      title: `Export StageMonitor Report (${ext.toUpperCase()})`,
      defaultPath: `StageMonitor-report-${timestampSlug()}.${ext}`,
      filters: [{ name: filterName, extensions: [ext] }],
    });

    if (result.canceled || !result.filePath) {
      return { saved: false };
    }

    try {
      if (fmt === 'json') {
        fs.writeFileSync(result.filePath, JSON.stringify({ snapshot: snap, layout }, null, 2), 'utf8');
      } else if (fmt === 'txt') {
        fs.writeFileSync(result.filePath, buildTextReport(snap, layout), 'utf8');
      } else {
        const tmpHtml = path.join(
          app.getPath('userData'),
          `report-render-${process.pid}-${Date.now()}-${++pdfTempSeq}.html`,
        );
        fs.writeFileSync(tmpHtml, buildPdfHtmlReport(snap, layout), 'utf8');
        const pdfWin = new BrowserWindow({
          show: false,
          webPreferences: { sandbox: true, javascript: false },
        });
        try {
          await pdfWin.loadFile(tmpHtml);
          const pdfBytes = await pdfWin.webContents.printToPDF({
            pageSize: 'A4',
            printBackground: true,
            margins: { marginType: 'default' },
          });
          fs.writeFileSync(result.filePath, pdfBytes);
        } finally {
          pdfWin.destroy();
          try {
            if (fs.existsSync(tmpHtml)) fs.unlinkSync(tmpHtml);
          } catch {
            // ignore temp cleanup failure
          }
        }
      }
      shell.showItemInFolder(result.filePath);
      return { saved: true, filePath: result.filePath };
    } catch (err) {
      return {
        saved: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  });

  // Auto-Updater IPC
  ipcMain.handle('updater:state', () => updater.getState());
  ipcMain.handle('updater:check', () => updater.check(true));
  ipcMain.handle('updater:download', () => updater.download());
  ipcMain.handle('updater:install', () => updater.install());
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  bootstrapMain();
}
