import type { UpdateState } from '../shared/types';

export interface UpdaterLike {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  on(event: string, listener: (...args: unknown[]) => void): unknown;
  checkForUpdates(): Promise<unknown>;
  downloadUpdate(): Promise<unknown>;
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void;
}

export interface AppUpdaterOptions {
  currentVersion: string;
  isPackaged: boolean;
  onState: (state: UpdateState) => void;
  onErrorLog?: (err: unknown) => void;
  onBeforeInstall: () => Promise<void>;
  isShowMode: () => boolean;
  updater?: UpdaterLike;
}

export function formatReleaseNotes(raw: unknown): string | undefined {
  if (!raw) return undefined;
  let text = '';
  if (typeof raw === 'string') {
    text = raw;
  } else if (Array.isArray(raw)) {
    text = raw
      .map((item) => {
        if (typeof item === 'string') return item;
        if (item && typeof item === 'object') {
          const entry = item as { version?: string; note?: string };
          return [entry.version ? `v${entry.version}` : '', entry.note || '']
            .filter(Boolean)
            .join(': ');
        }
        return '';
      })
      .filter(Boolean)
      .join('\n');
  }
  const clean = text
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>|<\/li>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (!clean) return undefined;
  return clean.length > 600 ? `${clean.slice(0, 597)}...` : clean;
}

function loadDefaultUpdater(): UpdaterLike | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('electron-updater') as { autoUpdater?: unknown };
    return (mod?.autoUpdater as unknown as UpdaterLike) || null;
  } catch {
    return null;
  }
}

export class AppUpdaterManager {
  private readonly updater: UpdaterLike | null;
  private state: UpdateState;
  private lastCheckManual = false;
  private startupTimer: NodeJS.Timeout | null = null;
  private periodicTimer: NodeJS.Timeout | null = null;

  constructor(private readonly opts: AppUpdaterOptions) {
    this.state = {
      status: 'idle',
      currentVersion: opts.currentVersion,
      isPackaged: opts.isPackaged,
    };

    this.updater = opts.updater ?? (opts.isPackaged ? loadDefaultUpdater() : null);

    if (this.updater) {
      this.updater.autoDownload = false;
      this.updater.autoInstallOnAppQuit = true;
      this.bindEvents(this.updater);
    }
  }

  private setState(patch: Partial<UpdateState>): void {
    this.state = { ...this.state, ...patch };
    this.opts.onState({ ...this.state });
  }

  private bindEvents(up: UpdaterLike): void {
    up.on('checking-for-update', () => {
      this.setState({ status: 'checking', error: undefined });
    });

    up.on('update-available', (rawInfo: unknown) => {
      const info = (rawInfo || {}) as { version?: string; releaseNotes?: unknown };
      this.setState({
        status: 'available',
        availableVersion: info.version,
        releaseNotes: formatReleaseNotes(info.releaseNotes),
        checkedAt: Date.now(),
        error: undefined,
      });
    });

    up.on('update-not-available', () => {
      this.setState({
        status: 'not-available',
        availableVersion: undefined,
        releaseNotes: undefined,
        checkedAt: Date.now(),
        error: undefined,
      });
    });

    up.on('download-progress', (rawProg: unknown) => {
      const prog = (rawProg || {}) as {
        percent?: number;
        bytesPerSecond?: number;
        transferred?: number;
        total?: number;
      };
      this.setState({
        status: 'downloading',
        progressPercent: Math.round((prog.percent ?? 0) * 10) / 10,
        bytesPerSecond: prog.bytesPerSecond,
        transferred: prog.transferred,
        total: prog.total,
        error: undefined,
      });
    });

    up.on('update-downloaded', (rawInfo: unknown) => {
      const info = (rawInfo || {}) as { version?: string; releaseNotes?: unknown };
      this.setState({
        status: 'downloaded',
        availableVersion: info.version || this.state.availableVersion,
        releaseNotes: formatReleaseNotes(info.releaseNotes) ?? this.state.releaseNotes,
        progressPercent: 100,
        error: undefined,
      });
    });

    up.on('error', (err: unknown) => {
      this.errorEmittedInOp = true;
      this.opts.onErrorLog?.(err);
      if (!this.lastCheckManual && this.state.status === 'checking') {
        this.setState({ status: 'idle', error: undefined, checkedAt: Date.now() });
        return;
      }
      const message = err instanceof Error ? err.message : String(err || 'Update check failed');
      this.setState({ status: 'error', error: message, checkedAt: Date.now() });
    });
  }

