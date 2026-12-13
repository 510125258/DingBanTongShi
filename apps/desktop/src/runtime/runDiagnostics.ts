import type { ExecutionStep, LocalRun } from './model';

export type FailureCategory =
  'selector' | 'page' | 'network' | 'auth' | 'permission' | 'timeout' | 'data' | 'unknown';

export interface FailedStepDiagnostic {
  nodeId: string;
  nodeType: string;
  title: string;
  count: number;
  category: FailureCategory;
  lastMessage: string;
}

export interface TaskDiagnostic {
  taskId: string;
  taskName: string;
  total: number;
  success: number;
  failed: number;
  cancelled: number;
  successRate: number;
  flaky: boolean;
  consecutiveFailures: number;
  lastFailureAt: string | null;
  averageDurationMs: number;
  topCategory: FailureCategory | null;
  categories: Partial<Record<FailureCategory, number>>;
  failedSteps: FailedStepDiagnostic[];
  recentFailureRunIds: string[];
}

export interface RecentFailure {
  runId: string;
  taskId: string;
  taskName: string;
  startedAt: string;
  category: FailureCategory;
  code: string;
  message: string;
  screenshot?: string;
  diagnosticPath?: string;
}

export interface RunDiagnostics {
  totalRuns: number;
  failedRuns: number;
  failureRate: number;
  flakyTaskCount: number;
  unstableStepCount: number;
  topCategory: FailureCategory | null;
  tasks: TaskDiagnostic[];
  recentFailures: RecentFailure[];
}

const CATEGORY_PATTERNS: Array<[FailureCategory, RegExp]> = [
  [
    'selector',
    /element_not_found|not found|no element|locator|selector|strict mode|waiting for|元素|定位/i,
  ],
  ['timeout', /timeout|timed out|etimedout|deadline|超时/i],
  ['network', /net::|err_|econn|enotfound|eai_again|socket|dns|network|proxy|网络|连接/i],
  ['auth', /\b401\b|\b403\b|unauthorized|forbidden|login|credential|密码|登录|凭证/i],
  ['permission', /eacces|eperm|permission|access denied|权限|拒绝/i],
  ['page', /navigation|target closed|page crash|browser has been closed|页面|窗口已关闭/i],
  ['data', /json|parse|schema|validation|invalid input|数据格式|校验/i],
];

export function classifyFailure(message: string | undefined): FailureCategory {
  const text = message ?? '';
  if (!text.trim()) return 'unknown';
  for (const [category, pattern] of CATEGORY_PATTERNS) {
    if (pattern.test(text)) return category;
  }
  return 'unknown';
}

function flattenSteps(steps: ExecutionStep[]): ExecutionStep[] {
  const result: ExecutionStep[] = [];
  for (const step of steps) {
    result.push(step);
    if (step.subSteps?.length) {
      result.push(...flattenSteps(step.subSteps));
    }
  }
  return result;
}

function firstFailure(run: LocalRun): {
  code: string;
  message: string;
  category: FailureCategory;
  screenshot?: string;
} {
  const failedStep = flattenSteps(run.steps).find((step) => step.status === 'failed');
  const message =
    run.error?.businessMessage ||
    run.error?.message ||
    failedStep?.error?.businessMessage ||
    failedStep?.error?.message ||
    '';
  const code = run.error?.code || failedStep?.error?.code || '';
  return {
    code,
    message,
    category: classifyFailure(`${code} ${message}`),
    screenshot: failedStep?.screenshot,
  };
}

function topCategory(counts: Partial<Record<FailureCategory, number>>): FailureCategory | null {
  let best: FailureCategory | null = null;
  let bestCount = 0;
  for (const [category, count] of Object.entries(counts) as Array<[FailureCategory, number]>) {
    if (count > bestCount) {
      best = category;
      bestCount = count;
    }
  }
  return best;
}

/**
 * Builds per-task reliability diagnostics from local run history. Failed steps
 * are flattened through loops/subflows so the innermost failure is attributed
 * to the step that actually broke.
 */
