import React, { useMemo, useState } from 'react';
import { ExternalLink, Pin, PinOff, Search } from 'lucide-react';
import type { DiscoveredDevice } from '../../shared/types';

interface DeviceTableProps {
  devices: DiscoveredDevice[];
  onToggleWatch: (ip: string, watched: boolean) => void;
  onUpdateLabel: (ip: string, label: string) => void;
  onOpenWebUi?: (ip: string) => void;
}

type FilterMode = 'all' | 'issues' | 'watched' | 'offsubnet';

export const DeviceTable: React.FC<DeviceTableProps> = ({
  devices,
  onToggleWatch,
  onUpdateLabel,
  onOpenWebUi,
}) => {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<FilterMode>('all');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return devices.filter((d) => {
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
      return (
        d.ip.toLowerCase().includes(q) ||
        d.displayName.toLowerCase().includes(q) ||
        (d.mac || '').toLowerCase().includes(q) ||
        (d.vendor || '').toLowerCase().includes(q) ||
        d.department.toLowerCase().includes(q) ||
        d.label.toLowerCase().includes(q)
      );
    });
  }, [devices, filter, query]);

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
              Watched ({devices.filter((d) => d.watched).length})
            </button>
            <button
              type="button"
              className={`pill-btn ${filter === 'issues' ? 'active' : ''}`}
              onClick={() => setFilter('issues')}
            >
              Issues
            </button>
            <button
              type="button"
              className={`pill-btn ${filter === 'offsubnet' ? 'active' : ''}`}
              onClick={() => setFilter('offsubnet')}
            >
              Off-Subnet
            </button>
          </div>
        </div>

        <div style={{ position: 'relative' }}>
          <Search
            size={14}
            style={{
              position: 'absolute',
              left: 10,
              top: '50%',
              transform: 'translateY(-50%)',
              color: 'var(--text-dim)',
            }}
          />
          <input
            type="text"
            className="input"
            style={{ paddingLeft: 30, width: 250 }}
            placeholder="Filter IP, name, dept, MAC, vendor..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      </div>

      <div className="table-scroll">
        <table className="data-table">
          <thead>
            <tr>
              <th>IP Address</th>
              <th>Detected / Custom Name</th>
              <th>Dept</th>
              <th>MAC &amp; Flags</th>
              <th>Vendor</th>
              <th>Status</th>
              <th>Protocols</th>
              <th>Watch</th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={8} style={{ color: 'var(--text-muted)', textAlign: 'center', padding: 20 }}>
                  No devices match the current filter.
                </td>
              </tr>
            ) : (
              filtered.map((dev) => {
                const hasConflict = dev.macHistory.length > 1;
                const tags: string[] = [];
                if (dev.seenBy.artnetReply || dev.seenBy.artnetDmx) tags.push('Art-Net');
                if (dev.seenBy.sacn) tags.push('sACN');
                if (dev.seenBy.dante) tags.push('Dante');
                if (dev.seenBy.ptp) tags.push('PTP');
                if (dev.seenBy.osc || dev.seenBy.oscService) tags.push('OSC');
                if (dev.seenBy.ndi) tags.push('NDI');
                if (dev.seenBy.qlab) tags.push('QLab');
                if (dev.seenBy.citp) tags.push('CITP');
                if (dev.seenBy.psn) tags.push('PSN');
                if (dev.seenBy.snmp) tags.push('SNMP');
                if (dev.seenBy.ping) tags.push('Ping');
                if (dev.seenBy.arp) tags.push('ARP');

                return (
                  <tr key={dev.ip}>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span className="mono" style={{ fontWeight: 600 }}>
                          {dev.ip}
                        </span>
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
                        {dev.isSelf && <span className="badge badge-info">THIS PC</span>}
                        {!dev.onAnyAdapterSubnet && (
                          <span className="badge badge-warn">Off-Subnet</span>
                        )}
                        {hasConflict && <span className="badge badge-problem">IP Conflict</span>}
                      </div>
                    </td>
                    <td>
                      <input
                        type="text"
                        className="inline-label-input"
                        placeholder={dev.displayName || 'Add label...'}
                        defaultValue={dev.label || ''}
                        title={dev.displayName}
                        onBlur={(e) => {
                          if (e.target.value !== dev.label) {
                            onUpdateLabel(dev.ip, e.target.value);
                          }
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.currentTarget.blur();
                          }
                        }}
                      />
                      {!dev.label && dev.displayName && dev.displayName !== dev.ip && (
                        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                          {dev.displayName}
                        </div>
                      )}
                    </td>
                    <td>
                      <span className={`dept-tag dept-${dev.department}`}>{dev.department}</span>
                    </td>
                    <td>
                      <div className="mono" style={{ fontSize: 12 }}>
                        {dev.mac || '—'}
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
                    <td style={{ color: dev.vendor ? 'var(--text)' : 'var(--text-dim)' }}>
                      {dev.vendor || 'Unknown'}
                    </td>
                    <td>
                      {dev.online && !dev.danteOffline ? (
                        <span className="badge badge-ok">
                          Online{dev.latencyMs !== null ? ` · ${dev.latencyMs}ms` : ''}
                        </span>
                      ) : (
                        <span className="badge badge-problem">Offline</span>
                      )}
                    </td>
                    <td>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                        {tags.map((t) => (
                          <span key={t} className="badge badge-neutral">
                            {t}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td>
                      {!dev.isSelf && (
                        <button
                          type="button"
                          className={`btn btn-sm ${dev.watched ? 'btn-primary' : 'btn-ghost'}`}
                          onClick={() => onToggleWatch(dev.ip, !dev.watched)}
                        >
                          {dev.watched ? <PinOff size={13} /> : <Pin size={13} />}
                          {dev.watched ? 'Pinned' : 'Watch'}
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
