export interface FailureExplanation {
  summary: string;
  likelyCauses: string[];
  actions: string[];
  retryAdvice?: string;
}

export interface FailurePrompt {
  system: string;
  prompt: string;
}

export function buildFailurePrompt(payload: unknown): FailurePrompt {
  const system = [
    '你是 DingBanTongShi RPA 产品内的诊断助手。',
    '根据用户提供的失败信息，用业务人员能理解的中文解释最可能的原因，并给出可以直接执行的建议。',
    '不要编造没有提供的页面内容、变量值或软件细节。',
    '如果错误是 ELEMENT_NOT_FOUND，请优先建议检查页面或窗口是否变化、是否需要等待、是否在 iframe/弹窗内，并考虑使用 OCR 或图像兜底。',
    '如果错误是 LOGIN_REQUIRED，请建议重新登录或更新账号凭证。',
    '如果错误是 FILE_LOCKED，请建议关闭占用文件的程序。',
    '只输出一个 JSON 对象，不要输出 Markdown 代码块或额外解释。',
    'JSON 格式：{"summary":"一句话结论","likelyCauses":["原因1","原因2"],"actions":["建议1","建议2","建议3"],"retryAdvice":"重试建议"}',
  ].join('\n');
  return {
    system,
    prompt: `以下是失败信息（已脱敏）：\n${JSON.stringify(payload, null, 2)}`,
  };
}

function cleanList(value: unknown, limit: number): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .map((item) => (typeof item === 'string' ? item.trim() : ''))
    .filter(Boolean)
    .slice(0, limit);
}

export function parseFailureExplanation(text: string): FailureExplanation {
  const trimmed = text.trim();
  const withoutFence = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();
  const start = withoutFence.indexOf('{');
  const end = withoutFence.lastIndexOf('}');
  if (start < 0 || end <= start) {
    throw new Error('AI 没有返回可解析的 JSON 诊断结果。');
  }
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(withoutFence.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    throw new Error('AI 返回的诊断结果不是有效 JSON。');
  }
  const summary = typeof parsed.summary === 'string' ? parsed.summary.trim() : '';
  if (!summary) {
    throw new Error('AI 诊断结果缺少 summary 字段。');
  }
  const retryAdvice =
    typeof parsed.retryAdvice === 'string' && parsed.retryAdvice.trim()
      ? parsed.retryAdvice.trim()
      : undefined;
  return {
    summary: summary.slice(0, 2000),
    likelyCauses: cleanList(parsed.likelyCauses, 6),
    actions: cleanList(parsed.actions, 8),
    ...(retryAdvice ? { retryAdvice: retryAdvice.slice(0, 2000) } : {}),
  };
}
