import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Check, Clock, Copy, Pin, RefreshCw, RotateCcw, X } from 'lucide-react';
import type { MonitorSnapshot, TimecodeSnapshot } from '../../shared/types';
import { timecodeManager, type AudioInputOption, type LiveTcSource } from '../timecode/timecodeManager';
import { LiveTimecodeText } from './LiveTimecodeText';

interface TimecodeModalProps {
  open: boolean;
  snapshot: MonitorSnapshot;
  timecode: TimecodeSnapshot;
  audioInputs: AudioInputOption[];
  selectedLtcDevice: string;
  selectedLtcChannel: number;
  onChangeLtc: (deviceId: string, channel: number) => void;
  onRefreshAudioInputs: () => void;
  onRefreshMidi?: () => void;
  onResetJumps?: () => void;
  onClose: () => void;
}

function rmsToDbfs(rms: number): number {
  if (rms <= 0.0001) return -Infinity;
  return 20 * Math.log10(rms);
}

function dbfsToPct(dbfs: number): number {
  if (!Number.isFinite(dbfs) || dbfs <= -60) return 0;
  return Math.max(0, Math.min(100, ((Math.min(0, dbfs) + 60) / 60) * 100));
}

function formatDbfs(rms: number): string {
  const db = rmsToDbfs(rms);
  if (!Number.isFinite(db)) return '-inf dBFS';
  return `${db.toFixed(1)} dBFS`;
}

function formatNormalizedRate(fps: number | null, df: boolean): string {
  if (!fps) return '';
  return `${fps} ${df ? 'DF' : 'NDF'}`;
}

