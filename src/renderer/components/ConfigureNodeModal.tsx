import React, { useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw, Sliders, X } from 'lucide-react';
import type {
  ArtNetDmxTestConfig,
  ArtNetNodeConfigPatch,
  ArtNetPortPatch,
  DiscoveredDevice,
  MonitorSnapshot,
  RdmFixture,
} from '../../shared/types';
import { isDeviceLinkAlive } from '../map/signalMapHelpers';

interface ConfigureNodeModalProps {
  nodeIp: string | null;
  snapshot: MonitorSnapshot;
  onChangeNodeIp?: (ip: string) => void;
  onClose: () => void;
}

type ModalTab = 'ports' | 'rdm' | 'test' | 'net';

interface PortDraft {
  portNum: number; // 1-based display port index
  bindIndex: number;
  portInBind: number; // 0..3 within bindIndex
  dir: 'out' | 'in';
  uniLow: number; // 0..15
  proto: 'artnet' | 'sacn';
  merge: 'htp' | 'ltp';
  rdmOn: boolean;
  liveText: string;
  liveTone: 'ok' | 'in' | 'warn' | 'idle';
}

interface NodeDraft {
  shortName: string;
  longName: string;
  netSwitch: number;
  subSwitch: number;
  ip: string;
  mask: string;
  gateway: string;
  dhcp: boolean;
  ports: PortDraft[];
}

interface FeedbackBanner {
  tone: 'ok' | 'warn' | 'info';
  text: string;
}

function buildDraftFromDevice(dev: DiscoveredDevice, snapshot: MonitorSnapshot): NodeDraft {
  const art = dev.artnet!;
  const netSwitch = art.netSwitch ?? (art.ports[0] ? (art.ports[0].outUniverse >> 8) & 0x7f : 0);
  const subSwitch = art.subSwitch ?? (art.ports[0] ? (art.ports[0].outUniverse >> 4) & 0x0f : 0);
  const linkAlive = !snapshot.adapterOffline && isDeviceLinkAlive(dev.ip, snapshot);
  const ports: PortDraft[] = art.ports.map((p, idx) => {
    const isInputOnly = !p.canOutput && p.canInput;
    const isBidirInput = p.canOutput && p.canInput && p.inputActive && !p.outputActive;
    const dir: 'out' | 'in' = isInputOnly || isBidirInput ? 'in' : 'out';
    const rawUni = dir === 'in' ? p.inUniverse : p.outUniverse;
    let liveText = 'Idle';
    let liveTone: PortDraft['liveTone'] = 'idle';
    if (!linkAlive) {
      liveText = 'Link down';
    } else if (dir === 'in') {
      liveText = p.inputDisabled ? 'Input Disabled' : p.inputActive ? 'DMX Input' : 'Input Idle';
      liveTone = p.inputActive && !p.inputDisabled ? 'in' : 'idle';
    } else if (p.outputDropped) {
      liveText = 'DMX Dropped!';
      liveTone = 'warn';
    } else if (p.merging) {
      liveText = 'Merging';
      liveTone = 'warn';
    } else if (p.outputActive) {
      liveText = p.outputSacn ? 'sACN Active' : 'Active';
      liveTone = 'ok';
    }
    return {
      portNum: idx + 1,
      bindIndex: p.bindIndex || 1,
      portInBind: p.port & 0x03,
      dir,
      uniLow: rawUni & 0x0f,
      proto: p.outputSacn ? 'sacn' : 'artnet',
      merge: p.mergeLtp ? 'ltp' : 'htp',
      rdmOn: !p.rdmDisabled,
      liveText,
      liveTone,
    };
  });

  return {
    shortName: art.shortName || '',
    longName: art.longName || '',
    netSwitch,
    subSwitch,
    ip: dev.ip,
    mask: dev.mask || snapshot.iface?.netmask || '255.0.0.0',
    gateway: dev.gateway || '',
    dhcp: Boolean(dev.dhcp),
    ports,
  };
}

function ipOnIfaceSubnet(ip: string, snapshot: MonitorSnapshot): boolean {
  const iface = snapshot.iface;
  if (!iface) return true;
  const toInt = (s: string): number | null => {
    const parts = s.split('.');
    if (parts.length !== 4) return null;
    let n = 0;
    for (const part of parts) {
      if (!/^\d+$/.test(part)) return null;
      const v = Number(part);
      if (v < 0 || v > 255) return null;
      n = ((n << 8) | v) >>> 0;
    }
    return n;
  };
  const ipN = toInt(ip);
  const ifN = toInt(iface.address);
  const mkN = toInt(iface.netmask);
  if (ipN === null || ifN === null || mkN === null) return true;
  return (ipN & mkN) === (ifN & mkN);
}

