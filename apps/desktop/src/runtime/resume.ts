import type { Workflow } from '@dingbantongshi/workflow-schema';

import type { LocalRun } from './model';

export interface StepResumePlan {
  nodeId: string;
  workflow: Workflow;
  variables: Record<string, unknown>;
  subflowSnapshots?: Record<string, Workflow>;
}

/**
 * Builds a resume plan that starts execution at the failed node with the
 * variables captured after the last successful step. Failures inside loops,
 * try blocks or subflows restart the outermost container from the beginning,
 * because the engine cannot reconstruct a partial loop stack or subflow frame.
 * Browser sessions are not restored; the browser profile still applies.
 */
export function resumeVariables(
  workflow: Workflow,
  variables: Record<string, unknown> | undefined,
): Record<string, unknown> {
  const secretNames = new Set(
    Object.entries(workflow.variables ?? {})
      .filter(([, definition]) => definition.type === 'secretRef')
      .map(([name]) => name),
  );
  return Object.fromEntries(
    Object.entries(variables ?? {}).filter(
      ([name]) => name !== '__stopMessage' && !secretNames.has(name),
    ),
  );
}

export function stepResumePlan(run: LocalRun): StepResumePlan | null {
  if (run.status !== 'failed' || !run.workflowSnapshot) {
    return null;
  }
  const failed = run.steps.find((step) => step.status === 'failed');
  if (!failed) {
    return null;
  }
  const workflow = run.workflowSnapshot;
  const membership = new Map<string, string>();
  for (const item of workflow.nodes) {
    for (const member of [
      ...(item.body ?? []),
      ...(item.catchBody ?? []),
      ...(item.finallyBody ?? []),
    ]) {
      if (!membership.has(member)) membership.set(member, item.id);
    }
  }
  let resumeId = failed.nodeId;
  const visited = new Set<string>();
  while (membership.has(resumeId) && !visited.has(resumeId)) {
    visited.add(resumeId);
    resumeId = membership.get(resumeId)!;
  }
  const node = workflow.nodes.find((item) => item.id === resumeId);
  if (!node) {
    return null;
  }

  const variables = resumeVariables(workflow, run.variables);

  return {
    nodeId: node.id,
    workflow: { ...workflow, startNodeId: node.id },
    variables,
    subflowSnapshots: run.subflowSnapshots,
  };
}
