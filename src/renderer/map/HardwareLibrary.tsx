import React, { useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Image as ImageIcon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Tag,
  Trash2,
} from 'lucide-react';
import type { Department, DeviceKind, FloorplanBackground, RackUnitType } from '../../shared/types';
import { RACK_UNIT_CATALOG, SWITCH_MODELS, switchModelSupportsHttpPoll } from './signalMapHelpers';

function isValidIpv4(ip: string): boolean {
  const parts = ip.split('.');
  return parts.length === 4 && parts.every((p) => /^\d{1,3}$/.test(p) && Number(p) <= 255);
}
import { DEVICE_ICON_LIST, DeviceIcon } from './DeviceIcons';

interface HardwareLibraryProps {
  onAddZone: (presetName?: string) => void;
  onAddRack: (size?: number) => void;
  onAddLabel: () => void;
  onAddSwitchModel: (modelId: string) => void;
  onAddRackUnit: (type: RackUnitType) => void;
  onPickCardIcon: (kind: DeviceKind) => void;
  onFindSwitches: () => void;
  snmpCommunity: string;
  onChangeSnmpCommunity: (val: string) => void;
  snmpBusy: boolean;
  onAddPlannedDevice: (dev: { ip: string; name: string; dept: Department; kind: DeviceKind }) => void;
  bg: FloorplanBackground | null | undefined;
  onPickBg: () => void;
  onUpdateBg: (patch: Partial<FloorplanBackground>) => void;
  onClearBg: () => void;
}

