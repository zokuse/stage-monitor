import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  ExternalLink,
  Eye,
  EyeOff,
  Pin,
  PinOff,
  RotateCcw,
  Trash2,
  Zap,
} from 'lucide-react';
import type {
  CableSignal,
  MapLabel,
  MonitorSnapshot,
  RackLayout,
  ShowLayout,
  SwitchState,
} from '../../shared/types';
import {
  CABLE_SIGNALS,
  isSwitchTelemetryLive,
  SWATCH_COLORS,
  SWITCH_MODELS,
  switchModelSupportsHttpPoll,
  switchModelSupportsSnmp,
  type MapCardModel,
} from './signalMapHelpers';

export type MapSelection =
  | { kind: 'card'; id: string }
  | { kind: 'zone'; id: string }
  | { kind: 'rack'; id: string }
  | { kind: 'unit'; rackId: string; unitId: string }
  | { kind: 'port'; rackId: string; unitId: string; portNum: number }
  | { kind: 'cable'; id: string }
  | { kind: 'label'; id: string }
  | null;

interface InspectorPanelProps {
  selection: MapSelection;
  layout: ShowLayout;
  snapshot: MonitorSnapshot;
  cards: MapCardModel[];
  editing: boolean;
  onClose: () => void;
  onCommitLayout: (next: ShowLayout, recordHistory?: boolean) => void;
  onUpdateLayoutFromLatest?: (
    updater: (cur: ShowLayout) => ShowLayout | null,
    recordHistory?: boolean,
  ) => void;
  onToggleWatch: (ip: string, watched: boolean) => void;
  onUpdateLabel: (ip: string, label: string) => void;
  onOpenWebUi?: (ip: string) => void;
  onStartWireFrom: (id: string, portNum?: number) => void;
  onDeleteSelection: () => void;
  onRemovePlannedDevice: (ip: string) => void;
}

interface UnitNetworkInputsProps {
  linkedIp: string;
  community: string;
  isSnmpSwitch: boolean;
  isHttpSwitch: boolean;
  httpUser: string;
  httpPass: string;
  onCommitPatch: (patch: Record<string, unknown>) => void;
}

