import React, { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Crosshair, ExternalLink, Pin, PinOff, Search, X } from 'lucide-react';
import type { ArtNetFlow, DiscoveredDevice, DmxSubscription, SacnFlow } from '../../shared/types';

interface DeviceTableProps {
  devices: DiscoveredDevice[];
  artnetFlows?: ArtNetFlow[];
  sacnFlows?: SacnFlow[];
  initialQuerySeed?: { query: string; seq: number } | null;
  onToggleWatch: (ip: string, watched: boolean) => void;
  onUpdateLabel: (ip: string, label: string) => void;
  onOpenWebUi?: (ip: string) => void;
  onLocateOnMap?: (ip: string) => void;
  onInspectDmx?: (sub: DmxSubscription) => void;
}

type FilterMode = 'all' | 'issues' | 'watched' | 'offsubnet';
type SortKey = 'default' | 'ip' | 'name' | 'dept' | 'vendor' | 'status';

function compareIpv4(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 4; i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff;
  }
  return a.localeCompare(b);
}

function deviceProtocolTags(d: DiscoveredDevice): { showTags: string[]; discoveryTags: string[]; allTags: string[] } {
  const showTags: string[] = [];
  if (d.seenBy.artnetReply || d.seenBy.artnetDmx) showTags.push('Art-Net');
  if (d.seenBy.artTc) showTags.push('Art-Net TC');
  if (d.seenBy.sacn) showTags.push('sACN');
  if (d.seenBy.kinet) showTags.push('KiNET');
  if (d.seenBy.dante) showTags.push('Dante');
  if (d.seenBy.ptp) showTags.push('PTP');
  if (d.seenBy.sap) showTags.push('AES67');
  if (d.seenBy.osc || d.seenBy.oscService) showTags.push('OSC');
  if (d.seenBy.ndi) showTags.push('NDI');
  if (d.seenBy.qlab) showTags.push('QLab');
  if (d.seenBy.citp) showTags.push('CITP');
  if (d.seenBy.psn) showTags.push('PSN');
  if (d.seenBy.netMidi) showTags.push('MIDI');
  if (d.seenBy.snmp) showTags.push('SNMP');
  const discoveryTags: string[] = [];
  if (d.seenBy.ping) discoveryTags.push('Ping');
  if (d.seenBy.arp) discoveryTags.push('ARP');
  return { showTags, discoveryTags, allTags: [...showTags, ...discoveryTags] };
}

