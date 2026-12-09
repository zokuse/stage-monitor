import React from 'react';
import type { DiscoveredDevice, RackLayout, SwitchState } from '../../shared/types';
import {
  RACK_HEAD_H,
  RACK_UNIT_H,
  RACK_W,
  SWITCH_MODELS,
  switchModelSupportsHttpPoll,
  switchModelSupportsSnmp,
} from './signalMapHelpers';

interface RackFaceplateProps {
  rack: RackLayout;
  editing: boolean;
  cableMode: boolean;
  isRackSelected: boolean;
  selectedUnitId: string | null;
  selectedPort: { unitId: string; portNum: number } | null;
  switchStateByIp: Map<string, SwitchState>;
  deviceByIp: Map<string, DiscoveredDevice>;
  adapterOffline?: boolean;
  isRenaming: boolean;
  renameDraft: string;
  onChangeRenameDraft: (val: string) => void;
  onCommitRename: () => void;
  onCancelRename?: () => void;
  onStartRename: () => void;
  onRackMouseDown: (e: React.MouseEvent) => void;
  onSelectUnit: (e: React.MouseEvent, unitId: string) => void;
  onSelectPort: (e: React.MouseEvent, unitId: string, portNum: number) => void;
  onHoverEntity: (id: string | null) => void;
  onWireEndpointClick: (e: React.MouseEvent, id: string, portNum?: number) => void;
  onWireEndpointDrop?: (e: React.MouseEvent, id: string, portNum?: number) => void;
}