const UnitNetworkInputs: React.FC<UnitNetworkInputsProps> = ({
  linkedIp,
  community,
  isSnmpSwitch,
  isHttpSwitch,
  httpUser,
  httpPass,
  onCommitPatch,
}) => {
  const [ipDraft, setIpDraft] = useState(linkedIp);
  const [commDraft, setCommDraft] = useState(community);
  const [userDraft, setUserDraft] = useState(httpUser);
  const [passDraft, setPassDraft] = useState(httpPass);
  const [showPass, setShowPass] = useState(false);
  const [ipError, setIpError] = useState<string | null>(null);
  const skipNextBlurRef = useRef(false);

  const draftsRef = useRef({
    ipDraft,
    commDraft,
    userDraft,
    passDraft,
    linkedIp,
    community,
    httpUser,
    httpPass,
    isSnmpSwitch,
    isHttpSwitch,
    onCommitPatch,
  });

  useEffect(() => {
    setIpDraft(linkedIp);
    setIpError(null);
  }, [linkedIp]);

  useEffect(() => {
    setCommDraft(community);
  }, [community]);

  useEffect(() => {
    setUserDraft(httpUser);
  }, [httpUser]);

  useEffect(() => {
    setPassDraft(httpPass);
  }, [httpPass]);

  draftsRef.current = {
    ipDraft,
    commDraft,
    userDraft,
    passDraft,
    linkedIp,
    community,
    httpUser,
    httpPass,
    isSnmpSwitch,
    isHttpSwitch,
    onCommitPatch,
  };

  useEffect(() => {
    const ref = draftsRef;
    return () => {
      const d = ref.current;
      const patch: Record<string, unknown> = {};
      const trimmedIp = d.ipDraft.trim();
      if (trimmedIp !== d.linkedIp) {
        if (!trimmedIp && d.linkedIp) {
          patch.linkedIp = undefined;
        } else {
          const parts = trimmedIp.split('.');
          const valid =
            parts.length === 4 &&
            parts.every((p) => /^\d+$/.test(p) && Number(p) >= 0 && Number(p) <= 255);
          if (valid) {
            patch.linkedIp = trimmedIp;
          }
        }
      }
      if (d.isSnmpSwitch && d.commDraft !== d.community) {
        patch.community = d.commDraft;
      }
      if (d.isHttpSwitch && (d.userDraft !== d.httpUser || d.passDraft !== d.httpPass)) {
        patch.httpUser = d.userDraft.trim() || undefined;
        patch.httpPass = d.passDraft || undefined;
      }
      if (Object.keys(patch).length > 0) {
        d.onCommitPatch(patch);
      }
    };
  }, []);

  const commitIp = () => {
    const trimmed = ipDraft.trim();
    if (!trimmed) {
      setIpError(null);
      if (linkedIp) onCommitPatch({ linkedIp: undefined });
      return;
    }
    const parts = trimmed.split('.');
    const valid =
      parts.length === 4 &&
      parts.every((p) => /^\d+$/.test(p) && Number(p) >= 0 && Number(p) <= 255);
    if (!valid) {
      setIpError('Invalid IPv4 address');
      setIpDraft(linkedIp);
      draftsRef.current.ipDraft = linkedIp;
      return;
    }
    setIpError(null);
    if (trimmed !== linkedIp) {
      onCommitPatch({ linkedIp: trimmed });
    }
  };

  const commitComm = () => {
    if (commDraft !== community) {
      onCommitPatch({ community: commDraft });
    }
  };

  const commitHttp = (nextUser = userDraft, nextPass = passDraft) => {
    if (nextUser !== httpUser || nextPass !== httpPass) {
      onCommitPatch({
        httpUser: nextUser.trim() || undefined,
        httpPass: nextPass || undefined,
      });
    }
  };

  return (
    <>
      <label className="field" style={{ gap: 3 }}>
        <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>Device IP Address</span>
        <input
          type="text"
          className="input mono"
          placeholder="Or enter Device IP manually..."
          value={ipDraft}
          onChange={(e) => {
            setIpError(null);
            setIpDraft(e.target.value);
          }}
          onBlur={() => {
            if (skipNextBlurRef.current) {
              skipNextBlurRef.current = false;
              return;
            }
            commitIp();
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              commitIp();
              skipNextBlurRef.current = true;
              e.currentTarget.blur();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              skipNextBlurRef.current = true;
              setIpError(null);
              setIpDraft(linkedIp);
              draftsRef.current.ipDraft = linkedIp;
              e.currentTarget.blur();
            }
          }}
        />
      </label>
      {ipError && <div style={{ fontSize: 11, color: '#fca5a5' }}>{ipError}</div>}
      {isSnmpSwitch && (
        <label className="field" style={{ gap: 3 }}>
          <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>SNMP Community</span>
          <input
            type="text"
            className="input mono"
            placeholder="public"
            value={commDraft}
            onChange={(e) => setCommDraft(e.target.value)}
            onBlur={() => {
              if (skipNextBlurRef.current) {
                skipNextBlurRef.current = false;
                return;
              }
              commitComm();
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                commitComm();
                skipNextBlurRef.current = true;
                e.currentTarget.blur();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                skipNextBlurRef.current = true;
                setCommDraft(community);
                draftsRef.current.commDraft = community;
                e.currentTarget.blur();
              }
            }}
          />
        </label>
      )}
      {isHttpSwitch && (
        <>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <label className="field" style={{ gap: 3 }}>
              <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>Web UI User</span>
              <input
                type="text"
                className="input mono"
                placeholder="admin"
                value={userDraft}
                onChange={(e) => setUserDraft(e.target.value)}
                onBlur={() => {
                  if (skipNextBlurRef.current) {
                    skipNextBlurRef.current = false;
                    return;
                  }
                  commitHttp();
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    commitHttp();
                    skipNextBlurRef.current = true;
                    e.currentTarget.blur();
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    skipNextBlurRef.current = true;
                    setUserDraft(httpUser);
                    draftsRef.current.userDraft = httpUser;
                    e.currentTarget.blur();
                  }
                }}
              />
            </label>
            <label className="field" style={{ gap: 3 }}>
              <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>Web UI Password</span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <input
                  type={showPass ? 'text' : 'password'}
                  className="input mono"
                  style={{ flex: 1, minWidth: 0 }}
                  placeholder="Password"
                  value={passDraft}
                  onChange={(e) => setPassDraft(e.target.value)}
                  onBlur={() => {
                    if (skipNextBlurRef.current) {
                      skipNextBlurRef.current = false;
                      return;
                    }
                    commitHttp();
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      commitHttp();
                      skipNextBlurRef.current = true;
                      e.currentTarget.blur();
                    } else if (e.key === 'Escape') {
                      e.preventDefault();
                      skipNextBlurRef.current = true;
                      setPassDraft(httpPass);
                      draftsRef.current.passDraft = httpPass;
                      e.currentTarget.blur();
                    }
                  }}
                />
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  style={{ padding: '4px 6px' }}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => setShowPass((s) => !s)}
                  aria-label={showPass ? 'Hide password' : 'Show password'}
                  title={showPass ? 'Hide password' : 'Show password'}
                >
                  {showPass ? <EyeOff size={12} /> : <Eye size={12} />}
                </button>
              </div>
            </label>
          </div>
          <p style={{ margin: 0, fontSize: 11, color: 'var(--text-dim)' }}>
            Enter Web UI password and press Enter/tab out to poll 5-port link speed &amp; errors over HTTP.
          </p>
        </>
      )}
    </>
  );
};

