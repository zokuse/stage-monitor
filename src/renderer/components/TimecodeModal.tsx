import React, { useEffect } from 'react';
import { AlertTriangle, Clock, RefreshCw, X } from 'lucide-react';
import type { MonitorSnapshot, TimecodeSnapshot } from '../../shared/types';
import type { AudioInputOption } from '../timecode/timecodeManager';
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
  onClose: () => void;
}

function formatDbfs(rms: number): string {
  if (rms <= 0.0001) return '-inf dBFS';
  return `${(20 * Math.log10(rms)).toFixed(1)} dBFS`;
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
  onClose,
}) => {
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

  if (!open) return null;

  const liveMtc = timecode.mtc.find((m) => m.running && m.tc);
  const liveLtc = timecode.ltc?.running && timecode.ltc.tc ? timecode.ltc : null;
  const liveArtTc = snapshot.artTimecode.find((a) => a.age < 3000);

  let heroProtocol = 'Idle';
  let heroSource = 'No running timecode detected';
  let heroDigits = '--:--:--:--';
  let heroRate = '—';
  let heroLive = false;

  if (liveMtc && liveMtc.tc) {
    heroProtocol = 'MTC';
    heroSource = liveMtc.name;
    heroDigits = liveMtc.tc;
    heroRate = liveMtc.fpsLabel || 'Running';
    heroLive = true;
  } else if (liveLtc && liveLtc.tc) {
    heroProtocol = 'LTC';
    heroSource = `${liveLtc.deviceLabel} (Ch ${liveLtc.channel + 1})`;
    heroDigits = liveLtc.tc;
    heroRate = liveLtc.fpsLabel || 'Running';
    heroLive = true;
  } else if (liveArtTc) {
    const dev = snapshot.devices.find((d) => d.ip === liveArtTc.src);
    heroProtocol = 'Art-Net TC';
    heroSource = dev ? `${dev.displayName} (${liveArtTc.src})` : liveArtTc.src;
    heroDigits = liveArtTc.tc;
    heroRate = `${liveArtTc.fps} fps`;
    heroLive = true;
  }

  const activeRates = new Set<string>();
  for (const m of timecode.mtc) {
    if (m.running && m.fps) activeRates.add(String(m.fps));
  }
  if (timecode.ltc?.running && timecode.ltc.fps) {
    activeRates.add(String(timecode.ltc.fps));
  }
  for (const a of snapshot.artTimecode) {
    if (a.age < 3000) activeRates.add(a.fps.replace(' drop', ''));
  }
  const rateMismatch = activeRates.size > 1;

  const ltc = timecode.ltc;
  const ltcPct = ltc ? Math.min(100, Math.round(ltc.level * 220)) : 0;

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
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={onClose}
            aria-label="Close timecode monitor"
          >
            <X size={15} />
          </button>
        </div>

        <div className={`tc-hero ${heroLive ? 'is-live' : ''}`}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span className={`badge ${heroLive ? 'badge-ok' : 'badge-neutral'}`}>
                {heroLive ? 'LOCKED' : 'IDLE'}
              </span>
              <span className="badge badge-neutral">{heroProtocol}</span>
              <span style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>{heroSource}</span>
            </div>
            <span className="mono" style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              {heroRate}
            </span>
          </div>
          <div className="tc-hero-digits mono">
            {heroLive ? (
              <LiveTimecodeText source={{ kind: 'primary' }} fallback={heroDigits} />
            ) : (
              heroDigits
            )}
          </div>
          {rateMismatch && (
            <div className="tc-warn-bar">
              <AlertTriangle size={14} />
              <span>
                Multiple frame rates active simultaneously ({Array.from(activeRates).join(', ')} fps) — check console/media sync settings.
              </span>
            </div>
          )}
        </div>

        <div className="tc-grid">
          {/* LTC Audio Input */}
          <div className="tc-card">
            <div className="tc-card-head">
              <strong>LTC Audio Input</strong>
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
                    <span className="mono">{formatDbfs(ltc.level)}</span>
                  </div>
                  <div className="tc-meter-track">
                    <div className="tc-meter-fill" style={{ width: `${ltcPct}%` }} />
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
              <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                {timecode.midiInputs.length} port{timecode.midiInputs.length === 1 ? '' : 's'}
              </span>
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
                  .map((m) => (
                    <div key={m.name} className="tc-stream-item">
                      <div className="tc-row">
                        <strong>{m.name}</strong>
                        <span className={`badge ${m.running ? 'badge-ok' : 'badge-neutral'}`}>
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
                  ))}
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
                  return (
                    <div key={a.src} className="tc-stream-item">
                      <div className="tc-row">
                        <span>
                          <strong>{dev ? dev.displayName : a.src}</strong>{' '}
                          <span className="mono" style={{ color: 'var(--text-muted)', fontSize: 11.5 }}>
                            ({a.src})
                          </span>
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
