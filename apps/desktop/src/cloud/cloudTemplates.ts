import type { Workflow } from '@dingbantongshi/workflow-schema';
import { parseWorkflowJson } from '@dingbantongshi/workflow-schema';

import type { OrgContent } from './cloudClient';
import { t } from '../i18n';
import { migrationPlan, recordMigrationPlan } from '../runtime/migrationAudit';

export interface CloudTemplate {
  id: string;
  name: string;
  summary: string;
  icon: string;
  estimate: string;
  version: string;
  official: boolean;
  workflow: Workflow;
}

function text(value: unknown, fallback = ''): string {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

export function parseCloudTemplate(record: OrgContent): CloudTemplate | null {
  if (record.type !== 'template') {
    return null;
  }
  const payload =
    record.payload && typeof record.payload === 'object' && !Array.isArray(record.payload)
      ? (record.payload as Record<string, unknown>)
      : {};
  const workflowValue =
    payload.kind === 'dingbantongshi.template.v1'
      ? payload.workflow
      : payload.workflow && typeof payload.workflow === 'object'
        ? payload.workflow
        : payload.schemaVersion
          ? payload
          : null;
  if (!workflowValue || typeof workflowValue !== 'object') {
    return null;
  }
  const plan = migrationPlan(workflowValue);
  if (plan.changed || plan.issues.length > 0) {
    recordMigrationPlan('cloud-template', plan, {
      outcome: plan.issues.length > 0 ? 'blocked' : 'migrated',
      workflowName: text(payload.name, record.name),
      workflowId: (workflowValue as { workflowId?: string }).workflowId,
    });
  }
  if (plan.issues.length > 0) {
    return null;
  }
  const validation = parseWorkflowJson(JSON.stringify(plan.workflow));
  if (!validation.valid) {
    return null;
  }
  const workflow = plan.workflow;
  return {
    id: record.id,
    name: text(payload.name, record.name),
    summary: text(payload.summary, t('ui.cloud.cloudTemplatesTs.enterpriseCloudTemplate')),
    icon: text(payload.icon, '☁️'),
    estimate: text(
      payload.estimate,
      t('ui.cloud.cloudTemplatesTs.nodes', { length: workflow.nodes.length }),
    ),
    version: record.version,
    official: !record.tenantId,
    workflow,
  };
}
