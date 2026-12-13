import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, extname, join } from 'node:path';

export interface AiEndpointConfig {
  baseUrl: string;
  model: string;
  apiKey?: string;
  temperature?: number;
  maxTokens?: number;
  timeoutSeconds?: number;
}

export interface AiRuntimeConfig extends AiEndpointConfig {
  enabled?: boolean;
  autoRepair?: boolean;
  /** Optional per-modality model overrides. */
  models?: { text?: string; json?: string; vision?: string };
  /** Optional fallback endpoint when the primary request fails. */
  fallback?: AiEndpointConfig;
  /** Redact credential-looking substrings before sending prompts; enabled by default. */
  privacyRedaction?: boolean;
  /** Local usage guard: maximum AI requests per local day (0 = unlimited). */
  dailyRequestLimit?: number;
  /** Optional per-1K-token prices used for local cost estimates. */
  pricing?: { inputPer1k?: number; outputPer1k?: number };
}

export interface AiUsageEntry {
  at: string;
  model: string;
  provider: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  cost: number;
}

const MAX_USAGE_ENTRIES = 2000;

function usageFile(): string {
  const override = process.env.DINGBANTONGSHI_AI_USAGE_FILE?.trim();
  if (override) return override;
  const base = process.env.LOCALAPPDATA?.trim() || '.';
  return join(base, 'DingBanTongShi', 'ai-usage.json');
}

function localDay(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toDateString();
}

function usageCost(
  config: AiRuntimeConfig,
  promptTokens: number,
  completionTokens: number,
): number {
  const input = Number(config.pricing?.inputPer1k) || 0;
  const output = Number(config.pricing?.outputPer1k) || 0;
  return Number(((promptTokens / 1000) * input + (completionTokens / 1000) * output).toFixed(6));
}

async function readUsage(): Promise<AiUsageEntry[]> {
  try {
    const parsed = JSON.parse(await readFile(usageFile(), 'utf8')) as unknown;
    return Array.isArray(parsed) ? (parsed as AiUsageEntry[]) : [];
  } catch {
    return [];
  }
}

async function writeUsage(entries: AiUsageEntry[]): Promise<void> {
  try {
    const file = usageFile();
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, JSON.stringify(entries.slice(-MAX_USAGE_ENTRIES)), 'utf8');
  } catch {
    // Usage accounting is best-effort and never blocks a request.
  }
}

export async function readAiUsage(): Promise<AiUsageEntry[]> {
  return readUsage();
}

export function summarizeAiUsage(entries: AiUsageEntry[]): {
  requestsToday: number;
  tokensToday: number;
  costToday: number;
  requestsTotal: number;
  tokensTotal: number;
  costTotal: number;
} {
  const today = new Date().toDateString();
  let requestsToday = 0;
  let tokensToday = 0;
  let costToday = 0;
  let tokensTotal = 0;
  let costTotal = 0;
  for (const entry of entries) {
    const tokens = Number(entry.totalTokens) || 0;
    const cost = Number(entry.cost) || 0;
    tokensTotal += tokens;
    costTotal += cost;
    if (localDay(entry.at) === today) {
      requestsToday += 1;
      tokensToday += tokens;
      costToday += cost;
    }
  }
  return {
    requestsToday,
    tokensToday,
    costToday: Number(costToday.toFixed(6)),
    requestsTotal: entries.length,
    tokensTotal,
    costTotal: Number(costTotal.toFixed(6)),
  };
}

export interface AiChatRequest {
  system?: string;
  prompt: string;
  image?: string;
  json?: boolean;
  temperature?: number;
  maxTokens?: number;
}

export interface AiChatResult {
  text: string;
  model?: string;
  provider?: 'primary' | 'fallback';
  usage?: Record<string, number>;
}

interface ChatCompletionResponse {
  model?: string;
  usage?: Record<string, number>;
  choices?: Array<{
    finish_reason?: string;
    message?: {
      content?: string | Array<{ type?: string; text?: string }>;
      reasoning_content?: string;
    };
  }>;
  error?: { message?: string; type?: string };
}

