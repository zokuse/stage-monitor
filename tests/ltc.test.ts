import { afterEach, describe, expect, it, vi } from 'vitest';
import { LtcDecoder, type LtcFrame } from '../src/renderer/timecode/ltcDecoder';
import {
  addOneFrame,
  applyLtcFrame,
  buildLtcWorkletCode,
  type InternalLtcState,
  TimecodeManager,
} from '../src/renderer/timecode/timecodeManager';

function buildLtcFrameBits(h: number, m: number, s: number, f: number, df = false): number[] {
  const bits = new Array<number>(80).fill(0);
  const put = (start: number, count: number, value: number) => {
    for (let i = 0; i < count; i++) {
      bits[start + i] = (value >> i) & 1;
    }
  };

  put(0, 4, f % 10);
  put(8, 2, Math.floor(f / 10));
  bits[10] = df ? 1 : 0;

  put(16, 4, s % 10);
  put(24, 3, Math.floor(s / 10));

  put(32, 4, m % 10);
  put(40, 3, Math.floor(m / 10));

  put(48, 4, h % 10);
  put(56, 2, Math.floor(h / 10));

  const sync = [0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 1];
  for (let i = 0; i < 16; i++) {
    bits[64 + i] = sync[i];
  }
  return bits;
}

function encodeBiphaseMark(bits: number[], samplesPerBit = 24): Float32Array {
  const out = new Float32Array(bits.length * samplesPerBit);
  let level = 1;
  const half = Math.floor(samplesPerBit / 2);

  for (let b = 0; b < bits.length; b++) {
    level = -level; // transition at start of every bit cell
    for (let i = 0; i < samplesPerBit; i++) {
      if (bits[b] === 1 && i === half) {
        level = -level; // mid-cell transition for '1'
      }
      out[b * samplesPerBit + i] = level * 0.5;
    }
  }
  return out;
}

describe('LtcDecoder', () => {
  it('decodes synthesized bi-phase mark SMPTE LTC audio frames', () => {
    const decoded: LtcFrame[] = [];
    const decoder = new LtcDecoder((fr) => decoded.push(fr));

    // Send consecutive frames so the 48-edge calibrator locks and trailing edges complete frame 19
    const bits0 = buildLtcFrameBits(12, 34, 56, 16);
    const bitsA = buildLtcFrameBits(12, 34, 56, 17);
    const bitsB = buildLtcFrameBits(12, 34, 56, 18);
    const bitsC = buildLtcFrameBits(12, 34, 56, 19);
    const bitsD = buildLtcFrameBits(12, 34, 56, 20);

    const stream = encodeBiphaseMark([...bits0, ...bitsA, ...bitsB, ...bitsC, ...bitsD], 24);
    decoder.pushSamples(stream);

    expect(decoded.length).toBeGreaterThanOrEqual(3);
    expect(decoded).toContainEqual({ h: 12, m: 34, s: 56, f: 17, df: false });
    expect(decoded).toContainEqual({ h: 12, m: 34, s: 56, f: 18, df: false });
    expect(decoded).toContainEqual({ h: 12, m: 34, s: 56, f: 19, df: false });
  });

  it('builds valid AudioWorklet code even when LtcDecoder is minified to a different identifier', () => {
    const fakeMinified = {
      toString: () => LtcDecoder.toString().replace(/class\s+LtcDecoder\b/, 'class lx'),
    };
    const code = buildLtcWorkletCode(fakeMinified);
    expect(code).not.toContain('new LtcDecoder(');
    expect(code).toContain('new _LtcDecoder(');

    const posted: Array<{ type: string; frame?: LtcFrame; rms?: number }> = [];
    let registeredCtor: {
      new (options: { processorOptions?: { channel?: number } }): {
        process: (inputs: Float32Array[][]) => boolean;
      };
    } | null = null;

    class StubAudioWorkletProcessor {
      public port = {
        postMessage: (msg: { type: string; frame?: LtcFrame; rms?: number }) => posted.push(msg),
      };
    }

    const fn = new Function(
      'AudioWorkletProcessor',
      'registerProcessor',
      'sampleRate',
      code,
    );
    fn(
      StubAudioWorkletProcessor,
      (
        _name: string,
        ctor: {
          new (options: { processorOptions?: { channel?: number } }): {
            process: (inputs: Float32Array[][]) => boolean;
          };
        },
      ) => {
        registeredCtor = ctor;
      },
      48000,
    );

    expect(registeredCtor).not.toBeNull();
    const proc = new registeredCtor!({ processorOptions: { channel: 0 } });
    const stream = encodeBiphaseMark(
      [
        ...buildLtcFrameBits(1, 2, 3, 10),
        ...buildLtcFrameBits(1, 2, 3, 11),
        ...buildLtcFrameBits(1, 2, 3, 12),
        ...buildLtcFrameBits(1, 2, 3, 13),
      ],
      24,
    );
    expect(proc.process([[stream]])).toBe(true);
    const decodedFrames = posted.filter((m) => m.type === 'frame').map((m) => m.frame);
    expect(decodedFrames).toContainEqual({ h: 1, m: 2, s: 3, f: 11, df: false });
    expect(decodedFrames).toContainEqual({ h: 1, m: 2, s: 3, f: 12, df: false });
  });

  it('addOneFrame advances frames cleanly across 25 fps, 30 fps, and 29.97 drop-frame rollovers', () => {
    expect(addOneFrame({ h: 1, m: 2, s: 3, f: 24 }, 25)).toEqual({ h: 1, m: 2, s: 4, f: 0 });
    expect(addOneFrame({ h: 23, m: 59, s: 59, f: 29 }, 30)).toEqual({ h: 0, m: 0, s: 0, f: 0 });
    // Non-10th minute skips frames 00 and 01 in 29.97 drop-frame
    expect(addOneFrame({ h: 0, m: 0, s: 59, f: 29 }, 29.97)).toEqual({ h: 0, m: 1, s: 0, f: 2 });
    // Every 10th minute preserves frames 00 and 01
    expect(addOneFrame({ h: 0, m: 9, s: 59, f: 29 }, 29.97)).toEqual({ h: 0, m: 10, s: 0, f: 0 });
  });
});