export function analyzeRuns(
  runs: LocalRun[],
  options: { windowPerTask?: number } = {},
): RunDiagnostics {
  const limit = Math.max(1, options.windowPerTask ?? 100);
  const byTask = new Map<string, LocalRun[]>();
  for (const run of runs) {
    const list = byTask.get(run.taskId) ?? [];
    list.push(run);
    byTask.set(run.taskId, list);
  }

  const tasks: TaskDiagnostic[] = [];
  const recentFailures: RecentFailure[] = [];
  const categoryTotals: Partial<Record<FailureCategory, number>> = {};
  let unstableStepCount = 0;

  for (const [taskId, allRuns] of byTask) {
    const sorted = [...allRuns].sort((left, right) =>
      right.startedAt.localeCompare(left.startedAt),
    );
    const window = sorted.slice(0, limit);
    const success = window.filter((run) => run.status === 'success').length;
    const failed = window.filter((run) => run.status === 'failed').length;
    const cancelled = window.filter((run) => run.status === 'cancelled').length;
    const categories: Partial<Record<FailureCategory, number>> = {};
    const steps = new Map<string, FailedStepDiagnostic>();
    let consecutiveFailures = 0;
    let lastFailureAt: string | null = null;
    let durationTotal = 0;
    let durationCount = 0;

    for (const run of window) {
      if (run.status === 'success' || run.status === 'failed') {
        durationTotal += run.durationMs;
        durationCount += 1;
      }
      if (run.status !== 'failed') {
        continue;
      }
      const failure = firstFailure(run);
      categories[failure.category] = (categories[failure.category] ?? 0) + 1;
      categoryTotals[failure.category] = (categoryTotals[failure.category] ?? 0) + 1;
      lastFailureAt ||= run.startedAt;
      for (const step of flattenSteps(run.steps)) {
        if (step.status !== 'failed') continue;
        const message = step.error?.businessMessage || step.error?.message || '';
        const existing = steps.get(step.nodeId);
        steps.set(step.nodeId, {
          nodeId: step.nodeId,
          nodeType: step.nodeType,
          title: step.title || step.nodeType,
          count: (existing?.count ?? 0) + 1,
          category: classifyFailure(`${step.error?.code ?? ''} ${message}`),
          lastMessage: message || existing?.lastMessage || '',
        });
      }
      recentFailures.push({
        runId: run.id,
        taskId,
        taskName: run.taskName,
        startedAt: run.startedAt,
        category: failure.category,
        code: failure.code,
        message: failure.message,
        screenshot: failure.screenshot,
        diagnosticPath: run.diagnosticPath,
      });
    }

    for (const run of sorted) {
      if (run.status === 'failed') {
        consecutiveFailures += 1;
      } else if (run.status === 'success' || run.status === 'cancelled') {
        break;
      }
    }

    const failedSteps = [...steps.values()].sort((left, right) => right.count - left.count);
    unstableStepCount += failedSteps.filter((step) => step.count >= 2).length;
    tasks.push({
      taskId,
      taskName: window[0]?.taskName ?? taskId,
      total: window.length,
      success,
      failed,
      cancelled,
      successRate: window.length === 0 ? 0 : success / window.length,
      flaky: success > 0 && failed > 0,
      consecutiveFailures,
      lastFailureAt,
      averageDurationMs: durationCount === 0 ? 0 : Math.round(durationTotal / durationCount),
      topCategory: topCategory(categories),
      categories,
      failedSteps,
      recentFailureRunIds: window
        .filter((run) => run.status === 'failed')
        .slice(0, 5)
        .map((run) => run.id),
    });
  }

  tasks.sort((left, right) => {
    if (left.flaky !== right.flaky) return left.flaky ? -1 : 1;
    if (left.consecutiveFailures !== right.consecutiveFailures) {
      return right.consecutiveFailures - left.consecutiveFailures;
    }
    return right.failed - left.failed || left.taskName.localeCompare(right.taskName);
  });
  recentFailures.sort((left, right) => right.startedAt.localeCompare(left.startedAt));

  const failedRuns = runs.filter((run) => run.status === 'failed').length;
  return {
    totalRuns: runs.length,
    failedRuns,
    failureRate: runs.length === 0 ? 0 : failedRuns / runs.length,
    flakyTaskCount: tasks.filter((task) => task.flaky).length,
    unstableStepCount,
    topCategory: topCategory(categoryTotals),
    tasks,
    recentFailures: recentFailures.slice(0, 10),
  };
}
