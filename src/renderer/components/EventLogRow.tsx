import React from 'react';
import { AlertTriangle, CheckCircle2, Info, XCircle } from 'lucide-react';
import type { EngineEvent } from '../../shared/types';

const SEVERITY_LABEL: Record<EngineEvent['severity'], string> = {
  problem: 'Error',
  warn: 'Warning',
  ok: 'OK',
  info: 'Info',
};

/** Single Event Log row with severity tint, icon, timestamp, and message. */
export const EventLogRow: React.FC<{ event: EngineEvent }> = React.memo(({ event }) => (
  <li className={`event-item sev-${event.severity}`}>
    <div className="event-meta">
      <span
        className={`event-level-icon sev-${event.severity}`}
        title={SEVERITY_LABEL[event.severity]}
      >
        {event.severity === 'problem' ? (
          <XCircle size={12} />
        ) : event.severity === 'warn' ? (
          <AlertTriangle size={12} />
        ) : event.severity === 'ok' ? (
          <CheckCircle2 size={12} />
        ) : (
          <Info size={12} />
        )}
      </span>
      <span className="event-time">{new Date(event.timestamp).toLocaleTimeString()}</span>
    </div>
    <div className="event-msg">{event.message}</div>
  </li>
));
