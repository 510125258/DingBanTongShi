export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface LogRecord {
  time: string;
  level: LogLevel;
  message: string;
  context?: Record<string, unknown>;
}

export interface LogSink {
  write(record: LogRecord): void;
}

export interface LoggerOptions {
  level?: LogLevel;
  context?: Record<string, unknown>;
  sink?: LogSink;
  now?: () => Date;
}

export interface Logger {
  debug(message: string, context?: Record<string, unknown>): void;
  info(message: string, context?: Record<string, unknown>): void;
  warn(message: string, context?: Record<string, unknown>): void;
  error(message: string, context?: Record<string, unknown>): void;
  child(context: Record<string, unknown>): Logger;
}

const LEVEL_WEIGHT: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

const SECRET_KEY_PATTERN = /pass(word)?|secret|token|cookie|authorization|api[-_]?key/i;
const REDACTED = '[REDACTED]';

export function redact(value: unknown, seen = new WeakSet<object>()): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => redact(item, seen));
  }

  if (value !== null && typeof value === 'object') {
    if (seen.has(value)) {
      return '[Circular]';
    }
    seen.add(value);

    const result: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      result[key] = SECRET_KEY_PATTERN.test(key) ? REDACTED : redact(item, seen);
    }
    return result;
  }

  return value;
}

const consoleSink: LogSink = {
  write(record) {
    const line = JSON.stringify(record);
    if (record.level === 'error') {
      console.error(line);
    } else if (record.level === 'warn') {
      console.warn(line);
    } else {
      console.log(line);
    }
  },
};

export function createLogger(options: LoggerOptions = {}): Logger {
  const threshold = LEVEL_WEIGHT[options.level ?? 'info'];
  const sink = options.sink ?? consoleSink;
  const baseContext = options.context ?? {};
  const now = options.now ?? (() => new Date());

  function write(level: LogLevel, message: string, context?: Record<string, unknown>): void {
    if (LEVEL_WEIGHT[level] < threshold) {
      return;
    }

    const merged = { ...baseContext, ...context };
    const record: LogRecord = {
      time: now().toISOString(),
      level,
      message,
      context: redact(merged) as Record<string, unknown>,
    };

    sink.write(record);
  }

  return {
    debug: (message, context) => write('debug', message, context),
    info: (message, context) => write('info', message, context),
    warn: (message, context) => write('warn', message, context),
    error: (message, context) => write('error', message, context),
    child: (context) =>
      createLogger({
        ...options,
        context: { ...baseContext, ...context },
        sink,
        now,
      }),
  };
}