type ChatContent = string | Array<{ type?: string; text?: string }> | undefined;

function messageText(content: ChatContent, reasoning?: string): string {
  if (typeof content === 'string' && content.trim()) {
    return content;
  }
  if (Array.isArray(content)) {
    const combined = content
      .map((part) => (typeof part.text === 'string' ? part.text : ''))
      .join('');
    if (combined.trim()) {
      return combined;
    }
  }
  return typeof reasoning === 'string' ? reasoning : '';
}

const SECRET_PATTERNS: Array<[RegExp, string]> = [
  [/Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, 'Bearer ***'],
  [/((?:api[_-]?key|token|secret|password)["']?\s*[:=]\s*["']?)[^\s"',}]{8,}/gi, '$1***'],
];

function redactPrompt(value: string): string {
  let result = value;
  for (const [pattern, replacement] of SECRET_PATTERNS) {
    result = result.replace(pattern, replacement);
  }
  return result;
}

function endpoint(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  if (/\/chat\/completions$/i.test(trimmed)) {
    return trimmed;
  }
  return `${trimmed}/chat/completions`;
}

function mimeFor(path: string): string {
  switch (extname(path).toLowerCase()) {
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.webp':
      return 'image/webp';
    case '.gif':
      return 'image/gif';
    default:
      return 'image/png';
  }
}

async function imageUrl(image: string): Promise<string> {
  if (/^(https?:|data:)/i.test(image)) {
    return image;
  }
  const data = await readFile(image);
  return `data:${mimeFor(image)};base64,${data.toString('base64')}`;
}

export interface AiClientOptions {
  fetchImpl?: typeof fetch;
}

export class AiClient {
  readonly autoRepair: boolean;
  private readonly fetchImpl: typeof fetch;

