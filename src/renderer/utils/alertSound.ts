let audioCtx: AudioContext | null = null;
let lastChimeAt = 0;

export function playAlertChime(severity: 'problem' | 'warn'): void {
  const nowMs = Date.now();
  if (nowMs - lastChimeAt < 4000) return;
  lastChimeAt = nowMs;

  try {
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    if (!audioCtx || audioCtx.state === 'closed') {
      audioCtx = new Ctor();
    }
    if (audioCtx.state === 'suspended') {
      void audioCtx.resume();
    }

    const t0 = audioCtx.currentTime;
    const notes = severity === 'problem' ? [880, 622.25] : [660];
    notes.forEach((freq, idx) => {
      if (!audioCtx) return;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t0 + idx * 0.14);

      gain.gain.setValueAtTime(0.0001, t0 + idx * 0.14);
      gain.gain.exponentialRampToValueAtTime(0.11, t0 + idx * 0.14 + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + idx * 0.14 + 0.13);

      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(t0 + idx * 0.14);
      osc.stop(t0 + idx * 0.14 + 0.14);
    });
  } catch {
    // ignore Web Audio failure
  }
}
