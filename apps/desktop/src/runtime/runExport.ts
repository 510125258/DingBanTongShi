import type { LocalRun } from './model';
import { t, tData } from '../i18n';

const TRIGGER_LABELS: Record<string, string> = {
  manual: 'ui.runtime.runExportTs.manual',
  schedule: 'ui.runtime.runExportTs.plan',
  hotkey: 'ui.runtime.runExportTs.hotkey',
  file: 'ui.runtime.runExportTs.file',
  webhook: 'Webhook',
  email: 'ui.runtime.runExportTs.mail',
  task: 'ui.runtime.runExportTs.sourceTask',
  startup: 'ui.runtime.runExportTs.start',
  recovery: 'ui.runtime.runExportTs.restore',
};

const STATUS_LABELS: Record<string, string> = {
  success: 'ui.runtime.runExportTs.complete',
  failed: 'ui.runtime.runExportTs.failed',
  cancelled: 'ui.runtime.runExportTs.stopped',
};

function cell(value: unknown): string {
  const text = value === null || value === undefined ? '' : String(value);
  return `"${text.replace(/"/g, '""')}"`;
}

export function runsToCsv(runs: LocalRun[]): string {
  const rows: unknown[][] = [
    [
      t('ui.runtime.runExportTs.runId'),
      t('ui.runtime.runExportTs.task'),
      t('ui.runtime.runExportTs.triggerMethod'),
      t('ui.runtime.runExportTs.status'),
      t('ui.runtime.runExportTs.startTime'),
      t('ui.runtime.runExportTs.endTime'),
      t('ui.runtime.runExportTs.timeTakenMs'),
      t('ui.runtime.runExportTs.numberOfSteps'),
      t('ui.runtime.runExportTs.errorCode'),
      t('ui.runtime.runExportTs.errorMessage'),
      t('ui.runtime.runExportTs.failedStep'),
    ],
    ...runs.map((run) => {
      const failed = run.steps.find((step) => step.status === 'failed');
      return [
        run.id,
        run.taskName,
        tData(TRIGGER_LABELS[run.trigger] ?? run.trigger),
        tData(STATUS_LABELS[run.status] ?? run.status),
        run.startedAt,
        run.finishedAt,
        run.durationMs,
        run.steps.length,
        run.error?.code ?? '',
        run.error?.businessMessage ?? run.error?.message ?? '',
        failed?.title ?? failed?.nodeType ?? '',
      ];
    }),
  ];
  return (
    String.fromCharCode(0xfeff) + rows.map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n'
  );
}
