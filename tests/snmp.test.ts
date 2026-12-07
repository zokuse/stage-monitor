import { afterEach, describe, expect, it, vi } from 'vitest';

type SessionReply = {
  sysName?: string;
  sysDescr?: string;
  fail?: boolean;
  delayMs?: number;
};

const replyByCommunity = new Map<string, SessionReply>();

vi.mock('net-snmp', () => {
  return {
    default: {
      Version2c: 1,
      isVarbindError: () => false,
      createSession: (_ip: string, community: string) => {
        const cfg = replyByCommunity.get(community) || { fail: true };
        return {
          on: () => {},
          close: () => {},
          get: (_oids: string[], cb: (err: Error | null, vbs?: Array<{ oid: string; value: unknown }>) => void) => {
            const run = () => {
              if (cfg.fail) {
                cb(new Error('RequestTimedOutError'));
                return;
              }
              cb(null, [
                { oid: '1.3.6.1.2.1.1.5.0', value: cfg.sysName || 'FOH-Switch' },
                { oid: '1.3.6.1.2.1.1.1.0', value: cfg.sysDescr || 'Luminex GigaCore' },
              ]);
            };
            if (cfg.delayMs) setTimeout(run, cfg.delayMs);
            else run();
          },
          subtree: (
            oid: string,
            _maxRep: number,
            feed: (vbs: Array<{ oid: string; value: unknown }>) => void,
            done: (err?: Error) => void,
          ) => {
            if (cfg.fail) {
              done(new Error('timeout'));
              return;
            }
            if (oid === '1.3.6.1.2.1.2.2.1.2') {
              feed([{ oid: '1.3.6.1.2.1.2.2.1.2.1', value: 'Gi1' }]);
            } else if (oid === '1.3.6.1.2.1.2.2.1.8') {
              feed([{ oid: '1.3.6.1.2.1.2.2.1.8.1', value: 1 }]);
            } else if (oid === '1.3.6.1.2.1.2.2.1.5') {
              feed([{ oid: '1.3.6.1.2.1.2.2.1.5.1', value: 1000000000 }]);
            }
            done();
          },
        };
      },
    },
  };
});

import { SwitchWatcher } from '../src/main/engine/snmp';

describe('SwitchWatcher lifecycle, community fallback & hysteresis', () => {
  afterEach(() => {
    replyByCommunity.clear();
    vi.useRealTimers();
  });

  it('does not poll while stopped, starts cleanly via start(), and falls back empty community to public', async () => {
    replyByCommunity.set('public', { sysName: 'FOH-GigaCore', fail: false });
    const changes = vi.fn();
    const logs: Array<{ sev: string; msg: string }> = [];
    const watcher = new SwitchWatcher(changes, (sev, msg) => logs.push({ sev, msg }));

    watcher.setTargets([{ ip: '10.0.0.2', community: '   ' }]);
    await new Promise((r) => setTimeout(r, 20));
    expect(watcher.list()).toHaveLength(0);

    watcher.start();
    await new Promise((r) => setTimeout(r, 20));
    expect(watcher.communityFor('10.0.0.2')).toBe('public');
    expect(watcher.list()[0]?.ok).toBe(true);
    expect(watcher.list()[0]?.name).toBe('FOH-GigaCore');

    watcher.stop();
    replyByCommunity.set('public', { sysName: 'FOH-GigaCore-v2', fail: false });
    watcher.start();
    await new Promise((r) => setTimeout(r, 20));
    expect(watcher.list()[0]?.name).toBe('FOH-GigaCore-v2');
    watcher.stop();
  });

  it('queues pending forced poll when target community changes during an in-flight poll and enforces 3-miss hysteresis', async () => {
    replyByCommunity.set('wrong', { fail: true, delayMs: 30 });
    replyByCommunity.set('stage', { sysName: 'Stage-SW', fail: false });

    const watcher = new SwitchWatcher(
      () => {},
      () => {},
    );
    watcher.start();
    watcher.setTargets([{ ip: '10.0.0.3', community: 'wrong' }]);
    // Update community while first poll is in-flight
    await new Promise((r) => setTimeout(r, 5));
    watcher.setTargets([{ ip: '10.0.0.3', community: 'stage' }]);
    await new Promise((r) => setTimeout(r, 60));

    expect(watcher.list()[0]?.ok).toBe(true);
    expect(watcher.list()[0]?.name).toBe('Stage-SW');

    // Simulate transient SNMP failures: stays ok (stale) for misses 1 & 2, fails on miss 3
    replyByCommunity.set('stage', { fail: true });
    await watcher.poll(true);
    expect(watcher.list()[0]).toMatchObject({ ok: true, stale: true, misses: 1 });
    await watcher.poll(true);
    expect(watcher.list()[0]).toMatchObject({ ok: true, stale: true, misses: 2 });
    await watcher.poll(true);
    expect(watcher.list()[0]?.ok).toBe(false);

    watcher.stop();
  });
});
