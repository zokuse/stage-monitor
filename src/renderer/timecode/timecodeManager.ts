import type { LtcState, MtcSourceState, TimecodeSnapshot } from '../../shared/types';
import { LtcDecoder, type LtcFrame } from './ltcDecoder';

const MTC_RATES = [24, 25, 29.97, 30] as const;

function formatRateLabel(fps: number | null): string | null {
  if (!fps) return null;
  return fps === 29.97 ? '29.97 fps drop-frame' : `${fps} fps`;
}

function formatTc(t: { h: number; m: number; s: number; f: number }): string {
  return [t.h, t.m, t.s, t.f].map((n) => String(n).padStart(2, '0')).join(':');
}

interface InternalMtcState {
  name: string;
  qf: number[];
  gotMask: number;
  seen: boolean;
  running: boolean;
  lastAt: number;
  prevAt: number;
  prevTotal: number | null;
  fps: number | null;
  jumps: Array<{ at: number; text: string }>;
  tc: { h: number; m: number; s: number; f: number } | null;
}

interface InternalLtcState {
  enabled: boolean;
  deviceId: string;
  deviceLabel: string;
  channel: number;
  level: number;
  running: boolean;
  fps: number | null;
  fpsLabel: string | null;
  tc: LtcFrame | null;
  lastAt: number;
  maxF: number;
  maxAt: number;
  df: boolean;
  jumps: Array<{ at: number; text: string }>;
  startedAt: number;
  prev: LtcFrame | null;
}

export interface AudioInputOption {
  id: string;
  label: string;
}

export class TimecodeManager {
  private mtcMap = new Map<string, InternalMtcState>();
  private midiInputs: string[] = [];
  private midiError: string | null = null;
  private midiInitialized = false;

  private ltcState: InternalLtcState | null = null;
  private audioInputs: AudioInputOption[] = [];
  private audioHandles: {
    ctx: AudioContext;
    stream: MediaStream;
    node: AudioWorkletNode;
    blobUrl: string;
  } | null = null;

