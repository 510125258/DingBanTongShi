import { t } from '../i18n';
import { stepAction, stepIoPreview, type DesignerStep, type WorkflowDraft } from './model';

export type VariableIssueKind = 'undefined' | 'unused' | 'type';

export interface VariableIssue {
  kind: VariableIssueKind;
  variable: string;
  stepId?: string;
  stepTitle?: string;
  field?: string;
  expectedType?: string;
  actualType?: string;
  message: string;
}

export interface VariableLineage {
  producers: string[];
  consumers: string[];
}

export interface VariableAnalysis {
  issues: VariableIssue[];
  undefined: VariableIssue[];
  unused: VariableIssue[];
  typeMismatches: VariableIssue[];
  lineage: Record<string, VariableLineage>;
}

interface VariableReference {
  variable: string;
  stepId: string;
  stepTitle: string;
  field: string;
}

const TABLE_FIELDS = new Set([
  'table',
  'left',
  'right',
  'lookupTable',
  'otherTable',
  'values',
  'rows',
  'sheets',
]);

const NUMBER_FIELDS = new Set([
  'startRow',
  'count',
  'row',
  'columnIndex',
  'leftKey',
  'rightKey',
  'keyColumn',
  'lookupKeyColumn',
  'valueColumn',
  'groupColumn',
  'x',
  'y',
  'latitude',
  'longitude',
  'accuracy',
  'scale',
  'steps',
  'maxItems',
  'limit',
  'maxSwipes',
  'maxIterations',
  'attempts',
  'index',
  'times',
  'delaySeconds',
  'responseStatus',
  'timeoutMs',
  'timeoutSeconds',
  'timeout',
  'polling',
  'port',
  'width',
  'height',
  'priority',
  'stableSeconds',
  'durationMs',
  'threshold',
]);

function typeLabel(type: string | undefined): string {
  switch (type) {
    case 'table':
      return t('ui.designer.variableAnalysis.types.table');
    case 'string':
      return t('ui.designer.variableAnalysis.types.string');
    case 'number':
      return t('ui.designer.variableAnalysis.types.number');
    case 'boolean':
      return t('ui.designer.variableAnalysis.types.boolean');
    case 'date':
      return t('ui.designer.variableAnalysis.types.date');
    case 'object':
      return t('ui.designer.variableAnalysis.types.object');
    case 'unknown':
      return t('ui.designer.variableAnalysis.types.unknown');
    default:
      return type ?? '';
  }
}

function collectReferences(
  value: unknown,
  field: string,
  add: (variable: string, field: string) => void,
): void {
  if (typeof value === 'string') {
    for (const match of value.matchAll(/\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g)) {
      if (match[1]) add(match[1], field);
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectReferences(item, field, add);
    return;
  }
  if (value !== null && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      collectReferences(item, key, add);
    }
  }
}

function stepReferences(draft: WorkflowDraft, step: DesignerStep): VariableReference[] {
  const action = stepAction(step);
  const stepTitle = step.title || action.nodeType;
  const references: VariableReference[] = [];
  const add = (variable: string, field: string): void => {
    references.push({ variable, stepId: step.id, stepTitle, field });
  };
  collectReferences(action.buildParams(step.answers ?? {}), 'params', add);
  if (step.runIf) collectReferences(step.runIf, 'runIf', add);
  return references;
}

