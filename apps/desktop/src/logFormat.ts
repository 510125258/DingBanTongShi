import type { LogRecord } from '@dingbantongshi/execution-logger';

export function formatLogLine(record: LogRecord): string {
  const context =
    record.context && Object.keys(record.context).length > 0
      ? ` ${JSON.stringify(record.context)}`
      : '';

  return `[${record.time}] [${record.level}] ${record.message}${context}`;
}
