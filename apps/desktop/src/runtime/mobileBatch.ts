import type { Workflow } from '@dingbantongshi/workflow-schema';

import { t } from '../i18n';

export type MobileBatchAction = 'start' | 'stop' | 'screenshot';

export interface MobileBatchOptions {
  packageName?: string;
  screenshotPath?: string;
}

export function mobileBatchWorkflow(
  action: MobileBatchAction,
  options: MobileBatchOptions = {},
): Workflow | null {
  const base = {
    schemaVersion: '0.1' as const,
    startNodeId: 'n1',
    nodes: [] as Workflow['nodes'],
  };
  if (action === 'start' || action === 'stop') {
    if (!options.packageName?.trim()) return null;
    return {
      ...base,
      workflowId: `mobile-batch-${action}`,
      name:
        action === 'start'
          ? t('ui.runtime.mobileBatch.startName')
          : t('ui.runtime.mobileBatch.stopName'),
      nodes: [
        {
          id: 'n1',
          type: action === 'start' ? 'mobile.launch' : 'mobile.stop',
          params: { packageName: options.packageName.trim() },
        },
      ],
    };
  }
  if (!options.screenshotPath?.trim()) return null;
  return {
    ...base,
    workflowId: 'mobile-batch-screenshot',
    name: t('ui.runtime.mobileBatch.screenshotName'),
    nodes: [
      {
        id: 'n1',
        type: 'mobile.screenshot',
        params: { path: options.screenshotPath.trim() },
      },
    ],
  };
}

export function batchScreenshotPath(serial: string, now = Date.now()): string {
  const safe = serial.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 80);
  return `C:/DingBanTongShi/screenshots/mobile-batch-${safe}-${now}.png`;
}

export interface MobileBatchResult {
  serial: string;
  ok: boolean;
  durationMs: number;
  detail: string;
}

export function failedSerials(results: MobileBatchResult[]): string[] {
  return results.filter((result) => !result.ok).map((result) => result.serial);
}
