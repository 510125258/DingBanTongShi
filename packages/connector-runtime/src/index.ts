import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import {
  activeConnectorOperations,
  connectorOperation,
  validateConnectorManifest,
  verifyConnectorManifestSignature,
  type ConnectorAuth,
  type ConnectorManifest,
  type ConnectorOperation,
} from '@dingbantongshi/connector-contract';

export const CONNECTOR_MANIFEST_FILE = 'connector.manifest.json';

export interface ConnectorSecrets {
  get(name: string): Promise<string> | string;
  /** Optional: persist a rotated refresh token back to the vault. */
  set?(name: string, value: string): Promise<void> | void;
}

export interface ConnectorRuntimeOptions {
  secrets?: ConnectorSecrets;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export interface ConnectorInfo {
  id: string;
  name: string;
  version: string;
  operations: string[];
  permissions: string[];
}

export interface ConnectorInvokeRequest {
  connectorId: string;
  operationId: string;
  input?: unknown;
  timeoutMs?: number;
}

export interface ConnectorInvokeResult {
  status: number;
  headers: Record<string, string>;
  body: unknown;
  pages?: number;
}

interface InstalledConnector {
  manifest: ConnectorManifest;
  directory: string;
}

interface AuthResult {
  headers: Record<string, string>;
  query: Record<string, string>;
}

interface TokenCacheEntry {
  token: string;
  expiresAt: number;
}

function objectInput(input: unknown): Record<string, unknown> {
  return input && typeof input === 'object' && !Array.isArray(input)
    ? (input as Record<string, unknown>)
    : {};
}

function extractItems(body: unknown): unknown[] | null {
  if (Array.isArray(body)) return body;
  if (body && typeof body === 'object') {
    const record = body as Record<string, unknown>;
    for (const key of ['items', 'data', 'results', 'rows']) {
      if (Array.isArray(record[key])) return record[key] as unknown[];
    }
  }
  return null;
}

function extractCursor(body: unknown, path?: string): string | undefined {
  if (!body || typeof body !== 'object') return undefined;
  const record = body as Record<string, unknown>;
  if (path) {
    const value = path.split('.').reduce<unknown>((current, key) => {
      if (!current || typeof current !== 'object') return undefined;
      return (current as Record<string, unknown>)[key];
    }, record);
    return typeof value === 'string' ? value : undefined;
  }
  for (const key of ['next', 'nextCursor', 'next_cursor']) {
    if (typeof record[key] === 'string') return record[key] as string;
  }
  return undefined;
}

function parseBody(text: string, contentType: string): unknown {
  if (/json/i.test(contentType)) {
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }
  return text;
}

export class ConnectorRuntime {
  private readonly connectors = new Map<string, InstalledConnector>();
  private readonly tokens = new Map<string, TokenCacheEntry>();
  private readonly refreshTokens = new Map<string, string>();
  private readonly rateHistory = new Map<string, number[]>();
  private readonly secrets?: ConnectorSecrets;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;

