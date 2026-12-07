import type { DiagnosticFinding, DiagnosticSeverity } from './types';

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
  const all = sortFindingsBySeverity(findings);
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
