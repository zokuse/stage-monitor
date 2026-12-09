export interface LtcFrame {
  f: number;
  df: boolean;
  s: number;
  m: number;
  h: number;
}

/**
 * Pure SMPTE Linear Timecode (LTC) bi-phase mark decoder.
 * Intentionally self-contained with zero external closures so `.toString()`
 * can be embedded directly inside an AudioWorkletProcessor Blob.
 */
export class LtcDecoder {
  private readonly onFrame: (frame: LtcFrame) => void;
  private dc = 0;
  private env = 0;
  private sign = 0;
  private since = 0;
  private period = 0;
  private calib: number[] = [];
  private half = false;
  private prevHalf = 0;
  private bits: number[] = [];

  constructor(onFrame: (frame: LtcFrame) => void) {
    this.onFrame = onFrame;
  }

  public pushSamples(samples: ArrayLike<number>): void {
    for (let i = 0; i < samples.length; i++) {
      const raw = samples[i];
      this.dc = this.dc * 0.995 + raw * 0.005;
      const x = raw - this.dc;
      const absX = x < 0 ? -x : x;
      this.env = absX > this.env ? absX : this.env * 0.9997;
      const threshold = this.env * 0.15;

      let nextSign = this.sign;
      if (x > threshold) {
        nextSign = 1;
      } else if (x < -threshold) {
        nextSign = -1;
      }

      this.since++;
      if (nextSign !== this.sign) {
        if (this.sign !== 0 && this.env > 0.003) {
          this.handleEdge(this.since);
        }
        this.sign = nextSign;
        this.since = 0;
      }
    }
  }

  private handleEdge(interval: number): void {
    if (!this.period) {
      this.calib.push(interval);
      if (this.calib.length >= 48) {
        const sorted = this.calib.slice().sort((a, b) => a - b);
        const pLo = sorted[Math.floor(sorted.length * 0.15)];
        const pHi = sorted[sorted.length - 2];
        // Require bimodal separation (~2:1 between '0'-bit T and '1'-bit T/2) so dense '1'-bit
        // windows (e.g. near the 12-bit sync word) cannot lock onto the half-bit period T/2.
        if (pHi < pLo * 1.45 && this.calib.length < 160) {
          this.calib = this.calib.slice(-24);
          return;
        }
        this.period = pHi >= pLo * 1.45 ? pHi : pLo * 2;
        this.calib = [];
        this.half = false;
        this.prevHalf = 0;
      }
      return;
    }

    if (interval > this.period * 1.6 || interval < this.period * 0.25) {
      this.period = 0;
      this.calib = [];
      this.bits = [];
      this.half = false;
      this.prevHalf = 0;
      return;
    }

    if (interval > this.period * 0.75) {
      this.pushBit(0);
      this.half = false;
      this.prevHalf = 0;
      this.period = this.period * 0.95 + interval * 0.05;
    } else if (this.half) {
      this.pushBit(1);
      this.half = false;
      const fullCell = this.prevHalf > 0 ? this.prevHalf + interval : interval * 2;
      this.prevHalf = 0;
      this.period = this.period * 0.95 + fullCell * 0.05;
    } else {
      this.half = true;
      this.prevHalf = interval;
    }
  }

  private pushBit(bit: number): void {
    const bits = this.bits;
    bits.push(bit);
    if (bits.length > 80) bits.shift();
    if (bits.length < 80) return;

    // SMPTE 80-bit sync word at bits 64..79: 0x3FFD LSB-first
    const syncWord = [0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 1];
    for (let i = 0; i < 16; i++) {
      if (bits[64 + i] !== syncWord[i]) return;
    }

    const readBits = (start: number, count: number): number => {
      let val = 0;
      for (let i = 0; i < count; i++) {
        val |= bits[start + i] << i;
      }
      return val;
    };

    const fUnits = readBits(0, 4);
    const fTens = readBits(8, 2);
    const sUnits = readBits(16, 4);
    const sTens = readBits(24, 3);
    const mUnits = readBits(32, 4);
    const mTens = readBits(40, 3);
    const hUnits = readBits(48, 4);
    const hTens = readBits(56, 2);

    if (fUnits >= 10 || sUnits >= 10 || mUnits >= 10 || hUnits >= 10) return;

    const frame: LtcFrame = {
      f: fUnits + 10 * fTens,
      df: Boolean(bits[10]),
      s: sUnits + 10 * sTens,
      m: mUnits + 10 * mTens,
      h: hUnits + 10 * hTens,
    };

    if (frame.f < 30 && frame.s < 60 && frame.m < 60 && frame.h < 24) {
      this.onFrame(frame);
    }
  }
}