  constructor(
    private readonly config: AiRuntimeConfig,
    options: AiClientOptions = {},
  ) {
    this.autoRepair = config.autoRepair === true;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  private modelFor(request: AiChatRequest): string {
    if (request.image && this.config.models?.vision?.trim()) {
      return this.config.models.vision.trim();
    }
    if (request.json && this.config.models?.json?.trim()) {
      return this.config.models.json.trim();
    }
    return this.config.models?.text?.trim() || this.config.model;
  }

  private body(
    request: AiChatRequest,
    messages: Array<Record<string, unknown>>,
    endpointConfig: AiEndpointConfig,
    model: string,
  ): Record<string, unknown> {
    const body: Record<string, unknown> = {
      model,
      messages,
      temperature: request.temperature ?? endpointConfig.temperature ?? 0.2,
    };
    const maxTokens = request.maxTokens ?? endpointConfig.maxTokens;
    if (maxTokens && maxTokens > 0) {
      body.max_tokens = Math.round(maxTokens);
    }
    if (request.json) {
      body.response_format = { type: 'json_object' };
    }
    return body;
  }

  private async send(
    request: AiChatRequest,
    messages: Array<Record<string, unknown>>,
    endpointConfig: AiEndpointConfig,
    model: string,
    provider: 'primary' | 'fallback',
  ): Promise<AiChatResult> {
    const body = this.body(request, messages, endpointConfig, model);
    const timeoutMs = Math.max(5, endpointConfig.timeoutSeconds ?? 60) * 1000;
    let response: Response;
    try {
      response = await this.fetchImpl(endpoint(endpointConfig.baseUrl), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(endpointConfig.apiKey ? { Authorization: `Bearer ${endpointConfig.apiKey}` } : {}),
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      throw new Error(
        `无法连接 AI 服务：${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      );
    }

    const payload = (await response.json().catch(() => ({}))) as ChatCompletionResponse;
    if (!response.ok) {
      const detail = payload.error?.message ?? `HTTP ${response.status}`;
      throw new Error(`AI 服务返回错误：${detail}`);
    }
    const choice = payload.choices?.[0];
    const text = messageText(choice?.message?.content, choice?.message?.reasoning_content);
    if (!text.trim()) {
      throw new Error(
        choice?.finish_reason === 'length'
          ? 'AI 推理用尽了 token 上限，请提高最大 token 或更换非推理模型。'
          : 'AI 服务没有返回内容。',
      );
    }
    if (
      choice?.finish_reason === 'length' &&
      !(typeof choice?.message?.content === 'string' && choice.message.content.trim())
    ) {
      throw new Error('AI 推理用尽了 token 上限，请提高最大 token 或更换非推理模型。');
    }
    return { text, model: payload.model ?? model, provider, usage: payload.usage };
  }

  private async ensureQuota(): Promise<void> {
    const limit = Math.floor(Number(this.config.dailyRequestLimit) || 0);
    if (limit <= 0) return;
    const usage = summarizeAiUsage(await readUsage());
    if (usage.requestsToday >= limit) {
      throw new Error(
        `AI daily request limit reached (${usage.requestsToday}/${limit}); adjust the local quota or try again tomorrow.`,
      );
    }
  }

  private async recordUsage(result: AiChatResult): Promise<void> {
    const usage = result.usage ?? {};
    const promptTokens = Number(usage.prompt_tokens) || 0;
    const completionTokens = Number(usage.completion_tokens) || 0;
    const totalTokens = Number(usage.total_tokens) || promptTokens + completionTokens;
    const entries = await readUsage();
    entries.push({
      at: new Date().toISOString(),
      model: result.model ?? this.config.model,
      provider: result.provider ?? 'primary',
      promptTokens,
      completionTokens,
      totalTokens,
      cost: usageCost(this.config, promptTokens, completionTokens),
    });
    await writeUsage(entries);
  }

  async chat(request: AiChatRequest): Promise<AiChatResult> {
    await this.ensureQuota();
    const privacy =
      this.config.privacyRedaction === false ? (value: string) => value : redactPrompt;
    const system = request.system?.trim() ? privacy(request.system.trim()) : '';
    const prompt = privacy(request.prompt);
    const messages: Array<Record<string, unknown>> = [];
    if (system) {
      messages.push({ role: 'system', content: system });
    }
    if (request.image) {
      messages.push({
        role: 'user',
        content: [
          { type: 'text', text: prompt },
          { type: 'image_url', image_url: { url: await imageUrl(request.image) } },
        ],
      });
    } else {
      messages.push({ role: 'user', content: prompt });
    }

    const targets: Array<{
      config: AiEndpointConfig;
      model: string;
      provider: 'primary' | 'fallback';
    }> = [{ config: this.config, model: this.modelFor(request), provider: 'primary' }];
    if (this.config.fallback?.baseUrl?.trim() && this.config.fallback.model?.trim()) {
      targets.push({
        config: {
          ...this.config.fallback,
          baseUrl: this.config.fallback.baseUrl.trim(),
          model: this.config.fallback.model.trim(),
        },
        model: this.config.fallback.model.trim(),
        provider: 'fallback',
      });
    }

    const failures: string[] = [];
    for (const target of targets) {
      try {
        const result = await this.send(
          request,
          messages,
          target.config,
          target.model,
          target.provider,
        );
        await this.recordUsage(result);
        return result;
      } catch (error) {
        failures.push(error instanceof Error ? error.message : String(error));
      }
    }
    throw new Error(`所有 AI 路由均失败：${failures.join('；')}`);
  }
}

export function createAiClientFromEnv(
  env: Record<string, string | undefined> = process.env,
): AiClient | undefined {
  const raw = env.DINGBANTONGSHI_AI_CONFIG;
  if (!raw) {
    return undefined;
  }
  let config: AiRuntimeConfig;
  try {
    config = JSON.parse(raw) as AiRuntimeConfig;
  } catch {
    throw new Error('DINGBANTONGSHI_AI_CONFIG is not valid JSON');
  }
  if (config.enabled === false || !config.baseUrl?.trim() || !config.model?.trim()) {
    return undefined;
  }
  return new AiClient({
    ...config,
    baseUrl: config.baseUrl.trim(),
    model: config.model.trim(),
  });
}
