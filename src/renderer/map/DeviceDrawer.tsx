import React, { useState } from 'react';
import { Clock, ExternalLink, Pencil, Pin, PinOff, RotateCcw, Sliders, Trash2, X } from 'lucide-react';
import type { DmxSubscription, MonitorSnapshot, ShowLayout } from '../../shared/types';
import { isDeviceLinkAlive, resolveDeptColors, type MapCardModel } from './signalMapHelpers';
import { DeviceIcon } from './DeviceIcons';
import { LiveTimecodeText } from '../components/LiveTimecodeText';
import { formatDbfs, ltcMeterClipPath } from '../timecode/timecodeManager';

interface DeviceDrawerProps {
  card: MapCardModel | null;
  snapshot: MonitorSnapshot;
  layout: ShowLayout;
  vendorOverrides?: Record<string, string>;
  onClose: () => void;
  onToggleWatch: (ip: string, watched: boolean) => void;
  onUpdateLabel: (ip: string, label: string) => void;
  onSetVendorOverride?: (keysToClear: string[], targetKey: string | null, vendor: string) => void;
  onOpenWebUi: (ip: string) => void;
  onRemovePlannedDevice: (ip: string) => void;
  onInspectDmx?: (sub: DmxSubscription) => void;
  onOpenTimecode?: () => void;
  onConfigureNode?: (ip: string) => void;
}