  constructor(options: ConnectorRuntimeOptions = {}) {
    this.secrets = options.secrets;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.timeoutMs = Math.max(1_000, options.timeoutMs ?? 30_000);
    this.sleep = options.sleep ?? ((ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
    this.now = options.now ?? Date.now;
  }

  async install(directory: string): Promise<ConnectorInfo> {
    const text = await readFile(join(directory, CONNECTOR_MANIFEST_FILE), 'utf8');
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (error) {
      throw new Error(`connector manifest is invalid JSON: ${String(error)}`, { cause: error });
    }
    const validation = validateConnectorManifest(parsed);
    if (!validation.valid || !validation.manifest) {
      throw new Error(`invalid connector manifest: ${validation.errors.join('; ')}`);
    }
    const manifest = validation.manifest;
    if (this.connectors.has(manifest.id)) {
      throw new Error(`connector is already installed: ${manifest.id}`);
    }
    this.connectors.set(manifest.id, { manifest, directory });
    return this.info(manifest);
  }

  /** Install an already-parsed manifest, for example one fetched from a registry. */
  installManifest(
    input: unknown,
    options: { publisher?: unknown; trustedKeys?: Record<string, string> } = {},
  ): ConnectorInfo {
    const validation = validateConnectorManifest(input);
    if (!validation.valid || !validation.manifest) {
      throw new Error(`invalid connector manifest: ${validation.errors.join('; ')}`);
    }
    const manifest = validation.manifest;
    if (options.publisher !== undefined) {
      verifyConnectorManifestSignature(manifest, options.publisher, options.trustedKeys);
    }
    if (this.connectors.has(manifest.id)) {
      throw new Error(`connector is already installed: ${manifest.id}`);
    }
    this.connectors.set(manifest.id, { manifest, directory: '' });
    return this.info(manifest);
  }

  list(): ConnectorInfo[] {
    return [...this.connectors.values()].map(({ manifest }) => this.info(manifest));
  }

  async invoke(request: ConnectorInvokeRequest): Promise<ConnectorInvokeResult> {
    const installed = this.connectors.get(request.connectorId);
    if (!installed) throw new Error(`connector is not installed: ${request.connectorId}`);
    const operation = connectorOperation(installed.manifest, request.operationId);
    if (!operation) throw new Error(`connector operation not found: ${request.operationId}`);
    if (operation.deprecated) {
      throw new Error(
        `connector operation is deprecated: ${request.operationId} — ${operation.deprecated.message}`,
      );
    }
    const input = objectInput(request.input);
    const auth = await this.auth(installed.manifest);
    const timeoutMs = Math.max(1_000, request.timeoutMs ?? this.timeoutMs);

    if (operation.pagination && operation.pagination.mode !== 'none') {
      return this.invokePaginated(installed, operation, input, auth, timeoutMs);
    }
    return this.requestPage(installed, operation, input, auth, timeoutMs);
  }

  private info(manifest: ConnectorManifest): ConnectorInfo {
    return {
      id: manifest.id,
      name: manifest.name,
      version: manifest.version,
      operations: activeConnectorOperations(manifest).map((operation) => operation.id),
      permissions: [...manifest.permissions],
    };
  }

  private async auth(manifest: ConnectorManifest): Promise<AuthResult> {
    const auth = manifest.auth;
    if (auth.type === 'none') return { headers: {}, query: {} };
    if (!this.secrets) throw new Error(`connector ${manifest.id} requires a secret provider`);
    const readSecret = async (name: string): Promise<string> => {
      const value = await this.secrets!.get(name);
      if (!value) throw new Error(`connector secret is missing: ${name}`);
      return value;
    };
    if (auth.type === 'basic') {
      const username = await readSecret(auth.usernameSecret);
      const password = await readSecret(auth.passwordSecret);
      return {
        headers: {
          Authorization: `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`,
        },
        query: {},
      };
    }
    if (auth.type === 'bearer') {
      return {
        headers: { Authorization: `Bearer ${await readSecret(auth.tokenSecret)}` },
        query: {},
      };
    }
    if (auth.type === 'apiKey') {
      const value = await readSecret(auth.secret);
      return auth.in === 'header'
        ? { headers: { [auth.name]: value }, query: {} }
        : { headers: {}, query: { [auth.name]: value } };
    }
    const token = await this.oauthToken(manifest.id, auth);
    return { headers: { Authorization: `Bearer ${token}` }, query: {} };
  }

  private async oauthToken(
    connectorId: string,
    auth: Extract<ConnectorAuth, { type: 'oauth2' }>,
  ): Promise<string> {
    const cacheKey = `${connectorId}:${auth.tokenUrl}`;
    const cached = this.tokens.get(cacheKey);
    if (cached && cached.expiresAt > this.now() + 30_000) return cached.token;
    const refreshToken =
      (auth.refreshTokenSecret && this.refreshTokens.get(cacheKey)) ||
      (auth.refreshTokenSecret ? await this.secrets!.get(auth.refreshTokenSecret) : '');
    const body = new URLSearchParams({
      grant_type: refreshToken ? 'refresh_token' : 'client_credentials',
      client_id: await this.secrets!.get(auth.clientIdSecret),
      client_secret: await this.secrets!.get(auth.clientSecretSecret),
      ...(auth.scopes && auth.scopes.length > 0 ? { scope: auth.scopes.join(' ') } : {}),
      ...(refreshToken ? { refresh_token: refreshToken } : {}),
    });
    const response = await this.fetchImpl(auth.tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`oauth token request failed: HTTP ${response.status}`);
    const parsed = JSON.parse(text) as {
      access_token?: string;
      expires_in?: number;
      refresh_token?: string;
    };
    if (!parsed.access_token) throw new Error('oauth token response has no access_token');
    if (
      auth.refreshTokenSecret &&
      typeof parsed.refresh_token === 'string' &&
      parsed.refresh_token.trim() &&
      parsed.refresh_token !== refreshToken
    ) {
      this.refreshTokens.set(cacheKey, parsed.refresh_token);
      try {
        await this.secrets!.set?.(auth.refreshTokenSecret, parsed.refresh_token);
      } catch {
        // Keep the rotated token in memory when the vault is read-only.
      }
    }
    this.tokens.set(cacheKey, {
      token: parsed.access_token,
      expiresAt: this.now() + Math.max(60, Number(parsed.expires_in) || 3600) * 1000,
    });
    return parsed.access_token;
  }

  private async rateLimit(connectorId: string, operation: ConnectorOperation): Promise<void> {
    const limit = Number(operation.rateLimitPerMinute) || 0;
    if (limit <= 0) return;
    for (;;) {
      const now = this.now();
      const history = (this.rateHistory.get(connectorId) ?? []).filter(
        (time) => now - time < 60_000,
      );
      if (history.length < limit) {
        history.push(now);
        this.rateHistory.set(connectorId, history);
        return;
      }
      const wait = Math.max(50, history[0]! + 60_000 - now);
      await this.sleep(wait);
    }
  }

  private buildUrl(
    manifest: ConnectorManifest,
    operation: ConnectorOperation,
    input: Record<string, unknown>,
    authQuery: Record<string, string>,
    extraQuery: Record<string, string> = {},
  ): { url: URL; remaining: Record<string, unknown> } {
    const remaining = { ...input };
    const path = operation.path.replace(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_match, name: string) => {
      const value = remaining[name];
      delete remaining[name];
      if (value === undefined || value === null) {
        throw new Error(`connector input is missing path parameter: ${name}`);
      }
      return encodeURIComponent(String(value));
    });
    const url = new URL(path, manifest.baseUrl);
    for (const [key, value] of Object.entries({ ...authQuery, ...extraQuery })) {
      url.searchParams.set(key, value);
    }
    return { url, remaining };
  }

  private async requestPage(
    installed: InstalledConnector,
    operation: ConnectorOperation,
    input: Record<string, unknown>,
    auth: AuthResult,
    timeoutMs: number,
    extraQuery: Record<string, string> = {},
  ): Promise<ConnectorInvokeResult> {
    await this.rateLimit(installed.manifest.id, operation);
    const { url, remaining } = this.buildUrl(
      installed.manifest,
      operation,
      input,
      auth.query,
      extraQuery,
    );
    const method = operation.method;
    const headers: Record<string, string> = { ...operation.headers, ...auth.headers };
    let body: RequestInit['body'];
    if (method === 'GET' || method === 'DELETE') {
      for (const [key, value] of Object.entries(remaining)) {
        if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
      }
    } else if (operation.body === 'form') {
      headers['Content-Type'] = 'application/x-www-form-urlencoded';
      body = new URLSearchParams(
        Object.entries(remaining)
          .filter(([, value]) => value !== undefined && value !== null)
          .map(([key, value]) => [key, String(value)] as [string, string]),
      );
    } else if (operation.body === 'json' || operation.body === undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(remaining);
    }

    const attempts = Math.max(1, Math.min(10, operation.retry?.attempts ?? 1));
    const backoffMs = Math.max(0, Math.min(60_000, operation.retry?.backoffMs ?? 500));
    let lastError = '';
    let lastStatus = 0;
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        const response = await this.fetchImpl(url, {
          method,
          headers,
          ...(body === undefined ? {} : { body }),
          signal: AbortSignal.timeout(timeoutMs),
        });
        lastStatus = response.status;
        const text = await response.text();
        if (response.ok) {
          const responseHeaders: Record<string, string> = {};
          response.headers.forEach((value, key) => {
            responseHeaders[key] = value;
          });
          return {
            status: response.status,
            headers: responseHeaders,
            body: parseBody(text, response.headers.get('content-type') ?? ''),
          };
        }
        lastError = `HTTP ${response.status}: ${text.slice(0, 500)}`;
        if (response.status < 500 && response.status !== 429) break;
      } catch (error) {
        lastError = error instanceof Error ? error.message : String(error);
      }
      if (attempt < attempts) await this.sleep(backoffMs * attempt);
    }
    throw new Error(
      `connector ${installed.manifest.id}/${operation.id} failed${lastStatus ? ` (HTTP ${lastStatus})` : ''}: ${lastError}`,
    );
  }

