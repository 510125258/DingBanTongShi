export interface ElementCandidate {
  tag: string;
  text?: string;
  id?: string;
  name?: string;
  placeholder?: string;
  ariaLabel?: string;
  role?: string;
  type?: string;
  selector: string;
}

export interface RepairPrompt {
  system: string;
  prompt: string;
}

export function buildRepairPrompt(
  target: string,
  page: { url?: string; title?: string },
  candidates: ElementCandidate[],
): RepairPrompt {
  const system = [
    '你是 DingBanTongShi RPA 的网页元素定位修复助手。',
    '用户原来的定位策略已经失效。请从候选元素中选出最匹配业务目标的唯一元素。',
    '只输出 JSON 对象：{"selector":"css=#id 或其他支持的定位策略","confidence":0.0,"reason":"简短原因"}。',
    '支持的定位策略前缀：css=、xpath=、text=、label=、placeholder=、testid=、title=、alt=。',
    '如果不确定或没有合适元素，输出 {"selector":"","confidence":0,"reason":"..."}。',
    '不要选择与目标文字无关的导航、页脚、广告或隐藏元素。',
  ].join('\n');
  return {
    system,
    prompt: [
      `原定位：${target}`,
      page.url ? `页面地址：${page.url}` : '',
      page.title ? `页面标题：${page.title}` : '',
      '候选元素：',
      JSON.stringify(candidates.slice(0, 80)),
    ]
      .filter(Boolean)
      .join('\n'),
  };
}

export function parseRepairSelector(text: string): string | undefined {
  const cleaned = text
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) {
    return undefined;
  }
  let parsed: { selector?: unknown; confidence?: unknown };
  try {
    parsed = JSON.parse(cleaned.slice(start, end + 1)) as typeof parsed;
  } catch {
    return undefined;
  }
  if (typeof parsed.selector !== 'string') {
    return undefined;
  }
  const selector = parsed.selector.trim();
  if (!selector || selector.length > 500) {
    return undefined;
  }
  const confidence = typeof parsed.confidence === 'number' ? parsed.confidence : 1;
  if (confidence < 0.5) {
    return undefined;
  }
  return selector;
}
