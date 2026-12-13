import { describe, expect, it } from 'vitest';

import type { LocalRun } from './model';
import { runsToCsv } from './runExport';

function run(patch: Partial<LocalRun> = {}): LocalRun {
  return {
    id: 'run-1',
    taskId: 'task-1',
    taskName: '每日对账',
    trigger: 'manual',
    status: 'failed',
    startedAt: '2026-12-08T08:00:00.000Z',
    finishedAt: '2026-12-08T08:00:03.000Z',
    durationMs: 3000,
    steps: [
      {
        nodeId: 'n1',
        nodeType: 'browser.click',
        title: '点击下载',
        status: 'failed',
        attempts: 1,
        durationMs: 120,
      },
    ],
    error: {
      code: 'ELEMENT_NOT_FOUND',
      businessMessage: '找不到"下载"按钮',
      message: 'locator timeout',
    },
    summaryStatus: 'pending',
    ...patch,
  };
}

describe('run export', () => {
  it('exports a BOM-prefixed CSV with readable labels', () => {
    const csv = runsToCsv([run()]);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv).toContain('"运行 ID","任务","触发方式","状态"');
    expect(csv).toContain('"手动"');
    expect(csv).toContain('"失败"');
    expect(csv).toContain('"ELEMENT_NOT_FOUND"');
    expect(csv).toContain('"点击下载"');
  });

  it('escapes quotes, commas and newlines', () => {
    const csv = runsToCsv([
      run({
        taskName: '任务,带逗号',
        error: {
          code: 'X',
          businessMessage: '第一行\n第二行 "引号"',
          message: 'm',
        },
      }),
    ]);
    expect(csv).toContain('"任务,带逗号"');
    expect(csv).toContain('"第一行\n第二行 ""引号"""');
  });
});
