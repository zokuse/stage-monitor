import React from 'react';
import { ExternalLink, Pin, PinOff, Trash2, X } from 'lucide-react';
import type { MonitorSnapshot, ShowLayout } from '../../shared/types';
import { resolveDeptColors, type MapCardModel } from './signalMapHelpers';
import { DeviceIcon } from './DeviceIcons';

interface DeviceDrawerProps {
  card: MapCardModel | null;
  snapshot: MonitorSnapshot;
  layout: ShowLayout;
  onClose: () => void;
  onToggleWatch: (ip: string, watched: boolean) => void;
  onUpdateLabel: (ip: string, label: string) => void;
  onOpenWebUi: (ip: string) => void;
  onRemovePlannedDevice: (ip: string) => void;
}

export const DeviceDrawer: React.FC<DeviceDrawerProps> = React.memo(({
  card,
  snapshot,
  layout,
  onClose,
  onToggleWatch,
  onUpdateLabel,
  onOpenWebUi,
  onRemovePlannedDevice,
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
              {cl?.customName || card.name}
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
                onBlur={(e) => onUpdateLabel(card.ip, e.target.value)}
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

        {dev && (
          <div className="drawer-section">
            <div className="hw-title">Network Identity</div>
            <div className="drawer-kv">
              <span>MAC Address</span>
              <span className="mono">
                {dev.mac || '—'}
                {dev.isRandomMac ? ' (Private)' : ''}
              </span>
              <span>Vendor (OUI)</span>
              <span>{dev.vendor || 'Unknown'}</span>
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
        )}

        {dev?.artnet && (
          <div className="drawer-section">
            <div className="hw-title">Art-Net Node</div>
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
            {dev.artnet.ports.length > 0 && (
              <div className="dmx-port-pills" style={{ marginTop: 8 }}>
                {dev.artnet.ports.map((p, idx) => (
                  <span
                    key={`${p.bindIndex}-${idx}`}
                    className={`dmx-pill ${p.merging ? 'merge' : p.outputActive ? 'active' : ''}`}
                  >
                    P{idx + 1} · Out U{p.outUniverse}
                    {p.merging ? ' (Merge)' : p.outputActive ? ' (Active)' : ''}
                  </span>
                ))}
              </div>
            )}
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

        {(artFlows.length > 0 || sacnFlows.length > 0 || oscFlows.length > 0) && (
          <div className="drawer-section">
            <div className="hw-title">Active Streams</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
              {artFlows.map((f) => (
                <div key={`a-${f.universe}`} className="mono">
                  Art-Net U{f.universe} · {f.active ? `${f.rate} Hz` : 'Stopped'}
                </div>
              ))}
              {sacnFlows.map((f) => (
                <div key={`s-${f.cid}-${f.universe}`} className="mono">
                  sACN U{f.universe} · prio {f.priority} · {f.active ? `${f.rate} Hz` : 'Stopped'}
                </div>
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
