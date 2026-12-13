import { describe, expect, it } from 'vitest';

import {
  alertThrottleKey,
  buildAlertMessage,
  resetAlertThrottle,
  shouldSendAlert,
} from './failureAlert';

describe('failure alert', () => {
  it('builds a readable alert message', () => {
    const message = buildAlertMessage({
      taskName: '每日对账',
      runId: 'run-1',
      errorCode: 'ELEMENT_NOT_FOUND',
      businessMessage: '找不到下载按钮',
      failedStep: '点击下载',
      startedAt: '2026-12-08T00:00:00.000Z',
      durationMs: 4200,
      source: 'service',
      itemId: 'item-1',
    });

    expect(message).toContain('【顶班同事任务失败】');
    expect(message).toContain('每日对账');
    expect(message).toContain('ELEMENT_NOT_FOUND');
    expect(message).toContain('找不到下载按钮');
    expect(message).toContain('点击下载');
    expect(message).toContain('Windows 服务');
  });

  it('throttles the same task and error code', () => {
    resetAlertThrottle();
    const key = alertThrottleKey({
      taskName: '每日对账',
      errorCode: 'ELEMENT_NOT_FOUND',
      source: 'local',
    });

    expect(shouldSendAlert(key, 5, 1_000)).toBe(true);
    expect(shouldSendAlert(key, 5, 2_000)).toBe(false);
    expect(shouldSendAlert(key, 5, 1_000 + 5 * 60_000 + 1)).toBe(true);
  });
});