export const DeviceTable: React.FC<DeviceTableProps> = ({
  devices,
  artnetFlows = [],
  sacnFlows = [],
  initialQuerySeed,
  onToggleWatch,
  onUpdateLabel,
  onOpenWebUi,
  onLocateOnMap,
  onInspectDmx,
}) => {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<FilterMode>('all');
  const [sort, setSort] = useState<{ key: SortKey; dir: 'asc' | 'desc' }>({
    key: 'default',
    dir: 'asc',
  });

  useEffect(() => {
    if (!initialQuerySeed) return;
    setFilter('all');
    setQuery(initialQuerySeed.query);
  }, [initialQuerySeed]);

  const dmxByIp = useMemo(() => {
    const map = new Map<string, DmxSubscription>();
    for (const f of artnetFlows) {
      const existing = map.get(f.src);
      if (!existing || f.active) {
        map.set(f.src, { protocol: 'artnet', universe: f.universe, src: f.src });
      }
    }
    for (const f of sacnFlows) {
      if (!map.has(f.src)) {
        map.set(f.src, { protocol: 'sacn', universe: f.universe, src: f.src, cid: f.cid });
      }
    }
    return map;
  }, [artnetFlows, sacnFlows]);

  const counts = useMemo(() => {
    let watched = 0;
    let issues = 0;
    let offsubnet = 0;
    for (const d of devices) {
      if (d.watched) watched++;
      if (d.macHistory.length > 1 || !d.onAnyAdapterSubnet || !d.online || Boolean(d.danteOffline)) {
        issues++;
      }
      if (!d.onAnyAdapterSubnet) offsubnet++;
    }
    return { watched, issues, offsubnet };
  }, [devices]);

  const toggleSort = (key: SortKey) => {
    setSort((prev) => {
      if (prev.key === key) {
        return { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' };
      }
      return { key, dir: 'asc' };
    });
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = devices.filter((d) => {
      if (filter === 'issues') {
        const hasIssue =
          d.macHistory.length > 1 || !d.onAnyAdapterSubnet || !d.online || Boolean(d.danteOffline);
        if (!hasIssue) return false;
      } else if (filter === 'watched') {
        if (!d.watched) return false;
      } else if (filter === 'offsubnet') {
        if (d.onAnyAdapterSubnet) return false;
      }

      if (!q) return true;
      const { allTags } = deviceProtocolTags(d);
      const isOnline = d.online && !d.danteOffline;
      const statusText = [
        isOnline ? 'online' : 'offline',
        d.danteOffline ? 'dante offline' : '',
        d.macHistory.length > 1 ? 'ip conflict' : '',
        !d.onAnyAdapterSubnet ? 'off-subnet' : '',
      ].join(' ');
      return (
        d.ip.toLowerCase().includes(q) ||
        d.displayName.toLowerCase().includes(q) ||
        (d.mac || '').toLowerCase().includes(q) ||
        (d.vendor || '').toLowerCase().includes(q) ||
        d.department.toLowerCase().includes(q) ||
        d.label.toLowerCase().includes(q) ||
        allTags.some((t) => t.toLowerCase().includes(q)) ||
        statusText.includes(q)
      );
    });

    if (sort.key === 'default') return list;
    const sign = sort.dir === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      switch (sort.key) {
        case 'ip':
          return compareIpv4(a.ip, b.ip) * sign;
        case 'name':
          return (a.label || a.displayName).localeCompare(b.label || b.displayName) * sign;
        case 'dept':
          return a.department.localeCompare(b.department) * sign;
        case 'vendor':
          return (a.vendor || '').localeCompare(b.vendor || '') * sign;
        case 'status': {
          const sa = a.online && !a.danteOffline ? 1 : 0;
          const sb = b.online && !b.danteOffline ? 1 : 0;
          if (sa !== sb) return (sa - sb) * sign; // Offline first on first click (asc)
          return ((a.latencyMs ?? 99999) - (b.latencyMs ?? 99999)) * sign;
        }
        default:
          return 0;
      }
    });
  }, [devices, filter, query, sort]);

  const sortIcon = (key: SortKey) => {
    if (sort.key !== key) return null;
    return sort.dir === 'asc' ? <ArrowUp size={11} /> : <ArrowDown size={11} />;
  };

  return (
    <div className="panel-card">
      <div className="table-toolbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <h2 style={{ margin: 0 }}>Discovered Devices ({filtered.length})</h2>
          <div className="filter-pills">
            <button
              type="button"
              className={`pill-btn ${filter === 'all' ? 'active' : ''}`}
              onClick={() => setFilter('all')}
            >
              All ({devices.length})
            </button>
            <button
              type="button"
              className={`pill-btn ${filter === 'watched' ? 'active' : ''}`}
              onClick={() => setFilter('watched')}
            >
              Pinned ({counts.watched})
            </button>
            <button
              type="button"
              className={`pill-btn ${filter === 'issues' ? 'active' : ''} ${counts.issues > 0 ? 'has-issues' : ''}`}
              onClick={() => setFilter('issues')}
            >
              Issues ({counts.issues})
            </button>
            <button
              type="button"
              className={`pill-btn ${filter === 'offsubnet' ? 'active' : ''} ${counts.offsubnet > 0 ? 'has-warn' : ''}`}
              onClick={() => setFilter('offsubnet')}
            >
              Off-Subnet ({counts.offsubnet})
            </button>
          </div>
        </div>

        <div className="device-search-wrap">
          <Search size={14} color="var(--text-dim)" />
          <input
            type="text"
            className="input-bare device-search-input"
            placeholder="Filter IP, name, protocol, status..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              style={{ padding: '2px 5px' }}
              onClick={() => setQuery('')}
              aria-label="Clear filter"
            >
              <X size={12} />
            </button>
          )}
        </div>
      </div>

      <div className="table-scroll">
        <table className="data-table">
          <thead>
            <tr>
              <th>
                <button type="button" className="th-sort-btn" onClick={() => toggleSort('ip')}>
                  IP Address {sortIcon('ip')}
                </button>
              </th>
              <th>
                <button type="button" className="th-sort-btn" onClick={() => toggleSort('name')}>
                  Name {sortIcon('name')}
                </button>
              </th>
              <th>
                <button type="button" className="th-sort-btn" onClick={() => toggleSort('dept')}>
                  Dept {sortIcon('dept')}
                </button>
              </th>
              <th>
                <button type="button" className="th-sort-btn" onClick={() => toggleSort('vendor')}>
                  Hardware {sortIcon('vendor')}
                </button>
              </th>
              <th>
                <button type="button" className="th-sort-btn" onClick={() => toggleSort('status')}>
                  Status {sortIcon('status')}
                </button>
              </th>
              <th>Protocols</th>
              <th>Pin</th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={7} style={{ color: 'var(--text-muted)', textAlign: 'center', padding: 20 }}>
                  No devices match the current filter.
                </td>
              </tr>
            ) : (
              filtered.map((dev) => {
                const hasConflict = dev.macHistory.length > 1;
                const { showTags, discoveryTags } = deviceProtocolTags(dev);
                const visibleTags = showTags.length > 0 ? showTags : discoveryTags;
                const dmxSub = dmxByIp.get(dev.ip);

                const showDetectedSub =
                  Boolean(dev.label) &&
                  Boolean(dev.displayName) &&
                  dev.displayName !== dev.ip &&
                  dev.displayName !== dev.label;

                return (
                  <tr key={dev.ip}>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'nowrap' }}>
                        <span className="mono" style={{ fontWeight: 600, whiteSpace: 'nowrap' }}>
                          {dev.ip}
                        </span>
                        {onLocateOnMap && (
                          <button
                            type="button"
                            className="icon-link-btn"
                            onClick={() => onLocateOnMap(dev.ip)}
                            title={`Locate ${dev.displayName || dev.ip} on Signal Map`}
                            aria-label={`Locate ${dev.ip} on Signal Map`}
                          >
                            <Crosshair size={12} />
                          </button>
                        )}
                        {!dev.isSelf && onOpenWebUi && (
                          <button
                            type="button"
                            className="icon-link-btn"
                            onClick={() => onOpenWebUi(dev.ip)}
                            title={`Open http://${dev.ip}`}
                            aria-label={`Open web UI for ${dev.ip}`}
                          >
                            <ExternalLink size={12} />
                          </button>
                        )}
                      </div>
                      {(dev.isSelf || !dev.onAnyAdapterSubnet || hasConflict) && (
                        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: 4 }}>
                          {dev.isSelf && <span className="badge badge-info">THIS PC</span>}
                          {!dev.onAnyAdapterSubnet && (
                            <span className="badge badge-warn">Off-Subnet</span>
                          )}
                          {hasConflict && <span className="badge badge-problem">IP Conflict</span>}
                        </div>
                      )}
                    </td>
                    <td>
                      <input
                        key={`${dev.ip}:${dev.label || ''}`}
                        type="text"
                        className="inline-label-input"
                        placeholder={dev.displayName || 'Add label...'}
                        defaultValue={dev.label || ''}
                        title={dev.displayName}
                        onBlur={(e) => {
                          const trimmed = e.target.value.trim();
                          if (trimmed !== (dev.label || '').trim()) {
                            onUpdateLabel(dev.ip, trimmed);
                          }
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.currentTarget.blur();
                          } else if (e.key === 'Escape') {
                            e.preventDefault();
                            e.currentTarget.value = dev.label || '';
                            e.currentTarget.blur();
                          }
                        }}
                      />
                      {showDetectedSub && (
                        <div style={{ fontSize: 11, color: 'var(--text-muted)', paddingLeft: 7 }}>
                          {dev.displayName}
                        </div>
                      )}
                    </td>
                    <td>
                      <span className={`dept-tag dept-${dev.department}`}>{dev.department}</span>
                    </td>
                    <td>
                      <div style={{ color: dev.vendor ? 'var(--text)' : 'var(--text-dim)', fontSize: 12.5 }}>
                        {dev.vendor || '—'}
                      </div>
                      <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                        {dev.mac || 'No MAC'}
                      </div>
                      {hasConflict && (
                        <div style={{ fontSize: 11, color: '#fca5a5' }}>
                          Also: {dev.macHistory.filter((m) => m !== dev.mac).join(', ')}
                        </div>
                      )}
                      {dev.isRandomMac && (
                        <span className="badge badge-neutral" style={{ marginTop: 3 }}>
                          Private MAC
                        </span>
                      )}
                    </td>
                    <td>
                      {dev.online && !dev.danteOffline ? (
                        <span className="badge badge-ok">
                          Online{dev.latencyMs !== null ? ` · ${dev.latencyMs}ms` : ''}
                        </span>
                      ) : (
                        <span className="badge badge-problem">
                          {dev.danteOffline
                            ? 'Dante offline'
                            : dev.missedProbes > 0
                              ? `Offline (${dev.missedProbes})`
                              : 'Offline'}
                        </span>
                      )}
                    </td>
                    <td>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, alignItems: 'center' }}>
                        {visibleTags.map((t) => (
                          <span key={t} className="badge badge-neutral">
                            {t}
                          </span>
                        ))}
                        {dmxSub && onInspectDmx && (
                          <button
                            type="button"
                            className="pill-btn"
                            style={{ padding: '1px 7px', fontSize: 11 }}
                            onClick={() => onInspectDmx(dmxSub)}
                            title={`Inspect ${dmxSub.protocol === 'artnet' ? 'Art-Net' : 'sACN'} Universe ${dmxSub.universe}`}
                          >
                            DMX U{dmxSub.universe}
                          </button>
                        )}
                      </div>
                    </td>
                    <td>
                      {!dev.isSelf && (
                        <button
                          type="button"
                          className={`btn btn-sm ${dev.watched ? 'btn-primary' : 'btn-ghost'}`}
                          onClick={() => onToggleWatch(dev.ip, !dev.watched)}
                          title="Pin as critical device — highlights card on Signal Map & escalates offline alerts"
                        >
                          {dev.watched ? <PinOff size={13} /> : <Pin size={13} />}
                          {dev.watched ? 'Pinned' : 'Pin'}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
