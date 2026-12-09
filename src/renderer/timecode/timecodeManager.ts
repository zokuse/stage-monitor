import type { ArtTimecodeInfo, LtcState, MtcSourceState, TimecodeSnapshot } from '../../shared/types';
import { LtcDecoder, type LtcFrame } from './ltcDecoder';

const MTC_RATES = [24, 25, 29.97, 30] as const;

export function rmsToDbfs(rms: number): number {
  if (rms <= 0.0001) return -Infinity;
  return 20 * Math.log10(rms);
}

export function dbfsToPct(dbfs: number): number {
  if (!Number.isFinite(dbfs) || dbfs <= -60) return 0;
  return Math.max(0, Math.min(100, ((Math.min(0, dbfs) + 60) / 60) * 100));
}

export function formatDbfs(rms: number): string {
  const db = rmsToDbfs(rms);
  if (!Number.isFinite(db)) return '-inf dBFS';
  return `${db.toFixed(1)} dBFS`;
}

export function ltcMeterClipPath(rms: number): string {
  const pct = dbfsToPct(rmsToDbfs(rms));
  return `inset(0 ${Math.max(0, 100 - pct).toFixed(1)}% 0 0 round 999px)`;
}

function formatRateLabel(fps: number | null): string | null {
  if (!fps) return null;
  return fps === 29.97 ? '29.97 fps drop-frame' : `${fps} fps`;
}

function formatTc(t: { h: number; m: number; s: number; f: number }): string {
  return [t.h, t.m, t.s, t.f].map((n) => String(n).padStart(2, '0')).join(':');
}

export function addOneFrame(
  t: { h: number; m: number; s: number; f: number },
  fps: number,
): { h: number; m: number; s: number; f: number } {
  const nominal = Math.round(fps);
  const isDropFrame = fps === 29.97;
  let f = t.f + 1;
  let s = t.s;
  let m = t.m;
  let h = t.h;
  if (f >= nominal) {
    f = 0;
    s += 1;
    if (s >= 60) {
      s = 0;
      m += 1;
      if (m >= 60) {
        m = 0;
        h = (h + 1) % 24;
      }
    }
  }
  if (isDropFrame && f === 0 && s === 0 && m % 10 !== 0) {
    f = 2;
  }
  return { h, m, s, f };
}

function pushJump(jumps: Array<{ at: number; text: string }>, text: string): void {
  const nowWall = Date.now();
  const cutoff = nowWall - 60000;
  let drop = 0;
  while (drop < jumps.length && jumps[drop].at < cutoff) drop++;
  if (drop > 0) jumps.splice(0, drop);
  jumps.push({ at: nowWall, text });
  if (jumps.length > 100) jumps.splice(0, jumps.length - 100);
}

export type LiveTcSource =
  | { kind: 'primary' }
  | { kind: 'mtc'; name: string }
  | { kind: 'ltc' }
  | { kind: 'arttc'; src: string };

interface InternalMtcState {
  name: string;
  qf: number[];
  gotMask: number;
  seen: boolean;
  running: boolean;
  lastAt: number;
  lastQfAt: number;
  prevAt: number;
  prevTotal: number | null;
  fromSysEx: boolean;
  fps: number | null;
  jumps: Array<{ at: number; text: string }>;
  tc: { h: number; m: number; s: number; f: number } | null;
  displayTc: { h: number; m: number; s: number; f: number } | null;
}

export interface InternalLtcState {
  enabled: boolean;
  deviceId: string;
  deviceLabel: string;
  channel: number;
  level: number;
  lastLevelAt: number;
  running: boolean;
  fps: number | null;
  fpsLabel: string | null;
  tc: LtcFrame | null;
  lastAt: number;
  prevWinMaxF: number;
  curWinMaxF: number;
  winStartAt: number;
  df: boolean;
  jumps: Array<{ at: number; text: string }>;
  startedAt: number;
  prev: LtcFrame | null;
}