export const RackFaceplate: React.FC<RackFaceplateProps> = React.memo(({
  rack,
  editing,
  cableMode,
  isRackSelected,
  selectedUnitId,
  selectedPort,
  switchStateByIp,
  deviceByIp,
  adapterOffline = false,
  isRenaming,
  renameDraft,
  onChangeRenameDraft,
  onCommitRename,
  onCancelRename,
  onStartRename,
  onRackMouseDown,
  onSelectUnit,
  onSelectPort,
  onHoverEntity,
  onWireEndpointClick,
  onWireEndpointDrop,
}) => {
  const slots = Math.max(1, rack.size, rack.units.length);
  const totalHeight = RACK_HEAD_H + slots * RACK_UNIT_H + 14;
  const emptySlots = Math.max(0, slots - rack.units.length);

  return (
    <div
      className={`map-rack ${isRackSelected ? 'selected' : ''}`}
      style={{
        left: rack.x,
        top: rack.y,
        width: RACK_W,
        minHeight: totalHeight,
      }}
      onMouseDown={onRackMouseDown}
    >
      <div
        className="map-rack-head"
        onDoubleClick={(e) => {
          e.stopPropagation();
          onStartRename();
        }}
      >
        {isRenaming ? (
          <input
            type="text"
            className="inline-canvas-input"
            value={renameDraft}
            autoFocus
            onClick={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            onChange={(e) => onChangeRenameDraft(e.target.value)}
            onBlur={onCommitRename}
            onKeyDown={(e) => {
              if (e.key === 'Enter') onCommitRename();
              if (e.key === 'Escape') {
                e.preventDefault();
                if (onCancelRename) onCancelRename();
                else onCommitRename();
              }
            }}
          />
        ) : (
          <strong>{rack.name}</strong>
        )}
        <span className="mono" style={{ fontSize: 11, color: 'var(--text-dim)' }}>
          {rack.units.length}/{slots}U
        </span>
      </div>

      <div className="rack-frame">
        <div className="rack-u-ruler" aria-hidden="true">
          {Array.from({ length: slots }).map((_, idx) => (
            <div key={idx} className="rack-u-num" style={{ height: RACK_UNIT_H - 4 }}>
              {idx + 1}U
            </div>
          ))}
        </div>

        <div className="rack-slots">
          {rack.units.map((unit) => {
            const isUnitSel = selectedUnitId === unit.id;
            const swState = unit.linkedIp ? switchStateByIp.get(unit.linkedIp) : undefined;
            const linkedDev = unit.linkedIp ? deviceByIp.get(unit.linkedIp) : undefined;
            const snmpSupported = unit.type === 'switch' && switchModelSupportsSnmp(unit.model);
            const httpSupported = unit.type === 'switch' && switchModelSupportsHttpPoll(unit.model);
            const hasPortTelemetry = snmpSupported || httpSupported;
            const isOffline = Boolean(
              (unit.linkedIp && adapterOffline) ||
                (linkedDev && (!linkedDev.online || linkedDev.danteOffline)),
            );
            const telemetryLive = Boolean(swState?.ok && !swState.stale && !isOffline);
            const tagStatus: 'ok' | 'err' | '' = telemetryLive
              ? 'ok'
              : isOffline
                ? 'err'
                : linkedDev
                  ? 'ok'
                  : swState && hasPortTelemetry
                    ? 'err'
                    : '';
            const tagTitle =
              unit.linkedIp && adapterOffline
                ? 'Monitor adapter link lost'
                : telemetryLive
                  ? swState?.mode === 'tplink-http'
                    ? 'TP-Link HTTP Live Port Monitor connected'
                    : 'SNMP connected'
                  : linkedDev
                    ? isOffline
                      ? 'Offline (Ping unreachable)'
                      : `Online via Ping${linkedDev.latencyMs !== null ? ` · ${linkedDev.latencyMs} ms` : ''}`
                    : hasPortTelemetry && swState
                      ? swState.error || `${httpSupported ? 'HTTP' : 'SNMP'} unreachable`
                      : 'Waiting for device...';
            const modelDef = unit.model
              ? SWITCH_MODELS.find((m) => m.id === unit.model)
              : undefined;
            const totalPorts =
              telemetryLive && swState && swState.ports.length > 0
                ? swState.ports.length
                : unit.ports || modelDef?.ports || 0;
            const sfpCount = unit.type === 'switch' ? Math.min(totalPorts, modelDef?.sfpCount || 0) : 0;
            const copperCount = Math.max(0, totalPorts - sfpCount);

            const renderPort = (portNum: number, idx: number, isSfp: boolean) => {
              const p = telemetryLive
                ? swState?.ports.find((sp) => sp.n === portNum) || swState?.ports[idx]
                : undefined;
              const isPortSel =
                selectedPort?.unitId === unit.id && selectedPort?.portNum === portNum;
              let cls = 'led-unknown';
              let title = isOffline
                ? `Port ${portNum} (${adapterOffline ? 'Monitor link down' : 'Switch offline'})`
                : !hasPortTelemetry
                  ? `Port ${portNum} (No SNMP/HTTP telemetry on this model — click to view switch or wire cable)`
                  : `Port ${portNum}${isSfp ? ' (SFP)' : ''}`;
              if (p) {
                if (!p.up) {
                  cls = p.downSince ? 'led-down' : 'led-off';
                  title = `${p.name}: Down`;
                } else if (p.errorsRising) {
                  cls = 'led-err';
                  title = `${p.name}: Errors rising (${p.inErrors})`;
                } else if (p.speed && p.speed < 1000) {
                  cls = 'led-slow';
                  title = `${p.name}: ${p.speed} Mb${p.poe ? ' · PoE' : ''}`;
                } else {
                  cls = 'led-up';
                  title = `${p.name}: ${p.speed ? (p.speed >= 1000 ? `${p.speed / 1000} Gb` : `${p.speed} Mb`) : 'Up'}${p.poe ? ' · PoE' : ''}`;
                }
                if (p.macs.length > 0) {
                  title += ` · ${p.macs.length} MAC(s)`;
                }
              }

              return (
                <button
                  key={portNum}
                  type="button"
                  className={`faceplate-port ${isSfp ? 'sfp' : 'rj45'} ${cls} ${isPortSel ? 'selected' : ''}`}
                  title={title}
                  onMouseDown={(e) => {
                    e.stopPropagation();
                    if (cableMode) {
                      onWireEndpointClick(e, unit.id, portNum);
                    } else {
                      onSelectPort(e, unit.id, portNum);
                    }
                  }}
                  onMouseUp={(e) => onWireEndpointDrop?.(e, unit.id, portNum)}
                >
                  <span className="port-num">{portNum}</span>
                  {p?.poe && <span className="port-poe">⚡</span>}
                </button>
              );
            };

            return (
              <div
                key={unit.id}
                className={`rack-unit faceplate-${unit.type} ${isUnitSel ? 'selected' : ''} ${isOffline ? 'unit-offline' : ''}`}
                style={{ height: RACK_UNIT_H - 4, minHeight: RACK_UNIT_H - 4 }}
                onMouseEnter={() => onHoverEntity(unit.id)}
                onMouseLeave={() => onHoverEntity(null)}
                onMouseDown={(e) => {
                  e.stopPropagation();
                  if (cableMode) {
                    onWireEndpointClick(e, unit.id);
                  } else {
                    onSelectUnit(e, unit.id);
                  }
                }}
                onMouseUp={(e) => onWireEndpointDrop?.(e, unit.id)}
              >
                <div className="rack-ear left" aria-hidden="true">
                  <span className="screw" />
                </div>

                <div className="rack-unit-inner">
                  <div className="rack-unit-top">
                    <span className="rack-unit-name" title={unit.name}>
                      {unit.name}
                    </span>
                    <span className="mono rack-unit-tag">
                      {unit.linkedIp ? (
                        <span
                          className={`snmp-tag ${tagStatus}`}
                          title={tagTitle}
                        >
                          {unit.linkedIp}
                        </span>
                      ) : (
                        unit.type.toUpperCase()
                      )}
                    </span>
                  </div>

                  {unit.type === 'switch' && totalPorts > 0 && (() => {
                    const shownCopper = Math.min(copperCount, 48);
                    const denseCopper = shownCopper > 12;
                    const cols = denseCopper ? Math.ceil(shownCopper / 2) : shownCopper;
                    return (
                      <div className="faceplate-strip">
                        <div
                          className={`rj45-bank ${denseCopper ? 'is-dense' : ''}`}
                          style={
                            denseCopper
                              ? { gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }
                              : undefined
                          }
                        >
                          {Array.from({ length: shownCopper }).map((_, i) =>
                            renderPort(i + 1, i, false),
                          )}
                        </div>
                        {sfpCount > 0 && (
                          <div className="sfp-bank">
                            {Array.from({ length: sfpCount }).map((_, i) =>
                              renderPort(copperCount + i + 1, copperCount + i, true),
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {unit.type !== 'switch' && totalPorts > 0 && (
                    <div className="dmx-dots">
                      {Array.from({ length: Math.min(totalPorts, 12) }).map((_, i) => {
                        const portNum = i + 1;
                        const isPortSel =
                          selectedPort?.unitId === unit.id && selectedPort?.portNum === portNum;
                        return (
                          <button
                            key={portNum}
                            type="button"
                            className={`xlr-dot ${isPortSel ? 'selected' : ''}`}
                            title={`Port ${portNum}${editing || cableMode ? ' — click or wire' : ''}`}
                            onMouseDown={(e) => {
                              e.stopPropagation();
                              if (cableMode) {
                                onWireEndpointClick(e, unit.id, portNum);
                              } else {
                                onSelectPort(e, unit.id, portNum);
                              }
                            }}
                            onMouseUp={(e) => onWireEndpointDrop?.(e, unit.id, portNum)}
                          />
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="rack-ear right" aria-hidden="true">
                  <span className="screw" />
                </div>

                {(editing || cableMode) && (
                  <>
                    <button
                      type="button"
                      className="wire-handle left"
                      title="Wire cable from unit"
                      onMouseDown={(e) => onWireEndpointClick(e, unit.id)}
                      onMouseUp={(e) => onWireEndpointDrop?.(e, unit.id)}
                    />
                    <button
                      type="button"
                      className="wire-handle right"
                      title="Wire cable from unit"
                      onMouseDown={(e) => onWireEndpointClick(e, unit.id)}
                      onMouseUp={(e) => onWireEndpointDrop?.(e, unit.id)}
                    />
                  </>
                )}
              </div>
            );
          })}

          {Array.from({ length: emptySlots }).map((_, idx) => (
            <div key={`empty-${idx}`} className="rack-empty-slot" style={{ height: RACK_UNIT_H - 4 }}>
              <span>Empty 1U</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
});