export const HardwareLibrary: React.FC<HardwareLibraryProps> = React.memo(({
  onAddZone,
  onAddRack,
  onAddLabel,
  onAddSwitchModel,
  onAddRackUnit,
  onPickCardIcon,
  onFindSwitches,
  snmpCommunity,
  onChangeSnmpCommunity,
  snmpBusy,
  onAddPlannedDevice,
  bg,
  onPickBg,
  onUpdateBg,
  onClearBg,
}) => {
  const [planIp, setPlanIp] = useState('');
  const [planName, setPlanName] = useState('');
  const [planDept, setPlanDept] = useState<Department>('lighting');
  const [collapsed, setCollapsed] = useState(false);
  const [openSec, setOpenSec] = useState<Record<string, boolean>>({
    zones: true,
    racks: true,
    floorplan: false,
    planned: false,
    switches: true,
    units: false,
    icons: false,
  });

  const toggleSec = (k: string) => setOpenSec((p) => ({ ...p, [k]: !p[k] }));

  const handlePlanSubmit = () => {
    const ip = planIp.trim();
    if (!isValidIpv4(ip)) return;
    const kind: DeviceKind =
      planDept === 'lighting'
        ? 'console'
        : planDept === 'sound'
          ? 'audioConsole'
          : planDept === 'video'
            ? 'media'
            : 'device';
    onAddPlannedDevice({
      ip,
      name: planName.trim() || ip,
      dept: planDept,
      kind,
    });
    setPlanIp('');
    setPlanName('');
  };

  if (collapsed) {
    return (
      <aside className="hw-library is-collapsed">
        <button
          type="button"
          className="btn btn-sm btn-ghost"
          onClick={() => setCollapsed(false)}
          title="Expand Hardware Library"
          aria-label="Expand Hardware Library"
        >
          <PanelLeftOpen size={14} />
        </button>
      </aside>
    );
  }

  return (
    <aside className="hw-library">
      <div className="hw-lib-header">
        <span className="hw-title" style={{ marginBottom: 0 }}>Library</span>
        <button
          type="button"
          className="btn btn-sm btn-ghost"
          style={{ padding: '2px 6px' }}
          onClick={() => setCollapsed(true)}
          title="Collapse library to maximize canvas space"
          aria-label="Collapse Hardware Library"
        >
          <PanelLeftClose size={13} />
        </button>
      </div>

      <div className="hw-section">
        <button type="button" className="hw-sec-toggle" onClick={() => toggleSec('zones')}>
          <span className="hw-title" style={{ marginBottom: 0 }}>Canvas &amp; Zones</span>
          {openSec.zones ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        </button>
        {openSec.zones && (
          <div className="hw-grid-2" style={{ marginTop: 8 }}>
            <button type="button" className="btn btn-sm" onClick={() => onAddZone('FOH')}>
              <Plus size={12} /> FOH Zone
            </button>
            <button type="button" className="btn btn-sm" onClick={() => onAddZone('Stage')}>
              <Plus size={12} /> Stage Zone
            </button>
            <button type="button" className="btn btn-sm" onClick={() => onAddLabel()}>
              <Tag size={12} /> Text Label
            </button>
          </div>
        )}
      </div>

      <div className="hw-section">
        <button type="button" className="hw-sec-toggle" onClick={() => toggleSec('racks')}>
          <span className="hw-title" style={{ marginBottom: 0 }}>19&quot; Racks</span>
          {openSec.racks ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        </button>
        {openSec.racks && (
          <div className="rack-size-row" style={{ marginTop: 8 }}>
            {[1, 2, 4, 8, 12, 16].map((sz) => (
              <button
                key={sz}
                type="button"
                className="btn btn-sm"
                onClick={() => onAddRack(sz)}
              >
                +{sz}U
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="hw-section">
        <button type="button" className="hw-sec-toggle" onClick={() => toggleSec('floorplan')}>
          <span className="hw-title" style={{ marginBottom: 0 }}>Venue Floorplan</span>
          {openSec.floorplan ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        </button>
        {openSec.floorplan && (!bg ? (
          <button type="button" className="btn btn-sm" style={{ width: '100%', marginTop: 8 }} onClick={onPickBg}>
            <ImageIcon size={13} />
            Upload Stage Plot / Image
          </button>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 11 }}>
              <span style={{ color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {bg.name || 'Floorplan'}
              </span>
              <button type="button" className="btn btn-sm btn-danger" onClick={onClearBg} title="Remove floorplan">
                <Trash2 size={11} />
              </button>
            </div>
            <label className="hw-slider-row">
              <span>Brightness {Math.round(bg.opacity * 100)}%</span>
              <input
                type="range"
                min={0.05}
                max={0.85}
                step={0.05}
                value={bg.opacity}
                onChange={(e) => onUpdateBg({ opacity: Number(e.target.value) })}
              />
            </label>
            <label className="hw-slider-row">
              <span>Scale {Math.round(bg.scale * 100)}%</span>
              <input
                type="range"
                min={0.4}
                max={2.2}
                step={0.05}
                value={bg.scale}
                onChange={(e) => onUpdateBg({ scale: Number(e.target.value) })}
              />
            </label>
            <label className="hw-slider-row">
              <span>Offset X ({bg.x}px)</span>
              <input
                type="range"
                min={-600}
                max={600}
                step={10}
                value={bg.x}
                onChange={(e) => onUpdateBg({ x: Number(e.target.value) })}
              />
            </label>
            <label className="hw-slider-row">
              <span>Offset Y ({bg.y}px)</span>
              <input
                type="range"
                min={-600}
                max={600}
                step={10}
                value={bg.y}
                onChange={(e) => onUpdateBg({ y: Number(e.target.value) })}
              />
            </label>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() => onUpdateBg({ x: 0, y: 0 })}
            >
              Reset Position
            </button>
          </div>
        ))}
      </div>

      <div className="hw-section">
        <button type="button" className="hw-sec-toggle" onClick={() => toggleSec('planned')}>
          <span className="hw-title" style={{ marginBottom: 0 }}>Planned Device (Pre-Pro)</span>
          {openSec.planned ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        </button>
        {openSec.planned && (
        <div className="planned-form" style={{ marginTop: 8 }}>
          <input
            type="text"
            className="input mono"
            placeholder="IP (e.g. 10.0.0.50)"
            value={planIp}
            onChange={(e) => setPlanIp(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handlePlanSubmit();
            }}
          />
          <input
            type="text"
            className="input"
            placeholder="Name (e.g. MA3 Console)"
            value={planName}
            onChange={(e) => setPlanName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handlePlanSubmit();
            }}
          />
          <div style={{ display: 'flex', gap: 6 }}>
            <select
              className="select"
              style={{ flex: 1, fontSize: 11.5, padding: '5px 7px' }}
              value={planDept}
              onChange={(e) => setPlanDept(e.target.value as Department)}
            >
              <option value="lighting">Lighting</option>
              <option value="sound">Sound</option>
              <option value="video">Video</option>
              <option value="timecode">Timecode</option>
              <option value="network">Network</option>
            </select>
            <button
              type="button"
              className="btn btn-sm"
              disabled={!isValidIpv4(planIp.trim())}
              onClick={handlePlanSubmit}
            >
              <Plus size={12} /> Add
            </button>
          </div>
        </div>
        )}
      </div>

      <div className="hw-section">
        <button type="button" className="hw-sec-toggle" onClick={() => toggleSec('switches')}>
          <span className="hw-title" style={{ marginBottom: 0 }}>Network Switches</span>
          {openSec.switches ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        </button>
        {openSec.switches && (
        <div style={{ marginTop: 8 }}>
        <input
          type="text"
          className="input mono"
          style={{ width: '100%', marginBottom: 6, fontSize: 11.5, padding: '5px 8px' }}
          placeholder="Community (default: public)"
          value={snmpCommunity}
          onChange={(e) => onChangeSnmpCommunity(e.target.value)}
        />
        <button
          type="button"
          className="btn btn-sm btn-primary"
          style={{ width: '100%', marginBottom: 8 }}
          disabled={snmpBusy}
          onClick={onFindSwitches}
        >
          <Search size={12} className={snmpBusy ? 'spin' : ''} />
          {snmpBusy ? 'Sweeping SNMP...' : 'Auto-Find Switches'}
        </button>
        <div className="hw-list">
          {SWITCH_MODELS.map((m) => (
            <button
              key={m.id}
              type="button"
              className="hw-item-btn"
              onClick={() => onAddSwitchModel(m.id)}
              title={`Add ${m.name} to selected or first rack`}
            >
              <span>{m.name}</span>
              <span className="hw-item-meta">
                {m.ports}p{m.sfpCount ? ` (${m.ports - m.sfpCount} RJ45 + ${m.sfpCount} SFP)` : ''}
                {switchModelSupportsHttpPoll(m.id) ? ' · HTTP' : m.supportsSnmp === false ? ' · Ping' : ''}
              </span>
            </button>
          ))}
        </div>
        </div>
        )}
      </div>

      <div className="hw-section">
        <button type="button" className="hw-sec-toggle" onClick={() => toggleSec('units')}>
          <span className="hw-title" style={{ marginBottom: 0 }}>Rack Units</span>
          {openSec.units ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        </button>
        {openSec.units && (
        <div className="hw-list" style={{ marginTop: 8 }}>
          {RACK_UNIT_CATALOG.filter((c) => c.type !== 'switch').map((cat) => (
            <button
              key={cat.type}
              type="button"
              className="hw-item-btn"
              onClick={() => onAddRackUnit(cat.type)}
            >
              <span>{cat.label}</span>
              {cat.defaultPorts && <span className="hw-item-meta">{cat.defaultPorts}p</span>}
            </button>
          ))}
        </div>
        )}
      </div>

      <div className="hw-section">
        <button type="button" className="hw-sec-toggle" onClick={() => toggleSec('icons')}>
          <span className="hw-title" style={{ marginBottom: 0 }}>Device Icons (Drag onto Card)</span>
          {openSec.icons ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        </button>
        {openSec.icons && (
        <div className="icon-grid" style={{ marginTop: 8 }}>
          {DEVICE_ICON_LIST.map((ic) => (
            <button
              key={ic.kind}
              type="button"
              className="icon-tile"
              draggable
              title={`${ic.label} — drag onto a card or click when a card is selected`}
              onDragStart={(e) => {
                e.dataTransfer.setData('text/sm-icon', ic.kind);
                e.dataTransfer.effectAllowed = 'copy';
              }}
              onClick={() => onPickCardIcon(ic.kind)}
            >
              <DeviceIcon kind={ic.kind} size={15} />
              <span className="icon-tile-label">{ic.label}</span>
            </button>
          ))}
        </div>
        )}
      </div>
    </aside>
  );
});