export function applyLtcFrame(st: InternalLtcState, fr: LtcFrame, now: number): void {
  const prevLastAt = st.lastAt;
  st.running = true;
  st.lastAt = now;
  st.tc = fr;
  st.df = fr.df;
  if (st.winStartAt === 0 || (prevLastAt > 0 && now - prevLastAt > 1500)) {
    st.prevWinMaxF = 0;
    st.curWinMaxF = fr.f;
    st.winStartAt = now;
    st.fps = null;
    st.fpsLabel = null;
  } else {
    if (fr.f > st.curWinMaxF) {
      st.curWinMaxF = fr.f;
    }
    if (now - st.winStartAt >= 1500) {
      st.prevWinMaxF = st.curWinMaxF;
      st.curWinMaxF = fr.f;
      st.winStartAt = now;
    }
  }

  const peakF = Math.max(st.prevWinMaxF, st.curWinMaxF);
  // Frame 29 uniquely identifies 30 / 29.97 fps immediately; for 24/25 fps wait until an
  // actual second rollover from 23 or 24 so a 29.97/30 stream never flashes "24 fps -> 25 fps".
  const consecutiveRollover = Boolean(
    st.prev &&
      prevLastAt > 0 &&
      now >= prevLastAt &&
      now - prevLastAt < 400 &&
      fr.f <= 2 &&
      st.prev.f >= 23,
  );
  let confirmedNominal: number | null = peakF >= 29 ? 30 : null;
  if (!confirmedNominal && consecutiveRollover && st.prev) {
    if (st.prev.f === 24) confirmedNominal = 25;
    else if (st.prev.f === 23) confirmedNominal = 24;
  }
  if (!confirmedNominal && st.fps) {
    confirmedNominal = Math.round(st.fps);
  }
  const fps = confirmedNominal === 30 && st.df ? 29.97 : confirmedNominal;
  if (fps) {
    st.fps = fps;
    st.fpsLabel = formatRateLabel(fps);
  }

  if (st.prev && prevLastAt > 0 && now >= prevLastAt && now - prevLastAt < 400) {
    if (confirmedNominal) {
      const toFrames = (x: LtcFrame) => ((x.h * 60 + x.m) * 60 + x.s) * confirmedNominal + x.f;
      const diff = toFrames(fr) - toFrames(st.prev);
      const wrappedDiff = diff + 86400 * confirmedNominal;
      const isDropSkip = Boolean(
        st.df &&
          diff === 3 &&
          st.prev.s === 59 &&
          st.prev.f === 29 &&
          fr.s === 0 &&
          fr.f === 2 &&
          fr.m % 10 !== 0,
      );
      const isNext = diff === 1 || isDropSkip || wrappedDiff === 1;
      if (!isNext) {
        pushJump(st.jumps, `${formatTc(st.prev)} -> ${formatTc(fr)}`);
      }
    } else if (fr.h === st.prev.h && fr.m === st.prev.m && fr.s === st.prev.s && fr.f !== st.prev.f + 1) {
      pushJump(st.jumps, `${formatTc(st.prev)} -> ${formatTc(fr)}`);
    }
  }
  st.prev = fr;
}

export interface AudioInputOption {
  id: string;
  label: string;
}

export function buildLtcWorkletCode(decoderClass: { toString(): string } = LtcDecoder): string {
  return `const _LtcDecoder = (${decoderClass.toString()});
class StageMonitorLtcProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.ch = (options.processorOptions && options.processorOptions.channel) || 0;
    this.sumSq = 0;
    this.count = 0;
    this.dec = new _LtcDecoder((frame) => this.port.postMessage({ type: 'frame', frame }));
  }
  process(inputs) {
    const inp = inputs[0];
    if (!inp || !inp.length) return true;
    const samples = inp[Math.min(this.ch, inp.length - 1)];
    if (!samples) return true;
    this.dec.pushSamples(samples);
    for (let i = 0; i < samples.length; i++) {
      this.sumSq += samples[i] * samples[i];
    }
    this.count += samples.length;
    if (this.count >= sampleRate / 5) {
      this.port.postMessage({ type: 'level', rms: Math.sqrt(this.sumSq / this.count) });
      this.sumSq = 0;
      this.count = 0;
    }
    return true;
  }
}
registerProcessor('sm-ltc-proc', StageMonitorLtcProcessor);`;
}