export const TimecodeModal: React.FC<TimecodeModalProps> = ({
  open,
  snapshot,
  timecode,
  audioInputs,
  selectedLtcDevice,
  selectedLtcChannel,
  onChangeLtc,
  onRefreshAudioInputs,
  onRefreshMidi,
  onResetJumps,
  onClose,
}) => {
  const [pinnedKey, setPinnedKey] = useState<string | null>(null);
  const [copiedTc, setCopiedTc] = useState(false);
  const meterFillRef = useRef<HTMLDivElement | null>(null);
  const meterDbRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, onClose]);

  useEffect(() => {
    if (!copiedTc) return undefined;
    const t = window.setTimeout(() => setCopiedTc(false), 1500);
    return () => window.clearTimeout(t);
  }, [copiedTc]);

  const ltcEnabled = Boolean(timecode.ltc);

  useEffect(() => {
    if (!open || !ltcEnabled) return undefined;
    const syncMeter = () => {
      const rms = timecodeManager.getLtcLevel();
      const pct = dbfsToPct(rmsToDbfs(rms));
      if (meterFillRef.current) {
        meterFillRef.current.style.clipPath = `inset(0 ${Math.max(0, 100 - pct).toFixed(1)}% 0 0 round 999px)`;
      }
      if (meterDbRef.current) {
        meterDbRef.current.textContent = formatDbfs(rms);
      }
    };
    syncMeter();
    return timecodeManager.subscribeLive(syncMeter);
  }, [ltcEnabled, open]);

  if (!open) return null;

  const liveMtc = timecode.mtc.find((m) => m.running && m.tc);
  const liveLtc = timecode.ltc?.running && timecode.ltc.tc ? timecode.ltc : null;
  const liveArtTc = snapshot.artTimecode.find((a) => a.age < 3000);

  let heroProtocol = 'Idle';
  let heroSource = 'No running timecode detected';
  let heroDigits = '--:--:--:--';
  let heroRate = '—';
  let heroLive = false;
  let heroLiveSource: LiveTcSource = { kind: 'primary' };
  let isPinned = false;

  const pinnedMtc = pinnedKey?.startsWith('mtc:')
    ? timecode.mtc.find((m) => `mtc:${m.name}` === pinnedKey)
    : undefined;
  const pinnedArt = pinnedKey?.startsWith('arttc:')
    ? snapshot.artTimecode.find((a) => `arttc:${a.src}` === pinnedKey)
    : undefined;

  if (pinnedKey === 'ltc' && timecode.ltc) {
    isPinned = true;
    heroProtocol = 'LTC';
    heroSource = `${timecode.ltc.deviceLabel} (Ch ${timecode.ltc.channel + 1})`;
    heroDigits = timecode.ltc.tc || '--:--:--:--';
    heroRate = timecode.ltc.fpsLabel
      ? `${timecode.ltc.fpsLabel}${timecode.ltc.df && !timecode.ltc.fpsLabel.includes('drop') ? ' · DF' : ''}`
      : timecode.ltc.running
        ? 'Running'
        : 'Stopped';
    heroLive = Boolean(timecode.ltc.running && timecode.ltc.tc);
    heroLiveSource = { kind: 'ltc' };
  } else if (pinnedMtc) {
    isPinned = true;
    heroProtocol = 'MTC';
    heroSource = pinnedMtc.name;
    heroDigits = pinnedMtc.tc || '--:--:--:--';
    heroRate = pinnedMtc.fpsLabel || (pinnedMtc.running ? 'Running' : 'Stopped');
    heroLive = Boolean(pinnedMtc.running && pinnedMtc.tc);
    heroLiveSource = { kind: 'mtc', name: pinnedMtc.name };
  } else if (pinnedArt) {
    isPinned = true;
    const dev = snapshot.devices.find((d) => d.ip === pinnedArt.src);
    const live = pinnedArt.age < 3000;
    heroProtocol = 'Art-Net TC';
    heroSource = dev ? `${dev.displayName} (${pinnedArt.src})` : pinnedArt.src;
    heroDigits = pinnedArt.tc || '--:--:--:--';
    heroRate = live ? `${pinnedArt.fps} fps` : 'Stopped';
    heroLive = live;
    heroLiveSource = { kind: 'arttc', src: pinnedArt.src };
  } else if (liveMtc && liveMtc.tc) {
    heroProtocol = 'MTC';
    heroSource = liveMtc.name;
    heroDigits = liveMtc.tc;
    heroRate = liveMtc.fpsLabel || 'Running';
    heroLive = true;
    heroLiveSource = { kind: 'primary' };
  } else if (liveLtc && liveLtc.tc) {
    heroProtocol = 'LTC';
    heroSource = `${liveLtc.deviceLabel} (Ch ${liveLtc.channel + 1})`;
    heroDigits = liveLtc.tc;
    heroRate = liveLtc.fpsLabel || 'Running';
    heroLive = true;
    heroLiveSource = { kind: 'primary' };
  } else if (liveArtTc) {
    const dev = snapshot.devices.find((d) => d.ip === liveArtTc.src);
    heroProtocol = 'Art-Net TC';
    heroSource = dev ? `${dev.displayName} (${liveArtTc.src})` : liveArtTc.src;
    heroDigits = liveArtTc.tc;
    heroRate = `${liveArtTc.fps} fps`;
    heroLive = true;
    heroLiveSource = { kind: 'primary' };
  }

  const activeRateEntries: Array<{ label: string; rateKey: string }> = [];
  for (const m of timecode.mtc) {
    if (m.running && m.fps) {
      activeRateEntries.push({
        label: `MTC ${m.name}`,
        rateKey: formatNormalizedRate(m.fps, m.fps === 29.97),
      });
    }
  }
  if (timecode.ltc?.running && timecode.ltc.fps) {
    activeRateEntries.push({
      label: 'LTC',
      rateKey: formatNormalizedRate(timecode.ltc.fps, Boolean(timecode.ltc.df)),
    });
  }
  for (const a of snapshot.artTimecode) {
    if (a.age < 3000) {
      const isDrop = /drop/i.test(a.fps);
      const numeric = a.fps.replace(/\s*drop/i, '').trim();
      activeRateEntries.push({
        label: `Art-Net TC ${a.src}`,
        rateKey: `${numeric} ${isDrop ? 'DF' : 'NDF'}`,
      });
    }
  }
  const uniqueRateKeys = new Set(activeRateEntries.map((e) => e.rateKey));
  const rateMismatch = uniqueRateKeys.size > 1;
  const mismatchSummary = rateMismatch
    ? activeRateEntries.map((e) => `${e.label} (${e.rateKey})`).join(' ≠ ')
    : '';

  const ltc = timecode.ltc;
  const ltcPct = ltc ? dbfsToPct(rmsToDbfs(ltc.level)) : 0;
  const totalJumps =
    (ltc?.jumpsRecent ?? 0) + timecode.mtc.reduce((sum, m) => sum + m.jumpsRecent, 0);

  const handleCopyTc = () => {
    const liveStr = (heroLive ? timecodeManager.getLiveText(heroLiveSource) : null) ?? heroDigits;
    if (!liveStr || liveStr === '--:--:--:--') return;
    void navigator.clipboard?.writeText(liveStr).then(() => setCopiedTc(true)).catch(() => {});
  };

  return (
    <div
      className="tc-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Timecode Monitor and Inputs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="tc-modal-box">
        <div className="dmx-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Clock size={18} color="var(--accent)" />
            <h2 style={{ margin: 0, fontSize: 16 }}>Timecode Monitor &amp; Inputs</h2>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={handleCopyTc}
              disabled={!heroDigits || heroDigits === '--:--:--:--'}
              title="Copy active timecode frame to clipboard"
            >
              {copiedTc ? <Check size={12} color="var(--ok)" /> : <Copy size={12} />}
              {copiedTc ? 'Copied!' : 'Copy TC'}
            </button>
            {onResetJumps && (
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={onResetJumps}
                disabled={totalJumps === 0}
                title="Clear recent frame jump counters after rehearsal cue seeks"
              >
                <RotateCcw size={12} />
                Reset jumps{totalJumps > 0 ? ` (${totalJumps})` : ''}
              </button>
            )}
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={onClose}
              aria-label="Close timecode monitor"
            >
              <X size={15} />
            </button>
          </div>
        </div>

        <div className={`tc-hero ${heroLive ? 'is-live' : ''}`}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span className={`badge ${heroLive ? 'badge-ok' : 'badge-neutral'}`}>
                {heroLive ? 'LOCKED' : 'IDLE'}
              </span>
              <span className="badge badge-neutral">{heroProtocol}</span>
              {isPinned && (
                <button
                  type="button"
                  className="tc-pin-chip is-active"
                  onClick={() => setPinnedKey(null)}
                  title="Hero clock pinned — click to return to Auto priority (MTC → LTC → Art-Net TC)"
                >
                  <Pin size={10} /> Pinned · Auto ×
                </button>
              )}
              <span style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>{heroSource}</span>
            </div>
            <span className="mono" style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              {heroRate}
            </span>
          </div>
          <div className="tc-hero-digits mono">
            {heroLive ? (
              <LiveTimecodeText source={heroLiveSource} fallback={heroDigits} />
            ) : (
              heroDigits
            )}
          </div>
          {rateMismatch && (
            <div className="tc-warn-bar">
              <AlertTriangle size={14} style={{ flexShrink: 0 }} />
              <span>
                Frame rate / DF mismatch: <strong>{mismatchSummary}</strong> — verify console &amp; playback sync settings.
              </span>
            </div>
          )}
        </div>

        <div className="tc-grid">
          {/* LTC Audio Input */}
          <div className={`tc-card ${pinnedKey === 'ltc' ? 'is-pinned' : ''}`}>
            <div className="tc-card-head">
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <strong>LTC Audio Input</strong>
                {ltc && (
                  <button
                    type="button"
                    className={`tc-pin-chip ${pinnedKey === 'ltc' ? 'is-active' : ''}`}
                    onClick={() => setPinnedKey((k) => (k === 'ltc' ? null : 'ltc'))}
                    title={pinnedKey === 'ltc' ? 'Unpin LTC from Hero clock' : 'Pin LTC to Hero clock'}
                  >
                    <Pin size={10} /> {pinnedKey === 'ltc' ? 'Pinned' : 'Pin'}
                  </button>
                )}
              </div>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={onRefreshAudioInputs}
                title="Refresh audio devices and request labels"
              >
                <RefreshCw size={12} />
                Refresh
              </button>
            </div>

            <div style={{ display: 'flex', gap: 8 }}>
              <select
                className="select"
                style={{ flex: 1, minWidth: 0 }}
                value={selectedLtcDevice}
                onChange={(e) => onChangeLtc(e.target.value, selectedLtcChannel)}
                aria-label="LTC audio input device"
              >
                <option value="">Off</option>
                {audioInputs.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.label}
                  </option>
                ))}
              </select>
              <select
                className="select"
                value={selectedLtcChannel}
                onChange={(e) => onChangeLtc(selectedLtcDevice, Number(e.target.value))}
                disabled={!selectedLtcDevice}
                aria-label="LTC audio channel"
              >
                <option value={0}>Ch 1</option>
                <option value={1}>Ch 2</option>
              </select>
            </div>

            {ltc ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 4 }}>
                <div className="tc-row">
                  <span style={{ color: 'var(--text-muted)' }}>Status</span>
                  <span
                    className={`badge ${
                      ltc.running
                        ? ltc.jumpsRecent > 0
                          ? 'badge-warn'
                          : 'badge-ok'
                        : ltc.level > 0.01 && ltc.listenSecs > 3
                          ? 'badge-warn'
                          : 'badge-neutral'
                    }`}
                  >
                    {ltc.running
                      ? 'Running'
                      : ltc.level > 0.01
                        ? 'Signal unreadable'
                        : 'No audio signal'}
                  </span>
                </div>
                <div className="tc-row">
                  <span style={{ color: 'var(--text-muted)' }}>Timecode</span>
                  <LiveTimecodeText
                    source={{ kind: 'ltc' }}
                    fallback={ltc.tc || '—'}
                    className="mono"
                  />
                </div>
                <div className="tc-row">
                  <span style={{ color: 'var(--text-muted)' }}>Frame Rate</span>
                  <span>
                    {ltc.fpsLabel || '—'}
                    {ltc.df && !ltc.fpsLabel?.includes('drop') ? ' · DF' : ''}
                  </span>
                </div>
                <div>
                  <div className="tc-row" style={{ marginBottom: 4 }}>
                    <span style={{ color: 'var(--text-muted)' }}>Audio Level</span>
                    <span ref={meterDbRef} className="mono">{formatDbfs(ltc.level)}</span>
                  </div>
                  <div className="tc-meter-track">
                    <div
                      ref={meterFillRef}
                      className="tc-meter-fill"
                      style={{ clipPath: `inset(0 ${Math.max(0, 100 - ltcPct).toFixed(1)}% 0 0 round 999px)` }}
                    />
                  </div>
                  <div className="tc-meter-scale mono" aria-hidden="true">
                    <span>-60</span>
                    <span>-40</span>
                    <span>-20</span>
                    <span>-10</span>
                    <span>0 dB</span>
                  </div>
                </div>
                {ltc.jumpsRecent > 0 && (
                  <div style={{ fontSize: 11.5, color: 'var(--warn)' }}>
                    {ltc.jumpsRecent} frame jump(s) in last 60s ({ltc.lastJump || 'jump'})
                  </div>
                )}
              </div>
            ) : (
              <div style={{ fontSize: 12, color: 'var(--text-dim)', marginTop: 2 }}>
                Select an audio interface input feeding SMPTE LTC audio (Channel 1 or 2).
              </div>
            )}
          </div>

          {/* MTC MIDI Timecode */}
          <div className="tc-card">
            <div className="tc-card-head">
              <strong>MTC (MIDI Timecode)</strong>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                  {timecode.midiInputs.length} port{timecode.midiInputs.length === 1 ? '' : 's'}
                </span>
                {onRefreshMidi && (
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={onRefreshMidi}
                    title="Rescan USB / virtual MIDI input interfaces"
                  >
                    <RefreshCw size={12} />
                    Refresh MIDI
                  </button>
                )}
              </div>
            </div>

            {timecode.midiError ? (
              <div style={{ fontSize: 12, color: 'var(--warn)' }}>
                MIDI unavailable: {timecode.midiError}
              </div>
            ) : (
              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                {timecode.midiInputs.length > 0
                  ? `Listening on: ${timecode.midiInputs.join(', ')}`
                  : 'No MIDI input devices detected yet. Connect a MIDI interface to listen automatically.'}
              </div>
            )}

            {timecode.mtc.filter((m) => m.seen).length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 4 }}>
                {timecode.mtc
                  .filter((m) => m.seen)
                  .map((m) => {
                    const key = `mtc:${m.name}`;
                    const pinned = pinnedKey === key;
                    return (
                      <div
                        key={m.name}
                        role="button"
                        tabIndex={0}
                        className={`tc-stream-item is-clickable ${pinned ? 'is-pinned' : ''}`}
                        onClick={() => setPinnedKey((k) => (k === key ? null : key))}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setPinnedKey((k) => (k === key ? null : key));
                          }
                        }}
                        title={pinned ? 'Click to unpin from Hero clock' : 'Click to pin to Hero clock'}
                      >
                        <div className="tc-row">
                          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <strong>{m.name}</strong>
                            {pinned && (
                              <span className="tc-pin-chip is-active">
                                <Pin size={9} /> Pinned
                              </span>
                            )}
                          </span>
                          <span
                            className={`badge ${
                              !m.running ? 'badge-neutral' : m.jumpsRecent > 0 ? 'badge-warn' : 'badge-ok'
                            }`}
                          >
                            {m.running ? m.fpsLabel || 'Running' : 'Stopped'}
                          </span>
                        </div>
                        <div className="tc-row" style={{ marginTop: 3 }}>
                          <span className="mono" style={{ fontSize: 13 }}>
                            <LiveTimecodeText
                              source={{ kind: 'mtc', name: m.name }}
                              fallback={m.tc || '—'}
                            />
                          </span>
                          {m.jumpsRecent > 0 && (
                            <span style={{ fontSize: 11, color: 'var(--warn)' }}>
                              {m.jumpsRecent} jump(s)
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
              </div>
            )}
          </div>

          {/* Art-Net Timecode */}
          <div className="tc-card tc-card-wide">
            <div className="tc-card-head">
              <strong>Art-Net Timecode (UDP 6454)</strong>
              <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                {snapshot.artTimecode.length} source{snapshot.artTimecode.length === 1 ? '' : 's'}
              </span>
            </div>

            {snapshot.artTimecode.length === 0 ? (
              <div style={{ fontSize: 12, color: 'var(--text-dim)' }}>
                Listening passively on UDP 6454 for ArtTimeCode (OpCode 0x9700) frames.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {snapshot.artTimecode.map((a) => {
                  const dev = snapshot.devices.find((d) => d.ip === a.src);
                  const live = a.age < 3000;
                  const key = `arttc:${a.src}`;
                  const pinned = pinnedKey === key;
                  return (
                    <div
                      key={a.src}
                      role="button"
                      tabIndex={0}
                      className={`tc-stream-item is-clickable ${pinned ? 'is-pinned' : ''}`}
                      onClick={() => setPinnedKey((k) => (k === key ? null : key))}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setPinnedKey((k) => (k === key ? null : key));
                        }
                      }}
                      title={pinned ? 'Click to unpin from Hero clock' : 'Click to pin to Hero clock'}
                    >
                      <div className="tc-row">
                        <span style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <strong>{dev ? dev.displayName : a.src}</strong>
                          <span className="mono" style={{ color: 'var(--text-muted)', fontSize: 11.5 }}>
                            ({a.src})
                          </span>
                          {pinned && (
                            <span className="tc-pin-chip is-active">
                              <Pin size={9} /> Pinned
                            </span>
                          )}
                        </span>
                        <span className={`badge ${live ? 'badge-ok' : 'badge-neutral'}`}>
                          {live ? `${a.fps} fps` : 'Stopped'}
                        </span>
                      </div>
                      <div className="mono" style={{ fontSize: 13, marginTop: 3 }}>
                        <LiveTimecodeText
                          source={{ kind: 'arttc', src: a.src }}
                          fallback={a.tc}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
