import { NODE_DEFINITIONS, validateWorkflow, type Workflow } from '@dingbantongshi/workflow-schema';

export interface WorkflowCatalogEntry {
  type: string;
  title: string;
  risk: string;
  params: string[];
  required: string[];
}

export function buildWorkflowCatalog(): WorkflowCatalogEntry[] {
  return Object.values(NODE_DEFINITIONS).map((definition) => {
    const schema = definition.paramsSchema as {
      properties?: Record<string, unknown>;
      required?: string[];
    };
    return {
      type: definition.type,
      title: definition.title,
      risk: definition.riskLevel,
      params: Object.keys(schema.properties ?? {}),
      required: schema.required ?? [],
    };
  });
}

export function buildWorkflowPrompt(
  description: string,
  catalog: WorkflowCatalogEntry[] = buildWorkflowCatalog(),
): { system: string; prompt: string } {
  const system = [
    '你是 DingBanTongShi RPA 的流程生成助手。',
    '把用户的中文业务描述转换成一份完整、可执行的 DingBanTongShi workflow JSON。',
    '只能使用给定动作目录中的 type；params 只能包含该动作允许的 key；必填参数必须提供。',
    '使用 nodes 和 edges 表达顺序，startNodeId 指向入口节点；可以用 logic.if、logic.forEach、logic.while、logic.try、logic.switch。',
    '节点 id 使用 n1、n2 等唯一字符串。variables 可声明流程变量，value 为默认值。',
    '不要编造用户没有提供的账号、密码、文件路径或网址；不确定时使用示例占位并在 warnings 中提醒。',
    '只输出 JSON 对象，不要输出 Markdown 代码块或解释。',
    '格式：{"workflow":{"schemaVersion":"0.1","workflowId":"ai-generated","name":"流程名称","variables":{},"startNodeId":"n1","nodes":[{"id":"n1","type":"browser.open","title":"打开网页","params":{"url":"https://example.com"}}],"edges":[]},"warnings":["..."]}',
  ].join('\n');
  return {
    system,
    prompt: `动作目录：\n${JSON.stringify(catalog)}\n\n用户描述：\n${description}`,
  };
}

export function parseGeneratedWorkflow(text: string): {
  workflow: Workflow;
  warnings: string[];
} {
  const cleaned = text
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) {
    throw new Error('AI 没有返回可解析的流程 JSON。');
  }
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(cleaned.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    throw new Error('AI 返回的流程不是有效 JSON。');
  }
  const rawWorkflow =
    parsed.workflow && typeof parsed.workflow === 'object'
      ? (parsed.workflow as Record<string, unknown>)
      : parsed;
  const warnings = Array.isArray(parsed.warnings)
    ? parsed.warnings
        .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
        .slice(0, 20)
    : [];
  if (!Array.isArray(rawWorkflow.nodes) || rawWorkflow.nodes.length === 0) {
    throw new Error('AI 生成的流程没有节点。');
  }
  if (rawWorkflow.nodes.length > 50) {
    throw new Error('AI 生成的节点超过 50 个，请精简描述后重试。');
  }
  const nodes = rawWorkflow.nodes as Array<Record<string, unknown>>;
  const ids = new Set<string>();
  for (const [index, node] of nodes.entries()) {
    const id = typeof node.id === 'string' && node.id.trim() ? node.id.trim() : `n${index + 1}`;
    node.id = id;
    if (ids.has(id)) {
      throw new Error(`AI 生成的节点 id 重复：${id}`);
    }
    ids.add(id);
  }
  const workflow: Workflow = {
    ...(rawWorkflow as unknown as Workflow),
    schemaVersion: '0.1',
    workflowId:
      typeof rawWorkflow.workflowId === 'string' && /^[A-Za-z0-9_-]+$/.test(rawWorkflow.workflowId)
        ? rawWorkflow.workflowId
        : `ai-workflow-${Date.now().toString(36)}`,
    name:
      typeof rawWorkflow.name === 'string' && rawWorkflow.name.trim()
        ? rawWorkflow.name.trim().slice(0, 200)
        : 'AI 生成的流程',
    variables:
      rawWorkflow.variables && typeof rawWorkflow.variables === 'object'
        ? (rawWorkflow.variables as Workflow['variables'])
        : {},
    startNodeId:
      typeof rawWorkflow.startNodeId === 'string' && ids.has(rawWorkflow.startNodeId)
        ? rawWorkflow.startNodeId
        : String(nodes[0]?.id),
    nodes: nodes as unknown as Workflow['nodes'],
    edges: Array.isArray(rawWorkflow.edges) ? (rawWorkflow.edges as Workflow['edges']) : [],
  };
  const validation = validateWorkflow(workflow);
  if (!validation.valid) {
    const details = validation.issues
      .slice(0, 5)
      .map((issue) => `${issue.path} ${issue.message}`)
      .join('；');
    throw new Error(`AI 生成的流程校验失败：${details}`);
  }
  return { workflow, warnings };
}