export class TimecodeManager {
  private mtcMap = new Map<string, InternalMtcState>();
  private midiInputs: string[] = [];
  private midiError: string | null = null;
  private midiInitialized = false;
  private midiAccess: MIDIAccess | null = null;

  private ltcState: InternalLtcState | null = null;
  private lastLevelNotifyAt = 0;
  private audioInputs: AudioInputOption[] = [];
  private audioHandles: {
    ctx: AudioContext;
    stream: MediaStream;
    source: MediaStreamAudioSourceNode;
    node: AudioWorkletNode;
    silentGain: GainNode;
    blobUrl: string;
  } | null = null;

  private artTcMap = new Map<string, { src: string; tc: string; fps: string; lastPerf: number }>();
  private ltcStartSeq = 0;
  private liveListeners = new Set<() => void>();
  private liveRafId: number | null = null;
  private dropoutTimer: ReturnType<typeof setTimeout> | null = null;

  public subscribeLive(listener: () => void): () => void {
    this.liveListeners.add(listener);
    this.armDropoutTimer();
    return () => {
      this.liveListeners.delete(listener);
      if (this.liveListeners.size === 0) {
        if (this.liveRafId !== null && typeof cancelAnimationFrame === 'function') {
          cancelAnimationFrame(this.liveRafId);
          this.liveRafId = null;
        }
        if (this.dropoutTimer !== null) {
          clearTimeout(this.dropoutTimer);
          this.dropoutTimer = null;
        }
      }
    };
  }

  private armDropoutTimer(): void {
    if (this.dropoutTimer !== null) {
      clearTimeout(this.dropoutTimer);
      this.dropoutTimer = null;
    }
    if (this.liveListeners.size === 0 || typeof setTimeout !== 'function') return;
    const nowPerf = performance.now();
    let earliestAt = Infinity;
    for (const st of this.mtcMap.values()) {
      if (st.running && st.lastAt + 705 > nowPerf) {
        earliestAt = Math.min(earliestAt, st.lastAt + 705);
      }
    }
    if (this.ltcState) {
      if (this.ltcState.running && this.ltcState.lastAt + 705 > nowPerf) {
        earliestAt = Math.min(earliestAt, this.ltcState.lastAt + 705);
      }
      if (this.ltcState.lastLevelAt > 0 && this.ltcState.lastLevelAt + 1505 > nowPerf) {
        earliestAt = Math.min(earliestAt, this.ltcState.lastLevelAt + 1505);
      }
    }
    for (const a of this.artTcMap.values()) {
      if (a.lastPerf + 3005 > nowPerf) {
        earliestAt = Math.min(earliestAt, a.lastPerf + 3005);
      }
    }
    if (!Number.isFinite(earliestAt)) return;
    const delay = Math.max(16, Math.ceil(earliestAt - nowPerf));
    this.dropoutTimer = setTimeout(() => {
      this.dropoutTimer = null;
      this.scheduleLiveNotify();
    }, delay);
  }

  private scheduleLiveNotify(): void {
    this.armDropoutTimer();
    if (this.liveListeners.size === 0 || this.liveRafId !== null) return;
    if (typeof requestAnimationFrame === 'function') {
      this.liveRafId = requestAnimationFrame(() => {
        this.liveRafId = null;
        this.liveListeners.forEach((cb) => cb());
      });
    } else {
      this.liveListeners.forEach((cb) => cb());
    }
  }

  public ingestArtTimecode(info: ArtTimecodeInfo): void {
    this.artTcMap.set(info.src, {
      src: info.src,
      tc: info.tc,
      fps: info.fps,
      lastPerf: performance.now(),
    });
    this.scheduleLiveNotify();
  }

