import type { Workflow } from '@dingbantongshi/workflow-schema';

import type { ExecutionStep, LocalRun } from './model';

export interface FailureStepPayload {
  index: number;
  title: string;
  nodeType: string;
  status: string;
  attempts: number;
  durationMs: number;
  target?: string;
  window?: string;
  errorCode?: string;
  errorMessage?: string;
}

export interface FailurePayload {
  taskName: string;
  trigger: string;
  durationMs: number;
  error?: {
    code: string;
    businessMessage: string;
    message: string;
    businessCode?: string;
  };
  failedStep?: FailureStepPayload;
  steps: FailureStepPayload[];
  workflowName?: string;
}

export function redactText(value: string, maxLength = 1000): string {
  let text = value.slice(0, maxLength);
  text = text.replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]');
  text = text.replace(
    /\b(token|password|passwd|secret|api[_-]?key|authorization)\s*[:=]\s*[^\s,;]+/gi,
    '$1=[REDACTED]',
  );
  text = text.replace(/\bsk-[A-Za-z0-9]{10,}\b/g, '[REDACTED]');
  text = text.replace(/\b[A-Za-z0-9+/=_-]{80,}\b/g, '[REDACTED]');
  return text;
}

function flatten(
  steps: ExecutionStep[],
  prefix = '',
  output: Array<{ step: ExecutionStep; index: number }> = [],
): Array<{ step: ExecutionStep; index: number }> {
  steps.forEach((step, index) => {
    output.push({ step, index: output.length + 1 });
    if (step.subSteps?.length) {
      flatten(step.subSteps, `${prefix}${index + 1}.`, output);
    }
  });
  return output;
}

function stepTarget(
  workflow: Workflow | undefined,
  nodeId: string,
): {
  target?: string;
  window?: string;
} {
  const node = workflow?.nodes.find((item) => item.id === nodeId);
  const params = node?.params ?? {};
  const target =
    typeof params.target === 'string' && params.target ? redactText(params.target, 300) : undefined;
  const window =
    typeof params.window === 'string' && params.window ? redactText(params.window, 200) : undefined;
  return { target, window };
}

export function buildFailurePayload(run: LocalRun): FailurePayload {
  const flat = flatten(run.steps).map(({ step, index }) => {
    const location = stepTarget(run.workflowSnapshot, step.nodeId);
    return {
      index,
      title: redactText(step.title ?? step.nodeType, 200),
      nodeType: step.nodeType,
      status: step.status,
      attempts: step.attempts,
      durationMs: step.durationMs,
      ...(location.target ? { target: location.target } : {}),
      ...(location.window ? { window: location.window } : {}),
      ...(step.error?.code ? { errorCode: step.error.code } : {}),
      ...(step.error
        ? {
            errorMessage: redactText(step.error.businessMessage || step.error.message, 1000),
          }
        : {}),
    };
  });
  const failedIndex = flat.findIndex((item) => item.status === 'failed');
  const failedStep = failedIndex >= 0 ? flat[failedIndex] : undefined;
  return {
    taskName: redactText(run.taskName, 200),
    trigger: run.trigger,
    durationMs: run.durationMs,
    ...(run.error
      ? {
          error: {
            code: run.error.code,
            businessMessage: redactText(run.error.businessMessage, 1000),
            message: redactText(run.error.message, 2000),
            ...(run.error.businessCode ? { businessCode: run.error.businessCode } : {}),
          },
        }
      : {}),
    ...(failedStep ? { failedStep } : {}),
    steps: flat.slice(0, 20),
    ...(run.workflowSnapshot?.name
      ? { workflowName: redactText(run.workflowSnapshot.name, 200) }
      : {}),
  };
}

export interface ServiceRunLike {
  runId?: string;
  taskName?: string;
  status?: string;
  startedAt?: string;
  finishedAt?: string;
  durationMs?: number;
  steps?: ExecutionStep[];
  error?: {
    code?: string;
    message?: string;
    businessMessage?: string;
    businessCode?: string;
  } | null;
  variables?: Record<string, unknown>;
  queueId?: string;
  itemId?: string;
}

export function buildServiceFailurePayload(run: ServiceRunLike): FailurePayload {
  const startedAt = run.startedAt ?? new Date().toISOString();
  return buildFailurePayload({
    id: run.runId ?? 'service-run',
    taskId: run.queueId ?? run.itemId ?? 'service',
    taskName: run.taskName ?? '无人值守任务',
    trigger: 'manual',
    status: run.status === 'success' ? 'success' : 'failed',
    startedAt,
    finishedAt: run.finishedAt ?? startedAt,
    durationMs: run.durationMs ?? 0,
    steps: run.steps ?? [],
    summaryStatus: 'synced',
    ...(run.error
      ? {
          error: {
            code: run.error.code ?? 'UNKNOWN',
            message: run.error.message ?? run.error.businessMessage ?? '运行失败',
            businessMessage: run.error.businessMessage ?? run.error.message ?? '运行失败',
            ...(run.error.businessCode ? { businessCode: run.error.businessCode } : {}),
          },
        }
      : {}),
    ...(run.variables ? { variables: run.variables } : {}),
  });
}
