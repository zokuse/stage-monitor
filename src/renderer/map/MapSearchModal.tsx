import React, { useEffect, useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import type { ShowLayout } from '../../shared/types';
import { cardDimensions, getEndpointBounds, rackRect, type MapCardModel } from './signalMapHelpers';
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
  const [activeIdx, setActiveIdx] = useState(0);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIdx(0);
    }
  }, [open]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query]);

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

  const { items: results, totalCount } = useMemo<{ items: SearchHit[]; totalCount: number }>(() => {
    const q = query.trim().toLowerCase();
    const list: SearchHit[] = [];

    for (const c of cards) {
      if (layout.racks.some((r) => r.units.some((u) => u.linkedIp === c.id))) {
        continue;
      }
      const pos = layout.cards[c.id] || { x: 40, y: 40 };
      const dim = cardDimensions(c.id, layout, c.dmxPorts?.length || 0);
      const name = layout.deviceLabels?.[c.id] || pos.customName || c.name;
      const unis = c.dmxPorts?.map((p) => `u${p.universe}`).join(' ') || '';
      const isHidden = Boolean(layout.cards[c.id]?.hidden);
      const hay = `${name} ${c.ip} ${c.sub} ${c.device?.mac || ''} ${c.dept} ${unis} ${isHidden ? 'hidden' : ''}`.toLowerCase();
      if (!q || hay.includes(q)) {
        list.push({
          key: `card:${c.id}`,
          title: name,
          subtitle: `${c.ip}${c.device?.mac ? ` · ${c.device.mac}` : ''}${isHidden ? ' · Hidden' : ''}`,
          badge: isHidden ? 'HIDDEN' : c.isPlanned ? 'PLANNED' : c.dept.toUpperCase(),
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

    for (const z of layout.zones) {
      if (!q || z.name.toLowerCase().includes(q)) {
        list.push({
          key: `zone:${z.id}`,
          title: z.name,
          subtitle: `Zone (${z.w}×${z.h})`,
          badge: 'ZONE',
          selection: { kind: 'zone', id: z.id },
          box: { x: z.x, y: z.y, w: z.w, h: z.h },
        });
      }
    }

    for (const l of layout.labels) {
      if (!q || l.text.toLowerCase().includes(q)) {
        list.push({
          key: `label:${l.id}`,
          title: l.text,
          subtitle: 'Canvas Label',
          badge: 'LABEL',
          selection: { kind: 'label', id: l.id },
          box: { x: l.x, y: l.y, w: Math.max(100, l.text.length * 10), h: 32 },
        });
      }
    }

    const resolveEndpointLabel = (id: string): string => {
      const card = cards.find((item) => item.id === id);
      if (card) return layout.deviceLabels?.[card.id] || layout.cards[card.id]?.customName || card.name;
      for (const r of layout.racks) {
        if (r.id === id) return r.name;
        const unit = r.units.find((item) => item.id === id);
        if (unit) return `${unit.name} (${r.name})`;
      }
      return id;
    };

    for (const c of layout.cables) {
      const fromLabel = resolveEndpointLabel(c.fromId);
      const toLabel = resolveEndpointLabel(c.toId);
      const hay = `${c.label || ''} ${c.signal} ${fromLabel} ${toLabel} ${c.fromId} ${c.toId}`.toLowerCase();
      if (!q || hay.includes(q)) {
        const bFrom = getEndpointBounds(c.fromId, layout, cards);
        const bTo = getEndpointBounds(c.toId, layout, cards);
        const b = bFrom && bTo
          ? {
              x: Math.round(((bFrom.x + bFrom.w / 2) + (bTo.x + bTo.w / 2)) / 2) - 80,
              y: Math.round(((bFrom.y + bFrom.h / 2) + (bTo.y + bTo.h / 2)) / 2) - 40,
              w: 160,
              h: 80,
            }
          : bFrom || bTo || { x: 40, y: 40, w: 120, h: 60 };
        list.push({
          key: `cable:${c.id}`,
          title: c.label || `${c.signal.toUpperCase()} Cable`,
          subtitle: `${fromLabel}${c.fromPort ? ` P${c.fromPort}` : ''} → ${toLabel}${c.toPort ? ` P${c.toPort}` : ''}`,
          badge: 'CABLE',
          selection: { kind: 'cable', id: c.id },
          box: b,
        });
      }
    }

    return { items: list.slice(0, 16), totalCount: list.length };
  }, [cards, layout, query]);

  if (!open) return null;

  const clampedIdx = Math.min(activeIdx, Math.max(0, results.length - 1));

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
            placeholder="Jump to device, IP, MAC, DMX universe (u1), rack, zone, or cable..."
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                onClose();
              } else if (e.key === 'ArrowDown' && results.length > 0) {
                e.preventDefault();
                setActiveIdx((i) => (i + 1) % results.length);
              } else if (e.key === 'ArrowUp' && results.length > 0) {
                e.preventDefault();
                setActiveIdx((i) => (i - 1 + results.length) % results.length);
              } else if (e.key === 'Enter' && results[clampedIdx]) {
                onSelectHit(results[clampedIdx]);
              }
            }}
          />
          <kbd>Esc</kbd>
        </div>

        <div className="search-modal-list">
          {results.length === 0 ? (
            <div style={{ padding: 16, fontSize: 12.5, color: 'var(--text-muted)', textAlign: 'center' }}>
              No matching devices, racks, zones, cables, or universes.
            </div>
          ) : (
            <>
              {results.map((hit, idx) => (
                <button
                  key={hit.key}
                  type="button"
                  className={`search-modal-item ${idx === clampedIdx ? 'active' : ''}`}
                  onMouseEnter={() => setActiveIdx(idx)}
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
              ))}
              {totalCount > results.length && (
                <div style={{ padding: '6px 10px', fontSize: 11, color: 'var(--text-dim)', textAlign: 'center' }}>
                  Showing top {results.length} of {totalCount} matches — refine query to narrow down
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