  public clearArtTimecode(): void {
    if (this.artTcMap.size === 0) return;
    this.artTcMap.clear();
    this.scheduleLiveNotify();
  }

  public getLiveText(
    source: LiveTcSource,
    opts?: { includePrefix?: boolean; includeFps?: boolean },
  ): string | null {
    const nowPerf = performance.now();
    const includePrefix = Boolean(opts?.includePrefix);
    const includeFps = Boolean(opts?.includeFps);

    const formatMtc = (st: InternalMtcState): string | null => {
      if (st.running && nowPerf - st.lastAt > 700) {
        st.running = false;
        st.gotMask = 0;
        st.prevTotal = null;
        st.fromSysEx = false;
      }
      const tc = st.displayTc || st.tc;
      if (!st.running || !tc) return null;
      const base = includePrefix ? `MTC ${formatTc(tc)}` : formatTc(tc);
      const rateLabel = includeFps ? formatRateLabel(st.fps) : null;
      return rateLabel ? `${base} · ${rateLabel}` : base;
    };

    const formatLtc = (): string | null => {
      const s = this.ltcState;
      if (!s) return null;
      if (s.running && nowPerf - s.lastAt > 700) {
        s.running = false;
      }
      if (!s.running || !s.tc) return null;
      const base = includePrefix ? `LTC ${formatTc(s.tc)}` : formatTc(s.tc);
      return includeFps && s.fpsLabel ? `${base} · ${s.fpsLabel}` : base;
    };

    const formatArtTc = (a: { tc: string; fps: string; lastPerf: number } | undefined): string | null => {
      if (!a || nowPerf - a.lastPerf >= 3000) return null;
      const base = includePrefix ? `ArtTC ${a.tc}` : a.tc;
      return includeFps ? `${base} · ${a.fps} fps` : base;
    };

    switch (source.kind) {
      case 'mtc': {
        const st = this.mtcMap.get(source.name);
        return st ? formatMtc(st) : null;
      }
      case 'ltc':
        return formatLtc();
      case 'arttc':
        return formatArtTc(this.artTcMap.get(source.src));
      case 'primary': {
        for (const st of this.mtcMap.values()) {
          const text = formatMtc(st);
          if (text) return text;
        }
        const ltcText = formatLtc();
        if (ltcText) return ltcText;
        for (const a of this.artTcMap.values()) {
          const text = formatArtTc(a);
          if (text) return text;
        }
        return null;
      }
    }
  }

  public async initMidi(): Promise<void> {
    if (this.midiInitialized) return;
    this.midiInitialized = true;
    if (!navigator.requestMIDIAccess) {
      this.midiError = 'Web MIDI API unavailable in this environment.';
      return;
    }

    try {
      let access: MIDIAccess;
      try {
        access = await navigator.requestMIDIAccess({ sysex: true });
      } catch {
        access = await navigator.requestMIDIAccess({ sysex: false });
      }
      if (this.midiAccess && this.midiAccess !== access) {
        this.midiAccess.onstatechange = null;
      }
      this.midiAccess = access;
      this.midiError = null;
      const hookInputs = () => {
        this.midiInputs = [];
        access.inputs.forEach((input) => {
          const name = input.name || `MIDI Input ${this.midiInputs.length + 1}`;
          this.midiInputs.push(name);
          input.onmidimessage = (ev) => {
            if (ev.data) this.onMidiMessage(name, ev.data);
          };
        });
      };
      hookInputs();
      access.onstatechange = () => {
        hookInputs();
      };
    } catch (err) {
      this.midiError = err instanceof Error ? err.message : String(err);
    }
  }

  public async refreshMidi(): Promise<void> {
    if (this.midiAccess) {
      this.midiAccess.onstatechange = null;
      this.midiAccess = null;
    }
    this.midiInitialized = false;
    await this.initMidi();
    this.scheduleLiveNotify();
  }