export const DeviceDrawer: React.FC<DeviceDrawerProps> = React.memo(({
  card,
  snapshot,
  layout,
  vendorOverrides,
  onClose,
  onToggleWatch,
  onUpdateLabel,
  onSetVendorOverride,
  onOpenWebUi,
  onRemovePlannedDevice,
  onInspectDmx,
  onOpenTimecode,
  onConfigureNode,
}) => {
  if (!card) return null;

  const dev = card.device;
  const cl = layout.cards[card.id];
  const deptColors = resolveDeptColors(layout);
  const accent = cl?.color || deptColors[card.dept];
  const iconKind = cl?.icon || card.kind;

  const artFlows = snapshot.artnetFlows.filter((f) => f.src === card.ip);
  const sacnFlows = snapshot.sacnFlows.filter((f) => f.src === card.ip);
  const oscFlows = snapshot.oscFlows.filter((f) => f.src === card.ip);
  const mtcSource = card.id.startsWith('midi:')
    ? snapshot.timecode.mtc.find((m) => `midi:${m.name}` === card.id) || null
    : null;
  const ltcSource = card.id === 'ltc:audio' ? snapshot.timecode.ltc : null;
  const artTcSource = card.id.startsWith('arttc:')
    ? snapshot.artTimecode.find((a) => `arttc:${a.src}` === card.id) || null
    : !card.isVirtual
      ? snapshot.artTimecode.find((a) => a.src === card.ip) || null
      : null;
  const isPtpLeader = snapshot.ptpClocks.some(
    (c) => c.src === card.ip && !c.stopped && c.version === 1,
  );

  const seenTags: string[] = [];
  if (dev) {
    if (dev.seenBy.artnetReply || dev.seenBy.artnetDmx) seenTags.push('Art-Net');
    if (dev.seenBy.artPoll) seenTags.push('ArtPoll');
    if (dev.seenBy.artTc) seenTags.push('Art-Net TC');
    if (dev.seenBy.sacn) seenTags.push('sACN');
    if (dev.seenBy.dante) seenTags.push('Dante');
    if (dev.seenBy.ptp) seenTags.push('PTP');
    if (dev.seenBy.osc || dev.seenBy.oscService) seenTags.push('OSC');
    if (dev.seenBy.ndi) seenTags.push('NDI');
    if (dev.seenBy.qlab) seenTags.push('QLab');
    if (dev.seenBy.citp) seenTags.push('CITP');
    if (dev.seenBy.psn) seenTags.push('PSN');
    if (dev.seenBy.kinet) seenTags.push('KiNET');
    if (dev.seenBy.sap) seenTags.push('SAP');
    if (dev.seenBy.snmp) seenTags.push('SNMP');
    if (dev.seenBy.ping) seenTags.push('Ping');
    if (dev.seenBy.arp) seenTags.push('ARP');
  }

  return (
    <aside className="device-drawer" aria-label="Device details" onMouseDown={(e) => e.stopPropagation()}>
      <div className="drawer-head">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
          {cl?.photo ? (
            <img src={cl.photo} alt="" className="card-thumb" style={{ width: 32, height: 32 }} />
          ) : (
            <span
              className="card-icon-badge"
              style={{ width: 32, height: 32, background: `${accent}22` }}
            >
              <DeviceIcon kind={iconKind} size={18} color={accent} />
            </span>
          )}
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 700, fontSize: 15, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {layout.deviceLabels?.[card.id] || cl?.customName || card.name}
            </div>
            <div className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
              {card.ip}
            </div>
          </div>
        </div>
        <button type="button" className="btn btn-sm btn-ghost" onClick={onClose} aria-label="Close details">
          <X size={14} />
        </button>
      </div>

      <div className="drawer-body">
        <div className="drawer-status-row">
          <span className={`badge badge-${card.statusSeverity}`}>
            {card.offline ? (card.isPlanned ? 'PLANNED · OFFLINE' : 'OFFLINE') : card.statusText}
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            {!card.isVirtual && !card.isSelf && /^\d+\.\d+\.\d+\.\d+$/.test(card.ip) && (
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => onOpenWebUi(card.ip)}
                title={`Open http://${card.ip} in browser`}
              >
                <ExternalLink size={12} /> Web UI
              </button>
            )}
            <span className={`dept-tag dept-${card.dept}`}>{card.dept}</span>
          </div>
        </div>

        {card.isPlanned && (
          <div className="drawer-section">
            <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 8 }}>
              Waiting for {card.ip} to come online on the show network. It will turn green automatically once reachable.
            </div>
            <button
              type="button"
              className="btn btn-sm btn-danger"
              onClick={() => {
                onRemovePlannedDevice(card.ip);
                onClose();
              }}
            >
              <Trash2 size={12} /> Remove Planned Device
            </button>
          </div>
        )}

        {dev && !card.isSelf && (
          <div className="drawer-section">
            <div className="hw-title">Label &amp; Pin</div>
            <div style={{ display: 'flex', gap: 6 }}>
              <input
                key={`${card.ip}:${layout.deviceLabels?.[card.ip] || dev.label}`}
                type="text"
                className="input"
                style={{ flex: 1 }}
                placeholder="Custom device label..."
                defaultValue={layout.deviceLabels?.[card.ip] || dev.label}
                onBlur={(e) => {
                  const trimmed = e.target.value.trim();
                  const prev = (layout.deviceLabels?.[card.ip] || dev.label || '').trim();
                  if (trimmed !== prev) onUpdateLabel(card.ip, trimmed);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.currentTarget.blur();
                }}
              />
              <button
                type="button"
                className={`btn btn-sm ${dev.watched ? 'btn-primary' : ''}`}
                onClick={() => onToggleWatch(card.ip, !dev.watched)}
                title="Pin as critical device — highlights card on map & escalates offline alerts"
              >
                {dev.watched ? <PinOff size={13} /> : <Pin size={13} />}
                {dev.watched ? 'Pinned' : 'Pin'}
              </button>
            </div>
          </div>
        )}

        {dev && (() => {
          const macNorm = dev.mac ? dev.mac.trim().toLowerCase() : null;
          const ouiPrefix = macNorm ? macNorm.slice(0, 8) : null;
          const overrideMap = vendorOverrides ?? layout.vendorOverrides;
          const exactOverride = macNorm ? overrideMap?.[macNorm] : undefined;
          const prefixOverride = ouiPrefix ? overrideMap?.[ouiPrefix] : undefined;
          const activeOverride = exactOverride || prefixOverride;
          return (
            <div className="drawer-section">
              <div className="hw-title">Network Identity</div>
              <div className="drawer-kv">
                <span>MAC Address</span>
                <span className="mono">
                  {dev.mac || '—'}
                  {dev.isRandomMac ? ' (Private)' : ''}
                </span>
                <span>Vendor (OUI)</span>
                <VendorOUIControl
                  key={`${card.ip}:${macNorm || ''}:${activeOverride || ''}`}
                  macNorm={macNorm}
                  ouiPrefix={ouiPrefix}
                  isRandomMac={dev.isRandomMac}
                  vendorText={dev.vendor || 'Unknown'}
                  exactOverride={exactOverride}
                  prefixOverride={prefixOverride}
                  canEdit={Boolean(!card.isSelf && macNorm && onSetVendorOverride)}
                  onSave={(clearKeys, targetKey, vendor) =>
                    onSetVendorOverride?.(clearKeys, targetKey, vendor)
                  }
                />
                <span>Hostname</span>
                <span className="mono">{dev.hostName || '—'}</span>
                <span>Subnet Mask</span>
                <span className="mono">
                  {dev.mask ? `${dev.mask} (${dev.maskSource || 'device'})` : snapshot.iface?.netmask || '—'}
                </span>
                <span>Latency (RTT)</span>
                <span className="mono">
                  {dev.latencyMs !== null ? `${dev.latencyMs} ms` : '—'}
                  {dev.packetLossPct !== undefined ? ` · ${dev.packetLossPct}% loss` : ''}
                </span>
              </div>
              {dev.latencyHistory && dev.latencyHistory.length > 0 && (
                <div className="latency-spark" title="Recent ping probe history (green = reply, red = timeout)">
                  {dev.latencyHistory.map((sample, idx) => {
                    const h = sample === null ? 100 : Math.min(100, Math.max(22, Math.round((sample / 20) * 100)));
                    return (
                      <span
                        key={idx}
                        className={`latency-bar ${sample === null ? 'miss' : 'ok'}`}
                        style={{ height: `${h}%` }}
                      />
                    );
                  })}
                </div>
              )}
            </div>
          );
        })()}

        {dev?.artnet && (
          <div className="drawer-section">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 6 }}>
              <div className="hw-title" style={{ marginBottom: 0 }}>Art-Net Node</div>
              {!dev.isSelf && onConfigureNode && (
                <button
                  type="button"
                  className="btn btn-sm"
                  style={{ padding: '3px 8px', fontSize: 11 }}
                  onClick={() => onConfigureNode(dev.ip)}
                  title="Configure Art-Net node ports, direction, universes, RDM, LED, IP & DMX test (Beta — pending live node verification)"
                >
                  <Sliders size={11} />
                  Configure Node
                  <span className="cfg-beta-badge mono">BETA</span>
                </button>
              )}
            </div>
            <div className="drawer-kv">
              <span>Short / Long</span>
              <span>{dev.artnet.shortName || '—'} / {dev.artnet.longName || '—'}</span>
              <span>Style</span>
              <span>{dev.artnet.style}</span>
              {dev.artnet.nodeReport && (
                <>
                  <span>Report</span>
                  <span className="mono" style={{ fontSize: 11 }}>{dev.artnet.nodeReport}</span>
                </>
              )}
            </div>
            {dev.artnet.ports.length > 0 && (() => {
              const artnetLive =
                !snapshot.adapterOffline &&
                dev.online &&
                isDeviceLinkAlive(dev.ip, snapshot, layout);
              return (
                <>
                  <div className="drawer-port-list" style={{ marginTop: 8 }}>
                    {dev.artnet.ports.map((p, idx) => {
                      const isInputOnly = !p.canOutput && p.canInput;
                      const isBidir = p.canOutput && p.canInput;
                      const isOff = !p.canOutput && !p.canInput;
                      const pillUniverse = isInputOnly ? p.inUniverse : p.outUniverse;
                      const dirKey = isOff
                        ? 'off'
                        : isInputOnly
                          ? 'in'
                          : isBidir
                            ? 'bidir'
                            : 'out';
                      const dirLabel = isOff
                        ? 'OFF'
                        : isInputOnly
                          ? 'IN'
                          : isBidir
                            ? 'I/O'
                            : 'OUT';
                      const stateKey = !artnetLive || isOff
                        ? 'idle'
                        : isInputOnly
                          ? p.inputActive
                            ? 'active'
                            : 'idle'
                          : p.outputDropped
                            ? 'drop'
                            : p.merging
                              ? 'merge'
                              : p.outputActive || (isBidir && p.inputActive)
                                ? 'active'
                                : 'idle';
                      const stateText = isOff
                        ? 'Off'
                        : !artnetLive
                          ? 'Link down'
                          : isInputOnly
                            ? p.inputActive
                              ? 'Input'
                              : 'Idle'
                            : p.outputDropped
                              ? 'Drop!'
                              : p.merging
                                ? 'Merge'
                                : p.outputActive
                                  ? 'Active'
                                  : isBidir && p.inputActive
                                    ? 'Input'
                                    : 'Idle';
                      const protoText = isOff
                        ? 'Disabled'
                        : isInputOnly
                          ? 'Art-Net'
                          : isBidir
                            ? `${p.outputSacn ? 'sACN' : 'Art-Net'} · In U${p.inUniverse}`
                            : p.outputSacn
                              ? 'sACN'
                              : 'Art-Net';
                      return (
                        <button
                          key={`${p.bindIndex}-${p.port}-${idx}`}
                          type="button"
                          className={`drawer-port-row dir-${dirKey} ${stateKey}`}
                          title={
                            isOff
                              ? `Port ${idx + 1} disabled`
                              : isInputOnly
                                ? `Inspect live DMX Input channels for U${pillUniverse}`
                                : isBidir
                                  ? `Inspect ${p.outputSacn ? 'sACN' : 'Art-Net'} bidirectional port (Out U${p.outUniverse} / In U${p.inUniverse})`
                                  : `Inspect live ${p.outputSacn ? 'sACN' : 'Art-Net'} DMX channels for U${pillUniverse}${artnetLive && p.outputDropped ? ' (DMX output dropped!)' : ''}`
                          }
                          disabled={isOff}
                          onClick={() =>
                            onInspectDmx?.({
                              protocol: !isInputOnly && p.outputSacn ? 'sacn' : 'artnet',
                              universe: pillUniverse,
                            })
                          }
                        >
                          <span className="dpr-port">P{idx + 1}</span>
                          <span className={`dpr-dir ${dirKey}`}>{dirLabel}</span>
                          <span className="dpr-uni">
                            {isOff ? '—' : `U${pillUniverse}`}
                            <span className="dpr-proto">{protoText}</span>
                          </span>
                          <span className={`dpr-state ${stateKey} dir-${dirKey}`}>{stateText}</span>
                          {!isOff && <span className="dpr-act">DMX</span>}
                        </button>
                      );
                    })}
                  </div>
                  {artnetLive &&
                    dev.artnet.ports.some(
                      (p) =>
                        p.canOutput &&
                        p.outputActive &&
                        !p.outputSacn &&
                        !snapshot.artnetFlows.some((f) => f.active && f.universe === p.outUniverse),
                    ) && (
                      <div style={{ fontSize: 11, color: 'var(--info)', marginTop: 6 }}>
                        Unicast Art-Net active on node — enable Broadcast or switch Port Mirroring to inspect 512ch DMX frames.
                      </div>
                    )}
                </>
              );
            })()}
          </div>
        )}

        {dev?.dante && (
          <div className="drawer-section">
            <div className="hw-title">Dante Audio</div>
            <div className="drawer-kv">
              <span>Device Name</span>
              <span>{dev.dante.name}</span>
              <span>Manufacturer</span>
              <span>{dev.dante.manufacturer || '—'}</span>
              <span>Model</span>
              <span>{dev.dante.model || '—'}</span>
              <span>Clock Role</span>
              <span>{isPtpLeader ? 'PTPv1 Clock Leader' : 'Follower'}</span>
            </div>
          </div>
        )}

        {(mtcSource || ltcSource || artTcSource) && (
          <div className="drawer-section">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
              <div className="hw-title" style={{ marginBottom: 0 }}>Timecode</div>
              {onOpenTimecode && (
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  onClick={onOpenTimecode}
                >
                  <Clock size={12} /> Timecode Inputs
                </button>
              )}
            </div>
            {mtcSource && (
              <div className="drawer-kv">
                <span>Protocol</span>
                <span>MTC (MIDI)</span>
                <span>Status</span>
                <span>{mtcSource.running ? 'Running' : 'Stopped'}</span>
                <span>Timecode</span>
                <LiveTimecodeText
                  source={{ kind: 'mtc', name: mtcSource.name }}
                  fallback={mtcSource.tc || '—'}
                  className="mono"
                />
                <span>Frame Rate</span>
                <span>{mtcSource.fpsLabel || '—'}</span>
                {mtcSource.jumpsRecent > 0 && (
                  <>
                    <span>Recent Jumps</span>
                    <span className="mono" style={{ color: 'var(--warn)' }}>
                      {mtcSource.jumpsRecent} ({mtcSource.lastJump || 'jump'})
                    </span>
                  </>
                )}
              </div>
            )}
            {ltcSource && (
              <>
                <div className="drawer-kv">
                  <span>Protocol</span>
                  <span>LTC (Audio · Ch {ltcSource.channel + 1})</span>
                  <span>Audio Device</span>
                  <span>{ltcSource.deviceLabel}</span>
                  <span>Status</span>
                  <span>
                    {ltcSource.running
                      ? 'Running'
                      : ltcSource.level > 0.01
                        ? 'Signal unreadable'
                        : 'No audio signal'}
                  </span>
                  <span>Timecode</span>
                  <LiveTimecodeText
                    source={{ kind: 'ltc' }}
                    fallback={ltcSource.tc || '—'}
                    className="mono"
                  />
                  <span>Frame Rate</span>
                  <span>
                    {ltcSource.fpsLabel || '—'}
                    {ltcSource.df && !ltcSource.fpsLabel?.includes('drop') ? ' (DF)' : ''}
                  </span>
                  {ltcSource.jumpsRecent > 0 && (
                    <>
                      <span>Recent Jumps</span>
                      <span className="mono" style={{ color: 'var(--warn)' }}>
                        {ltcSource.jumpsRecent} ({ltcSource.lastJump || 'jump'})
                      </span>
                    </>
                  )}
                </div>
                <div style={{ marginTop: 8 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--text-muted)', marginBottom: 4 }}>
                    <span>Input Level</span>
                    <span className="mono">
                      {formatDbfs(ltcSource.level)}
                    </span>
                  </div>
                  <div className="tc-meter-track">
                    <div
                      className="tc-meter-fill"
                      style={{ clipPath: ltcMeterClipPath(ltcSource.level) }}
                    />
                  </div>
                </div>
              </>
            )}
            {artTcSource && (
              <div className="drawer-kv">
                <span>Protocol</span>
                <span>Art-Net Timecode (UDP 6454)</span>
                <span>Status</span>
                <span>{artTcSource.age < 3000 ? 'Live' : 'Stopped'}</span>
                <span>Timecode</span>
                <LiveTimecodeText
                  source={{ kind: 'arttc', src: artTcSource.src }}
                  fallback={artTcSource.tc}
                  className="mono"
                />
                <span>Frame Rate</span>
                <span>{artTcSource.fps} fps</span>
              </div>
            )}
          </div>
        )}

        {(artFlows.length > 0 || sacnFlows.length > 0 || oscFlows.length > 0) && (
          <div className="drawer-section">
            <div className="hw-title">Active Streams</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
              {artFlows.map((f) => (
                <button
                  key={`a-${f.universe}`}
                  type="button"
                  className="drawer-stream-btn mono"
                  title="Inspect live DMX channels"
                  onClick={() =>
                    onInspectDmx?.({ protocol: 'artnet', universe: f.universe, src: f.src })
                  }
                >
                  <span>
                    Art-Net U{f.universe} · {f.active ? `${f.rate} Hz` : 'Stopped'}
                  </span>
                  <span className="drawer-stream-act">DMX</span>
                </button>
              ))}
              {sacnFlows.map((f) => (
                <button
                  key={`s-${f.cid}-${f.universe}`}
                  type="button"
                  className="drawer-stream-btn mono"
                  title="Inspect live DMX channels"
                  onClick={() =>
                    onInspectDmx?.({ protocol: 'sacn', universe: f.universe, src: f.src, cid: f.cid })
                  }
                >
                  <span>
                    sACN U{f.universe} · prio {f.priority} · {f.active ? `${f.rate} Hz` : 'Stopped'}
                  </span>
                  <span className="drawer-stream-act">DMX</span>
                </button>
              ))}
              {oscFlows.map((f) => (
                <div key={`o-${f.port}`} className="mono">
                  OSC :{f.port} · {f.active ? `${f.rate} msg/s` : 'Quiet'} ({f.addresses.slice(0, 2).join(', ')})
                </div>
              ))}
            </div>
          </div>
        )}

        {dev && (dev.snmpName || dev.qlab || dev.citp || (dev.ndi && dev.ndi.length > 0)) && (
          <div className="drawer-section">
            <div className="hw-title">Discovery Metadata</div>
            <div className="drawer-kv">
              {dev.snmpName && (
                <>
                  <span>SNMP Name</span>
                  <span>{dev.snmpName}</span>
                </>
              )}
              {dev.qlab && (
                <>
                  <span>QLab</span>
                  <span>{dev.qlab}</span>
                </>
              )}
              {dev.ndi && dev.ndi.length > 0 && (
                <>
                  <span>NDI</span>
                  <span>{dev.ndi.join(', ')}</span>
                </>
              )}
              {dev.citp && (
                <>
                  <span>CITP</span>
                  <span>{dev.citp.name} ({dev.citp.kind})</span>
                </>
              )}
            </div>
          </div>
        )}

        {seenTags.length > 0 && (
          <div className="drawer-section">
            <div className="hw-title">Seen By</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
              {seenTags.map((t) => (
                <span key={t} className="badge badge-neutral">
                  {t}
                </span>
              ))}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
});

interface VendorOUIControlProps {
  macNorm: string | null;
  ouiPrefix: string | null;
  isRandomMac?: boolean;
  vendorText: string;
  exactOverride?: string;
  prefixOverride?: string;
  canEdit: boolean;
  onSave: (keysToClear: string[], targetKey: string | null, vendor: string) => void;
}

const VendorOUIControl: React.FC<VendorOUIControlProps> = ({
  macNorm,
  ouiPrefix,
  isRandomMac,
  vendorText,
  exactOverride,
  prefixOverride,
  canEdit,
  onSave,
}) => {
  const prefixAllowed = Boolean(
    ouiPrefix &&
      ouiPrefix !== '00:00:00' &&
      ouiPrefix !== 'ff:ff:ff' &&
      !isRandomMac,
  );
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(exactOverride || prefixOverride || '');
  const [usePrefix, setUsePrefix] = useState(prefixAllowed && !exactOverride);
  const isOverridden = Boolean(exactOverride || prefixOverride);

  if (!editing) {
    return (
      <span style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap', minWidth: 0 }}>
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{vendorText}</span>
        {isOverridden && (
          <span
            className="badge badge-info"
            style={{ fontSize: 9.5, padding: '1px 5px' }}
            title={
              exactOverride
                ? `Custom override for MAC ${macNorm}`
                : `Custom override for OUI prefix ${ouiPrefix}:*`
            }
          >
            {exactOverride ? 'MAC Override' : 'OUI Override'}
          </span>
        )}
        {canEdit && (
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            style={{ padding: '1px 5px', fontSize: 10.5 }}
            onClick={() => {
              setDraft(exactOverride || prefixOverride || '');
              setUsePrefix(prefixAllowed && !exactOverride);
              setEditing(true);
            }}
            title="Override OEM / mismatched IEEE OUI vendor name for this MAC or OUI prefix"
          >
            <Pencil size={10} />
            {isOverridden ? 'Edit' : 'Override'}
          </button>
        )}
      </span>
    );
  }

  const cleanDraft = draft.trim().slice(0, 64);

  const commit = () => {
    if (!macNorm) return;
    if (!cleanDraft && !isOverridden) {
      setEditing(false);
      return;
    }
    const applyPrefix = Boolean(usePrefix && prefixAllowed && ouiPrefix);
    const targetKey = applyPrefix ? ouiPrefix : macNorm;
    const clearKeys = applyPrefix
      ? [macNorm, ...(ouiPrefix ? [ouiPrefix] : [])]
      : [macNorm];
    onSave(clearKeys, cleanDraft ? targetKey : null, cleanDraft);
    setEditing(false);
  };

  const reset = () => {
    if (!macNorm) return;
    const clearKeys = exactOverride
      ? [macNorm]
      : ouiPrefix
        ? [macNorm, ouiPrefix]
        : [macNorm];
    onSave(clearKeys, null, '');
    setDraft('');
    setEditing(false);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 5, minWidth: 0 }}>
      <input
        type="text"
        className="input"
        style={{ fontSize: 11.5, padding: '4px 7px' }}
        placeholder="e.g. Custom Art-Net OEM..."
        value={draft}
        autoFocus
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            commit();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            setEditing(false);
          }
        }}
      />
      {prefixAllowed && ouiPrefix && (
        <label className="chk" style={{ fontSize: 11 }}>
          <input
            type="checkbox"
            checked={usePrefix}
            onChange={(e) => setUsePrefix(e.target.checked)}
          />
          <span>
            All <code className="mono">{ouiPrefix}:*</code> (OUI)
          </span>
        </label>
      )}
      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
        <button
          type="button"
          className="btn btn-sm btn-primary"
          disabled={!cleanDraft && !isOverridden}
          onClick={commit}
        >
          Save
        </button>
        {isOverridden && (
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={reset}
            title={
              exactOverride && prefixOverride
                ? 'Clear exact MAC override (keeps shared OUI prefix)'
                : 'Reset back to IEEE OUI vendor lookup'
            }
          >
            <RotateCcw size={10} /> Reset
          </button>
        )}
        <button
          type="button"
          className="btn btn-sm btn-ghost"
          onClick={() => setEditing(false)}
        >
          Cancel
        </button>
      </div>
    </div>
  );
};