describe('TimecodeManager MTC quarter-frame recovery', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function sendQuarterFrames(
    mgr: TimecodeManager,
    name: string,
    pieces: number[],
    h: number,
    m: number,
    s: number,
    f: number,
    rateIdx = 1,
  ): void {
    const nibbles = [
      f & 0x0f,
      (f >> 4) & 0x0f,
      s & 0x0f,
      (s >> 4) & 0x0f,
      m & 0x0f,
      (m >> 4) & 0x0f,
      h & 0x0f,
      ((rateIdx & 3) << 1) | ((h >> 4) & 0x01),
    ];
    const fn = (mgr as unknown as { onMidiMessage: (n: string, d: Uint8Array) => void }).onMidiMessage.bind(mgr);
    for (const p of pieces) {
      fn(name, new Uint8Array([0xf1, ((p & 0x07) << 4) | (nibbles[p] & 0x0f)]));
    }
  }

  it('resets gotMask after >700ms MTC gap so stale low nibbles cannot mix with resumed high nibbles', () => {
    let nowPerf = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => nowPerf);

    const mgr = new TimecodeManager();
    sendQuarterFrames(mgr, 'MTC In 1', [0, 1, 2, 3, 4, 5, 6, 7], 1, 2, 3, 4);
    // MTC transmits 8 quarter-frames across 2 frames: completing piece 7 means real time is T + 2.
    expect(mgr.getSnapshot().mtc[0]).toMatchObject({
      name: 'MTC In 1',
      running: true,
      tc: '01:02:03:06',
      fps: 25,
    });

    // Pause >700ms then send only upper quarter-frames (4..7) of a new timecode.
    nowPerf += 850;
    sendQuarterFrames(mgr, 'MTC In 1', [4, 5, 6, 7], 5, 6, 7, 8);
    expect(mgr.getSnapshot().mtc[0].tc).toBe('01:02:03:06');

    // Once all 8 pieces (0..7) arrive cleanly for the new sequence, tc updates cleanly without corruption.
    sendQuarterFrames(mgr, 'MTC In 1', [0, 1, 2, 3, 4, 5, 6, 7], 5, 6, 7, 8);
    expect(mgr.getSnapshot().mtc[0]).toMatchObject({
      running: true,
      tc: '05:06:07:10',
      jumpsRecent: 0,
    });
  });

  it('MTC SysEx full-frame resets stale gotMask and avoids false jump on locate+play', () => {
    let nowPerf = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => nowPerf);
    const mgr = new TimecodeManager();
    sendQuarterFrames(mgr, 'MTC In 1', [0, 1, 2, 3, 4, 5, 6, 7], 1, 2, 3, 4);

    // Send Full-Frame SysEx for 00:05:00:00 (25 fps: rateIdx=1 -> 0x20 | 0 = 0x20)
    const fn = (mgr as unknown as { onMidiMessage: (n: string, d: Uint8Array) => void }).onMidiMessage.bind(mgr);
    nowPerf += 200;
    fn('MTC In 1', new Uint8Array([0xf0, 0x7f, 0x7f, 0x01, 0x01, 0x20, 5, 0, 0, 0xf7]));
    expect(mgr.getSnapshot().mtc[0].tc).toBe('00:05:00:00');

    // Immediately send partial upper nibbles 4..7 — should NOT mix old lower nibbles 03:04!
    nowPerf += 30;
    sendQuarterFrames(mgr, 'MTC In 1', [4, 5, 6, 7], 0, 5, 1, 2);
    expect(mgr.getSnapshot().mtc[0].tc).toBe('00:05:00:00');

    // Sending all 8 pieces starting from locate position produces 0 jumps and advances +2 at piece 7
    sendQuarterFrames(mgr, 'MTC In 1', [0, 1, 2, 3, 4, 5, 6, 7], 0, 5, 0, 0);
    expect(mgr.getSnapshot().mtc[0]).toMatchObject({
      tc: '00:05:00:02',
      jumpsRecent: 0,
    });

    // Mid-stream dropped piece 0 without a >700ms gap must NOT leak stale nibbles or invalid frame counts
    nowPerf += 30;
    sendQuarterFrames(mgr, 'MTC In 1', [1, 2, 3, 4, 5, 6, 7], 9, 9, 9, 28);
    expect(mgr.getSnapshot().mtc[0].tc).toBe('00:05:00:02');
  });

  it('decodes LTC under DC offset and waits for rollover to avoid false 24/25 fps flips on 29.97 DF', () => {
    const decoded: LtcFrame[] = [];
    const decoder = new LtcDecoder((fr) => decoded.push(fr));
    const stream = encodeBiphaseMark(
      [
        ...buildLtcFrameBits(0, 1, 2, 10),
        ...buildLtcFrameBits(0, 1, 2, 11),
        ...buildLtcFrameBits(0, 1, 2, 12),
        ...buildLtcFrameBits(0, 1, 2, 13),
      ],
      24,
    );
    // Add strong analog +0.35 DC offset
    for (let i = 0; i < stream.length; i++) stream[i] += 0.35;
    decoder.pushSamples(stream);
    expect(decoded).toContainEqual({ h: 0, m: 1, s: 2, f: 11, df: false });
    expect(decoded).toContainEqual({ h: 0, m: 1, s: 2, f: 12, df: false });

    const st: InternalLtcState = {
      enabled: true,
      deviceId: 'dev1',
      deviceLabel: 'USB LTC',
      channel: 0,
      level: 0.2,
      lastLevelAt: 1000,
      running: false,
      fps: null,
      fpsLabel: null,
      tc: null,
      lastAt: 0,
      prevWinMaxF: 0,
      curWinMaxF: 0,
      winStartAt: 0,
      df: false,
      jumps: [],
      startedAt: 1000,
      prev: null,
    };
    let t = 1000;
    for (let f = 0; f <= 28; f++) {
      applyLtcFrame(st, { h: 0, m: 0, s: 0, f, df: true }, t);
      // Frames 23..28 must NOT falsely publish 24 DF / 25 DF before hitting 29 or rolling over
      expect(st.fps).toBeNull();
      t += 33.36;
    }
    applyLtcFrame(st, { h: 0, m: 0, s: 0, f: 29, df: true }, t);
    expect(st.fps).toBe(29.97);
    expect(st.jumps).toHaveLength(0);
  });

  it('LTC two-bucket peak window holds steady 29.97 fps across window boundaries and detects mid-minute 2-frame drops', () => {
    const st: InternalLtcState = {
      enabled: true,
      deviceId: 'dev1',
      deviceLabel: 'USB LTC',
      channel: 0,
      level: 0.2,
      lastLevelAt: 1000,
      running: false,
      fps: null,
      fpsLabel: null,
      tc: null,
      lastAt: 0,
      prevWinMaxF: 0,
      curWinMaxF: 0,
      winStartAt: 0,
      df: false,
      jumps: [],
      startedAt: 1000,
      prev: null,
    };

    let t = 1000;
    let tc = { h: 0, m: 0, s: 0, f: 0 };
    // Feed 3 full seconds (90 frames at 29.97 DF); check fps stays locked once :29 is reached
    for (let i = 0; i < 90; i++) {
      applyLtcFrame(st, { ...tc, df: true }, t);
      if (i >= 29) {
        expect(st.fps).toBe(29.97);
      }
      t += 33.36;
      tc = addOneFrame(tc, 29.97);
    }
    expect(st.jumps).toHaveLength(0);

    // Mid-minute 2-frame skip (diff === 3 NOT at non-10th-minute boundary) must flag a real jump
    applyLtcFrame(st, { h: 0, m: 0, s: 3, f: 2, df: true }, t + 33.36);
    expect(st.jumps).toHaveLength(1);

    // Pause >1500ms then resume at 25 fps — resetting window avoids false jump on :24 -> :00 rollover
    st.jumps = [];
    let t2 = t + 2500;
    let tc2 = { h: 1, m: 0, s: 0, f: 0 };
    for (let i = 0; i < 35; i++) {
      applyLtcFrame(st, { ...tc2, df: false }, t2);
      t2 += 40;
      tc2 = addOneFrame(tc2, 25);
    }
    expect(st.fps).toBe(25);
    expect(st.jumps).toHaveLength(0);
  });
});
