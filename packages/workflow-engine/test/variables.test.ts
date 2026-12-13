import { describe, expect, it } from 'vitest';

import { resolveValue, resolveVariables, WorkflowExecutionError } from '../src/index';
import type { Workflow } from '@dingbantongshi/workflow-schema';

const variables = {
  dir: 'C:/DingBanTongShi',
  amount: 100,
  flag: true,
  orders: [['A-1']],
};

describe('resolveValue', () => {
  it('replaces variables inside strings', () => {
    expect(resolveValue('{{dir}}/orders.csv', variables)).toBe('C:/DingBanTongShi/orders.csv');
  });

  it('preserves the type of a full variable reference', () => {
    expect(resolveValue('{{amount}}', variables)).toBe(100);
    expect(resolveValue('{{flag}}', variables)).toBe(true);
    expect(resolveValue('{{orders}}', variables)).toEqual([['A-1']]);
  });

  it('resolves nested objects and arrays', () => {
    expect(
      resolveValue({ path: '{{dir}}/a.csv', values: ['{{amount}}', '{{flag}}'] }, variables),
    ).toEqual({
      path: 'C:/DingBanTongShi/a.csv',
      values: [100, true],
    });
  });

  it('rejects missing variables', () => {
    expect(() => resolveValue('{{missing}}', variables)).toThrow(WorkflowExecutionError);
  });
});

describe('resolveVariables', () => {
  const workflow: Workflow = {
    schemaVersion: '0.1',
    workflowId: 'test',
    name: 'test',
    variables: {
      dir: { type: 'string', value: 'C:/DingBanTongShi' },
      password: { type: 'secretRef', value: 'bank-main' },
    },
    nodes: [{ id: 'n1', type: 'browser.open', params: { url: 'https://example.com' } }],
  };

  it('resolves secret references through the provider', async () => {
    const result = await resolveVariables(workflow, {
      get: (name) => (name === 'bank-main' ? 'secret-value' : ''),
    });

    expect(result).toEqual({
      dir: 'C:/DingBanTongShi',
      password: 'secret-value',
    });
  });

  it('rejects secret references without a provider', async () => {
    await expect(resolveVariables(workflow)).rejects.toMatchObject({
      code: 'SECRET_NOT_FOUND',
    });
  });
});
