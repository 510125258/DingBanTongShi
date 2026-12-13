import type { TrialResult, TrialStep } from './RunPanel';

export type DeviceTrialStatus = 'queued' | 'running' | 'success' | 'failed' | 'cancelled';

export interface DeviceTrialRun {
  serial: string;
  model?: string;
  status: DeviceTrialStatus;
  durationMs?: number;
  result?: TrialResult;
  error?: string;
}

export interface MatrixStepRow {
  nodeId: string;
  title: string;
  statuses: Record<string, TrialStep['status'] | 'missing'>;
}

export interface StepMatrix {
  serials: string[];
  rows: MatrixStepRow[];
}

export interface DeviceTrialSummary {
  total: number;
  success: number;
  failed: number;
  cancelled: number;
  running: number;
  queued: number;
}

function flattenSteps(steps: TrialStep[], seen: Set<string>): TrialStep[] {
  const flat: TrialStep[] = [];
  for (const step of steps) {
    if (!seen.has(step.nodeId)) {
      seen.add(step.nodeId);
      flat.push(step);
    }
    if (step.subSteps?.length) {
      flat.push(...flattenSteps(step.subSteps, seen));
    }
  }
  return flat;
}

/** Build a step × device matrix from finished trial runs. */
export function buildStepMatrix(runs: DeviceTrialRun[]): StepMatrix {
  const serials = runs.map((run) => run.serial);
  const rows: MatrixStepRow[] = [];
  const indexByNode = new Map<string, MatrixStepRow>();
  for (const run of runs) {
    if (!run.result) continue;
    for (const step of flattenSteps(run.result.steps, new Set<string>())) {
      let row = indexByNode.get(step.nodeId);
      if (!row) {
        row = {
          nodeId: step.nodeId,
          title: step.title ?? step.nodeType,
          statuses: {},
        };
        indexByNode.set(step.nodeId, row);
        rows.push(row);
      }
      row.statuses[run.serial] = step.status;
    }
  }
  for (const row of rows) {
    for (const serial of serials) {
      row.statuses[serial] ??= 'missing';
    }
  }
  return { serials, rows };
}

/** Deepest failed step, preferring a nested failure over its parent. */
export function firstFailedStep(result?: TrialResult): TrialStep | undefined {
  if (!result) return undefined;
  const walk = (steps: TrialStep[]): TrialStep | undefined => {
    for (const step of steps) {
      if (step.subSteps?.length) {
        const nested = walk(step.subSteps);
        if (nested) return nested;
      }
      if (step.status === 'failed') return step;
    }
    return undefined;
  };
  return walk(result.steps);
}

export function summarizeDeviceTrials(runs: DeviceTrialRun[]): DeviceTrialSummary {
  const summary: DeviceTrialSummary = {
    total: runs.length,
    success: 0,
    failed: 0,
    cancelled: 0,
    running: 0,
    queued: 0,
  };
  for (const run of runs) {
    if (run.status === 'success') summary.success += 1;
    else if (run.status === 'failed') summary.failed += 1;
    else if (run.status === 'cancelled') summary.cancelled += 1;
    else if (run.status === 'running') summary.running += 1;
    else summary.queued += 1;
  }
  return summary;
}

export function deviceTrialLabel(run: DeviceTrialRun): string {
  return run.model ? `${run.model}（${run.serial}）` : run.serial;
}
