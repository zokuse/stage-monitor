import { afterEach, describe, expect, it, vi } from 'vitest';

type SessionReply = {
  sysName?: string;
  sysDescr?: string;
  fail?: boolean;
  delayMs?: number;
  portUp?: boolean;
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
              feed([{ oid: '1.3.6.1.2.1.2.2.1.8.1', value: cfg.portUp === false ? 2 : 1 }]);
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
import { isTpLinkLoginWall, parseTpLinkPortStatsHtml } from '../src/main/engine/tplinkHttp';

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

  it('parses TP-Link TL-SG105E PortStatisticsRpm.htm arrays and rejects login walls', () => {
    const statsHtml = `
      <script>
        var max_port_num = 5;
        var state = [1,1,1,1,1];
        var link_status = [6,5,0,3,6];
        var pkts = [
          1200, 0, 1180, 0,
          900, 2, 850, 3,
          0, 0, 0, 0,
          100, 0, 99, 0,
          5000, 0, 4900, 1
        ];
      </script>
    `;
    const parsed = parseTpLinkPortStatsHtml(statsHtml);
    expect(parsed).not.toBeNull();
    expect(parsed!.ports).toHaveLength(5);
    expect(parsed!.ports[0]).toMatchObject({ n: 1, up: true, speed: 1000, inErrors: 0 });
    expect(parsed!.ports[1]).toMatchObject({ n: 2, up: true, speed: 100, inErrors: 5 });
    expect(parsed!.ports[2]).toMatchObject({ n: 3, up: false, speed: null });
    expect(parsed!.ports[3]).toMatchObject({ n: 4, up: true, speed: 10 });
    expect(parsed!.ports[4]).toMatchObject({ n: 5, up: true, speed: 1000, inErrors: 1 });

    const loginHtml = `<html><form action="logon.cgi"><input type="password" name="password"></form></html>`;
    expect(isTpLinkLoginWall(loginHtml)).toBe(true);
    expect(parseTpLinkPortStatsHtml(loginHtml)).toBeNull();

    // Trailing comma arrays common in TP-Link C-CGI templates must not invent extra ports
    const trailingCommaHtml = `
      <script>
        var state = [1,1,1,1,1,];
        var link_status = [6,5,0,3,6,];
        var pkts = [10,0,10,0, 20,1,20,0, 0,0,0,0, 5,0,5,0, 99,0,99,0, ];
      </script>
    `;
    const trailingParsed = parseTpLinkPortStatsHtml(trailingCommaHtml);
    expect(trailingParsed).not.toBeNull();
    expect(trailingParsed!.ports).toHaveLength(5);
    expect(trailingParsed!.ports[4]).toMatchObject({ n: 5, up: true, speed: 1000, inErrors: 0 });
  });

  it('acknowledges intentionally unplugged ports to clear downSince until link returns and drops again', async () => {
    replyByCommunity.set('acktest', { sysName: 'Rack-SW', fail: false, portUp: true });
    const watcher = new SwitchWatcher(() => {}, () => {});
    watcher.start();
    watcher.setTargets([{ ip: '10.0.0.9', community: 'acktest' }]);
    await new Promise((r) => setTimeout(r, 25));
    expect(watcher.list()[0]?.ports[0]?.up).toBe(true);

    // Drop port -> downSince latched
    replyByCommunity.set('acktest', { sysName: 'Rack-SW', fail: false, portUp: false });
    await watcher.poll(true);
    expect(watcher.list()[0]?.ports[0]?.up).toBe(false);
    expect(watcher.list()[0]?.ports[0]?.downSince).not.toBeNull();

    // Acknowledge intentional unplug -> cleared & stays clear across subsequent down polls
    expect(watcher.acknowledgePortDown('10.0.0.9', 1)).toBe(true);
    expect(watcher.list()[0]?.ports[0]?.downSince).toBeNull();
    await watcher.poll(true);
    expect(watcher.list()[0]?.ports[0]?.downSince).toBeNull();

    // Plug back in then drop again -> re-arms and flags downSince
    replyByCommunity.set('acktest', { sysName: 'Rack-SW', fail: false, portUp: true });
    await watcher.poll(true);
    expect(watcher.list()[0]?.ports[0]?.up).toBe(true);
    replyByCommunity.set('acktest', { sysName: 'Rack-SW', fail: false, portUp: false });
    await watcher.poll(true);
    expect(watcher.list()[0]?.ports[0]?.downSince).not.toBeNull();

    // Monitor adapter offline clears stale green/red port telemetry immediately
    watcher.setAdapterOffline(true);
    expect(watcher.list()[0]?.ok).toBe(false);
    expect(watcher.list()[0]?.ports).toHaveLength(0);

    // Plug monitor adapter back in -> immediately re-polls fresh port state
    replyByCommunity.set('acktest', { sysName: 'Rack-SW', fail: false, portUp: true });
    watcher.setAdapterOffline(false);
    await new Promise((r) => setTimeout(r, 25));
    expect(watcher.list()[0]?.ok).toBe(true);
    expect(watcher.list()[0]?.ports[0]?.up).toBe(true);

    // Drop again after recovery, ack it, go offline & recover with port UP, then drop again -> must re-arm
    replyByCommunity.set('acktest', { sysName: 'Rack-SW', fail: false, portUp: false });
    await watcher.poll(true);
    expect(watcher.acknowledgePortDown('10.0.0.9', 1)).toBe(true);
    watcher.setAdapterOffline(true);
    replyByCommunity.set('acktest', { sysName: 'Rack-SW', fail: false, portUp: true });
    watcher.setAdapterOffline(false);
    await new Promise((r) => setTimeout(r, 25));
    expect(watcher.list()[0]?.ports[0]?.up).toBe(true);
    replyByCommunity.set('acktest', { sysName: 'Rack-SW', fail: false, portUp: false });
    await watcher.poll(true);
    expect(watcher.list()[0]?.ports[0]?.downSince).not.toBeNull();

    // Switching targets prunes old switch state
    watcher.setTargets([]);
    expect(watcher.list()).toHaveLength(0);

    watcher.stop();
  });

  it('ignores TP-Link 7-entry speed legend link_info array when link_status and pkts are absent', () => {
    const legendHtml = `
      <script>
        var link_info = ["Link Down", "Auto", "10Half", "10Full", "100Half", "100Full", "1000Full"];
      </script>
    `;
    expect(parseTpLinkPortStatsHtml(legendHtml)).toBeNull();
  });

  it('clears busy state on stop() and emits onChange() immediately when setTargets() removes switches', async () => {
    replyByCommunity.set('slow', { fail: false, delayMs: 80, sysName: 'Slow-SW' });
    replyByCommunity.set('fast', { fail: false, sysName: 'Fast-SW' });
    const onChange = vi.fn();
    const watcher = new SwitchWatcher(onChange, () => {});
    watcher.start();
    watcher.setTargets([{ ip: '10.0.0.5', community: 'slow' }]);
    await new Promise((r) => setTimeout(r, 10));

    // Stop while slow poll is still mid-flight, then immediately restart with fast target
    watcher.stop();
    expect((watcher as unknown as { busy: boolean }).busy).toBe(false);

    watcher.start();
    watcher.setTargets([{ ip: '10.0.0.6', community: 'fast' }]);
    await new Promise((r) => setTimeout(r, 30));
    expect(watcher.list().map((s) => s.ip)).toEqual(['10.0.0.6']);

    const callsBeforeRemove = onChange.mock.calls.length;
    watcher.setTargets([]);
    expect(onChange.mock.calls.length).toBeGreaterThan(callsBeforeRemove);
    expect(watcher.list()).toHaveLength(0);
    watcher.stop();
  });

  it('preserves TP-Link JS array alignment across empty mid-slots, rejects pkts-only HTML without link array, detects JS login walls, and clears prevSpeed on acknowledgePortDown', async () => {
    // 1. Mid-array empty token keeps port index alignment instead of shifting later ports down
    const alignedHtml = `
      <script>
        var max_port_num = 4;
        var state = [1, 1, 1, 1];
        var link_info = [6, 0, 5, 6];
        var pkts = [10, 0, , 0, 20, 1, 30, 0, 40, 2, 50, 0, 60, 0, 70, 0, ];
      </script>
    `;
    const parsed = parseTpLinkPortStatsHtml(alignedHtml);
    expect(parsed).not.toBeNull();
    expect(parsed!.ports).toHaveLength(4);
    expect(parsed!.ports[0].inErrors).toBe(0);
    expect(parsed!.ports[1].inErrors).toBe(1);
    expect(parsed!.ports[2].inErrors).toBe(2);
    expect(parsed!.ports[1].up).toBe(false);

    // 2. HTML with pkts but no link_status/link_info must return null (not false all-down)
    expect(parseTpLinkPortStatsHtml('<script>var pkts=[1,0,2,0];</script>')).toBeNull();

    // 3. JS login wall redirect triggers auth re-login
    expect(isTpLinkLoginWall('<html><script>top.location="logon.htm";</script></html>')).toBe(true);

    // 4. acknowledgePortDown clears both downSince and prevSpeed
    replyByCommunity.set('ack-spd', { sysName: 'SW', fail: false, portUp: true });
    const watcher = new SwitchWatcher(() => {}, () => {});
    watcher.start();
    watcher.setTargets([{ ip: '10.0.0.12', community: 'ack-spd' }]);
    await new Promise((r) => setTimeout(r, 25));
    replyByCommunity.set('ack-spd', { sysName: 'SW', fail: false, portUp: false });
    await watcher.poll(true);
    expect(watcher.list()[0]?.ports[0]?.prevSpeed).toBe(1000);
    expect(watcher.acknowledgePortDown('10.0.0.12', 1)).toBe(true);
    expect(watcher.list()[0]?.ports[0]?.downSince).toBeNull();
    expect(watcher.list()[0]?.ports[0]?.prevSpeed).toBeNull();
    watcher.stop();
  });
});
