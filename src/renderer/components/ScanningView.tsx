import React from 'react';
import { CheckCircle2, Circle, Loader2, XCircle } from 'lucide-react';
import type { CheckProgress, CheckStepId } from '../../shared/types';

interface ScanningViewProps {
  steps: Record<CheckStepId, CheckProgress>;
  onCancel: () => void;
}

const STEP_META: Array<{ id: CheckStepId; title: string }> = [
  { id: 'adapter', title: 'Inspect adapter & local UDP broadcast access' },
  { id: 'ports', title: 'Probe show-protocol UDP ports (Art-Net, sACN, PTP, OSC, mDNS)' },
  { id: 'sweep', title: 'Sweep subnet hosts via concurrent ICMP ping' },
  { id: 'analyze', title: 'Read ARP table, resolve vendors & detect IP/MAC conflicts' },
];

export const ScanningView: React.FC<ScanningViewProps> = ({ steps, onCancel }) => {
  const sweepFraction = steps.sweep.fraction ?? 0;
  const doneCount = STEP_META.filter((s) => steps[s.id].status === 'done').length;
  const overallPercent = Math.min(
    100,
    Math.round(((doneCount + (steps.sweep.status === 'running' ? sweepFraction : 0)) / 4) * 100),
  );

  return (
    <div className="main-content">
      <div className="narrow-content">
        <div className="scan-card">
          <div className="scan-header-row">
            <div>
              <div className="eyebrow">Scanning Network</div>
              <h1>Running pre-show diagnostics…</h1>
              <p className="lead" style={{ marginBottom: 0 }}>
                Checking local bindings, sweeping reachable hosts, and analyzing ARP &amp; live
                show-protocol streams.
              </p>
            </div>
            <div className="scan-percent">{overallPercent}%</div>
          </div>

          <div className="progress-track" role="progressbar" aria-valuenow={overallPercent} aria-valuemin={0} aria-valuemax={100}>
            <div className="progress-fill" style={{ width: `${overallPercent}%` }} />
          </div>

          <ul className="step-list">
            {STEP_META.map((meta) => {
              const state = steps[meta.id];
              return (
                <li key={meta.id} className={`step-item ${state.status}`}>
                  <div className="step-left">
                    {state.status === 'done' ? (
                      <CheckCircle2 size={18} color="var(--ok)" />
                    ) : state.status === 'running' ? (
                      <Loader2 size={18} color="var(--accent)" className="spin" />
                    ) : state.status === 'error' ? (
                      <XCircle size={18} color="var(--problem)" />
                    ) : (
                      <Circle size={18} color="var(--text-dim)" />
                    )}
                    <span>{meta.title}</span>
                  </div>
                  <div className="step-detail">
                    {state.detail || (state.status === 'pending' ? 'Waiting' : '')}
                    {meta.id === 'sweep' && state.status === 'running' && state.fraction !== undefined
                      ? ` (${Math.round(state.fraction * 100)}%${state.foundCount !== undefined ? ` · ${state.foundCount} alive` : ''})`
                      : ''}
                  </div>
                </li>
              );
            })}
          </ul>

          <button type="button" className="btn btn-ghost" onClick={onCancel}>
            Cancel Scan
          </button>
        </div>
      </div>
    </div>
  );
};