export function analyzeVariables(draft: WorkflowDraft): VariableAnalysis {
  const undefinedIssues: VariableIssue[] = [];
  const unusedIssues: VariableIssue[] = [];
  const typeIssues: VariableIssue[] = [];
  const lineage: Record<string, VariableLineage> = {};
  const ensureLineage = (name: string): VariableLineage => {
    lineage[name] ??= { producers: [], consumers: [] };
    return lineage[name];
  };

  const allReferences: VariableReference[] = [];
  const types = new Map<string, string>();
  for (const [name, variable] of Object.entries(draft.variables ?? {})) {
    types.set(name, variable.type);
    ensureLineage(name);
  }

  // Per-step availability catches references to variables defined later.
  const available = new Set<string>(Object.keys(draft.variables ?? {}));
  for (const step of draft.steps) {
    let references: VariableReference[] = [];
    try {
      references = stepReferences(draft, step);
    } catch {
      // A malformed step is already surfaced by the workflow validation.
    }
    for (const reference of references) {
      allReferences.push(reference);
      ensureLineage(reference.variable).consumers.push(reference.stepTitle);
      if (!available.has(reference.variable)) {
        undefinedIssues.push({
          kind: 'undefined',
          variable: reference.variable,
          stepId: reference.stepId,
          stepTitle: reference.stepTitle,
          field: reference.field,
          message: t('ui.designer.variableAnalysis.undefined', {
            step: reference.stepTitle,
            variable: `{{${reference.variable}}}`,
          }),
        });
      }
    }

    try {
      const outputs = stepIoPreview(draft, step).outputs;
      for (const output of outputs) {
        ensureLineage(output.name).producers.push(step.title || stepAction(step).nodeType);
        if (!types.has(output.name)) types.set(output.name, output.type);
        available.add(output.name);
      }
    } catch {
      // Keep analyzing the remaining steps.
    }
  }

  // Edge conditions can use any variable produced in the workflow.
  for (const edge of draft.edges ?? []) {
    if (!edge.condition) continue;
    const target = draft.steps.find((step) => step.id === edge.to);
    const targetTitle = target?.title || edge.to;
    const references: VariableReference[] = [];
    collectReferences(edge.condition, 'condition', (variable) => {
      references.push({ variable, stepId: edge.to, stepTitle: targetTitle, field: 'condition' });
    });
    for (const reference of references) {
      allReferences.push(reference);
      ensureLineage(reference.variable).consumers.push(
        t('ui.designer.variableAnalysis.edgeConsumer', { step: targetTitle }),
      );
      if (!available.has(reference.variable)) {
        undefinedIssues.push({
          kind: 'undefined',
          variable: reference.variable,
          stepId: reference.stepId,
          stepTitle: targetTitle,
          field: 'condition',
          message: t('ui.designer.variableAnalysis.undefined', {
            step: targetTitle,
            variable: `{{${reference.variable}}}`,
          }),
        });
      }
    }
  }

  const referenceCounts = new Map<string, number>();
  for (const reference of allReferences) {
    referenceCounts.set(reference.variable, (referenceCounts.get(reference.variable) ?? 0) + 1);
  }
  for (const name of Object.keys(lineage)) {
    if (name.startsWith('__')) continue;
    if ((referenceCounts.get(name) ?? 0) > 0) continue;
    const declared = Boolean(draft.variables?.[name]);
    const produced = lineage[name]?.producers.length ?? 0;
    if (!declared && produced === 0) continue;
    unusedIssues.push({
      kind: 'unused',
      variable: name,
      message: t('ui.designer.variableAnalysis.unused', { variable: `{{${name}}}` }),
    });
  }

  for (const reference of allReferences) {
    const actual = types.get(reference.variable);
    if (!actual || actual === 'unknown') continue;
    const field = reference.field;
    if (TABLE_FIELDS.has(field) && actual !== 'table') {
      typeIssues.push({
        kind: 'type',
        variable: reference.variable,
        stepId: reference.stepId,
        stepTitle: reference.stepTitle,
        field,
        expectedType: 'table',
        actualType: actual,
        message: t('ui.designer.variableAnalysis.typeMismatch', {
          step: reference.stepTitle,
          field,
          expected: typeLabel('table'),
          variable: `{{${reference.variable}}}`,
          actual: typeLabel(actual),
        }),
      });
    } else if (
      NUMBER_FIELDS.has(field) &&
      ['table', 'boolean', 'date', 'object'].includes(actual)
    ) {
      typeIssues.push({
        kind: 'type',
        variable: reference.variable,
        stepId: reference.stepId,
        stepTitle: reference.stepTitle,
        field,
        expectedType: 'number',
        actualType: actual,
        message: t('ui.designer.variableAnalysis.typeMismatch', {
          step: reference.stepTitle,
          field,
          expected: typeLabel('number'),
          variable: `{{${reference.variable}}}`,
          actual: typeLabel(actual),
        }),
      });
    }
  }

  const dedupe = (items: VariableIssue[]): VariableIssue[] => {
    const seen = new Set<string>();
    return items.filter((item) => {
      const key = `${item.kind}:${item.variable}:${item.stepId ?? ''}:${item.field ?? ''}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  };

  const undefinedDeduped = dedupe(undefinedIssues);
  const unusedDeduped = dedupe(unusedIssues);
  const typeDeduped = dedupe(typeIssues);
  for (const entry of Object.values(lineage)) {
    entry.producers = [...new Set(entry.producers)];
    entry.consumers = [...new Set(entry.consumers)];
  }
  return {
    issues: [...undefinedDeduped, ...typeDeduped, ...unusedDeduped],
    undefined: undefinedDeduped,
    unused: unusedDeduped,
    typeMismatches: typeDeduped,
    lineage,
  };
}
