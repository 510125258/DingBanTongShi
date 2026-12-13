import { parseWorkflowJson } from '@dingbantongshi/workflow-schema';
import { describe, expect, it } from 'vitest';

import { batchScreenshotPath, failedSerials, mobileBatchWorkflow } from './mobileBatch';

describe('mobile batch workflows', () => {
  it('builds start and stop workflows', () => {
    for (const action of ['start', 'stop'] as const) {
      const workflow = mobileBatchWorkflow(action, { packageName: 'com.example.app' });
      expect(workflow).not.toBeNull();
      const parsed = parseWorkflowJson(JSON.stringify(workflow));
      expect(parsed.valid, JSON.stringify(parsed.issues)).toBe(true);
      expect(workflow?.nodes[0]?.type).toBe(action === 'start' ? 'mobile.launch' : 'mobile.stop');
    }
    expect(mobileBatchWorkflow('start')).toBeNull();
  });

  it('builds screenshot workflows with safe paths', () => {
    const path = batchScreenshotPath('emulator-5554', 1000);
    expect(path).toBe('C:/DingBanTongShi/screenshots/mobile-batch-emulator-5554-1000.png');
    const workflow = mobileBatchWorkflow('screenshot', { screenshotPath: path });
    const parsed = parseWorkflowJson(JSON.stringify(workflow));
    expect(parsed.valid, JSON.stringify(parsed.issues)).toBe(true);
    expect(mobileBatchWorkflow('screenshot')).toBeNull();
  });

  it('collects serials that need a retry', () => {
    expect(
      failedSerials([
        { serial: 'A', ok: true, durationMs: 1, detail: '' },
        { serial: 'B', ok: false, durationMs: 2, detail: 'failed' },
        { serial: 'C', ok: false, durationMs: 3, detail: 'failed' },
      ]),
    ).toEqual(['B', 'C']);
  });
});
