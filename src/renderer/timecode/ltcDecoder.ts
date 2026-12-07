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
  private env = 0;
  private sign = 0;
  private since = 0;
  private period = 0;
  private calib: number[] = [];
  private half = false;
  private bits: number[] = [];

  constructor(onFrame: (frame: LtcFrame) => void) {
    this.onFrame = onFrame;
  }

  public pushSamples(samples: ArrayLike<number>): void {
    for (let i = 0; i < samples.length; i++) {
      const x = samples[i];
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
        this.period = sorted[Math.floor(sorted.length * 0.9)];
        this.calib = [];
        this.half = false;
      }
      return;
    }

    if (interval > this.period * 1.6 || interval < this.period * 0.25) {
      this.period = 0;
      this.calib = [];
      this.bits = [];
      this.half = false;
      return;
    }

    if (interval > this.period * 0.75) {
      this.pushBit(0);
      this.half = false;
      this.period = this.period * 0.95 + interval * 0.05;
    } else if (this.half) {
      this.pushBit(1);
      this.half = false;
      this.period = this.period * 0.95 + interval * 2 * 0.05;
    } else {
      this.half = true;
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
