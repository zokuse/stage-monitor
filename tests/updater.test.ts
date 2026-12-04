import { EventEmitter } from 'events';
import { describe, expect, it, vi } from 'vitest';
import { AppUpdaterManager, formatReleaseNotes, type UpdaterLike } from '../src/main/updater';
import type { UpdateState } from '../src/shared/types';

class FakeUpdater extends EventEmitter implements UpdaterLike {
  public autoDownload = true;
  public autoInstallOnAppQuit = false;
  public checkCalls = 0;
  public downloadCalls = 0;
  public quitCalls: Array<{ silent?: boolean; force?: boolean }> = [];
  public nextCheckError: Error | null = null;
  public nextDownloadError: Error | null = null;

  public async checkForUpdates(): Promise<unknown> {
    this.checkCalls++;
    this.emit('checking-for-update');
    if (this.nextCheckError) {
      const err = this.nextCheckError;
      this.emit('error', err);
      throw err;
    }
    return null;
  }

  public async downloadUpdate(): Promise<unknown> {
    this.downloadCalls++;
    if (this.nextDownloadError) {
      const err = this.nextDownloadError;
      this.emit('error', err);
      throw err;
    }
    return null;
  }

  public quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void {
    this.quitCalls.push({ silent: isSilent, force: isForceRunAfter });
  }
}

describe('updater', () => {
  it('formatReleaseNotes normalizes strings, HTML tags, and release note arrays', () => {
    expect(formatReleaseNotes(null)).toBeUndefined();
    expect(formatReleaseNotes('Fixed DMX cable pulse')).toBe('Fixed DMX cable pulse');
    expect(formatReleaseNotes('<p>Line 1</p><br/><li>Line 2</li>')).toBe('Line 1\n\nLine 2');
    expect(
      formatReleaseNotes([
        { version: '1.0.2', note: '<b>Faster</b> SNMP poll' },
        { version: '1.0.1', note: 'Bug fixes' },
      ]),
    ).toBe('v1.0.2: Faster SNMP poll\nv1.0.1: Bug fixes');
  });

  it('guards unpackaged/dev mode cleanly without throwing', async () => {
    const fake = new FakeUpdater();
    const states: UpdateState[] = [];
    const mgr = new AppUpdaterManager({
      currentVersion: '1.0.0',
      isPackaged: false,
      onState: (s) => states.push(s),
      onBeforeInstall: async () => {},
      isShowMode: () => false,
      updater: fake,
    });

    const st = await mgr.check(true);
    expect(st.isPackaged).toBe(false);
    expect(st.status).toBe('not-available');
    expect(st.error).toContain('installed app');
    expect(fake.checkCalls).toBe(0);
    expect(await mgr.download()).toBe(false);
    expect(await mgr.install()).toBe(false);
    expect(states.length).toBeGreaterThan(0);
  });

  it('tracks checking -> available -> downloading -> downloaded -> install lifecycle', async () => {
    const fake = new FakeUpdater();
    const states: UpdateState[] = [];
    const order: string[] = [];

    const origQuit = fake.quitAndInstall.bind(fake);
    fake.quitAndInstall = (s, f) => {
      order.push('quit');
      origQuit(s, f);
    };

    const mgr = new AppUpdaterManager({
      currentVersion: '1.0.0',
      isPackaged: true,
      onState: (s) => states.push(s),
      onBeforeInstall: async () => {
        order.push('beforeInstall');
      },
      isShowMode: () => false,
      updater: fake,
    });

    expect(fake.autoDownload).toBe(false);
    expect(fake.autoInstallOnAppQuit).toBe(true);

    await mgr.check(true);
    expect(fake.checkCalls).toBe(1);
    fake.emit('update-available', { version: '1.1.0', releaseNotes: '<p>New map tools</p>' });
    expect(mgr.getState()).toMatchObject({
      status: 'available',
      availableVersion: '1.1.0',
      releaseNotes: 'New map tools',
    });

    expect(await mgr.download()).toBe(true);
    fake.emit('download-progress', { percent: 48.44, bytesPerSecond: 2048000, transferred: 500, total: 1000 });
    expect(mgr.getState()).toMatchObject({
      status: 'downloading',
      progressPercent: 48.4,
      bytesPerSecond: 2048000,
    });

    fake.emit('update-downloaded', { version: '1.1.0' });
    expect(mgr.getState()).toMatchObject({
      status: 'downloaded',
      availableVersion: '1.1.0',
      progressPercent: 100,
    });

    expect(await mgr.install()).toBe(true);
    expect(order).toEqual(['beforeInstall', 'quit']);
    expect(fake.quitCalls).toEqual([{ silent: false, force: true }]);
    expect(states.length).toBeGreaterThanOrEqual(4);
  });

  it('silences background check errors into idle while surfacing manual check errors', async () => {
    const fake = new FakeUpdater();
    const onErrorLog = vi.fn();
    const mgr = new AppUpdaterManager({
      currentVersion: '1.0.0',
      isPackaged: true,
      onState: () => {},
      onErrorLog,
      onBeforeInstall: async () => {},
      isShowMode: () => false,
      updater: fake,
    });

    fake.nextCheckError = new Error('net::ERR_INTERNET_DISCONNECTED');
    const bgState = await mgr.check(false);
    expect(bgState.status).toBe('idle');
    expect(bgState.error).toBeUndefined();

    const manualState = await mgr.check(true);
    expect(manualState.status).toBe('error');
    expect(manualState.error).toContain('ERR_INTERNET_DISCONNECTED');
    expect(onErrorLog).toHaveBeenCalled();
  });
});
