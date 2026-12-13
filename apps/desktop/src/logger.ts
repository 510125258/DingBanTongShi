import { createLogger, type LogSink } from '@dingbantongshi/execution-logger';
import { invoke } from '@tauri-apps/api/core';

import { formatLogLine } from './logFormat';

const tauriSink: LogSink = {
  write(record) {
    const line = formatLogLine(record);
    void invoke('log_message', { level: record.level, message: line }).catch((cause: unknown) => {
      console.error('Failed to write log to Tauri', cause);
    });
  },
};

export const logger = createLogger({
  level: import.meta.env.DEV ? 'debug' : 'info',
  context: { source: 'renderer' },
  sink: tauriSink,
});
