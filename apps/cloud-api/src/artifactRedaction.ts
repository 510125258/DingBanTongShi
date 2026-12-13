export interface ArtifactRedactionResult {
  data: Buffer;
  redacted: boolean;
  rules: string[];
}

interface RedactionRule {
  name: string;
  pattern: RegExp;
  replacement: string;
}

const RULES: RedactionRule[] = [
  {
    name: 'email',
    pattern: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,
    replacement: '***@***',
  },
  {
    name: 'cn-mobile',
    pattern: /(?<!\d)1[3-9]\d{9}(?!\d)/g,
    replacement: '***',
  },
  {
    name: 'cn-id',
    pattern: /(?<!\d)\d{17}[\dXx](?!\d)/g,
    replacement: '***',
  },
  {
    name: 'bearer-token',
    pattern: /Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
    replacement: 'Bearer ***',
  },
  {
    name: 'secret-assignment',
    pattern: /((?:api[_-]?key|token|secret|password)["']?\s*[:=]\s*["']?)[^\s"',}&?#]{8,}/gi,
    replacement: '$1***',
  },
  {
    name: 'secret-query',
    pattern:
      /([?&](?:token|access_token|api_key|apikey|key|password|secret|signature|sig)=)[^&\s"'<>]+/gi,
    replacement: '$1***',
  },
];

function redactString(value: string, applied: Set<string>): string {
  let result = value;
  for (const rule of RULES) {
    rule.pattern.lastIndex = 0;
    if (!rule.pattern.test(result)) continue;
    rule.pattern.lastIndex = 0;
    result = result.replace(rule.pattern, rule.replacement);
    applied.add(rule.name);
  }
  return result;
}

const SENSITIVE_KEY = /(api[_-]?key|token|secret|password|authorization|cookie|session)/i;
const SENSITIVE_HEADER =
  /^(authorization|cookie|set-cookie|x-api-key|api-key|proxy-authorization)$/i;

function redactJsonValue(value: unknown, applied: Set<string>, key = ''): unknown {
  if (typeof value === 'string') {
    if (SENSITIVE_KEY.test(key) && value.trim()) {
      applied.add('secret-field');
      return '***';
    }
    return redactString(value, applied);
  }
  if (Array.isArray(value)) {
    const cookieList = /cookie/i.test(key);
    return value.map((item) => {
      if (item && typeof item === 'object' && !Array.isArray(item)) {
        const record = item as Record<string, unknown>;
        const name = typeof record.name === 'string' ? record.name : '';
        const querySecret = /query/i.test(key) && SENSITIVE_KEY.test(name);
        if (
          typeof record.value === 'string' &&
          record.value.trim() &&
          (SENSITIVE_HEADER.test(name) || (cookieList && name) || querySecret)
        ) {
          applied.add('header-secret');
          return { ...record, value: '***' };
        }
      }
      return redactJsonValue(item, applied, key);
    });
  }
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([childKey, item]) => [
      childKey,
      redactJsonValue(item, applied, childKey),
    ]),
  );
}

/**
 * Redact common secrets from text and JSON evidence. Binary evidence such as
 * screenshots is left for manual redaction.
 */
export function redactArtifactData(data: Buffer, contentType: string): ArtifactRedactionResult {
  const normalized = contentType.toLowerCase();
  if (!normalized.includes('json') && !normalized.startsWith('text/plain')) {
    return { data, redacted: false, rules: [] };
  }
  const applied = new Set<string>();
  if (normalized.includes('json')) {
    try {
      const parsed = JSON.parse(data.toString('utf8')) as unknown;
      const redacted = redactJsonValue(parsed, applied);
      return {
        data: Buffer.from(`${JSON.stringify(redacted, null, 2)}\n`, 'utf8'),
        redacted: applied.size > 0,
        rules: [...applied],
      };
    } catch {
      // Fall through to plain-text redaction for malformed JSON.
    }
  }
  const text = redactString(data.toString('utf8'), applied);
  return {
    data: Buffer.from(text, 'utf8'),
    redacted: applied.size > 0,
    rules: [...applied],
  };
}