  private errorEmittedInOp = false;
  private installing = false;

  public getState(): UpdateState {
    return { ...this.state };
  }

  public scheduleStartupCheck(delayMs = 4000, periodicMs = 30 * 60 * 1000): void {
    if (!this.opts.isPackaged || !this.updater) return;
    if (this.startupTimer) {
      clearTimeout(this.startupTimer);
    }
    this.startupTimer = setTimeout(() => {
      this.startupTimer = null;
      if (!this.opts.isShowMode()) {
        void this.check(false);
      }
    }, delayMs);

    if (this.periodicTimer) {
      clearInterval(this.periodicTimer);
    }
    this.periodicTimer = setInterval(() => {
      if (
        !this.opts.isShowMode() &&
        (this.state.status === 'idle' || this.state.status === 'not-available' || this.state.status === 'error')
      ) {
        void this.check(false);
      }
    }, periodicMs);
  }

  public async check(manual = true): Promise<UpdateState> {
    if (!this.opts.isPackaged || !this.updater) {
      this.setState({
        status: 'not-available',
        checkedAt: Date.now(),
        error: 'Auto-update is only available in the installed app.',
      });
      return this.getState();
    }

    if (this.state.status === 'checking' || this.state.status === 'downloading') {
      if (manual) this.lastCheckManual = true;
      return this.getState();
    }

    this.lastCheckManual = manual;
    this.errorEmittedInOp = false;
    this.setState({ status: 'checking', error: undefined });
    try {
      await this.updater.checkForUpdates();
    } catch (err) {
      if (!this.errorEmittedInOp) {
        this.opts.onErrorLog?.(err);
      }
      if (this.getState().status === 'checking') {
        if (!manual) {
          this.setState({ status: 'idle', error: undefined, checkedAt: Date.now() });
        } else {
          const message = err instanceof Error ? err.message : String(err || 'Update check failed');
          this.setState({ status: 'error', error: message, checkedAt: Date.now() });
        }
      }
    }
    return this.getState();
  }

  public async download(): Promise<boolean> {
    const canDownload =
      this.state.status === 'available' ||
      (this.state.status === 'error' && Boolean(this.state.availableVersion));
    if (!this.opts.isPackaged || !this.updater || !canDownload) {
      return false;
    }
    this.errorEmittedInOp = false;
    this.setState({ status: 'downloading', progressPercent: 0, error: undefined });
    try {
      await this.updater.downloadUpdate();
      return true;
    } catch (err) {
      if (!this.errorEmittedInOp) {
        this.opts.onErrorLog?.(err);
      }
      const message = err instanceof Error ? err.message : String(err || 'Download failed');
      this.setState({ status: 'error', error: message });
      return false;
    }
  }

  public async install(): Promise<boolean> {
    if (!this.opts.isPackaged || !this.updater || this.state.status !== 'downloaded' || this.installing) {
      return false;
    }
    this.installing = true;
    try {
      await this.opts.onBeforeInstall();
      this.updater.quitAndInstall(false, true);
      return true;
    } catch {
      this.installing = false;
      return false;
    }
  }

  public dispose(): void {
    if (this.startupTimer) {
      clearTimeout(this.startupTimer);
      this.startupTimer = null;
    }
    if (this.periodicTimer) {
      clearInterval(this.periodicTimer);
      this.periodicTimer = null;
    }
  }
}
