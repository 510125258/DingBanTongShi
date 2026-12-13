import { describe, expect, it } from 'vitest';

import { buildFailurePayload, redactText } from './aiExplain';
import type { LocalRun } from './model';

const run: LocalRun = {
  id: 'run-1',
  taskId: 'task-1',
  taskName: '每日订单',
  trigger: 'manual',
  status: 'failed',
  startedAt: '2026-12-08T00:00:00.000Z',
  finishedAt: '2026-12-08T00:00:05.000Z',
  durationMs: 5000,
  summaryStatus: 'pending',
  error: {
    code: 'ELEMENT_NOT_FOUND',
    businessMessage: '页面上找不到要操作的内容。',
    message: 'locator timeout token=abc123',
  },
  steps: [
    {
      nodeId: 'n1',
      nodeType: 'browser.open',
      title: '打开网页',
      status: 'success',
      attempts: 1,
      durationMs: 1000,
    },
    {
      nodeId: 'n2',
      nodeType: 'browser.click',
      title: '点击提交',
      status: 'failed',
      attempts: 2,
      durationMs: 4000,
      error: {
        code: 'ELEMENT_NOT_FOUND',
        businessMessage: '找不到提交按钮。',
        message: 'Bearer secret-token',
      },
    },
  ],
  workflowSnapshot: {
    schemaVersion: '0.1',
    workflowId: 'wf-1',
    name: '每日订单',
    nodes: [
      { id: 'n1', type: 'browser.open', params: { url: 'https://example.com' } },
      {
        id: 'n2',
        type: 'browser.click',
        params: { target: '#submit token=abc123' },
      },
    ],
  },
  variables: { password: 'must-not-leak' },
};

describe('buildFailurePayload', () => {
  it('extracts the failed step and redacts secrets', () => {
    const payload = buildFailurePayload(run);

    expect(payload.taskName).toBe('每日订单');
    expect(payload.failedStep?.title).toBe('点击提交');
    expect(payload.failedStep?.target).toContain('[REDACTED]');
    expect(payload.error?.message).toContain('[REDACTED]');
    expect(JSON.stringify(payload)).not.toContain('must-not-leak');
    expect(JSON.stringify(payload)).not.toContain('secret-token');
  });

  it('redacts bearer tokens and long keys', () => {
    expect(redactText('Authorization: Bearer abc.def.ghi')).toContain('[REDACTED]');
    expect(redactText(`sk-${'a'.repeat(24)}`)).toBe('[REDACTED]');
    expect(redactText(`value=${'x'.repeat(120)}`)).toContain('[REDACTED]');
  });
});
