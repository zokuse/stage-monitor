import React from 'react';
import { Check, Loader2, XCircle } from 'lucide-react';
import type { CheckProgress, CheckStepId } from '../../shared/types';

interface ScanningViewProps {
  steps: Record<CheckStepId, CheckProgress>;
  onCancel: () => void;
}

const STEP_META: Array<{ id: CheckStepId; num: string; title: string; activeHint: string }> = [
  {
    id: 'adapter',
    num: '01',
    title: 'Adapter & UDP broadcast access',
    activeHint: 'Inspecting selected network adapter…',
  },
  {
    id: 'ports',
    num: '02',
    title: 'Show-protocol UDP listeners',
    activeHint: 'Binding Art-Net, sACN, PTP, OSC & mDNS ports…',
  },
  {
    id: 'sweep',
    num: '03',
    title: 'Concurrent ICMP subnet sweep',
    activeHint: 'Sweeping reachable subnet hosts…',
  },
  {
    id: 'analyze',
    num: '04',
    title: 'ARP table, OUI vendors & conflict check',
    activeHint: 'Reading ARP table & resolving hardware vendors…',
  },
];

export const ScanningView: React.FC<ScanningViewProps> = ({ steps, onCancel }) => {
  const sweepFraction = steps.sweep.fraction ?? 0;
  const doneCount = STEP_META.filter((s) => steps[s.id].status === 'done').length;
  const hasError = STEP_META.some((s) => steps[s.id].status === 'error');
  const runningIdx = STEP_META.findIndex((s) => steps[s.id].status === 'running');
  const overallPercent = Math.min(
    100,
    Math.round(((doneCount + (steps.sweep.status === 'running' ? sweepFraction : 0)) / STEP_META.length) * 100),
  );

  const adapterCidr =
    steps.adapter.status === 'done' && steps.adapter.detail ? steps.adapter.detail : null;

  const activeSubtitle = hasError
    ? 'One or more diagnostic checks reported an error.'
    : doneCount === STEP_META.length
      ? 'Pre-show diagnostics complete.'
      : runningIdx >= 0
        ? runningIdx === 2 && steps.sweep.foundCount !== undefined
          ? `Sweeping subnet hosts · ${steps.sweep.foundCount} alive discovered`
          : STEP_META[runningIdx].activeHint
        : 'Preparing read-only network diagnostics…';

  const stepLabel = hasError
    ? 'ERROR'
    : doneCount === STEP_META.length
      ? 'COMPLETE'
      : `STEP ${Math.min(STEP_META.length, (runningIdx >= 0 ? runningIdx : doneCount) + 1)} / ${STEP_META.length}`;

  return (
    <div className="main-content">
      <div className="narrow-content">
        <div className={`scan-card ${hasError ? 'has-error' : overallPercent === 100 ? 'is-complete' : ''}`}>
          <div className="scan-header-row">
            <div style={{ minWidth: 0 }}>
              <div className="scan-title-line">
                <h1 className="scan-title">Pre-Show Network Scan</h1>
                {adapterCidr && <span className="mono scan-cidr-chip">{adapterCidr}</span>}
              </div>
              <p className="scan-subtitle">{activeSubtitle}</p>
            </div>
            <div className="scan-stat-col">
              <div className="scan-percent">{overallPercent}%</div>
              <div className="mono scan-step-count">{stepLabel}</div>
            </div>
          </div>

          <div
            className="progress-track"
            role="progressbar"
            aria-valuenow={overallPercent}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <div className="progress-fill" style={{ width: `${overallPercent}%` }} />
          </div>

          <div className="scan-body">
            <ul className="step-list">
              {STEP_META.map((meta) => {
                const state = steps[meta.id];
                const detailText =
                  meta.id === 'sweep' && state.status === 'running' && state.fraction !== undefined
                    ? `${Math.round(state.fraction * 100)}%${state.foundCount !== undefined ? ` · ${state.foundCount} alive` : ''}`
                    : state.detail || (state.status === 'running' ? 'Running…' : state.status === 'pending' ? 'Waiting' : '');
                return (
                  <li key={meta.id} className={`step-item ${state.status}`}>
                    <div className="step-left">
                      <span className="mono step-num">{meta.num}</span>
                      <span className="step-icon">
                        {state.status === 'done' ? (
                          <Check size={14} strokeWidth={2.4} color="var(--ok)" />
                        ) : state.status === 'running' ? (
                          <Loader2 size={14} color="var(--accent)" className="spin" />
                        ) : state.status === 'error' ? (
                          <XCircle size={14} color="var(--problem)" />
                        ) : (
                          <span className="mono step-pending-dash">—</span>
                        )}
                      </span>
                      <span className="step-title">{meta.title}</span>
                    </div>
                    <div className="step-detail">{detailText}</div>
                  </li>
                );
              })}
            </ul>
          </div>

          <div className="scan-foot">
            <span className="mono scan-foot-hint">READ-ONLY · ArtPoll · mDNS · ICMP</span>
            <button type="button" className="scan-cancel-btn" onClick={onCancel}>
              Cancel Scan
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
