import { BUSINESS_ACTIONS, type BusinessAction } from '@dingbantongshi/business-actions';

export interface CatalogQuestion {
  key: string;
  label: string;
  kind: string;
  required?: boolean;
  options?: string[];
}

export interface CatalogAction {
  id: string;
  title: string;
  summary: string;
  questions: CatalogQuestion[];
}

export interface GeneratedStep {
  actionId: string;
  title?: string;
  answers: Record<string, string>;
  source: string;
}

export interface GeneratedStepsResult {
  steps: GeneratedStep[];
  warnings: string[];
}

export function buildActionCatalog(actions: BusinessAction[] = BUSINESS_ACTIONS): CatalogAction[] {
  return actions.map((action) => ({
    id: action.id,
    title: action.titleKey,
    summary: action.summaryKey,
    questions: action.questions.map((question) => ({
      key: question.key,
      label: question.labelKey,
      kind: question.kind,
      ...(question.required ? { required: true } : {}),
      ...(question.options ? { options: question.options.map((option) => option.value) } : {}),
    })),
  }));
}

export function buildGenerationPrompt(
  description: string,
  catalog: CatalogAction[] = buildActionCatalog(),
): { system: string; prompt: string } {
  const system = [
    '你是 DingBanTongShi RPA 的流程生成助手。',
    '把用户的中文业务描述拆成可执行步骤，只能使用给定的动作目录。',
    '答案必须使用每个动作定义的问题 key；不要编造文件路径、网址、账号或选择项。',
    '用户没有提供的必填信息可以留空，并在 warnings 中提醒。',
    '输出一个 JSON 对象，不要输出 Markdown 代码块或额外解释。',
    '格式：{"steps":[{"actionId":"browser-open","title":"打开网页","answers":{"url":"https://example.com"}}],"warnings":["缺少..."]}',
  ].join('\n');
  return {
    system,
    prompt: `动作目录：\n${JSON.stringify(catalog)}\n\n用户描述：\n${description}`,
  };
}

function stringAnswers(
  action: BusinessAction,
  value: unknown,
  warnings: string[],
): Record<string, string> {
  const allowed = new Map(action.questions.map((question) => [question.key, question]));
  const answers: Record<string, string> = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return answers;
  }
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    const question = allowed.get(key);
    if (!question) {
      warnings.push(`动作「${action.nodeType}」不支持参数 ${key}，已忽略。`);
      continue;
    }
    if (raw === undefined || raw === null) {
      continue;
    }
    const text = typeof raw === 'string' ? raw : String(raw);
    if (question.options && question.options.length > 0) {
      const match = question.options.find((option) => option.value === text);
      if (!match) {
        warnings.push(`动作「${action.nodeType}」的 ${question.key} 取值无效，已忽略。`);
        continue;
      }
    }
    answers[key] = text;
  }
  return answers;
}

export function validateGeneratedSteps(
  value: unknown,
  actions: BusinessAction[] = BUSINESS_ACTIONS,
): GeneratedStepsResult {
  const warnings: string[] = [];
  const byId = new Map(actions.map((action) => [action.id, action]));
  const rawSteps =
    value && typeof value === 'object' && Array.isArray((value as { steps?: unknown }).steps)
      ? ((value as { steps: unknown[] }).steps as unknown[])
      : [];
  const rawWarnings =
    value && typeof value === 'object' && Array.isArray((value as { warnings?: unknown }).warnings)
      ? ((value as { warnings: unknown[] }).warnings as unknown[])
      : [];
  for (const warning of rawWarnings.slice(0, 20)) {
    if (typeof warning === 'string' && warning.trim()) {
      warnings.push(warning.trim().slice(0, 500));
    }
  }

  const steps: GeneratedStep[] = [];
  for (const raw of rawSteps.slice(0, 40)) {
    if (!raw || typeof raw !== 'object') {
      continue;
    }
    const item = raw as Record<string, unknown>;
    const actionId = typeof item.actionId === 'string' ? item.actionId.trim() : '';
    const action = byId.get(actionId);
    if (!action) {
      warnings.push(`AI 返回了未知动作 ${actionId || '(空)'}，已跳过。`);
      continue;
    }
    const answers = stringAnswers(action, item.answers, warnings);
    for (const question of action.questions) {
      if (question.required && !answers[question.key]?.trim()) {
        warnings.push(`动作「${action.nodeType}」缺少必填项：${question.key}。`);
      }
    }
    steps.push({
      actionId,
      ...(typeof item.title === 'string' && item.title.trim()
        ? { title: item.title.trim().slice(0, 200) }
        : {}),
      answers,
      source:
        typeof item.title === 'string' && item.title.trim()
          ? item.title.trim().slice(0, 200)
          : 'AI 生成',
    });
  }

  if (steps.length === 0) {
    warnings.push('AI 没有生成可用的步骤，请补充更明确的描述。');
  }
  return { steps, warnings };
}
