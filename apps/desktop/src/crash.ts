import { invoke } from '@tauri-apps/api/core';

import { logger } from './logger';

const reported = new Set<string>();

async function writeCrashReport(source: string, message: string, stack?: string): Promise<void> {
  const key = `${source}:${message}`;
  if (reported.has(key)) {
    return;
  }
  reported.add(key);

  logger.error('renderer crash', { source, message, stack });

  try {
    const path = await invoke<string>('write_crash_report', {
      source,
      message,
      stack: stack ?? null,
    });
    console.error(`Crash report written to ${path}`);
  } catch (cause) {
    console.error('Failed to write crash report', cause);
  }
}

export function installCrashHandlers(): void {
  window.addEventListener('error', (event) => {
    void writeCrashReport(
      'window.error',
      event.message,
      event.error instanceof Error ? event.error.stack : undefined,
    );
  });

  window.addEventListener('unhandledrejection', (event) => {
    const reason: unknown = event.reason;
    const message = reason instanceof Error ? reason.message : String(reason);
    const stack = reason instanceof Error ? reason.stack : undefined;
    void writeCrashReport('unhandledrejection', message, stack);
  });
}

export function simulateFrontendCrash(): void {
  setTimeout(() => {
    throw new Error('simulated frontend error for M0-T07');
  }, 0);
}