  public resetJumps(): void {
    for (const st of this.mtcMap.values()) {
      st.jumps = [];
    }
    if (this.ltcState) {
      this.ltcState.jumps = [];
    }
    this.scheduleLiveNotify();
  }

  public getLtcLevel(): number {
    const s = this.ltcState;
    if (!s) return 0;
    const nowPerf = performance.now();
    if (s.lastLevelAt > 0 && nowPerf - s.lastLevelAt > 1500) {
      s.level = 0;
    }
    return s.level;
  }

  private getOrCreateMtcState(name: string): InternalMtcState {
    let st = this.mtcMap.get(name);
    if (!st) {
      st = {
        name,
        qf: new Array<number>(8).fill(0),
        gotMask: 0,
        seen: false,
        running: false,
        lastAt: 0,
        lastQfAt: 0,
        prevAt: 0,
        prevTotal: null,
        fromSysEx: false,
        fps: null,
        jumps: [],
        tc: null,
        displayTc: null,
      };
      this.mtcMap.set(name, st);
    }
    return st;
  }

  private onMidiMessage(name: string, data: Uint8Array): void {
    const now = performance.now();

    // MTC Full-Frame Universal Real-Time SysEx: F0 7F <dev> 01 01 hr mn sc fr F7
    if (
      data.length >= 10 &&
      data[0] === 0xf0 &&
      data[1] === 0x7f &&
      data[3] === 0x01 &&
      data[4] === 0x01 &&
      data[9] === 0xf7
    ) {
      const st = this.getOrCreateMtcState(name);
      const hrByte = data[5];
      const rateIdx = (hrByte >> 5) & 3;
      const fps = MTC_RATES[rateIdx];
      const t = {
        h: hrByte & 0x1f,
        m: data[6] & 0x3f,
        s: data[7] & 0x3f,
        f: data[8] & 0x1f,
      };
      const nominal = Math.round(fps);
      if (t.f >= nominal || t.s >= 60 || t.m >= 60 || t.h >= 24) return;
      st.gotMask = 0;
      st.fromSysEx = true;
      st.seen = true;
      st.fps = fps;
      st.tc = t;
      st.displayTc = t;
      st.lastAt = now;
      st.prevAt = now;
      st.prevTotal = ((t.h * 60 + t.m) * 60 + t.s) * nominal + t.f;
      this.scheduleLiveNotify();
      return;
    }

    if (data[0] !== 0xf1 || data.length < 2) return;
    const st = this.getOrCreateMtcState(name);
    if (st.lastQfAt > 0 && now - st.lastQfAt > 700) {
      st.gotMask = 0;
      st.prevTotal = null;
      st.fromSysEx = false;
    }

    const piece = (data[1] >> 4) & 0x07;
    const val = data[1] & 0x0f;
    // Start a clean 8-piece cycle on piece 0 or if a piece repeats after dropped quarter-frames.
    if (piece === 0 || (st.gotMask & (1 << piece)) !== 0) {
      st.gotMask = 0;
    }
    st.qf[piece] = val;
    st.gotMask |= 1 << piece;
    st.seen = true;
    st.lastAt = now;
    st.lastQfAt = now;

    if (
      piece === 3 &&
      (st.gotMask & 0x0f) === 0x0f &&
      st.prevTotal !== null &&
      (st.displayTc || st.tc) &&
      st.fps
    ) {
      st.running = true;
      st.displayTc = addOneFrame(st.displayTc || st.tc!, st.fps);
      this.scheduleLiveNotify();
    } else if (piece === 7) {
      const complete = st.gotMask === 0xff;
      st.gotMask = 0;
      if (!complete) return;
      const rateIdx = (st.qf[7] >> 1) & 3;
      const fps = MTC_RATES[rateIdx];
      const t = {
        f: st.qf[0] | ((st.qf[1] & 0x01) << 4),
        s: st.qf[2] | ((st.qf[3] & 0x03) << 4),
        m: st.qf[4] | ((st.qf[5] & 0x03) << 4),
        h: st.qf[6] | ((st.qf[7] & 0x01) << 4),
      };
      const nominal = Math.round(fps);
      if (t.f >= nominal || t.s >= 60 || t.m >= 60 || t.h >= 24) return;
      st.running = true;
      const total = ((t.h * 60 + t.m) * 60 + t.s) * nominal + t.f;

      if (st.prevTotal !== null && now - st.prevAt < 400) {
        const diff = total - st.prevTotal;
        const wrappedDiff = diff + 86400 * nominal;
        const allowSysExStart = st.fromSysEx && diff === 0;
        if (!allowSysExStart && !((diff >= 1 && diff <= 4) || (wrappedDiff >= 1 && wrappedDiff <= 4))) {
          pushJump(st.jumps, `${formatTc(st.tc || t)} -> ${formatTc(t)}`);
        }
      }

      st.fromSysEx = false;
      st.fps = fps;
      st.prevTotal = total;
      st.prevAt = now;
      st.tc = t;
      // MTC transmits 8 quarter-frames over 2 frames: when piece 7 finishes, live time is T + 2 frames.
      st.displayTc = addOneFrame(addOneFrame(t, fps), fps);
      this.scheduleLiveNotify();
    }
  }

