import React, { useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Cable,
  Clock,
  Cpu,
  Network,
  Play,
  RefreshCw,
  ShieldAlert,
  Wifi,
} from 'lucide-react';
import type { CheckOptions, NetworkInterfaceInfo, TimecodeSnapshot } from '../../shared/types';
import type { AudioInputOption } from '../timecode/timecodeManager';

interface SetupViewProps {
  interfaces: NetworkInterfaceInfo[];
  selectedName: string;
  onSelectName: (name: string) => void;
  onRefresh: () => void;
  refreshing: boolean;
  onStartCheck: (options: CheckOptions) => void;
  errorMessage: string | null;
  timecode: TimecodeSnapshot;
  audioInputs: AudioInputOption[];
  selectedLtcDevice: string;
  selectedLtcChannel: number;
  onChangeLtc: (deviceId: string, channel: number) => void;
}

export const SetupView: React.FC<SetupViewProps> = ({
  interfaces,
  selectedName,
  onSelectName,
  onRefresh,
  refreshing,
  onStartCheck,
  errorMessage,
  timecode,
  audioInputs,
  selectedLtcDevice,
  selectedLtcChannel,
  onChangeLtc,
}) => {
  const [extraOscInput, setExtraOscInput] = useState('');
  const [sacnUniverses, setSacnUniverses] = useState(256);
  const [pingTimeoutMs, setPingTimeoutMs] = useState(600);

  const handleStart = () => {
    const oscPorts = extraOscInput
      .split(/[,\s]+/)
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isInteger(n) && n > 0 && n < 65536);

    onStartCheck({
      oscPorts,
      sacnUniverses,
      pingTimeoutMs,
    });
  };

  const activeNic =
    interfaces.find((i) => i.name === selectedName && !i.isLinkLocal) ||
    interfaces.find((i) => i.name === selectedName) ||
    null;

  return (
    <div className="main-content">
      <div className="eyebrow">Pre-Show Network Check</div>
      <h1>Verify your show network before doors open</h1>
      <p className="lead">
        Plug into the show switch and run a check. StageMonitor inspects your adapter, listens
        passively to Art-Net, sACN, KiNET, PSN, CITP, OSC, PTP, SAP, and mDNS, sweeps the subnet,
        and monitors switches and timecode without modifying any show gear.
      </p>

      {errorMessage && <div className="error-banner">{errorMessage}</div>}

      <div className="setup-bento">
        <div>
          <div className="section-head">
            <h2 style={{ margin: 0 }}>1. Select Show Network Adapter</h2>
            <button type="button" className="btn btn-sm" onClick={onRefresh} disabled={refreshing}>
              <RefreshCw size={13} className={refreshing ? 'spin' : ''} />
              Refresh Adapters
            </button>
          </div>

          {interfaces.length === 0 ? (
            <div className="panel-card">
              <p style={{ margin: 0, color: 'var(--text-muted)' }}>
                No active IPv4 adapters detected. Connect an Ethernet cable or join a network, then
                click Refresh Adapters.
              </p>
            </div>
          ) : (
            <div className="nic-grid" role="radiogroup" aria-label="Network adapters">
              {interfaces.map((nic) => {
                const selected = activeNic === nic;

                return (
                  <button
                    key={`${nic.name}-${nic.address}`}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    className={`nic-card ${selected ? 'selected' : ''}`}
                    onClick={() => onSelectName(nic.name)}
                  >
                    <div className="nic-card-top">
                      <div className="nic-title">
                        <span className="nic-radio" aria-hidden="true" />
                        {nic.isWifi ? (
                          <Wifi size={16} color="var(--warn)" />
                        ) : nic.isVirtual ? (
                          <Cpu size={16} color="var(--text-muted)" />
                        ) : (
                          <Cable size={16} color="var(--accent)" />
                        )}
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {nic.label}
                        </span>
                      </div>

                      <div style={{ display: 'flex', gap: 5, flexShrink: 0 }}>
                        {nic.isLinkLocal && (
                          <span className="badge badge-problem">Link-Local</span>
                        )}
                        {nic.isWifi && <span className="badge badge-warn">Wi-Fi</span>}
                        {nic.isVirtual && <span className="badge badge-neutral">Virtual</span>}
                        {!nic.isWifi && !nic.isVirtual && !nic.isLinkLocal && (
                          <span className="badge badge-ok">Wired</span>
                        )}
                      </div>
                    </div>

                    <div className="nic-ip">
                      {nic.address} / {nic.prefix}
                    </div>

                    <div className="nic-meta">
                      <span className="mono">{nic.mac}</span>
                      <span>Net {nic.network}</span>
                      {nic.extraSubnets.length > 0 && (
                        <span>+{nic.extraSubnets.length} extra IP</span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          <details className="options-panel">
            <summary>Listening Options (OSC ports, sACN universes &amp; ping timeout)</summary>
            <div className="options-grid">
              <label className="field">
                <span>Extra OSC UDP ports (comma-separated)</span>
                <input
                  type="text"
                  className="input mono"
                  placeholder="e.g. 3032, 10023"
                  value={extraOscInput}
                  onChange={(e) => setExtraOscInput(e.target.value)}
                />
              </label>
              <label className="field">
                <span>sACN universes to join (multicast)</span>
                <select
                  className="select"
                  value={sacnUniverses}
                  onChange={(e) => setSacnUniverses(Number(e.target.value))}
                >
                  <option value={64}>1 – 64</option>
                  <option value={256}>1 – 256 (recommended)</option>
                  <option value={512}>1 – 512</option>
                  <option value={1000}>1 – 1000</option>
                </select>
              </label>
              <label className="field">
                <span>ICMP Ping timeout per host</span>
                <select
                  className="select"
                  value={pingTimeoutMs}
                  onChange={(e) => setPingTimeoutMs(Number(e.target.value))}
                >
                  <option value={350}>Fast (350 ms)</option>
                  <option value={600}>Balanced (600 ms)</option>
                  <option value={1000}>Thorough (1000 ms)</option>
                </select>
              </label>
            </div>
            <p style={{ margin: '10px 0 0', fontSize: 12, color: 'var(--text-dim)' }}>
              Always listens to Art-Net (6454), sACN (5568), KiNET (6038), PSN (56565), CITP (4809),
              OSC (7000, 7001, 8000, 8001, 9000, 9001, 53000, 53001), PTPv1/v2 (319/320), SAP (9875),
              and mDNS (5353).
            </p>
          </details>
        </div>

        <div className="setup-side-col">
          <div className="launch-card">
            <div className="eyebrow" style={{ marginBottom: 0 }}>Ready to Scan</div>
            <div style={{ fontSize: 15, fontWeight: 600 }}>
              {activeNic ? `${activeNic.label} (${activeNic.address}/${activeNic.prefix})` : 'No adapter selected'}
            </div>
            <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
              Read-only discovery: sends ArtPoll, mDNS PTR, and ICMP ping sweep without changing any
              device settings.
            </div>
            <button
              type="button"
              className="btn btn-primary btn-lg"
              style={{ width: '100%' }}
              disabled={interfaces.length === 0}
              onClick={handleStart}
            >
              <Play size={17} fill="currentColor" />
              Start Pre-Show Check
            </button>
          </div>

          <div className="options-panel" style={{ marginTop: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10, fontWeight: 600 }}>
              <Clock size={15} color="var(--accent)" />
              <span>Timecode Inputs (optional)</span>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="field">
                <span>MTC (MIDI Timecode)</span>
                <div style={{ color: 'var(--text)', fontSize: 12.5 }}>
                  {timecode.midiError
                    ? `MIDI unavailable: ${timecode.midiError}`
                    : timecode.midiInputs.length > 0
                      ? `Listening on: ${timecode.midiInputs.join(', ')}`
                      : 'Listening on all MIDI inputs (none connected yet)'}
                </div>
              </div>

              <div className="field">
                <span>LTC Audio Input</span>
                <div style={{ display: 'flex', gap: 8 }}>
                  <select
                    className="select"
                    style={{ flex: 1 }}
                    value={selectedLtcDevice}
                    onChange={(e) => onChangeLtc(e.target.value, selectedLtcChannel)}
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
                  >
                    <option value={0}>Ch 1</option>
                    <option value={1}>Ch 2</option>
                  </select>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <h2>What StageMonitor checks</h2>
      <div className="capabilities-grid">
        <div className="cap-card">
          <h3>
            <Network size={15} color="var(--accent)" /> Adapter &amp; Conflicts
          </h3>
          <p>
            Flags 169.254.x.x link-local IPs, Wi-Fi, dual-homed adapters, off-subnet gear, and
            duplicate IP/MAC collisions.
          </p>
        </div>
        <div className="cap-card">
          <h3>
            <AlertTriangle size={15} color="var(--warn)" /> Lighting &amp; Video
          </h3>
          <p>
            Tracks Art-Net, sACN, KiNET, PSN, CITP, and OSC; detects dual senders, sACN priority
            clashes, and dropped universes.
          </p>
        </div>
        <div className="cap-card">
          <h3>
            <Activity size={15} color="var(--ok)" /> Sound &amp; Timecode
          </h3>
          <p>
            Discovers Dante, NDI, QLab, and Ravenna via mDNS/SAP; monitors PTPv1/v2 clocks, MTC,
            and SMPTE LTC audio.
          </p>
        </div>
        <div className="cap-card">
          <h3>
            <ShieldAlert size={15} color="var(--info)" /> Signal Map &amp; SNMP
          </h3>
          <p>
            Build interactive FOH/Stage signal maps with 19&quot; racks, cable routing, and live
            SNMP v2c switch port &amp; PoE telemetry.
          </p>
        </div>
      </div>
    </div>
  );
};