  public async initMidi(): Promise<void> {
    if (this.midiInitialized) return;
    this.midiInitialized = true;
    if (!navigator.requestMIDIAccess) {
      this.midiError = 'Web MIDI API unavailable in this environment.';
      return;
    }

    try {
      const access = await navigator.requestMIDIAccess({ sysex: false });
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

  private onMidiMessage(name: string, data: Uint8Array): void {
    if (data[0] !== 0xf1 || data.length < 2) return;
    const now = performance.now();
    let st = this.mtcMap.get(name);
    if (!st) {
      st = {
        name,
        qf: new Array<number>(8).fill(0),
        gotMask: 0,
        seen: false,
        running: false,
        lastAt: 0,
        prevAt: 0,
        prevTotal: null,
        fps: null,
        jumps: [],
        tc: null,
      };
      this.mtcMap.set(name, st);
    }

    const piece = data[1] >> 4;
    const val = data[1] & 0x0f;
    st.qf[piece] = val;
    st.gotMask |= 1 << piece;
    st.seen = true;
    st.running = true;
    st.lastAt = now;

    if (piece === 7 && st.gotMask === 0xff) {
      const rateIdx = (st.qf[7] >> 1) & 3;
      const fps = MTC_RATES[rateIdx];
      const t = {
        f: st.qf[0] | (st.qf[1] << 4),
        s: st.qf[2] | (st.qf[3] << 4),
        m: st.qf[4] | (st.qf[5] << 4),
        h: st.qf[6] | ((st.qf[7] & 1) << 4),
      };
      const nominal = Math.round(fps);
      const total = ((t.h * 60 + t.m) * 60 + t.s) * nominal + t.f;

      if (st.prevTotal !== null && now - st.prevAt < 400) {
        const diff = total - st.prevTotal;
        if (!(diff >= 1 && diff <= 4)) {
          st.jumps.push({
            at: Date.now(),
            text: `${formatTc(st.tc || t)} -> ${formatTc(t)}`,
          });
        }
      }

      st.fps = fps;
      st.prevTotal = total;
      st.prevAt = now;
      st.tc = t;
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

  public async startLtc(deviceId: string, channel = 0): Promise<void> {
    this.stopLtc();
    if (!deviceId) return;

    await window.stageMonitor.requestMicAccess();
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        deviceId: { exact: deviceId },
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        channelCount: { ideal: 2 },
      },
    });

    await this.listAudioInputs();
    const dev = this.audioInputs.find((d) => d.id === deviceId);
    const ctx = new AudioContext();

    const processorCode = `${LtcDecoder.toString()}
class StageMonitorLtcProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.ch = (options.processorOptions && options.processorOptions.channel) || 0;
    this.sumSq = 0;
    this.count = 0;
    this.dec = new LtcDecoder((frame) => this.port.postMessage({ type: 'frame', frame }));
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

    const blobUrl = URL.createObjectURL(new Blob([processorCode], { type: 'application/javascript' }));
    await ctx.audioWorklet.addModule(blobUrl);

    const node = new AudioWorkletNode(ctx, 'sm-ltc-proc', {
      processorOptions: { channel },
    });
    const source = ctx.createMediaStreamSource(stream);
    source.connect(node);

    const st: InternalLtcState = {
      enabled: true,
      deviceId,
      deviceLabel: dev?.label || 'Audio Input',
      channel,
      level: 0,
      running: false,
      fps: null,
      fpsLabel: null,
      tc: null,
      lastAt: 0,
      maxF: 0,
      maxAt: 0,
      df: false,
      jumps: [],
      startedAt: performance.now(),
      prev: null,
    };
    this.ltcState = st;

    node.port.onmessage = (ev: MessageEvent<{ type: string; rms?: number; frame?: LtcFrame }>) => {
      const msg = ev.data;
      if (msg.type === 'level' && typeof msg.rms === 'number') {
        st.level = msg.rms;
        return;
      }
      if (msg.type === 'frame' && msg.frame) {
        const fr = msg.frame;
        const now = performance.now();
        st.running = true;
        st.lastAt = now;
        st.tc = fr;
        st.df = fr.df;
        st.maxF = Math.max(fr.f, now - st.maxAt > 3000 ? 0 : st.maxF);
        st.maxAt = now;

        const nominal = st.maxF >= 29 ? 30 : st.maxF >= 24 ? 25 : st.maxF >= 23 ? 24 : null;
        const fps = nominal === 30 && st.df ? 29.97 : nominal;
        if (fps) {
          st.fps = fps;
          st.fpsLabel = formatRateLabel(fps);
        }

        if (st.prev && nominal) {
          const toFrames = (x: LtcFrame) => ((x.h * 60 + x.m) * 60 + x.s) * nominal + x.f;
          const diff = toFrames(fr) - toFrames(st.prev);
          if (!(diff === 1 || (st.df && diff === 3))) {
            st.jumps.push({
              at: Date.now(),
              text: `${formatTc(st.prev)} -> ${formatTc(fr)}`,
            });
          }
        }
        st.prev = fr;
      }
    };

    this.audioHandles = { ctx, stream, node, blobUrl };
  }

  public stopLtc(): void {
    if (this.audioHandles) {
      try {
        this.audioHandles.stream.getTracks().forEach((t) => t.stop());
        void this.audioHandles.ctx.close();
        URL.revokeObjectURL(this.audioHandles.blobUrl);
      } catch {
        // ignore cleanup error
      }
      this.audioHandles = null;
    }
    this.ltcState = null;
  }

  public getSnapshot(): TimecodeSnapshot {
    const nowPerf = performance.now();
    const nowWall = Date.now();

    const mtc: MtcSourceState[] = Array.from(this.mtcMap.values()).map((st) => {
      if (st.running && nowPerf - st.lastAt > 700) {
        st.running = false;
      }
      const recent = st.jumps.filter((j) => nowWall - j.at < 60000);
      return {
        name: st.name,
        seen: st.seen,
        running: st.running,
        tc: st.tc ? formatTc(st.tc) : null,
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
      const recent = s.jumps.filter((j) => nowWall - j.at < 60000);
      ltc = {
        enabled: s.enabled,
        deviceId: s.deviceId,
        deviceLabel: s.deviceLabel,
        channel: s.channel,
        level: s.level,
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