export const InspectorPanel: React.FC<InspectorPanelProps> = ({
  selection,
  layout,
  snapshot,
  cards,
  editing,
  onClose,
  onCommitLayout,
  onUpdateLayoutFromLatest,
  onToggleWatch,
  onUpdateLabel,
  onOpenWebUi,
  onStartWireFrom,
  onDeleteSelection,
  onRemovePlannedDevice,
}) => {
  if (!selection) return null;

  const renderHeader = (title: string, canDelete = false) => (
    <div className="inspector-head">
      <strong style={{ fontSize: 13 }}>{title}</strong>
      <div style={{ display: 'flex', gap: 4 }}>
        {canDelete && editing && (
          <button
            type="button"
            className="btn btn-sm btn-danger"
            onClick={onDeleteSelection}
            title="Delete"
          >
            <Trash2 size={12} />
          </button>
        )}
        <button type="button" className="btn btn-sm btn-ghost" onClick={onClose}>
          ×
        </button>
      </div>
    </div>
  );

  if (selection.kind === 'card') {
    const card = cards.find((c) => c.id === selection.id);
    if (!card) return null;
    const cl = layout.cards[card.id] || { x: 40, y: 40 };

    return (
      <div className="inspector-popover" onMouseDown={(e) => e.stopPropagation()}>
        {renderHeader(layout.deviceLabels?.[card.ip] || cl.customName || card.name)}
        <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 8 }}>
          {card.ip}
          {card.device?.mac ? ` · ${card.device.mac}` : ''}
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {((card.device && !card.isSelf) || card.isPlanned) && (
            <input
              key={`${card.ip}:${layout.deviceLabels?.[card.ip] || card.device?.label || cl.customName || ''}`}
              type="text"
              className="input"
              placeholder="Custom device label..."
              defaultValue={layout.deviceLabels?.[card.ip] || card.device?.label || cl.customName || ''}
              onBlur={(e) => {
                const trimmed = e.target.value.trim();
                const prev = (layout.deviceLabels?.[card.ip] || card.device?.label || cl.customName || '').trim();
                if (trimmed !== prev) onUpdateLabel(card.ip, trimmed);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur();
              }}
            />
          )}

          {card.isPlanned && (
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
          )}

          {card.device && !card.isSelf && (
            <button
              type="button"
              className={`btn btn-sm ${card.device.watched ? 'btn-primary' : ''}`}
              onClick={() => onToggleWatch(card.ip, !card.device?.watched)}
              title="Pin as critical device — highlights card on Signal Map & escalates offline alerts"
            >
              {card.device.watched ? <PinOff size={13} /> : <Pin size={13} />}
              {card.device.watched ? 'Unpin' : 'Pin Critical'}
            </button>
          )}

          {editing && (
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                type="button"
                className="btn btn-sm"
                style={{ flex: 1 }}
                onClick={() => onStartWireFrom(card.id)}
              >
                <Zap size={13} /> Wire Cable
              </button>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => {
                  onCommitLayout({
                    ...layout,
                    cards: { ...layout.cards, [card.id]: { ...cl, hidden: true } },
                  });
                  onClose();
                }}
                title="Hide card (Auto-arrange unhides all cards)"
              >
                <EyeOff size={13} /> Hide
              </button>
            </div>
          )}

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 12 }}>
            <span style={{ color: 'var(--text-muted)' }}>Card Size</span>
            <div className="filter-pills">
              {[
                { label: 'S', val: 0.85 },
                { label: 'M', val: 1 },
                { label: 'L', val: 1.22 },
              ].map((opt) => (
                <button
                  key={opt.label}
                  type="button"
                  className={`pill-btn ${(cl.size || 1) === opt.val ? 'active' : ''}`}
                  onClick={() =>
                    onCommitLayout({
                      ...layout,
                      cards: { ...layout.cards, [card.id]: { ...cl, size: opt.val } },
                    })
                  }
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', gap: 5, alignItems: 'center' }}>
              {SWATCH_COLORS.map((col) => (
                <button
                  key={col}
                  type="button"
                  className={`swatch-btn ${(cl.color || '').toLowerCase() === col.toLowerCase() ? 'active' : ''}`}
                  style={{ background: col }}
                  onClick={() =>
                    onCommitLayout({
                      ...layout,
                      cards: { ...layout.cards, [card.id]: { ...cl, color: col } },
                    })
                  }
                />
              ))}
              {cl.color && (
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  style={{ padding: '2px 5px', fontSize: 10.5 }}
                  title="Reset to department color"
                  onClick={() => {
                    const { color: _c, ...rest } = cl;
                    onCommitLayout({
                      ...layout,
                      cards: { ...layout.cards, [card.id]: rest },
                    });
                  }}
                >
                  <RotateCcw size={11} />
                </button>
              )}
              <input
                type="color"
                value={cl.color || '#38BDF8'}
                onChange={(e) =>
                  onCommitLayout(
                    {
                      ...layout,
                      cards: { ...layout.cards, [card.id]: { ...cl, color: e.target.value } },
                    },
                    false,
                  )
                }
                title="Custom color"
                style={{ width: 22, height: 22, border: 'none', background: 'none', padding: 0, cursor: 'pointer' }}
              />
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (selection.kind === 'zone') {
    const z = layout.zones.find((x) => x.id === selection.id);
    if (!z) return null;
    return (
      <div className="inspector-popover" onMouseDown={(e) => e.stopPropagation()}>
        {renderHeader(`Zone: ${z.name}`, true)}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <input
            type="text"
            className="input"
            value={z.name}
            onChange={(e) =>
              onCommitLayout(
                {
                  ...layout,
                  zones: layout.zones.map((item) =>
                    item.id === z.id ? { ...item, name: e.target.value } : item,
                  ),
                },
                false,
              )
            }
          />
          <div style={{ display: 'flex', gap: 5, alignItems: 'center' }}>
            {SWATCH_COLORS.map((col) => (
              <button
                key={col}
                type="button"
                className={`swatch-btn ${z.color.toLowerCase() === col.toLowerCase() ? 'active' : ''}`}
                style={{ background: col }}
                onClick={() =>
                  onCommitLayout({
                    ...layout,
                    zones: layout.zones.map((item) =>
                      item.id === z.id ? { ...item, color: col } : item,
                    ),
                  })
                }
              />
            ))}
            <input
              type="color"
              value={z.color}
              onChange={(e) =>
                onCommitLayout(
                  {
                    ...layout,
                    zones: layout.zones.map((item) =>
                      item.id === z.id ? { ...item, color: e.target.value } : item,
                    ),
                  },
                  false,
                )
              }
              style={{ width: 22, height: 22, border: 'none', background: 'none', padding: 0, cursor: 'pointer' }}
            />
          </div>
        </div>
      </div>
    );
  }

  if (selection.kind === 'rack') {
    const r = layout.racks.find((x) => x.id === selection.id);
    if (!r) return null;
    const updateRack = (patch: Partial<RackLayout>, rec = true) =>
      onCommitLayout(
        { ...layout, racks: layout.racks.map((item) => (item.id === r.id ? { ...item, ...patch } : item)) },
        rec,
      );

    return (
      <div className="inspector-popover" onMouseDown={(e) => e.stopPropagation()}>
        {renderHeader(`Rack: ${r.name}`, true)}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <input
            type="text"
            className="input"
            value={r.name}
            onChange={(e) => updateRack({ name: e.target.value }, false)}
          />
          <label className="field">
            <span>Rack Height (U)</span>
            <select
              className="select"
              value={r.size}
              onChange={(e) => updateRack({ size: Number(e.target.value) })}
            >
              {[1, 2, 3, 4, 6, 8, 10, 12, 16, 20, 24]
                .concat(r.size && ![1, 2, 3, 4, 6, 8, 10, 12, 16, 20, 24].includes(r.size) ? [r.size] : [])
                .filter((u) => u >= r.units.length || u === r.size)
                .sort((a, b) => a - b)
                .map((u) => (
                  <option key={u} value={u} disabled={u < r.units.length}>
                    {u}U
                  </option>
                ))}
            </select>
          </label>
        </div>
      </div>
    );
  }

  if (selection.kind === 'unit') {
    const r = layout.racks.find((x) => x.id === selection.rackId);
    const uIdx = r?.units.findIndex((x) => x.id === selection.unitId) ?? -1;
    const u = r && uIdx >= 0 ? r.units[uIdx] : null;
    if (!r || !u) return null;

    const moveUnit = (dir: -1 | 1) => {
      const targetIdx = uIdx + dir;
      if (targetIdx < 0 || targetIdx >= r.units.length) return;
      const copy = [...r.units];
      [copy[uIdx], copy[targetIdx]] = [copy[targetIdx], copy[uIdx]];
      onCommitLayout({
        ...layout,
        racks: layout.racks.map((rk) => (rk.id === r.id ? { ...rk, units: copy } : rk)),
      });
    };

    const updateUnit = (patch: Record<string, unknown>, rec = true) => {
      if (onUpdateLayoutFromLatest) {
        onUpdateLayoutFromLatest(
          (cur) => ({
            ...cur,
            racks: cur.racks.map((rk) =>
              rk.id === r.id
                ? { ...rk, units: rk.units.map((un) => (un.id === u.id ? { ...un, ...patch } : un)) }
                : rk,
            ),
          }),
          rec,
        );
        return;
      }
      onCommitLayout(
        {
          ...layout,
          racks: layout.racks.map((rk) =>
            rk.id === r.id
              ? { ...rk, units: rk.units.map((un) => (un.id === u.id ? { ...un, ...patch } : un)) }
              : rk,
          ),
        },
        rec,
      );
    };

    return (
      <div className="inspector-popover" onMouseDown={(e) => e.stopPropagation()}>
        {renderHeader(u.name, true)}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <input
            type="text"
            className="input"
            value={u.name}
            onChange={(e) => updateUnit({ name: e.target.value }, false)}
          />
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              type="button"
              className="btn btn-sm"
              style={{ flex: 1 }}
              disabled={uIdx === 0}
              onClick={() => moveUnit(-1)}
            >
              <ArrowUp size={12} /> Move Up
            </button>
            <button
              type="button"
              className="btn btn-sm"
              style={{ flex: 1 }}
              disabled={uIdx === r.units.length - 1}
              onClick={() => moveUnit(1)}
            >
              <ArrowDown size={12} /> Move Down
            </button>
          </div>
          {editing && (
            <button type="button" className="btn btn-sm" onClick={() => onStartWireFrom(u.id)}>
              <Zap size={12} /> Wire Cable from Unit
            </button>
          )}
              {u.type === 'switch' && (
            <select
              className="select"
              value={u.model || 'gen16'}
              onChange={(e) => {
                const m = SWITCH_MODELS.find((x) => x.id === e.target.value);
                updateUnit({ model: m?.id, ports: m?.ports ?? u.ports });
              }}
            >
              {SWITCH_MODELS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} ({m.ports}p)
                </option>
              ))}
            </select>
          )}
          <select
            className="select"
            value={u.linkedIp || ''}
            onChange={(e) => updateUnit({ linkedIp: e.target.value || undefined })}
          >
            <option value="">-- Link discovered IP --</option>
            {snapshot.devices
              .filter((d) => !d.isSelf)
              .map((d) => (
                <option key={d.ip} value={d.ip}>
                  {d.displayName} ({d.ip})
                </option>
              ))}
          </select>
          <UnitNetworkInputs
            key={u.id}
            linkedIp={u.linkedIp || ''}
            community={u.community ?? ''}
            isSnmpSwitch={u.type === 'switch' && switchModelSupportsSnmp(u.model)}
            isHttpSwitch={u.type === 'switch' && switchModelSupportsHttpPoll(u.model)}
            httpUser={u.httpUser ?? 'admin'}
            httpPass={u.httpPass ?? ''}
            onCommitPatch={(patch) => updateUnit(patch)}
          />
          {u.type === 'switch' &&
            !switchModelSupportsSnmp(u.model) &&
            !switchModelSupportsHttpPoll(u.model) && (
              <p style={{ margin: 0, fontSize: 11, color: 'var(--text-muted)' }}>
                Ping-monitored switch (no SNMP). Managed via Web UI.
              </p>
            )}
          {u.type === 'switch' &&
            u.linkedIp &&
            (() => {
              const sw = snapshot.switches.find((s) => s.ip === u.linkedIp);
              const linkedDev = snapshot.devices.find((d) => d.ip === u.linkedIp);
              const telemetryLive = isSwitchTelemetryLive(sw, linkedDev, snapshot.adapterOffline);
              const httpMode = switchModelSupportsHttpPoll(u.model);
              const snmpMode = switchModelSupportsSnmp(u.model);
              if (!httpMode && !snmpMode) return null;
              return (
                <div
                  style={{
                    fontSize: 11.5,
                    padding: '6px 8px',
                    borderRadius: 7,
                    border: '1px solid var(--border)',
                    background: 'var(--bg-elevated)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 4,
                  }}
                >
                  {snapshot.adapterOffline ? (
                    <span className="badge badge-problem" style={{ alignSelf: 'flex-start' }}>
                      Adapter link lost
                    </span>
                  ) : linkedDev && (!linkedDev.online || linkedDev.danteOffline) ? (
                    <span className="badge badge-problem" style={{ alignSelf: 'flex-start' }}>
                      Switch Offline
                    </span>
                  ) : telemetryLive && sw ? (
                    <span className="badge badge-ok" style={{ alignSelf: 'flex-start' }}>
                      {sw.mode === 'tplink-http' ? 'TP-Link HTTP Connected' : 'SNMP Connected'} ·{' '}
                      {sw.ports.length}p
                    </span>
                  ) : sw?.ok && sw.stale ? (
                    <span className="badge badge-warn" style={{ alignSelf: 'flex-start' }}>
                      Telemetry stale · reconnecting...
                    </span>
                  ) : httpMode && !u.httpPass ? (
                    <span style={{ color: 'var(--text-muted)' }}>
                      Password required to start HTTP port polling.
                    </span>
                  ) : (
                    <span style={{ color: sw?.error ? 'var(--warn)' : 'var(--text-muted)' }}>
                      {sw?.error || `Connecting to ${u.linkedIp}...`}
                    </span>
                  )}
                </div>
              );
            })()}
          {u.linkedIp && onOpenWebUi && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => onOpenWebUi(u.linkedIp!)}
            >
              <ExternalLink size={12} /> Open Web UI ({u.linkedIp})
            </button>
          )}
          {u.type === 'switch' &&
            u.linkedIp &&
            (() => {
              const sw = snapshot.switches.find((s) => s.ip === u.linkedIp);
              const linkedDev = snapshot.devices.find((d) => d.ip === u.linkedIp);
              if (!isSwitchTelemetryLive(sw, linkedDev, snapshot.adapterOffline)) return null;
              const downCount = sw?.ports.filter((p) => !p.up && p.downSince).length || 0;
              if (!downCount) return null;
              return (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => void window.stageMonitor?.acknowledgeSwitchPort?.(u.linkedIp!)}
                  title="Clear latched red state on intentionally unplugged port(s)"
                >
                  Clear {downCount} Down Port{downCount === 1 ? '' : 's'}
                </button>
              );
            })()}
        </div>
      </div>
    );
  }

  if (selection.kind === 'port') {
    const r = layout.racks.find((x) => x.id === selection.rackId);
    const u = r?.units.find((x) => x.id === selection.unitId);
    if (!r || !u) return null;
    const snmpSupported = u.type === 'switch' && switchModelSupportsSnmp(u.model);
    const httpSupported = u.type === 'switch' && switchModelSupportsHttpPoll(u.model);
    const hasPortTelemetry = snmpSupported || httpSupported;
    const linkedDev = u.linkedIp
      ? snapshot.devices.find((d) => d.ip === u.linkedIp)
      : undefined;
    const sw: SwitchState | undefined = u.linkedIp
      ? snapshot.switches.find((s) => s.ip === u.linkedIp)
      : undefined;
    const telemetryLive = isSwitchTelemetryLive(sw, linkedDev, snapshot.adapterOffline);
    const port = telemetryLive
      ? sw?.ports.find((p) => p.n === selection.portNum) || sw?.ports[selection.portNum - 1]
      : undefined;
    const connectedDevs = (port?.macs || [])
      .map((mac) => ({
        mac,
        dev: snapshot.devices.find((d) => d.mac?.toLowerCase() === mac.toLowerCase()),
      }));

    return (
      <div className="inspector-popover" onMouseDown={(e) => e.stopPropagation()}>
        {renderHeader(`${u.name} · Port ${selection.portNum}`)}
        {u.type !== 'switch' ? (() => {
          const dmxPort = linkedDev?.artnet?.ports?.find((dp) => dp.port === selection.portNum)
            || linkedDev?.artnet?.ports?.[selection.portNum - 1];
          const portCables = layout.cables.filter(
            (c) =>
              (c.fromId === u.id && c.fromPort === selection.portNum) ||
              (c.toId === u.id && c.toPort === selection.portNum),
          );
          return (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12 }}>
              <div>
                <strong>Unit Type:</strong> <span className="mono">{u.type.toUpperCase()}</span>
                {u.linkedIp && (
                  <span className="mono" style={{ color: 'var(--text-muted)', marginLeft: 6 }}>
                    ({u.linkedIp})
                  </span>
                )}
              </div>
              {dmxPort && (
                <div>
                  <strong>Art-Net Port:</strong>{' '}
                  <span
                    className={`badge ${
                      dmxPort.outputDropped
                        ? 'badge-problem'
                        : dmxPort.outputActive || dmxPort.inputActive
                          ? 'badge-ok'
                          : 'badge-neutral'
                    }`}
                  >
                    {[
                      dmxPort.canOutput ? `U${dmxPort.outUniverse} Out` : '',
                      dmxPort.canInput ? `U${dmxPort.inUniverse} In` : '',
                    ]
                      .filter(Boolean)
                      .join(' · ') || `Port ${selection.portNum}`}
                  </span>
                </div>
              )}
              <div>
                <strong>Patched Cables:</strong> {portCables.length > 0 ? `${portCables.length} wired` : 'None'}
              </div>
              {editing && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => onStartWireFrom(u.id, selection.portNum)}
                >
                  <Zap size={12} /> Wire Cable from Port {selection.portNum}
                </button>
              )}
            </div>
          );
        })() : !u.linkedIp ? (
          <p style={{ margin: 0, fontSize: 12, color: 'var(--text-muted)' }}>
            Link this switch to an IP in Edit Mode to monitor switch status and port wiring.
          </p>
        ) : !hasPortTelemetry ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12 }}>
            <div>
              <strong>Switch ({u.linkedIp}):</strong>{' '}
              {snapshot.adapterOffline ? (
                <span className="badge badge-problem">Adapter link lost</span>
              ) : linkedDev ? (
                <span
                  className={`badge ${
                    linkedDev.online && !linkedDev.danteOffline ? 'badge-ok' : 'badge-problem'
                  }`}
                >
                  {linkedDev.online && !linkedDev.danteOffline
                    ? `Online${linkedDev.latencyMs !== null ? ` · ${linkedDev.latencyMs} ms` : ''}`
                    : 'Offline'}
                </span>
              ) : (
                <span className="badge badge-info">Probing...</span>
              )}
            </div>
            <p style={{ margin: 0, fontSize: 12, color: 'var(--text-muted)' }}>
              This switch model has no SNMP per-port telemetry. Wired cables from this port track the
              connected endpoint&apos;s Ping and Art-Net/sACN health.
            </p>
            {onOpenWebUi && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => onOpenWebUi(u.linkedIp!)}
              >
                <ExternalLink size={12} /> Open Switch Web UI ({u.linkedIp})
              </button>
            )}
            {editing && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => onStartWireFrom(u.id, selection.portNum)}
              >
                <Zap size={12} /> Wire Cable from Port {selection.portNum}
              </button>
            )}
          </div>
        ) : !telemetryLive || !sw ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12 }}>
            <p style={{ margin: 0, color: 'var(--text-muted)' }}>
              {snapshot.adapterOffline
                ? 'Monitor adapter link lost.'
                : linkedDev && (!linkedDev.online || linkedDev.danteOffline)
                  ? `Switch ${u.linkedIp} is offline.`
                  : sw?.ok && sw.stale
                    ? `Switch ${u.linkedIp} telemetry stale — reconnecting...`
                    : sw?.error ||
                      (httpSupported && !u.httpPass
                        ? `Enter TP-Link Web UI password in unit settings to enable live HTTP port polling on ${u.linkedIp}.`
                        : `Waiting for ${httpSupported ? 'TP-Link HTTP' : 'SNMP'} response from ${u.linkedIp}...`)}
            </p>
            {onOpenWebUi && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => onOpenWebUi(u.linkedIp!)}
              >
                <ExternalLink size={12} /> Open Switch Web UI ({u.linkedIp})
              </button>
            )}
          </div>
        ) : !port ? (
          <p style={{ margin: 0, fontSize: 12, color: 'var(--text-muted)' }}>
            Port {selection.portNum} not present in switch port table.
          </p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12 }}>
            <div>
              <strong>Interface:</strong> {port.name}
            </div>
            <div>
              <strong>Status:</strong>{' '}
              <span
                className={`badge ${
                  port.up ? 'badge-ok' : port.downSince ? 'badge-problem' : 'badge-neutral'
                }`}
              >
                {port.up
                  ? `UP ${port.speed ? `· ${port.speed} Mb` : ''}`
                  : port.downSince
                    ? 'DROPPED'
                    : 'DOWN (Idle)'}
              </span>
              {port.poe && (
                <span className="badge badge-info" style={{ marginLeft: 6 }}>
                  PoE ⚡
                </span>
              )}
              {!port.up && port.downSince && u.linkedIp && (
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  style={{ marginLeft: 8, padding: '2px 7px', fontSize: 11 }}
                  onClick={() =>
                    void window.stageMonitor?.acknowledgeSwitchPort?.(u.linkedIp!, port.n)
                  }
                  title="Acknowledge intentional unplug (clears red LED unless link returns and drops again)"
                >
                  Mark Unplugged
                </button>
              )}
            </div>
            <div>
              <strong>{sw.mode === 'tplink-http' ? 'Bad Packets (Tx/Rx):' : 'RX Errors:'}</strong>{' '}
              {port.inErrors}{' '}
              {port.errorsRising && <span style={{ color: 'var(--problem)' }}>(Rising!)</span>}
            </div>
            {connectedDevs.length > 0 && (
              <div>
                <strong>Learned MACs ({connectedDevs.length}):</strong>
                <ul style={{ margin: '4px 0 0 16px', padding: 0 }}>
                  {connectedDevs.slice(0, 5).map(({ mac, dev }) => (
                    <li key={mac} className="mono" style={{ fontSize: 11 }}>
                      {dev ? `${dev.displayName} (${dev.ip})` : mac}
                    </li>
                  ))}
                  {connectedDevs.length > 5 && (
                    <li style={{ fontSize: 11, color: 'var(--text-dim)', listStyle: 'none' }}>
                      +{connectedDevs.length - 5} more MAC(s)
                    </li>
                  )}
                </ul>
              </div>
            )}
            {editing && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => onStartWireFrom(u.id, selection.portNum)}
              >
                <Zap size={12} /> Wire Cable from Port {selection.portNum}
              </button>
            )}
          </div>
        )}
      </div>
    );
  }

  if (selection.kind === 'cable') {
    const c = layout.cables.find((x) => x.id === selection.id);
    if (!c) return null;
    const sigDef = CABLE_SIGNALS.find((s) => s.id === c.signal);
    const resolveName = (id: string) => {
      const card = cards.find((item) => item.id === id);
      if (card) return card.name;
      for (const r of layout.racks) {
        if (r.id === id) return r.name;
        const unit = r.units.find((item) => item.id === id);
        if (unit) return `${unit.name} (${r.name})`;
      }
      return id;
    };
    const fromName = resolveName(c.fromId);
    const toName = resolveName(c.toId);
    const updateCable = (patch: Partial<typeof c>, rec = true) =>
      onCommitLayout(
        {
          ...layout,
          cables: layout.cables.map((item) => (item.id === c.id ? { ...item, ...patch } : item)),
        },
        rec,
      );

    return (
      <div className="inspector-popover" onMouseDown={(e) => e.stopPropagation()}>
        {renderHeader(`Cable (${c.signal})`, true)}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div className="cable-endpoints-box">
            <div style={{ minWidth: 0 }}>
              <div className="cable-ep-row">
                <span className="cable-ep-tag">FROM</span>
                <span className="cable-ep-name" title={fromName}>
                  {fromName}
                  {c.fromPort !== undefined ? ` · P${c.fromPort}` : ''}
                </span>
              </div>
              <div className="cable-ep-row">
                <span className="cable-ep-tag">TO</span>
                <span className="cable-ep-name" title={toName}>
                  {toName}
                  {c.toPort !== undefined ? ` · P${c.toPort}` : ''}
                </span>
              </div>
            </div>
            {editing && (
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                title="Swap From / To direction"
                onClick={() =>
                  updateCable({
                    fromId: c.toId,
                    fromPort: c.toPort,
                    toId: c.fromId,
                    toPort: c.fromPort,
                  })
                }
              >
                <ArrowLeftRight size={12} />
              </button>
            )}
          </div>

          {editing ? (
            <>
              <input
                type="text"
                className="input"
                placeholder="Cable label (e.g. FOH Fiber A)"
                value={c.label || ''}
                onChange={(e) => updateCable({ label: e.target.value }, false)}
              />
              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <select
                  className="select"
                  style={{ flex: 1 }}
                  value={c.signal}
                  onChange={(e) => {
                    const sig = e.target.value as CableSignal;
                    const def = CABLE_SIGNALS.find((s) => s.id === sig);
                    updateCable({ signal: sig, color: def?.color || c.color });
                  }}
                >
                  {CABLE_SIGNALS.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.label}
                    </option>
                  ))}
                </select>
                <input
                  type="color"
                  value={c.color}
                  title="Cable colour override"
                  onChange={(e) => updateCable({ color: e.target.value }, false)}
                  style={{ width: 26, height: 26, border: 'none', background: 'none', padding: 0, cursor: 'pointer' }}
                />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                <label className="field" style={{ gap: 2 }}>
                  <span style={{ fontSize: 10.5, color: 'var(--text-dim)' }}>From Port</span>
                  <input
                    type="number"
                    min={1}
                    max={64}
                    className="input mono"
                    placeholder="—"
                    value={c.fromPort ?? ''}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      updateCable({ fromPort: e.target.value && Number.isFinite(v) && v > 0 ? v : undefined });
                    }}
                  />
                </label>
                <label className="field" style={{ gap: 2 }}>
                  <span style={{ fontSize: 10.5, color: 'var(--text-dim)' }}>To Port</span>
                  <input
                    type="number"
                    min={1}
                    max={64}
                    className="input mono"
                    placeholder="—"
                    value={c.toPort ?? ''}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      updateCable({ toPort: e.target.value && Number.isFinite(v) && v > 0 ? v : undefined });
                    }}
                  />
                </label>
              </div>
            </>
          ) : (
            <div style={{ fontSize: 12, color: 'var(--text-muted)', display: 'flex', flexDirection: 'column', gap: 4 }}>
              <div>
                <strong style={{ color: 'var(--text)' }}>{c.label || 'Unlabeled cable'}</strong>
              </div>
              <div>Signal: {sigDef?.label || c.signal}</div>
            </div>
          )}
        </div>
      </div>
    );
  }

  if (selection.kind === 'label') {
    const lbl = layout.labels.find((x) => x.id === selection.id);
    if (!lbl) return null;
    const updateLbl = (patch: Partial<MapLabel>, rec = true) =>
      onCommitLayout(
        {
          ...layout,
          labels: layout.labels.map((l) => (l.id === lbl.id ? { ...l, ...patch } : l)),
        },
        rec,
      );

    return (
      <div className="inspector-popover" onMouseDown={(e) => e.stopPropagation()}>
        {renderHeader('Text Label', true)}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <input
            type="text"
            className="input"
            value={lbl.text}
            onChange={(e) => updateLbl({ text: e.target.value }, false)}
          />
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div className="filter-pills">
              {(['s', 'm', 'l', 'xl'] as const).map((sz) => (
                <button
                  key={sz}
                  type="button"
                  className={`pill-btn ${lbl.size === sz ? 'active' : ''}`}
                  onClick={() => updateLbl({ size: sz })}
                >
                  {sz.toUpperCase()}
                </button>
              ))}
            </div>
            <input
              type="color"
              value={lbl.color}
              onChange={(e) => updateLbl({ color: e.target.value }, false)}
              style={{ width: 24, height: 24, border: 'none', background: 'none', padding: 0, cursor: 'pointer' }}
            />
          </div>
        </div>
      </div>
    );
  }

  return null;
};
