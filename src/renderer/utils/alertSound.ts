let audioCtx: AudioContext | null = null;
let lastWarnChimeAt = 0;
let lastProblemChimeAt = 0;

function ensureAudioContext(): AudioContext | null {
  try {
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    if (!audioCtx || audioCtx.state === 'closed') {
      audioCtx = new Ctor();
    }
    if (audioCtx.state === 'suspended') {
      void audioCtx.resume();
    }
    return audioCtx;
  } catch {
    return null;
  }
}

export function unlockAlertAudio(): void {
  ensureAudioContext();
}

export function playAlertChime(severity: 'problem' | 'warn', force = false): void {
  const nowMs = Date.now();
  const prevAt = severity === 'problem' ? lastProblemChimeAt : lastWarnChimeAt;
  if (!force && nowMs - prevAt < 4000) return;
  if (severity === 'problem') lastProblemChimeAt = nowMs;
  else lastWarnChimeAt = nowMs;

  try {
    const ctx = ensureAudioContext();
    if (!ctx) return;

    const t0 = ctx.currentTime;
    const notes = severity === 'problem' ? [880, 622.25] : [660];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t0 + idx * 0.14);

      gain.gain.setValueAtTime(0.0001, t0 + idx * 0.14);
      gain.gain.exponentialRampToValueAtTime(0.11, t0 + idx * 0.14 + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + idx * 0.14 + 0.13);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t0 + idx * 0.14);
      osc.stop(t0 + idx * 0.14 + 0.14);
    });
  } catch {
    // ignore Web Audio failure
  }
}