  private async invokePaginated(
    installed: InstalledConnector,
    operation: ConnectorOperation,
    input: Record<string, unknown>,
    auth: AuthResult,
    timeoutMs: number,
  ): Promise<ConnectorInvokeResult> {
    const pagination = operation.pagination!;
    const maxPages = Math.max(1, Math.min(1000, pagination.maxPages ?? 20));
    const items: unknown[] = [];
    let pages = 0;
    let last: ConnectorInvokeResult | null = null;
    if (pagination.mode === 'page') {
      const pageParam = pagination.pageParam ?? 'page';
      const limitParam = pagination.limitParam;
      const remaining = { ...input };
      delete remaining[pageParam];
      if (limitParam) delete remaining[limitParam];
      for (let page = 1; page <= maxPages; page += 1) {
        const extra: Record<string, string> = { [pageParam]: String(page) };
        if (limitParam) extra[limitParam] = String(input[limitParam] ?? 100);
        last = await this.requestPage(installed, operation, remaining, auth, timeoutMs, extra);
        pages += 1;
        const pageItems = extractItems(last.body);
        if (!pageItems) {
          if (pages === 1) return last;
          break;
        }
        items.push(...pageItems);
        if (pageItems.length === 0) break;
        if (limitParam && pageItems.length < Number(input[limitParam] ?? 100)) break;
      }
    } else {
      const cursorParam = pagination.cursorParam ?? 'cursor';
      let cursor = typeof input[cursorParam] === 'string' ? String(input[cursorParam]) : undefined;
      const remaining = { ...input };
      delete remaining[cursorParam];
      const seen = new Set<string>();
      for (let page = 1; page <= maxPages; page += 1) {
        const extra = cursor ? { [cursorParam]: cursor } : {};
        last = await this.requestPage(installed, operation, remaining, auth, timeoutMs, extra);
        pages += 1;
        const pageItems = extractItems(last.body);
        if (!pageItems) {
          if (pages === 1) return last;
          break;
        }
        items.push(...pageItems);
        const next = extractCursor(last.body, pagination.nextPath);
        if (!next || seen.has(next)) break;
        seen.add(next);
        cursor = next;
      }
    }
    return {
      status: last?.status ?? 200,
      headers: last?.headers ?? {},
      body: items,
      pages,
    };
  }
}
