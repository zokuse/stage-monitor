import React, { useEffect, useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import type { ShowLayout } from '../../shared/types';
import { cardDimensions, rackRect, type MapCardModel } from './signalMapHelpers';
import type { MapSelection } from './InspectorPanel';

export interface SearchHit {
  key: string;
  title: string;
  subtitle: string;
  badge: string;
  selection: MapSelection;
  box: { x: number; y: number; w: number; h: number };
}

interface MapSearchModalProps {
  open: boolean;
  cards: MapCardModel[];
  layout: ShowLayout;
  onSelectHit: (hit: SearchHit) => void;
  onClose: () => void;
}

export const MapSearchModal: React.FC<MapSearchModalProps> = ({
  open,
  cards,
  layout,
  onSelectHit,
  onClose,
}) => {
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (open) setQuery('');
  }, [open]);

  const results = useMemo<SearchHit[]>(() => {
    const q = query.trim().toLowerCase();
    const list: SearchHit[] = [];

    for (const c of cards) {
      const pos = layout.cards[c.id] || { x: 40, y: 40 };
      const dim = cardDimensions(c.id, layout, c.dmxPorts?.length || 0);
      const name = layout.deviceLabels?.[c.id] || pos.customName || c.name;
      const unis = c.dmxPorts?.map((p) => `u${p.universe}`).join(' ') || '';
      const hay = `${name} ${c.ip} ${c.sub} ${c.device?.mac || ''} ${c.dept} ${unis}`.toLowerCase();
      if (!q || hay.includes(q)) {
        list.push({
          key: `card:${c.id}`,
          title: name,
          subtitle: `${c.ip}${c.device?.mac ? ` · ${c.device.mac}` : ''}`,
          badge: c.isPlanned ? 'PLANNED' : c.dept.toUpperCase(),
          selection: { kind: 'card', id: c.id },
          box: { x: pos.x, y: pos.y, w: dim.w, h: dim.h },
        });
      }
    }

    for (const r of layout.racks) {
      const rr = rackRect(r);
      if (!q || r.name.toLowerCase().includes(q)) {
        list.push({
          key: `rack:${r.id}`,
          title: r.name,
          subtitle: `${r.size}U Rack · ${r.units.length} unit(s)`,
          badge: 'RACK',
          selection: { kind: 'rack', id: r.id },
          box: rr,
        });
      }
      for (const u of r.units) {
        const uhay = `${u.name} ${u.linkedIp || ''} ${u.type} ${r.name}`.toLowerCase();
        if (!q || uhay.includes(q)) {
          list.push({
            key: `unit:${r.id}:${u.id}`,
            title: `${u.name} (${r.name})`,
            subtitle: u.linkedIp ? `${u.type} · ${u.linkedIp}` : u.type,
            badge: 'UNIT',
            selection: { kind: 'unit', rackId: r.id, unitId: u.id },
            box: rr,
          });
        }
      }
    }

    return list.slice(0, 16);
  }, [cards, layout, query]);

  if (!open) return null;

  return (
    <div className="shortcuts-backdrop" onClick={onClose}>
      <div
        className="search-modal"
        role="dialog"
        aria-label="Quick search Signal Map"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="search-modal-input-row">
          <Search size={15} color="var(--text-dim)" />
          <input
            type="text"
            className="search-modal-input"
            placeholder="Jump to device, IP, MAC, DMX universe (e.g. u1), or rack..."
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                onClose();
              } else if (e.key === 'Enter' && results[0]) {
                onSelectHit(results[0]);
              }
            }}
          />
          <kbd>Esc</kbd>
        </div>

        <div className="search-modal-list">
          {results.length === 0 ? (
            <div style={{ padding: 16, fontSize: 12.5, color: 'var(--text-muted)', textAlign: 'center' }}>
              No matching devices, racks, or universes.
            </div>
          ) : (
            results.map((hit) => (
              <button
                key={hit.key}
                type="button"
                className="search-modal-item"
                onClick={() => onSelectHit(hit)}
              >
                <div style={{ minWidth: 0, textAlign: 'left' }}>
                  <div style={{ fontWeight: 600, fontSize: 13 }}>{hit.title}</div>
                  <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                    {hit.subtitle}
                  </div>
                </div>
                <span className="badge badge-neutral">{hit.badge}</span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