export const ConfigureNodeModal: React.FC<ConfigureNodeModalProps> = ({
  nodeIp,
  snapshot,
  onChangeNodeIp,
  onClose,
}) => {
  const dev = useMemo(
    () => (nodeIp ? snapshot.devices.find((d) => d.ip === nodeIp && Boolean(d.artnet)) || null : null),
    [nodeIp, snapshot.devices],
  );

  const baseline = useMemo(
    () => (dev?.artnet ? buildDraftFromDevice(dev, snapshot) : null),
    [dev, snapshot],
  );

  const [draft, setDraft] = useState<NodeDraft | null>(null);
  const [activeTab, setActiveTab] = useState<ModalTab>('ports');
  const [rdmPortFilter, setRdmPortFilter] = useState<string>('all');
  const [ledMode, setLedMode] = useState<'normal' | 'locate' | 'mute'>('normal');
  const [polling, setPolling] = useState(false);
  const [lastRtt, setLastRtt] = useState<number | null>(null);
  const [applying, setApplying] = useState(false);
  const [feedback, setFeedback] = useState<FeedbackBanner | null>(null);

  // DMX Test Generator state
  const [testRunning, setTestRunning] = useState(false);
  const [testUniverse, setTestUniverse] = useState(0);
  const [testMode, setTestMode] = useState<ArtNetDmxTestConfig['mode']>('manual');
  const [testStartCh, setTestStartCh] = useState(1);
  const [testSpan, setTestSpan] = useState(16);
  const [testLevel, setTestLevel] = useState(128);
  const [testSpeed, setTestSpeed] = useState(2);

  const prevIpRef = useRef<string | null>(null);

  const dirtyItems = useMemo(() => {
    if (!draft || !baseline) return [];
    const diffs: string[] = [];
    if (draft.netSwitch !== baseline.netSwitch) diffs.push(`Net ${draft.netSwitch}`);
    if (draft.subSwitch !== baseline.subSwitch) diffs.push(`Sub ${draft.subSwitch}`);
    if (draft.shortName !== baseline.shortName) diffs.push('ShortName');
    if (draft.longName !== baseline.longName) diffs.push('LongName');
    if (
      draft.ip !== baseline.ip ||
      draft.mask !== baseline.mask ||
      draft.gateway !== baseline.gateway ||
      draft.dhcp !== baseline.dhcp
    ) {
      diffs.push('IP Config');
    }
    draft.ports.forEach((p, idx) => {
      const b = baseline.ports[idx];
      if (!b) return;
      if (p.dir !== b.dir) diffs.push(`P${p.portNum} ${p.dir.toUpperCase()}`);
      if (p.uniLow !== b.uniLow) diffs.push(`P${p.portNum} U${(draft.netSwitch << 8) | (draft.subSwitch << 4) | p.uniLow}`);
      if (p.proto !== b.proto) diffs.push(`P${p.portNum} ${p.proto.toUpperCase()}`);
      if (p.merge !== b.merge) diffs.push(`P${p.portNum} ${p.merge.toUpperCase()}`);
      if (p.rdmOn !== b.rdmOn) diffs.push(`P${p.portNum} RDM ${p.rdmOn ? 'On' : 'Off'}`);
    });
    return diffs;
  }, [baseline, draft]);

  // Initialize draft when opening a node; sync telemetry updates smoothly when not dirty
  useEffect(() => {
    if (!nodeIp || !baseline) {
      if (!nodeIp) {
        prevIpRef.current = null;
        setDraft(null);
        setFeedback(null);
        setActiveTab('ports');
        setRdmPortFilter('all');
        setLastRtt(null);
        setTestRunning(false);
      }
      return;
    }
    if (prevIpRef.current !== nodeIp) {
      prevIpRef.current = nodeIp;
      setDraft(baseline);
      setFeedback(null);
      setActiveTab('ports');
      setRdmPortFilter('all');
      const firstOut = baseline.ports.find((p) => p.dir === 'out');
      setTestUniverse(
        firstOut
          ? ((baseline.netSwitch & 0x7f) << 8) | ((baseline.subSwitch & 0x0f) << 4) | (firstOut.uniLow & 0x0f)
          : 0,
      );
      setTestRunning(false);
      setLedMode(
        dev?.artnet?.indicatorState && dev.artnet.indicatorState !== 'unknown'
          ? dev.artnet.indicatorState
          : 'normal',
      );
      setLastRtt(dev?.latencyMs ?? null);
      // Fresh poll + ArtIpProg check on open
      void window.stageMonitor.artnetPollNode(nodeIp).then((res) => {
        if (res.ok && res.rttMs !== undefined) setLastRtt(res.rttMs);
      });
    } else if (dirtyItems.length === 0) {
      setDraft(baseline);
    }
  }, [baseline, dev?.artnet?.indicatorState, dev?.latencyMs, dirtyItems.length, nodeIp]);

  // Safety guard: always stop & blackout DMX test transmitter when modal closes or target changes
  useEffect(() => {
    if (!nodeIp) return;
    return () => {
      void window.stageMonitor.artnetStopDmxTest?.(true);
    };
  }, [nodeIp]);

  useEffect(() => {
    if (!nodeIp) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [nodeIp, onClose]);

  if (!nodeIp) return null;

  if (!dev || !dev.artnet || !draft || !baseline) {
    return (
      <div
        className={`dmx-backdrop ${snapshot.showMode ? 'is-fullscreen' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label="Configure Art-Net Node"
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        <div className="cfg-modal-box">
          <div className="cfg-head">
            <div className="cfg-head-id">
              <div className="cfg-node-icon">
                <Sliders size={16} />
              </div>
              <div>
                <h2 className="cfg-node-title">Configure Art-Net Node</h2>
                <div className="cfg-meta-line mono">{nodeIp} · Unavailable in current snapshot</div>
              </div>
            </div>
            <button type="button" className="btn btn-sm btn-ghost" onClick={onClose} aria-label="Close">
              <X size={15} />
            </button>
          </div>
          <div className="cfg-body">
            <div className="cfg-info-empty">
              Node <span className="mono">{nodeIp}</span> is no longer reporting `ArtPollReply`. Re-connect the unit or wait for the next discovery poll.
            </div>
          </div>
        </div>
      </div>
    );
  }

  const art = dev.artnet;
  const caps = {
    ports: art.ports.length,
    multiBind: new Set(art.ports.map((p) => p.bindIndex || 1)).size > 1,
    dirSwitch: art.style === 'node',
    sacn: Boolean(art.supportsSacn || art.ports.some((p) => p.outputSacn)),
    ipProg: Boolean(art.supportsIpProg || dev.maskSource === 'device' || dev.dhcp !== undefined),
    dhcp: Boolean(art.supportsDhcp),
    rdm: Boolean(art.rdmCapable || (dev.rdmFixtures && dev.rdmFixtures.length > 0)),
  };

  const rdmFixtures: RdmFixture[] = dev.rdmFixtures || [];
  const outPorts = draft.ports.filter((p) => p.dir === 'out');
  const rdmOnCount = outPorts.filter((p) => p.rdmOn).length;
  const anyRdmOn = rdmOnCount > 0;

  const rdmSpecText = !caps.rdm
    ? 'Not reported'
    : outPorts.length > 0 && rdmOnCount === 0
      ? 'Disabled (Show Safe)'
      : `${rdmOnCount}/${outPorts.length} On · ${rdmFixtures.length} Dev`;

  const rdmSpecCls = !caps.rdm ? 'is-muted' : rdmOnCount === 0 ? 'is-accent' : 'is-ok';

  // Map a fixture's (bindIndex, relative 1-based port) to display port 1..N
  const fixtureDisplayPort = (fix: RdmFixture): number => {
    const idx = art.ports.findIndex(
      (p) => (p.bindIndex || 1) === (fix.bindIndex || 1) && p.port + 1 === fix.port,
    );
    return idx >= 0 ? idx + 1 : fix.port;
  };

  const handleTestConnection = async () => {
    setPolling(true);
    try {
      const res = await window.stageMonitor.artnetPollNode(dev.ip);
      if (res.ok) {
        if (res.rttMs !== undefined) setLastRtt(res.rttMs);
        setFeedback({
          tone: 'info',
          text: `Connection OK: ArtPollReply received (${res.rttMs ?? '<1'} ms)${res.ipProgReplied ? ' + ArtIpProgReply' : ''}.`,
        });
      } else {
        setFeedback({
          tone: 'warn',
          text: `No ArtPollReply from ${dev.ip} within timeout — check physical link or subnet.`,
        });
      }
    } finally {
      setPolling(false);
    }
  };

  const handleSetLed = async (mode: 'normal' | 'locate' | 'mute') => {
    setLedMode(mode);
    const ok = await window.stageMonitor.artnetSetLed(dev.ip, mode);
    setFeedback({
      tone: ok ? 'info' : 'warn',
      text: !ok
        ? 'Could not transmit ArtAddress LED command.'
        : mode === 'locate'
          ? 'Sent ArtAddress (AcLedLocate) — front-panel indicators should blink.'
          : mode === 'mute'
            ? 'Sent ArtAddress (AcLedMute) — node indicators muted.'
            : 'Sent ArtAddress (AcLedNormal) — node indicators restored.',
    });
  };

  const handleToggleAllRdm = async (applyNow: boolean) => {
    const nextVal = !anyRdmOn;
    const nextPorts = draft.ports.map((p) => (p.dir === 'out' ? { ...p, rdmOn: nextVal } : p));
    setDraft({ ...draft, ports: nextPorts });
    if (!applyNow) return;
    setApplying(true);
    try {
      const portPatches: ArtNetPortPatch[] = nextPorts
        .filter((p) => p.dir === 'out')
        .map((p) => ({ bindIndex: p.bindIndex, port: p.portInBind, rdmEnabled: nextVal }));
      const res = await window.stageMonitor.artnetConfigureNode({
        ip: dev.ip,
        ports: portPatches,
      });
      if (!res.ok) {
        setFeedback({ tone: 'warn', text: res.error || 'Failed to update RDM state.' });
      } else if (res.warnings.length > 0) {
        setFeedback({ tone: 'warn', text: res.warnings.join(' ') });
      } else {
        setFeedback({
          tone: 'ok',
          text: nextVal
            ? 'Enabled RDM polling across all OUT ports.'
            : 'Disabled RDM across all OUT ports (Show Safe verified via ArtPollReply).',
        });
      }
    } finally {
      setApplying(false);
    }
  };

  const handleApply = async () => {
    setApplying(true);
    try {
      const nodeDirty =
        draft.netSwitch !== baseline.netSwitch ||
        draft.subSwitch !== baseline.subSwitch ||
        draft.shortName !== baseline.shortName ||
        draft.longName !== baseline.longName ||
        draft.ports.some((p, i) => {
          const b = baseline.ports[i];
          return (
            !b ||
            p.dir !== b.dir ||
            p.uniLow !== b.uniLow ||
            p.proto !== b.proto ||
            p.merge !== b.merge ||
            p.rdmOn !== b.rdmOn
          );
        });

      const ipDirty =
        draft.ip !== baseline.ip ||
        draft.mask !== baseline.mask ||
        draft.gateway !== baseline.gateway ||
        draft.dhcp !== baseline.dhcp;

      const messages: string[] = [];
      let hadWarn = false;

      if (nodeDirty) {
        const portPatches: ArtNetPortPatch[] = [];
        draft.ports.forEach((p, idx) => {
          const b = baseline.ports[idx];
          if (!b) return;
          const patch: ArtNetPortPatch = { bindIndex: p.bindIndex, port: p.portInBind };
          let any = false;
          if (p.dir !== b.dir) {
            patch.direction = p.dir;
            patch.universeLow = p.uniLow;
            any = true;
          }
          if (p.uniLow !== b.uniLow) {
            patch.universeLow = p.uniLow;
            any = true;
          }
          if (caps.sacn && p.proto !== b.proto) {
            patch.protocol = p.proto;
            any = true;
          }
          if (p.merge !== b.merge) {
            patch.merge = p.merge;
            any = true;
          }
          if (caps.rdm && p.rdmOn !== b.rdmOn) {
            patch.rdmEnabled = p.rdmOn;
            any = true;
          }
          if (any) portPatches.push(patch);
        });

        const cfg: ArtNetNodeConfigPatch = {
          ip: dev.ip,
          ...(draft.shortName !== baseline.shortName ? { shortName: draft.shortName } : {}),
          ...(draft.longName !== baseline.longName ? { longName: draft.longName } : {}),
          ...(draft.netSwitch !== baseline.netSwitch ? { netSwitch: draft.netSwitch } : {}),
          ...(draft.subSwitch !== baseline.subSwitch ? { subSwitch: draft.subSwitch } : {}),
          ports: portPatches,
        };
        const res = await window.stageMonitor.artnetConfigureNode(cfg);
        if (!res.ok) {
          hadWarn = true;
          messages.push(res.error || 'Failed to apply Art-Net configuration.');
        } else if (res.warnings.length > 0) {
          hadWarn = true;
          messages.push(...res.warnings);
        } else {
          messages.push('Art-Net settings verified via ArtPollReply.');
        }
      }

      if (ipDirty && caps.ipProg) {
        const ipRes = await window.stageMonitor.artnetConfigureIp({
          targetIp: dev.ip,
          dhcp: draft.dhcp,
          ...(draft.dhcp
            ? {}
            : {
                ip: draft.ip.trim(),
                mask: draft.mask.trim() || undefined,
                gateway: draft.gateway.trim() || undefined,
              }),
        });
        if (!ipRes.ok) {
          hadWarn = true;
          messages.push(ipRes.error || 'Failed to program node IP.');
        } else if (ipRes.warnings.length > 0) {
          hadWarn = true;
          messages.push(...ipRes.warnings);
        } else {
          messages.push(
            draft.dhcp ? 'DHCP enabled (ArtIpProgReply).' : `IP updated to ${ipRes.updatedIp}.`,
          );
          if (!draft.dhcp && ipRes.updatedIp && ipRes.updatedIp !== dev.ip) {
            onChangeNodeIp?.(ipRes.updatedIp);
          }
        }
      }

      setFeedback({
        tone: hadWarn ? 'warn' : 'ok',
        text: messages.join(' '),
      });
    } finally {
      setApplying(false);
    }
  };

  const baseUniverse = ((draft.netSwitch & 0x7f) << 8) | ((draft.subSwitch & 0x0f) << 4);
  const cols: string[] = ['56px', '108px', '128px'];
  if (caps.sacn) cols.push('94px');
  cols.push('84px');
  if (caps.rdm) cols.push('108px');
  cols.push('1fr');

  const filteredFixtures =
    rdmPortFilter === 'all'
      ? rdmFixtures
      : rdmFixtures.filter((f) => String(fixtureDisplayPort(f)) === rdmPortFilter);

  // Push live slider/mode/universe adjustments while test transmitter is running
  useEffect(() => {
    if (!testRunning || !dev) return;
    void window.stageMonitor.artnetStartDmxTest({
      ip: dev.ip,
      universe: testUniverse,
      mode: testMode,
      startChannel: testStartCh,
      channelCount: testSpan,
      level: testLevel,
      speedHz: testSpeed,
    });
  }, [dev, testLevel, testMode, testRunning, testSpan, testSpeed, testStartCh, testUniverse]);

  const offSubnet = !draft.dhcp && !ipOnIfaceSubnet(draft.ip.trim(), snapshot);
  const activeStreamOnTestUni = snapshot.artnetFlows.find(
    (f) => f.active && f.universe === testUniverse && f.src !== snapshot.iface?.address,
  );

  return (
    <div
      className={`dmx-backdrop ${snapshot.showMode ? 'is-fullscreen' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label={`Configure ${art.shortName || dev.ip}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="cfg-modal-box">
        {/* Header */}
        <div className="cfg-head">
          <div className="cfg-head-id">
            <div className="cfg-node-icon">
              <Sliders size={16} />
            </div>
            <div style={{ minWidth: 0 }}>
              <div className="cfg-title-line">
                <h2 className="cfg-node-title">{art.shortName || dev.displayName}</h2>
                <span
                  className="cfg-beta-badge mono"
                  title="Beta feature — pending live verification on physical Art-Net hardware"
                >
                  BETA
                </span>
                <span className={`cfg-conn-tag mono ${dev.online ? '' : 'is-down'}`}>
                  {polling
                    ? 'Polling UDP 6454…'
                    : dev.online
                      ? `Online · ${lastRtt ?? dev.latencyMs ?? '<1'} ms`
                      : 'Offline'}
                </span>
              </div>
              <div className="cfg-meta-line mono">
                {dev.ip}
                {dev.mac ? ` · MAC ${dev.mac}` : ''}
                {dev.vendor ? ` (${dev.vendor})` : ''}
                {art.nodeReport ? ` · ${art.nodeReport}` : ''}
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <div className="cfg-head-tray" role="group" aria-label="Identify LED & Connection">
              <span className="cfg-tray-label">LED</span>
              <button
                type="button"
                className={`cfg-tray-btn ${ledMode === 'normal' ? 'is-normal' : ''}`}
                onClick={() => void handleSetLed('normal')}
              >
                Normal
              </button>
              <button
                type="button"
                className={`cfg-tray-btn ${ledMode === 'locate' ? 'is-locate' : ''}`}
                onClick={() => void handleSetLed('locate')}
              >
                <span className={ledMode === 'locate' ? 'cfg-blink-dot' : ''}>◉</span> Identify
              </button>
              <button
                type="button"
                className={`cfg-tray-btn ${ledMode === 'mute' ? 'is-mute' : ''}`}
                onClick={() => void handleSetLed('mute')}
              >
                Mute
              </button>
              <span className="cfg-tray-div" />
              <button
                type="button"
                className="cfg-tray-btn"
                disabled={polling}
                onClick={() => void handleTestConnection()}
                title="Send ArtPoll + ArtIpProg query to verify connection"
              >
                <RefreshCw size={11} className={polling ? 'spin' : ''} />
                Re-Poll
              </button>
            </div>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={onClose}
              aria-label="Close configure node"
            >
              <X size={15} />
            </button>
          </div>
        </div>

        {/* Single-line Hardware Spec Strip */}
        <div className="cfg-spec-strip">
          <div className="cfg-spec-cell">
            <span className="cfg-spec-k">Protocol</span>
            <span className={`cfg-spec-v mono ${caps.sacn ? 'is-accent' : ''}`}>
              {caps.sacn ? 'Art-Net 4 + sACN' : 'Art-Net Only'}
            </span>
          </div>
          <div className="cfg-spec-cell">
            <span className="cfg-spec-k">Ports</span>
            <span className="cfg-spec-v mono">
              {caps.ports} × {caps.dirSwitch ? 'Bidir IN/OUT' : 'Fixed OUT'}
            </span>
          </div>
          <div className="cfg-spec-cell">
            <span className="cfg-spec-k">RDM</span>
            <span className={`cfg-spec-v mono ${rdmSpecCls}`}>{rdmSpecText}</span>
          </div>
          <div className="cfg-spec-cell">
            <span className="cfg-spec-k">Network</span>
            <span className={`cfg-spec-v mono ${caps.ipProg ? '' : 'is-muted'}`}>
              {caps.ipProg ? (caps.dhcp ? 'Static / DHCP' : 'Static (ArtIpProg)') : 'Not reported'}
            </span>
          </div>
          <div className="cfg-spec-cell">
            <span className="cfg-spec-k">Addressing</span>
            <span className="cfg-spec-v mono">
              {caps.multiBind ? 'Multi BindIndex' : 'Single Bind'}
            </span>
          </div>
        </div>

        {/* Modal Sub-Tabs */}
        <div className="cfg-tabs">
          <div className="cfg-tab-row">
            <button
              type="button"
              className={`cfg-tab-btn ${activeTab === 'ports' ? 'active' : ''}`}
              onClick={() => setActiveTab('ports')}
            >
              Ports <span className="cfg-tab-cnt mono">({caps.ports})</span>
            </button>
            <button
              type="button"
              className={`cfg-tab-btn ${activeTab === 'rdm' ? 'active' : ''}`}
              disabled={!caps.rdm}
              onClick={() => setActiveTab('rdm')}
            >
              RDM Fixtures{' '}
              <span className="cfg-tab-cnt mono">{caps.rdm ? `(${rdmFixtures.length})` : '(N/A)'}</span>
            </button>
            <button
              type="button"
              className={`cfg-tab-btn ${activeTab === 'test' ? 'active' : ''}`}
              onClick={() => setActiveTab('test')}
            >
              DMX Test
              {testRunning && <span className="cfg-tx-pill mono">TX U{testUniverse}</span>}
            </button>
            <button
              type="button"
              className={`cfg-tab-btn ${activeTab === 'net' ? 'active' : ''}`}
              onClick={() => setActiveTab('net')}
            >
              Identity &amp; Network
            </button>
          </div>
          <span className="cfg-tab-hint mono">
            {activeTab === 'ports'
              ? caps.sacn
                ? 'ArtAddress · sACN Switch'
                : 'ArtAddress (0x6000) · sACN hidden'
              : activeTab === 'rdm'
                ? 'ArtTodData + ArtRdm'
                : activeTab === 'test'
                  ? 'ArtDmx (0x5000) · 30 Hz Unicast'
                  : caps.ipProg
                    ? 'ArtAddress + ArtIpProg'
                    : 'ArtAddress Identity Only'}
          </span>
        </div>

        {/* Body */}
        <div className="cfg-body">
          {feedback && (
            <div className={`cfg-feedback ${feedback.tone}`}>
              <span>{feedback.text}</span>
              <button
                type="button"
                className="cfg-mini-btn"
                onClick={() => setFeedback(null)}
              >
                Dismiss
              </button>
            </div>
          )}

          {activeTab === 'ports' && (
            <>
              <div className="cfg-toolbar">
                <div className="cfg-addr-group">
                  <label className="cfg-addr-field">
                    <span>Net</span>
                    <input
                      type="number"
                      min={0}
                      max={127}
                      className="cfg-num-input"
                      value={draft.netSwitch}
                      onChange={(e) => {
                        const v = Math.max(0, Math.min(127, Number.parseInt(e.target.value, 10) || 0));
                        setDraft({ ...draft, netSwitch: v });
                      }}
                    />
                  </label>
                  <label className="cfg-addr-field">
                    <span>Sub-Net</span>
                    <input
                      type="number"
                      min={0}
                      max={15}
                      className="cfg-num-input"
                      value={draft.subSwitch}
                      onChange={(e) => {
                        const v = Math.max(0, Math.min(15, Number.parseInt(e.target.value, 10) || 0));
                        setDraft({ ...draft, subSwitch: v });
                      }}
                    />
                  </label>
                  {caps.multiBind && (
                    <span className="mono" style={{ fontSize: 10.5, color: 'var(--text-dim)' }}>
                      BindIndex routed automatically per port bank
                    </span>
                  )}
                </div>
                <div className="cfg-tool-actions">
                  <button
                    type="button"
                    className="cfg-mini-btn"
                    onClick={() =>
                      setDraft({
                        ...draft,
                        ports: draft.ports.map((p, i) => ({ ...p, uniLow: i & 0x0f })),
                      })
                    }
                  >
                    Sequential U0–U{Math.min(15, draft.ports.length - 1)}
                  </button>
                  {caps.dirSwitch && (
                    <button
                      type="button"
                      className="cfg-mini-btn"
                      onClick={() =>
                        setDraft({
                          ...draft,
                          ports: draft.ports.map((p) => ({ ...p, dir: 'out' })),
                        })
                      }
                    >
                      All OUT
                    </button>
                  )}
                  {caps.rdm && (
                    <button
                      type="button"
                      className={`cfg-mini-btn ${anyRdmOn ? 'warn-tint' : ''}`}
                      onClick={() => void handleToggleAllRdm(false)}
                      title="Stage enabling or disabling RDM polling across all OUT ports"
                    >
                      {anyRdmOn ? 'Disable All RDM' : 'Enable All RDM'}
                    </button>
                  )}
                </div>
              </div>

              <div
                className="cfg-tray-table"
                style={{ ['--pt-cols' as string]: cols.join(' ') }}
              >
                <div className="cfg-pt-grid cfg-pt-head">
                  <span>Port</span>
                  <span>Direction</span>
                  <span>Universe</span>
                  {caps.sacn && <span>Protocol</span>}
                  <span>Merge</span>
                  {caps.rdm && <span>RDM</span>}
                  <span style={{ textAlign: 'right' }}>Live State</span>
                </div>
                {draft.ports.map((p, idx) => {
                  const base = baseline.ports[idx];
                  const isDirty = Boolean(
                    base &&
                      (p.dir !== base.dir ||
                        p.uniLow !== base.uniLow ||
                        p.proto !== base.proto ||
                        p.merge !== base.merge ||
                        (caps.rdm && p.rdmOn !== base.rdmOn)),
                  );
                  const resolvedUni = baseUniverse | (p.uniLow & 0x0f);
                  const portFixCount =
                    p.dir === 'out'
                      ? rdmFixtures.filter((f) => fixtureDisplayPort(f) === p.portNum).length
                      : 0;

                  return (
                    <div
                      key={`${p.bindIndex}-${p.portInBind}-${p.portNum}`}
                      className={`cfg-pt-grid cfg-pt-row ${isDirty ? 'is-dirty' : ''}`}
                    >
                      <div className="cfg-pe-port mono">
                        <span>P{p.portNum}</span>
                        {caps.multiBind && <span className="cfg-pe-bi">B{p.bindIndex}</span>}
                      </div>

                      <div>
                        {caps.dirSwitch ? (
                          <div className="cfg-dir-switch">
                            <button
                              type="button"
                              className={`cfg-dir-opt ${p.dir === 'out' ? 'sel-out' : ''}`}
                              onClick={() =>
                                setDraft({
                                  ...draft,
                                  ports: draft.ports.map((x, i) =>
                                    i === idx ? { ...x, dir: 'out' } : x,
                                  ),
                                })
                              }
                            >
                              OUT
                            </button>
                            <button
                              type="button"
                              className={`cfg-dir-opt ${p.dir === 'in' ? 'sel-in' : ''}`}
                              onClick={() =>
                                setDraft({
                                  ...draft,
                                  ports: draft.ports.map((x, i) =>
                                    i === idx ? { ...x, dir: 'in', proto: 'artnet' } : x,
                                  ),
                                })
                              }
                            >
                              IN
                            </button>
                          </div>
                        ) : (
                          <span className="cfg-fixed-txt mono">OUT · Fixed</span>
                        )}
                      </div>

                      <div className="cfg-uni-wrap">
                        <input
                          type="number"
                          min={0}
                          max={15}
                          className="cfg-num-input"
                          value={p.uniLow}
                          onChange={(e) => {
                            const v = Math.max(0, Math.min(15, Number.parseInt(e.target.value, 10) || 0));
                            setDraft({
                              ...draft,
                              ports: draft.ports.map((x, i) =>
                                i === idx ? { ...x, uniLow: v } : x,
                              ),
                            });
                          }}
                        />
                        <span className="cfg-uni-resolved mono">U{resolvedUni}</span>
                      </div>

                      {caps.sacn && (
                        <div>
                          {p.dir === 'out' ? (
                            <select
                              className="cfg-sel-input"
                              value={p.proto}
                              onChange={(e) => {
                                const val = e.target.value === 'sacn' ? 'sacn' : 'artnet';
                                setDraft({
                                  ...draft,
                                  ports: draft.ports.map((x, i) =>
                                    i === idx ? { ...x, proto: val } : x,
                                  ),
                                });
                              }}
                            >
                              <option value="artnet">Art-Net</option>
                              <option value="sacn">sACN</option>
                            </select>
                          ) : (
                            <span className="cfg-fixed-txt mono">Art-Net</span>
                          )}
                        </div>
                      )}

                      <div>
                        {p.dir === 'out' ? (
                          <select
                            className="cfg-sel-input"
                            value={p.merge}
                            onChange={(e) => {
                              const val = e.target.value === 'ltp' ? 'ltp' : 'htp';
                              setDraft({
                                ...draft,
                                ports: draft.ports.map((x, i) =>
                                  i === idx ? { ...x, merge: val } : x,
                                ),
                              });
                            }}
                          >
                            <option value="htp">HTP</option>
                            <option value="ltp">LTP</option>
                          </select>
                        ) : (
                          <span className="cfg-fixed-txt mono">—</span>
                        )}
                      </div>

                      {caps.rdm && (
                        <div>
                          {p.dir === 'out' ? (
                            <div className="cfg-rdm-cell">
                              <button
                                type="button"
                                className={`cfg-rdm-tgl ${p.rdmOn ? 'is-on' : 'is-off'}`}
                                onClick={() =>
                                  setDraft({
                                    ...draft,
                                    ports: draft.ports.map((x, i) =>
                                      i === idx ? { ...x, rdmOn: !x.rdmOn } : x,
                                    ),
                                  })
                                }
                                title={`Toggle RDM on Port ${p.portNum} (ArtAddress AcRdmEnable/Disable)`}
                              >
                                {p.rdmOn ? 'On' : 'Off'}
                              </button>
                              {portFixCount > 0 && (
                                <button
                                  type="button"
                                  className={`cfg-rdm-link ${p.rdmOn ? '' : 'is-muted'}`}
                                  onClick={() => {
                                    setRdmPortFilter(String(p.portNum));
                                    setActiveTab('rdm');
                                  }}
                                  title={`View ${portFixCount} RDM fixture(s) on Port ${p.portNum}`}
                                >
                                  {portFixCount} dev
                                </button>
                              )}
                            </div>
                          ) : (
                            <span className="cfg-fixed-txt mono">—</span>
                          )}
                        </div>
                      )}

                      <div className={`cfg-live-txt mono ${p.liveTone}`}>{p.liveText}</div>
                    </div>
                  );
                })}
              </div>
            </>
          )}

          {activeTab === 'rdm' && (
            <>
              <div className="cfg-toolbar">
                <div className="cfg-addr-group">
                  <span>Filter Port:</span>
                  <select
                    className="cfg-sel-input"
                    value={rdmPortFilter}
                    onChange={(e) => setRdmPortFilter(e.target.value)}
                  >
                    <option value="all">All Ports ({rdmFixtures.length})</option>
                    {draft.ports
                      .filter((p) => p.dir === 'out')
                      .map((p) => {
                        const cnt = rdmFixtures.filter((f) => fixtureDisplayPort(f) === p.portNum).length;
                        return (
                          <option key={p.portNum} value={String(p.portNum)}>
                            Port {p.portNum} ({cnt})
                          </option>
                        );
                      })}
                  </select>
                  {outPorts.some((p) => !p.rdmOn) && (
                    <span className="mono" style={{ fontSize: 10.5, color: '#fcd34d' }}>
                      RDM off on {outPorts.filter((p) => !p.rdmOn).map((p) => `P${p.portNum}`).join(', ')}
                    </span>
                  )}
                </div>
                <div className="cfg-tool-actions">
                  <button
                    type="button"
                    className={`cfg-mini-btn ${anyRdmOn ? 'warn-tint' : ''}`}
                    disabled={applying}
                    onClick={() => void handleToggleAllRdm(true)}
                  >
                    {anyRdmOn ? 'Disable All RDM (Show Safe)' : 'Enable All RDM'}
                  </button>
                  <button
                    type="button"
                    className="cfg-mini-btn"
                    onClick={() => {
                      window.stageMonitor.artnetScanRdm(dev.ip);
                      setFeedback({
                        tone: 'info',
                        text: `Sent ArtTodControl flush + ArtTodRequest to ${dev.ip} — waiting for RDM responder table.`,
                      });
                    }}
                  >
                    <RefreshCw size={11} /> Run RDM Discovery (TOD)
                  </button>
                </div>
              </div>

              <div className="cfg-tray-table">
                <div className="cfg-rdm-grid cfg-pt-head">
                  <span>Port</span>
                  <span>RDM UID</span>
                  <span>Fixture Model</span>
                  <span>DMX Addr</span>
                  <span>Locate</span>
                </div>
                {filteredFixtures.length === 0 ? (
                  <div className="cfg-rdm-empty">
                    No RDM fixtures reported yet. Click <strong>Run RDM Discovery (TOD)</strong> to query connected fixtures.
                  </div>
                ) : (
                  filteredFixtures.map((fix) => {
                    const dispPort = fixtureDisplayPort(fix);
                    return (
                      <div key={`${fix.bindIndex}-${fix.port}-${fix.uid}`} className="cfg-rdm-grid cfg-pt-row">
                        <span className="mono" style={{ fontWeight: 700, color: 'var(--text-muted)' }}>
                          P{dispPort}
                        </span>
                        <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                          {fix.uid}
                        </span>
                        <div>
                          <div style={{ fontSize: 12, fontWeight: 600 }}>
                            {fix.model || 'Unknown RDM Responder'}
                          </div>
                          <div style={{ fontSize: 10.5, color: 'var(--text-dim)' }}>
                            {fix.manufacturer || `UID prefix ${fix.uid.slice(0, 4)}`} · U{fix.universe}
                          </div>
                        </div>
                        <span className="mono" style={{ fontSize: 11 }}>
                          {fix.dmxAddress ? `Ch ${String(fix.dmxAddress).padStart(3, '0')}` : '—'}
                          {fix.footprint ? ` (${fix.footprint}ch)` : ''}
                        </span>
                        <button
                          type="button"
                          className={`cfg-mini-btn ${fix.identifying ? 'is-identifying' : ''}`}
                          onClick={() => {
                            const nextId = !fix.identifying;
                            void window.stageMonitor.artnetIdentifyRdm(
                              dev.ip,
                              fix.bindIndex,
                              fix.port,
                              fix.universe,
                              fix.uid,
                              nextId,
                            );
                          }}
                        >
                          {fix.identifying ? '◉ Blinking' : 'Identify'}
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            </>
          )}

          {activeTab === 'test' && (
            <div className="cfg-test-wrap">
              {activeStreamOnTestUni && (
                <div className="cfg-feedback warn" style={{ marginBottom: 0 }}>
                  <span>
                    Active Art-Net stream on <strong>U{testUniverse}</strong> from{' '}
                    <span className="mono">{activeStreamOnTestUni.src}</span> — node will HTP/LTP merge while DMX Test is transmitting.
                  </span>
                </div>
              )}

              <div className="cfg-sub-panel">
                <div className="cfg-sub-head">
                  <span>Target Port / Universe</span>
                  <span className="mono">Unicast → {dev.ip}:6454</span>
                </div>
                <div className="cfg-test-ports">
                  {draft.ports
                    .filter((p) => p.dir === 'out')
                    .map((p) => {
                      const u = baseUniverse | (p.uniLow & 0x0f);
                      return (
                        <button
                          key={p.portNum}
                          type="button"
                          className={`cfg-mini-btn mono ${testUniverse === u ? 'is-identifying' : ''}`}
                          onClick={() => setTestUniverse(u)}
                        >
                          P{p.portNum} · U{u}
                        </button>
                      );
                    })}
                  <label className="cfg-addr-field" style={{ marginLeft: 'auto' }}>
                    <span>Universe</span>
                    <input
                      type="number"
                      min={0}
                      max={32767}
                      className="cfg-num-input"
                      style={{ width: 68 }}
                      value={testUniverse}
                      onChange={(e) =>
                        setTestUniverse(Math.max(0, Math.min(32767, Number.parseInt(e.target.value, 10) || 0)))
                      }
                    />
                  </label>
                </div>
              </div>

              <div className="cfg-two-col">
                <div className="cfg-sub-panel">
                  <div className="cfg-sub-head">
                    <span>Pattern &amp; Channels</span>
                    <span className="mono">
                      Ch {testStartCh}–{Math.min(512, testStartCh + testSpan - 1)}
                    </span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                    <div className="cfg-dir-switch">
                      {(['manual', 'chase', 'sine'] as const).map((m) => (
                        <button
                          key={m}
                          type="button"
                          className={`cfg-dir-opt ${testMode === m ? 'sel-in' : ''}`}
                          onClick={() => setTestMode(m)}
                        >
                          {m === 'manual' ? 'Manual' : m === 'chase' ? 'Chase' : 'Sine Wave'}
                        </button>
                      ))}
                    </div>
                    {testMode !== 'manual' && (
                      <div className="cfg-dir-switch">
                        {[
                          { label: 'Slow', hz: 1 },
                          { label: 'Med', hz: 2.5 },
                          { label: 'Fast', hz: 6 },
                        ].map((s) => (
                          <button
                            key={s.label}
                            type="button"
                            className={`cfg-dir-opt ${testSpeed === s.hz ? 'sel-out' : ''}`}
                            onClick={() => setTestSpeed(s.hz)}
                          >
                            {s.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="cfg-two-col" style={{ gap: 8 }}>
                    <label className="cfg-field">
                      <span className="cfg-field-lbl">
                        <span>Start Channel</span>
                        <span className="mono">1–512</span>
                      </span>
                      <input
                        type="number"
                        min={1}
                        max={512}
                        className="cfg-text-input"
                        value={testStartCh}
                        onChange={(e) =>
                          setTestStartCh(Math.max(1, Math.min(512, Number.parseInt(e.target.value, 10) || 1)))
                        }
                      />
                    </label>
                    <label className="cfg-field">
                      <span className="cfg-field-lbl">
                        <span>Channel Count</span>
                        <span className="mono">Max 512</span>
                      </span>
                      <input
                        type="number"
                        min={1}
                        max={512}
                        className="cfg-text-input"
                        value={testSpan}
                        onChange={(e) =>
                          setTestSpan(Math.max(1, Math.min(512, Number.parseInt(e.target.value, 10) || 1)))
                        }
                      />
                    </label>
                  </div>

                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="cfg-mini-btn"
                      onClick={() => {
                        setTestStartCh(1);
                        setTestSpan(16);
                      }}
                    >
                      Ch 1–16
                    </button>
                    <button
                      type="button"
                      className="cfg-mini-btn"
                      onClick={() => {
                        setTestStartCh(1);
                        setTestSpan(512);
                      }}
                    >
                      All 512
                    </button>
                  </div>
                </div>

                <div className="cfg-sub-panel">
                  <div className="cfg-sub-head">
                    <span>Output Level</span>
                    <span className="mono">
                      {testLevel} ({Math.round((testLevel / 255) * 100)}%)
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={255}
                    value={testLevel}
                    onChange={(e) => setTestLevel(Number.parseInt(e.target.value, 10) || 0)}
                    className="cfg-slider"
                  />
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                    <div style={{ display: 'inline-flex', gap: 6 }}>
                      <button type="button" className="cfg-mini-btn" onClick={() => setTestLevel(0)}>
                        0%
                      </button>
                      <button type="button" className="cfg-mini-btn" onClick={() => setTestLevel(128)}>
                        50%
                      </button>
                      <button type="button" className="cfg-mini-btn" onClick={() => setTestLevel(255)}>
                        100% (Full)
                      </button>
                    </div>
                  </div>
                  <div className="cfg-test-ctrl">
                    <button
                      type="button"
                      className={`btn btn-sm ${testRunning ? 'btn-danger' : 'btn-primary'}`}
                      onClick={() => {
                        if (testRunning) {
                          setTestRunning(false);
                          void window.stageMonitor.artnetStopDmxTest(true);
                          setFeedback({
                            tone: 'info',
                            text: `Stopped DMX test output & sent blackout frame to U${testUniverse}.`,
                          });
                        } else {
                          setTestRunning(true);
                          setFeedback({
                            tone: 'ok',
                            text: `Transmitting ${testMode} DMX test (${testLevel}/255) to ${dev.ip} U${testUniverse} at 30 Hz.`,
                          });
                        }
                      }}
                    >
                      {testRunning ? 'Stop & Blackout' : 'Start Test Output'}
                    </button>
                    <span style={{ fontSize: 11, color: 'var(--text-dim)' }}>
                      Stops automatically when modal closes.
                    </span>
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'net' && (
            <div className="cfg-two-col">
              <div className="cfg-sub-panel">
                <div className="cfg-sub-head">
                  <span>Identity (ArtAddress 0x6000)</span>
                  <span className="mono">ASCII</span>
                </div>
                <div className="cfg-field">
                  <div className="cfg-field-lbl">
                    <span>Short Name</span>
                    <span className="mono">{draft.shortName.length}/17</span>
                  </div>
                  <input
                    type="text"
                    maxLength={17}
                    className="cfg-text-input"
                    value={draft.shortName}
                    onChange={(e) => setDraft({ ...draft, shortName: e.target.value })}
                  />
                </div>
                <div className="cfg-field">
                  <div className="cfg-field-lbl">
                    <span>Long Name</span>
                    <span className="mono">{draft.longName.length}/63</span>
                  </div>
                  <input
                    type="text"
                    maxLength={63}
                    className="cfg-text-input"
                    value={draft.longName}
                    onChange={(e) => setDraft({ ...draft, longName: e.target.value })}
                  />
                </div>
              </div>

              <div className="cfg-sub-panel">
                <div className="cfg-sub-head">
                  <span>Network Config (ArtIpProg 0xF800)</span>
                  <span className="mono">{caps.ipProg ? 'Supported' : 'Not reported'}</span>
                </div>
                {!caps.ipProg ? (
                  <div className="cfg-info-empty">
                    This node has not answered an <code className="mono">ArtIpProgReply</code> query. Remote IP configuration over UDP 6454 may not be supported by its firmware (click <strong>Re-Poll</strong> to recheck).
                  </div>
                ) : (
                  <>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                      <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>Address Mode</span>
                      {caps.dhcp ? (
                        <div className="cfg-dir-switch">
                          <button
                            type="button"
                            className={`cfg-dir-opt ${!draft.dhcp ? 'sel-in' : ''}`}
                            onClick={() => setDraft({ ...draft, dhcp: false })}
                          >
                            Static
                          </button>
                          <button
                            type="button"
                            className={`cfg-dir-opt ${draft.dhcp ? 'sel-in' : ''}`}
                            onClick={() => setDraft({ ...draft, dhcp: true })}
                          >
                            DHCP
                          </button>
                        </div>
                      ) : (
                        <span className="cfg-fixed-txt mono">Static Only</span>
                      )}
                    </div>
                    <div className="cfg-field">
                      <div className="cfg-field-lbl">
                        <span>IP Address</span>
                      </div>
                      <input
                        type="text"
                        className="cfg-text-input"
                        disabled={draft.dhcp}
                        value={draft.ip}
                        onChange={(e) => setDraft({ ...draft, ip: e.target.value })}
                      />
                    </div>
                    <div className="cfg-two-col" style={{ gap: 8 }}>
                      <div className="cfg-field">
                        <div className="cfg-field-lbl">
                          <span>Subnet Mask</span>
                        </div>
                        <input
                          type="text"
                          className="cfg-text-input"
                          disabled={draft.dhcp}
                          value={draft.mask}
                          onChange={(e) => setDraft({ ...draft, mask: e.target.value })}
                        />
                      </div>
                      <div className="cfg-field">
                        <div className="cfg-field-lbl">
                          <span>Gateway</span>
                        </div>
                        <input
                          type="text"
                          className="cfg-text-input"
                          disabled={draft.dhcp}
                          placeholder="Optional"
                          value={draft.gateway}
                          onChange={(e) => setDraft({ ...draft, gateway: e.target.value })}
                        />
                      </div>
                    </div>
                    {offSubnet && (
                      <div className="cfg-feedback warn" style={{ marginBottom: 0 }}>
                        New IP is outside current adapter subnet ({snapshot.iface?.address}/{snapshot.iface?.prefix}) — unit will become unreachable until adapter settings match.
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="cfg-foot">
          <div className="cfg-dirty-summary">
            {dirtyItems.length === 0 ? (
              <span>Synced with live node state</span>
            ) : (
              <span>
                <strong>{dirtyItems.length} pending:</strong>{' '}
                {dirtyItems.slice(0, 5).join(', ')}
                {dirtyItems.length > 5 ? ` +${dirtyItems.length - 5}` : ''}
              </span>
            )}
          </div>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              disabled={dirtyItems.length === 0 || applying}
              onClick={() => {
                setDraft(baseline);
                setFeedback(null);
              }}
            >
              Discard
            </button>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={dirtyItems.length === 0 || applying}
              onClick={() => void handleApply()}
            >
              {applying ? 'Applying & Verifying…' : 'Apply & Verify'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
