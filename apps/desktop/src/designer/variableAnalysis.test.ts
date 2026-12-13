import { describe, expect, it } from 'vitest';

import { addStep, createDraft } from './model';
import { analyzeVariables } from './variableAnalysis';

describe('variable analysis', () => {
  it('finds undefined references and builds lineage', () => {
    let draft = createDraft('变量检查');
    draft = addStep(draft, 'excel-read', { path: 'orders.xlsx' });
    draft = addStep(draft, 'data-filter', {
      table: '{{excel_1}}',
      columnIndex: '0',
      compare: 'equals',
      value: 'A-1',
    });
    draft = addStep(draft, 'excel-write', {
      table: '{{missing}}',
      path: 'out.xlsx',
    });

    const analysis = analyzeVariables(draft);

    expect(analysis.undefined.map((issue) => issue.variable)).toContain('missing');
    expect(analysis.undefined[0]?.stepId).toBe(draft.steps[2]!.id);
    expect(analysis.lineage.excel_1?.producers.length).toBeGreaterThan(0);
    expect(analysis.lineage.excel_1?.consumers).toContain(draft.steps[1]!.title);
  });

  it('finds unused declared variables and table type mismatches', () => {
    let draft = createDraft('变量类型');
    draft.variables = {
      unusedValue: { type: 'string', value: 'x' },
      textValue: { type: 'string', value: 'not a table' },
    };
    draft = addStep(draft, 'data-filter', {
      table: '{{textValue}}',
      columnIndex: '0',
      compare: 'equals',
      value: 'A-1',
    });

    const analysis = analyzeVariables(draft);

    expect(analysis.unused.map((issue) => issue.variable)).toContain('unusedValue');
    expect(
      analysis.typeMismatches.some(
        (issue) => issue.variable === 'textValue' && issue.expectedType === 'table',
      ),
    ).toBe(true);
  });
});
