import type {
  DiagnosticFinding,
  DiagnosticSeverity,
  ProtocolStat,
} from './types';

export interface ListenerStatusClassification {
  state: 'active' | 'idle' | 'listening' | 'busy' | 'error' | 'stopped';
  label: string;
  compactLabel: string;
  badgeClass: 'badge-ok' | 'badge-info' | 'badge-warn' | 'badge-problem' | 'badge-neutral';
  detail: string;
  isRelevant: boolean;
}

export function classifyProtocolListener(
  pr: ProtocolStat,
): ListenerStatusClassification {
  const errText = pr.errors.join('; ');
  if (errText && (!pr.listening || pr.age === null || pr.age >= 3000)) {
    const isBusy = /\bbusy\b|in use|eaddrinuse/i.test(errText);
    return {
      state: isBusy ? 'busy' : 'error',
      label: isBusy ? 'IN USE' : 'BLOCKED',
      compactLabel: isBusy ? 'In Use' : 'Error',
      badgeClass: isBusy ? 'badge-warn' : 'badge-problem',
      detail: pr.listening ? `Partial bind error: ${errText}` : errText,
      isRelevant: true,
    };
  }
  if (!pr.listening) {
    return {
      state: 'stopped',
      label: 'STOPPED',
      compactLabel: 'Stopped',
      badgeClass: 'badge-neutral',
      detail: pr.where,
      isRelevant: false,
    };
  }
  if (pr.age !== null && pr.age < 3000) {
    return {
      state: 'active',
      label: `ACTIVE · ${pr.rate}/s`,
      compactLabel: `${pr.rate}/s`,
      badgeClass: 'badge-ok',
      detail: pr.where,
      isRelevant: true,
    };
  }
  if (pr.total > 0) {
    return {
      state: 'idle',
      label: 'SEEN · IDLE',
      compactLabel: 'Seen',
      badgeClass: 'badge-info',
      detail: `${pr.total} packets seen (${pr.where})`,
      isRelevant: true,
    };
  }
  return {
    state: 'listening',
    label: 'LISTENING',
    compactLabel: 'Idle',
    badgeClass: 'badge-neutral',
    detail: pr.where,
    isRelevant: false,
  };
}

export const ALERT_SEVERITY_RANK: Record<DiagnosticSeverity, number> = {
  problem: 3,
  warn: 2,
  info: 1,
  ok: 0,
};

export function sortFindingsBySeverity(findings: DiagnosticFinding[]): DiagnosticFinding[] {
  return findings
    .map((finding, index) => ({ finding, index }))
    .sort(
      (a, b) =>
        ALERT_SEVERITY_RANK[b.finding.severity] - ALERT_SEVERITY_RANK[a.finding.severity] ||
        a.index - b.index,
    )
    .map((entry) => entry.finding);
}

export function computeMaxSeverity(findings: DiagnosticFinding[]): DiagnosticSeverity {
  let max: DiagnosticSeverity = 'ok';
  for (const f of findings) {
    if (ALERT_SEVERITY_RANK[f.severity] > ALERT_SEVERITY_RANK[max]) {
      max = f.severity;
    }
  }
  return max === 'info' ? 'ok' : max;
}

export interface PartitionedFindings {
  all: DiagnosticFinding[];
  active: DiagnosticFinding[];
  dismissed: DiagnosticFinding[];
  overallSeverity: DiagnosticSeverity;
}

/**
 * Merges and sorts findings by severity (`problem > warn > info`), partitioning out
 * per-show dismissed warnings/info notices while strictly keeping all `problem` findings active.
 */
export function partitionDismissibleFindings(
  findings: DiagnosticFinding[],
  dismissedIds?: string[],
): PartitionedFindings {
  const deduped = new Map<string, DiagnosticFinding>();
  for (const f of findings) {
    const prev = deduped.get(f.id);
    if (!prev || ALERT_SEVERITY_RANK[f.severity] > ALERT_SEVERITY_RANK[prev.severity]) {
      deduped.set(f.id, f);
    }
  }
  const all = sortFindingsBySeverity(Array.from(deduped.values()));
  const dismissedSet = new Set(dismissedIds || []);
  const active: DiagnosticFinding[] = [];
  const dismissed: DiagnosticFinding[] = [];

  for (const f of all) {
    if (f.severity !== 'problem' && dismissedSet.has(f.id)) {
      dismissed.push(f);
    } else {
      active.push(f);
    }
  }

  return {
    all,
    active,
    dismissed,
    overallSeverity: computeMaxSeverity(active),
  };
}

/**
 * Applies the active rig profile filter to diagnostic findings so Lighting Focus hides non-critical
 * Sound notices/warnings consistently across counts, banners, category cards, and findings lists.
 */
export function filterFindingsForRigProfile(
  findings: DiagnosticFinding[],
  rigProfile: 'all' | 'lighting',
): DiagnosticFinding[] {
  if (rigProfile !== 'lighting') return findings;
  return findings.filter((f) => f.category !== 'sound' || f.severity === 'problem');
}
