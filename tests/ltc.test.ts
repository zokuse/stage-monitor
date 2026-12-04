import { describe, expect, it } from 'vitest';
import { LtcDecoder, type LtcFrame } from '../src/renderer/timecode/ltcDecoder';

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
});