  public async listAudioInputs(): Promise<AudioInputOption[]> {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      this.audioInputs = devices
        .filter((d) => d.kind === 'audioinput')
        .map((d, idx) => ({
          id: d.deviceId,
          label: d.label || `Audio Input ${idx + 1}`,
        }));
    } catch {
      this.audioInputs = [];
    }
    return this.audioInputs;
  }

  public async refreshAudioInputs(requestPermission = false): Promise<AudioInputOption[]> {
    if (requestPermission) {
      try {
        await window.stageMonitor?.requestMicAccess?.();
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        stream.getTracks().forEach((t) => t.stop());
      } catch {
        // Ignore permission denial or missing hardware; still enumerate
      }
    }
    return this.listAudioInputs();
  }

  public async startLtc(deviceId: string, channel = 0): Promise<void> {
    this.stopLtc();
    if (!deviceId) return;
    const seq = ++this.ltcStartSeq;

    await window.stageMonitor.requestMicAccess();
    if (seq !== this.ltcStartSeq) return;
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        deviceId: { exact: deviceId },
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        channelCount: { ideal: 2 },
      },
    });
    if (seq !== this.ltcStartSeq) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }

    let ctx: AudioContext | null = null;
    let blobUrl: string | null = null;
    const abort = () => {
      stream.getTracks().forEach((t) => t.stop());
      if (ctx) void ctx.close().catch(() => {});
      if (blobUrl) URL.revokeObjectURL(blobUrl);
    };

    let node: AudioWorkletNode;
    let source: MediaStreamAudioSourceNode;
    let silentGain: GainNode;
    let dev: AudioInputOption | undefined;
    try {
      await this.listAudioInputs();
      if (seq !== this.ltcStartSeq) {
        abort();
        return;
      }
      dev = this.audioInputs.find((d) => d.id === deviceId);
      ctx = new AudioContext();
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      if (seq !== this.ltcStartSeq) {
        abort();
        return;
      }

      blobUrl = URL.createObjectURL(
        new Blob([buildLtcWorkletCode()], { type: 'application/javascript' }),
      );
      await ctx.audioWorklet.addModule(blobUrl);
      if (seq !== this.ltcStartSeq) {
        abort();
        return;
      }

      node = new AudioWorkletNode(ctx, 'sm-ltc-proc', {
        processorOptions: { channel },
      });
      source = ctx.createMediaStreamSource(stream);
      silentGain = ctx.createGain();
      silentGain.gain.value = 0;
      source.connect(node);
      node.connect(silentGain);
      silentGain.connect(ctx.destination);
    } catch (err) {
      abort();
      throw err;
    }

    const st: InternalLtcState = {
      enabled: true,
      deviceId,
      deviceLabel: dev?.label || 'Audio Input',
      channel,
      level: 0,
      lastLevelAt: 0,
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
      startedAt: performance.now(),
      prev: null,
    };
    this.ltcState = st;

    for (const track of stream.getTracks()) {
      track.onended = () => {
        if (this.ltcState === st) {
          st.running = false;
          st.level = 0;
          st.lastLevelAt = 0;
          this.scheduleLiveNotify();
        }
      };
    }

    node.onprocessorerror = () => {
      if (this.ltcState === st) {
        st.running = false;
        st.level = 0;
        st.lastLevelAt = 0;
        this.scheduleLiveNotify();
      }
    };

    node.port.onmessage = (ev: MessageEvent<{ type: string; rms?: number; frame?: LtcFrame }>) => {
      const msg = ev.data;
      if (msg.type === 'level' && typeof msg.rms === 'number') {
        st.level = msg.rms;
        const now = performance.now();
        st.lastLevelAt = now;
        if (now - this.lastLevelNotifyAt >= 48) {
          this.lastLevelNotifyAt = now;
          this.scheduleLiveNotify();
        }
        return;
      }
      if (msg.type === 'frame' && msg.frame) {
        applyLtcFrame(st, msg.frame, performance.now());
        this.scheduleLiveNotify();
      }
    };

    this.audioHandles = { ctx: ctx!, stream, source, node, silentGain, blobUrl: blobUrl! };
  }

  public stopLtc(): void {
    this.ltcStartSeq += 1;
    if (this.audioHandles) {
      try {
        this.audioHandles.source.disconnect();
        this.audioHandles.node.disconnect();
        this.audioHandles.silentGain.disconnect();
        this.audioHandles.stream.getTracks().forEach((t) => t.stop());
        void this.audioHandles.ctx.close();
        URL.revokeObjectURL(this.audioHandles.blobUrl);
      } catch {
        // ignore cleanup error
      }
      this.audioHandles = null;
    }
    this.ltcState = null;
    this.scheduleLiveNotify();
  }

  public getSnapshot(): TimecodeSnapshot {
    const nowPerf = performance.now();
    const nowWall = Date.now();

    const mtc: MtcSourceState[] = Array.from(this.mtcMap.values()).map((st) => {
      if (st.running && nowPerf - st.lastAt > 700) {
        st.running = false;
        st.gotMask = 0;
        st.prevTotal = null;
        st.fromSysEx = false;
      }
      const recent = st.jumps.filter((j) => nowWall - j.at < 60000);
      const shownTc = st.displayTc || st.tc;
      return {
        name: st.name,
        seen: st.seen,
        running: st.running,
        tc: shownTc ? formatTc(shownTc) : null,
        fps: st.fps,
        fpsLabel: formatRateLabel(st.fps),
        jumpsRecent: recent.length,
        lastJump: recent.length > 0 ? recent[recent.length - 1].text : null,
      };
    });

    let ltc: LtcState | null = null;
    if (this.ltcState) {
      const s = this.ltcState;
      if (s.running && nowPerf - s.lastAt > 700) {
        s.running = false;
      }
      if (s.lastLevelAt > 0 && nowPerf - s.lastLevelAt > 1500) {
        s.level = 0;
      }
      const recent = s.jumps.filter((j) => nowWall - j.at < 60000);
      ltc = {
        enabled: s.enabled,
        deviceId: s.deviceId,
        deviceLabel: s.deviceLabel,
        channel: s.channel,
        level: Math.round(s.level * 1000) / 1000,
        running: s.running,
        tc: s.tc ? formatTc(s.tc) : null,
        fps: s.fps,
        fpsLabel: s.fpsLabel,
        df: s.df,
        jumpsRecent: recent.length,
        lastJump: recent.length > 0 ? recent[recent.length - 1].text : null,
        listenSecs: Math.round((nowPerf - s.startedAt) / 1000),
      };
    }

    return {
      mtc,
      midiInputs: [...this.midiInputs],
      midiError: this.midiError,
      ltc,
    };
  }
}

export const timecodeManager = new TimecodeManager();
