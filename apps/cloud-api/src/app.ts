import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';

import {
  ALL_PERMISSIONS,
  assertTenant,
  defaultFeaturesForPlan,
  defaultPermissions,
  deploymentLicenseState,
  CloudError,
  CLOUD_ERRORS,
  publicKeyRawBase64,
  sha256Hex,
  signLicense,
  verifyContentRecord,
  type AuditEvent,
  type CloudUser,
  type ContentRecord,
  type CustomRole,
  type Device,
  type KeyPairPem,
  type Permission,
  type Robot,
  type ReleaseEnvironment,
  type RunSummary,
  type LdapConfig,
  type SloConfig,
  type SsoConfig,
  type Tenant,
  type TenantRole,
  type WorkflowRelease,
  type WorkQueueItem,
  type ConnectorListing,
  type DeploymentLicenseClaims,
  type LicenseFeature,
  type ConnectorListingKind,
  type MarketplaceRevocation,
  type PluginListing,
  type PluginPackageSignature,
} from '@dingbantongshi/cloud-domain';
import {
  signConnectorManifest,
  validateConnectorManifest,
  verifyConnectorManifestSignature,
  type ConnectorManifest,
  type ConnectorPublisherSignature,
} from '@dingbantongshi/connector-contract';
import { validatePluginManifest } from '@dingbantongshi/plugin-contract';
import {
  pluginDescriptorSha256,
  verifyPluginDescriptorSignature,
} from '@dingbantongshi/plugin-loader';

import { createAuthToken, verifyAuthToken, type AuthClaims } from './auth.js';
import {
  CloudStore,
  hashPassword,
  ROLE_POLICY_PERMISSIONS_VERSION,
  verifyPassword,
  type ArtifactRecord,
  type CloudStoreSnapshot,
  type DraftRecord,
} from './store.js';
import type { ArtifactStorage } from './artifactStorage.js';
import { autoRedactImage, type OcrTextBox } from './artifactImageRedaction.js';
import { recognizeArtifactImage } from './artifactOcr.js';
import { redactArtifactData } from './artifactRedaction.js';
import { buildTenantMetrics, defaultSloConfig } from './observability.js';
import {
  DEFAULT_INSTANCE_OFFLINE_MS,
  buildCapacityTrend,
  instanceStatus,
  isInstanceRole,
  isLogLevel,
  normalizeMetrics,
  type InstanceHeartbeatInput,
  type InstanceHeartbeatLog,
} from './instanceTelemetry.js';
import { listDrillReports, nativeBackupStatus, type NativeBackupTargets } from './pgBackup.js';
import { evaluateTenantSlo } from './sloEvaluation.js';
import { openWebhookSecret, sealWebhookSecret } from './sloSecrets.js';
import {
  authenticateLdapUser,
  ldapConfigMatchesEmail,
  ldapSettingsFromConfig,
  ldaptsAuthenticator,
  testLdapConnection,
  type LdapAuthenticator,
  type LdapConnectionResult,
} from './ldap.js';
import {
  generateRecoveryCodes,
  generateTotpSecret,
  hashRecoveryCode,
  matchRecoveryCode,
  verifyTotp,
} from './totp.js';

const MAX_BODY_BYTES = 8 * 1_024 * 1_024;
const ACCESS_TTL_SECONDS = 12 * 60 * 60;
const REFRESH_TTL_SECONDS = 30 * 24 * 60 * 60;
const PASSWORD_SETUP_TTL_SECONDS = 7 * 24 * 60 * 60;
const CLIENT_HEALTH_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_FAILURES = 5;
const RELEASE_ENVIRONMENTS = new Set<ReleaseEnvironment>(['dev', 'test', 'prod']);
const DEFAULT_TENANT_RATE_LIMIT = 600;
const COST_PER_RUN = Number(process.env.DINGBANTONGSHI_COST_PER_RUN ?? 0.05) || 0;
const COST_PER_GB_MONTH = Number(process.env.DINGBANTONGSHI_COST_PER_GB_MONTH ?? 0.5) || 0;
const COST_PER_SEAT = Number(process.env.DINGBANTONGSHI_COST_PER_SEAT ?? 50) || 0;
const INSTANCE_OFFLINE_MS = Math.max(
  15_000,
  Number(process.env.DINGBANTONGSHI_INSTANCE_OFFLINE_MS ?? DEFAULT_INSTANCE_OFFLINE_MS) ||
    DEFAULT_INSTANCE_OFFLINE_MS,
);

function monthStartIso(now = new Date()): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
}

const SHA256_PATTERN = /^[a-f0-9]{64}$/i;

function objectValue(value: unknown, name: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new CloudError(CLOUD_ERRORS.VALIDATION_ERROR, `${name} must be an object`, 400);
  }
  return value as Record<string, unknown>;
}

function pluginFileHashes(value: unknown): Record<string, string> {
  const record = objectValue(value, 'files');
  const entries = Object.entries(record);
  if (entries.length === 0) {
    throw new CloudError(CLOUD_ERRORS.VALIDATION_ERROR, 'files must not be empty', 400);
  }
  if (entries.length > 2_000) {
    throw new CloudError(CLOUD_ERRORS.VALIDATION_ERROR, 'files exceeds 2000 entries', 400);
  }
  const files: Record<string, string> = {};
  for (const [path, hash] of entries) {
    const normalized = path.replace(/\\/g, '/');
    if (
      !normalized ||
      normalized.startsWith('/') ||
      normalized.split('/').includes('..') ||
      normalized.length > 300
    ) {
      throw new CloudError(CLOUD_ERRORS.VALIDATION_ERROR, `invalid plugin file path: ${path}`, 400);
    }
    if (typeof hash !== 'string' || !SHA256_PATTERN.test(hash)) {
      throw new CloudError(
        CLOUD_ERRORS.VALIDATION_ERROR,
        `invalid sha256 for plugin file: ${path}`,
        400,
      );
    }
    files[normalized] = hash.toLowerCase();
  }
  return files;
}

function pluginSignatureValue(value: unknown): PluginPackageSignature {
  const signature = objectValue(value, 'package.signature');
  if (signature.algorithm !== 'ed25519') {
    throw new CloudError(CLOUD_ERRORS.VALIDATION_ERROR, 'signature.algorithm must be ed25519', 400);
  }
  const keyId = requiredString(signature, 'keyId', 200);
  const publicKey = requiredString(signature, 'publicKey', 10_000);
  if (!publicKey.includes('PUBLIC KEY')) {
    throw new CloudError(
      CLOUD_ERRORS.VALIDATION_ERROR,
      'signature.publicKey must be a PEM public key',
      400,
    );
  }
  return {
    schemaVersion: 1,
    algorithm: 'ed25519',
    keyId,
    publicKey,
    signature: requiredString(signature, 'signature', 10_000),
  };
}

function marketplacePluginInput(body: Record<string, unknown>) {
  const validation = validatePluginManifest(body.manifest);
  if (!validation.valid || !validation.manifest) {
    throw new CloudError(
      CLOUD_ERRORS.VALIDATION_ERROR,
      `invalid plugin manifest: ${validation.errors.join('; ')}`,
      400,
    );
  }
  const manifest = validation.manifest;
  const files = pluginFileHashes(body.files);
  if (!files[manifest.entry]) {
    throw new CloudError(
      CLOUD_ERRORS.VALIDATION_ERROR,
      `files must include the plugin entry: ${manifest.entry}`,
      400,
    );
  }
  const packageRecord = objectValue(body.package, 'package');
  const downloadUrl = requiredString(packageRecord, 'downloadUrl', 2_000);
  try {
    const url = new URL(downloadUrl);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('bad protocol');
  } catch {
    throw new CloudError(
      CLOUD_ERRORS.VALIDATION_ERROR,
      'package.downloadUrl must be an http(s) URL',
      400,
    );
  }
  const packageSha256 = requiredString(packageRecord, 'sha256', 64).toLowerCase();
  if (!SHA256_PATTERN.test(packageSha256)) {
    throw new CloudError(CLOUD_ERRORS.VALIDATION_ERROR, 'package.sha256 must be sha256', 400);
  }
  const signature = pluginSignatureValue(packageRecord.signature);
  try {
    verifyPluginDescriptorSignature(manifest, files, signature);
  } catch (error) {
    throw new CloudError(
      CLOUD_ERRORS.VALIDATION_ERROR,
      `plugin signature verification failed: ${
        error instanceof Error ? error.message : String(error)
      }`,
      400,
    );
  }
  return {
    manifest,
    files,
    downloadUrl,
    packageSha256,
    signature,
    descriptorSha256: pluginDescriptorSha256(manifest, files),
  };
}

function marketplaceConnectorInput(body: Record<string, unknown>) {
  const kind: ConnectorListingKind =
    body.kind === undefined || body.kind === 'connector'
      ? 'connector'
      : body.kind === 'template'
        ? 'template'
        : (() => {
            throw new CloudError(
              CLOUD_ERRORS.VALIDATION_ERROR,
              'kind must be connector or template',
              400,
            );
          })();
  const validation = validateConnectorManifest(body.manifest);
  if (!validation.valid || !validation.manifest) {
    throw new CloudError(
      CLOUD_ERRORS.VALIDATION_ERROR,
      `invalid connector manifest: ${validation.errors.join('; ')}`,
      400,
    );
  }
  const manifest = validation.manifest;
  const tags = Array.isArray(body.tags)
    ? Array.from(
        new Set(
          body.tags
            .filter((item): item is string => typeof item === 'string')
            .map((item) => item.trim())
            .filter(Boolean),
        ),
      ).slice(0, 20)
    : [];
  if (tags.some((tag) => tag.length > 40)) {
    throw new CloudError(CLOUD_ERRORS.VALIDATION_ERROR, 'tags must be 40 characters or less', 400);
  }
  let publisher: ConnectorPublisherSignature | null = null;
  if (body.publisher !== undefined) {
    try {
      publisher = verifyConnectorManifestSignature(manifest, body.publisher);
    } catch (error) {
      throw new CloudError(
        CLOUD_ERRORS.VALIDATION_ERROR,
        `connector signature verification failed: ${
          error instanceof Error ? error.message : String(error)
        }`,
        400,
      );
    }
  }
  return {
    kind,
    manifest,
    tags,
    publisher,
    connectorId: manifest.id,
    name: manifest.name,
    version: manifest.version,
    description:
      typeof body.description === 'string'
        ? body.description.slice(0, 2_000)
        : (manifest.description ?? '').slice(0, 2_000),
  };
}

function parseReleaseEnvironment(value: unknown): ReleaseEnvironment {
  if (typeof value === 'string' && RELEASE_ENVIRONMENTS.has(value as ReleaseEnvironment)) {
    return value as ReleaseEnvironment;
  }
  throw new CloudError(CLOUD_ERRORS.VALIDATION_ERROR, 'environment must be dev, test or prod', 400);
}

const ROBOT_OFFLINE_MS = Math.max(
  15_000,
  Number(process.env.DINGBANTONGSHI_ROBOT_OFFLINE_MS ?? 120_000) || 120_000,
);

function robotHeartbeatIsStale(
  robot: Pick<Robot, 'status' | 'lastHeartbeatAt'>,
  now = Date.now(),
): boolean {
  if (robot.status === 'disabled') return false;
  if (!robot.lastHeartbeatAt) return true;
  return now - new Date(robot.lastHeartbeatAt).getTime() > ROBOT_OFFLINE_MS;
}

function effectiveRobotStatus(robot: Robot, now = Date.now()): Robot['status'] {
  if (robot.draining) return 'draining';
  if (robotHeartbeatIsStale(robot, now)) return 'offline';
  return robot.status;
}

/** Compare up to major.minor.patch; a pre-release suffix is treated as the same base version. */
function robotVersionMeets(actual: string, required: string): boolean {
  if (!required.trim()) return true;
  const parse = (value: string): number[] =>
    value
      .trim()
      .replace(/^v/i, '')
      .split(/[.+-]/)
      .slice(0, 3)
      .map((part) => {
        const parsed = Number.parseInt(part, 10);
        return Number.isFinite(parsed) ? parsed : 0;
      });
  const left = parse(actual);
  const right = parse(required);
  for (let index = 0; index < 3; index += 1) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) return difference > 0;
  }
  return true;
}

function markRobotIdle(store: CloudStore, robotId: string | null): void {
  if (!robotId) return;
  const robot = store.robots.find((item) => item.id === robotId);
  if (!robot || robot.draining || robot.status === 'disabled') return;
  const processing = store.queueItems.some(
    (item) => item.robotId === robotId && item.status === 'processing',
  );
  if (!processing) robot.status = 'online';
}

function enqueueCompensation(
  store: CloudStore,
  item: WorkQueueItem,
  actor: string,
): WorkQueueItem | null {
  if (!item.compensation || typeof item.compensation !== 'object') return null;
  if (Object.keys(item.compensation).length === 0) return null;
  const existing = store.queueItems.find(
    (entry) => entry.idempotencyKey === `compensation:${item.id}`,
  );
  if (existing) {
    item.compensationItemId = existing.id;
    return existing;
  }
  const now = store.now();
  const sourceQueue = store.workQueues.find((queue) => queue.id === item.queueId);
  const compensation: WorkQueueItem = {
    id: store.id('queue-item'),
    tenantId: item.tenantId,
    queueId: item.queueId,
    status: 'pending',
    priority: item.priority,
    payload: item.compensation,
    reference: `compensation:${item.reference ?? item.id}`,
    attempts: 0,
    maxAttempts: Math.min(10, Math.max(1, item.maxAttempts)),
    idempotencyKey: `compensation:${item.id}`,
    robotId: null,
    leaseExpiresAt: null,
    lastError: null,
    result: null,
    createdBy: actor,
    createdAt: now,
    traceId: item.traceId,
    startedAt: null,
    finishedAt: null,
    updatedAt: now,
  };
  if (!sourceQueue) return null;
  store.queueItems.push(compensation);
  item.compensationItemId = compensation.id;
  item.compensatedAt = now;
  store.auditEvent(item.tenantId, actor, 'queue.item_compensation_created', item.id, {
    compensationItemId: compensation.id,
    queueId: item.queueId,
  });
  return compensation;
}

export interface AppOptions {
  store: CloudStore;
  keys: KeyPairPem;
  authSecret: string;
  adminDir?: string;
  consoleDir?: string;
  artifacts?: ArtifactStorage;
  /** Test hook: override OCR used for image auto-redaction. */
  ocrRecognition?: (data: Buffer, contentType: string) => Promise<OcrTextBox[]>;
  deploymentLicense?: DeploymentLicenseClaims | null;
  /** Shared secret for instance heartbeats; when unset the endpoint is disabled. */
  internalToken?: string;
  /** Native PostgreSQL backup directory and RPO/RTO targets for status reporting. */
  nativeBackup?: { directory: string; targets: NativeBackupTargets };
  /** Test hook: override the LDAP/AD authenticator. */
  ldapAuthenticator?: LdapAuthenticator;
  /** Test hook: override the LDAP connection check. */
  ldapConnectionTester?: (
    settings: ReturnType<typeof ldapSettingsFromConfig>,
  ) => Promise<LdapConnectionResult>;
}

interface RequestContext {
  claims: AuthClaims;
  user: CloudUser;
  tenant: Tenant | null;
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
};

function sendJson(response: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  response.end(body);
}

function csvCell(value: unknown): string {
  const text =
    typeof value === 'string'
      ? value
      : value === null || value === undefined
        ? ''
        : JSON.stringify(value);
  return `"${text.replace(/"/g, '""')}"`;
}

function sendCsv(response: ServerResponse, filename: string, rows: unknown[][]): void {
  // The BOM keeps Chinese headers readable when the file is opened in Excel.
  const body =
    String.fromCharCode(0xfeff) +
    `${rows.map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`;
  response.writeHead(200, {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
    'Content-Length': Buffer.byteLength(body),
  });
  response.end(body);
}

function auditRows(events: AuditEvent[]): unknown[][] {
  return [
    ['时间', '企业 ID', '操作者', '动作', '目标', '详情'],
    ...events.map((event) => [
      event.createdAt,
      event.tenantId ?? '',
      event.actor,
      event.action,
      event.target,
      event.details,
    ]),
  ];
}

function sendError(response: ServerResponse, error: unknown): void {
  if (error instanceof CloudError) {
    sendJson(response, error.status, { error: { code: error.code, message: error.message } });
    return;
  }
  console.error('cloud api error', error instanceof Error ? error.message : String(error));
  sendJson(response, 500, {
    error: { code: CLOUD_ERRORS.INTERNAL_ERROR, message: 'internal error' },
  });
}

async function readBody(request: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;

  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > MAX_BODY_BYTES) {
      throw new CloudError(CLOUD_ERRORS.VALIDATION_ERROR, 'request body is too large', 413);
    }
    chunks.push(buffer);
  }

  if (chunks.length === 0) {
    return {};
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
  } catch {
    throw new CloudError(CLOUD_ERRORS.VALIDATION_ERROR, 'request body is not valid JSON', 400);
  }
}

function requiredString(body: Record<string, unknown>, key: string, maxLength = 500): string {
  const value = body[key];
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > maxLength) {
    throw new CloudError(CLOUD_ERRORS.VALIDATION_ERROR, `${key} is required`, 400);
  }
  return value.trim();
}

function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function redactSsoConfig(config: SsoConfig) {
  const { clientSecret, ...rest } = config;
  return { ...rest, hasClientSecret: Boolean(clientSecret) };
}

function redactLdapConfig(config: LdapConfig) {
  const { bindPasswordCiphertext, ...rest } = config;
  return { ...rest, hasBindPassword: Boolean(bindPasswordCiphertext) };
}

const TENANT_ROLES: TenantRole[] = ['owner', 'admin', 'member', 'consultant', 'viewer'];

function normalizePermissions(value: unknown): Permission[] {
  if (!Array.isArray(value)) {
    throw new CloudError(CLOUD_ERRORS.VALIDATION_ERROR, 'permissions must be an array', 400);
  }
  const allowed = new Set<Permission>(ALL_PERMISSIONS);
  return Array.from(
    new Set(
      value.filter(
        (item): item is Permission => typeof item === 'string' && allowed.has(item as Permission),
      ),
    ),
  );
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, parsed));
}

function bearerToken(request: IncomingMessage): string {
  const header = request.headers.authorization;
  if (!header?.startsWith('Bearer ')) {
    throw new CloudError(CLOUD_ERRORS.UNAUTHORIZED, 'missing bearer token', 401);
  }
  return header.slice('Bearer '.length);
}

function routeId(segments: string[], index: number): string {
  const value = segments[index];
  if (!value) {
    throw new CloudError(CLOUD_ERRORS.NOT_FOUND, 'route not found', 404);
  }
  return value;
}

function publicUser(user: CloudUser): Omit<
  CloudUser,
  'passwordHash' | 'totpSecret' | 'totpPendingSecret' | 'totpRecoveryCodes'
> & {
  mfa: boolean;
} {
  const {
    passwordHash: _passwordHash,
    totpSecret: _totpSecret,
    totpPendingSecret: _pending,
    totpRecoveryCodes: _codes,
    ...rest
  } = user;
  return { ...rest, mfa: Boolean(user.totpSecret) };
}

function hashScimToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function scimUser(user: CloudUser): Record<string, unknown> {
  const enterpriseSchema = 'urn:ietf:params:scim:schemas:extension:enterprise:2.0:User';
  return {
    schemas: [
      'urn:ietf:params:scim:schemas:core:2.0:User',
      ...(user.department ? [enterpriseSchema] : []),
    ],
    id: user.id,
    userName: user.email,
    name: { formatted: user.name },
    displayName: user.name,
    emails: [{ value: user.email, primary: true }],
    active: user.status !== 'disabled',
    roles: [{ value: user.role, display: user.role, primary: true }],
    ...(user.department
      ? {
          [enterpriseSchema]: { department: user.department },
        }
      : {}),
    meta: { resourceType: 'User' },
  };
}

function scimList<T>(resources: T[], startIndex: number, count: number): Record<string, unknown> {
  const start = Math.max(1, startIndex);
  const page = resources.slice(start - 1, start - 1 + count);
  return {
    schemas: ['urn:ietf:params:scim:api:messages:2.0:ListResponse'],
    totalResults: resources.length,
    startIndex: start,
    itemsPerPage: page.length,
    Resources: page,
  };
}

function filterScimUsers(users: CloudUser[], filter: string | null): CloudUser[] {
  if (!filter) {
    return users;
  }
  const match = /^\s*userName\s+eq\s+"([^"]+)"\s*$/i.exec(filter);
  if (match) {
    const email = match[1]!.toLowerCase();
    return users.filter((user) => user.email.toLowerCase() === email);
  }
  return [];
}

function publicArtifact(record: ArtifactRecord): Omit<ArtifactRecord, 'storageKey'> {
  const { storageKey: _storageKey, ...rest } = record;
  return rest;
}

function publicSloConfig(config: SloConfig): Omit<SloConfig, 'webhookSecretCiphertext'> & {
  webhookSecretConfigured: boolean;
} {
  const { webhookSecretCiphertext, ...rest } = config;
  return { ...rest, webhookSecretConfigured: Boolean(webhookSecretCiphertext) };
}

function publicSummary(summary: RunSummary): RunSummary {
  return {
    id: summary.id,
    tenantId: summary.tenantId,
    deviceId: summary.deviceId,
    taskId: summary.taskId,
    taskName: summary.taskName,
    status: summary.status,
    startedAt: summary.startedAt,
    durationMs: summary.durationMs,
    trigger: summary.trigger,
    errorCode: summary.errorCode,
    uploadedAt: summary.uploadedAt,
  };
}

function internalTokenMatches(provided: string, expected: string): boolean {
  const left = Buffer.from(provided);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

function parseInstanceHeartbeat(body: Record<string, unknown>): InstanceHeartbeatInput {
  const instanceId = typeof body.instanceId === 'string' ? body.instanceId.trim() : '';
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(instanceId)) {
    throw new CloudError(
      CLOUD_ERRORS.VALIDATION_ERROR,
      'instanceId must be 1-128 letters, digits, dot, underscore, colon or dash',
      400,
    );
  }
  const version =
    typeof body.version === 'string' && body.version.trim()
      ? body.version.trim().slice(0, 64)
      : 'unknown';
  const region =
    typeof body.region === 'string' && body.region.trim()
      ? body.region.trim().slice(0, 64)
      : 'default';
  const startedAtValue =
    typeof body.startedAt === 'string' ? Date.parse(body.startedAt) : Number.NaN;
  const startedAt = Number.isFinite(startedAtValue) ? new Date(startedAtValue).toISOString() : null;
  const rawLogs = Array.isArray(body.logs) ? body.logs : [];
  if (rawLogs.length > 100) {
    throw new CloudError(
      CLOUD_ERRORS.VALIDATION_ERROR,
      'logs exceeds 100 entries per heartbeat',
      400,
    );
  }
  const logs: InstanceHeartbeatLog[] = [];
  for (const value of rawLogs) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new CloudError(CLOUD_ERRORS.VALIDATION_ERROR, 'logs must contain objects', 400);
    }
    const record = value as Record<string, unknown>;
    const message = typeof record.message === 'string' ? record.message.trim() : '';
    if (!message || message.length > 2000) {
      throw new CloudError(
        CLOUD_ERRORS.VALIDATION_ERROR,
        'log message must be 1-2000 characters',
        400,
      );
    }
    const atValue = typeof record.at === 'string' ? Date.parse(record.at) : Number.NaN;
    logs.push({
      level: isLogLevel(record.level) ? record.level : 'info',
      message,
      at: Number.isFinite(atValue) ? new Date(atValue).toISOString() : undefined,
      fields:
        record.fields && typeof record.fields === 'object' && !Array.isArray(record.fields)
          ? (record.fields as Record<string, unknown>)
          : {},
    });
  }
  return {
    instanceId,
    version,
    role: isInstanceRole(body.role) ? body.role : 'other',
    region,
    startedAt,
    metrics: normalizeMetrics(body.metrics),
    logs,
  };
}

export function createApp(options: AppOptions) {
  const { store, keys, authSecret, artifacts } = options;
  const publicHits = new Map<string, number[]>();
  const loginFailures = new Map<string, number[]>();
  const tenantHits = new Map<string, number[]>();

  function loginKey(request: IncomingMessage, email: string): string {
    return `${request.socket.remoteAddress ?? 'unknown'}:${email.toLowerCase()}`;
  }

  function assertLoginAllowed(key: string): void {
    const now = Date.now();
    const recent = (loginFailures.get(key) ?? []).filter((time) => now - time < LOGIN_WINDOW_MS);
    loginFailures.set(key, recent);
    if (recent.length >= LOGIN_MAX_FAILURES) {
      throw new CloudError(
        CLOUD_ERRORS.RATE_LIMITED,
        'too many failed login attempts, try again later',
        429,
      );
    }
  }

  function recordLoginFailure(key: string): void {
    const now = Date.now();
    const recent = (loginFailures.get(key) ?? []).filter((time) => now - time < LOGIN_WINDOW_MS);
    recent.push(now);
    loginFailures.set(key, recent);
  }

  function clearLoginFailures(key: string): void {
    loginFailures.delete(key);
  }

  function limitPublic(request: IncomingMessage, bucket: string, maxPerMinute: number): void {
    const key = `${bucket}:${request.socket.remoteAddress ?? 'unknown'}`;
    const now = Date.now();
    const recent = (publicHits.get(key) ?? []).filter((time) => now - time < 60_000);
    if (recent.length >= maxPerMinute) {
      throw new CloudError(CLOUD_ERRORS.RATE_LIMITED, 'too many requests', 429);
    }
    recent.push(now);
    publicHits.set(key, recent);
  }

  function limitTenant(context: RequestContext): void {
    const tenant = context.tenant;
    if (!tenant) return;
    const limit =
      tenant.apiRateLimitPerMinute && tenant.apiRateLimitPerMinute > 0
        ? Math.min(100_000, Math.floor(tenant.apiRateLimitPerMinute))
        : DEFAULT_TENANT_RATE_LIMIT;
    if (limit <= 0) return;
    const now = Date.now();
    const recent = (tenantHits.get(tenant.id) ?? []).filter((time) => now - time < 60_000);
    if (recent.length >= limit) {
      throw new CloudError(
        CLOUD_ERRORS.RATE_LIMITED,
        `tenant API rate limit exceeded (${limit}/minute)`,
        429,
      );
    }
    recent.push(now);
    tenantHits.set(tenant.id, recent);
  }

  function usageForTenant(tenant: Tenant) {
    const monthStart = monthStartIso();
    const runsThisMonth = store.summaries.filter(
      (summary) => summary.tenantId === tenant.id && summary.startedAt >= monthStart,
    ).length;
    const storageBytes = store.artifacts
      .filter((artifact) => artifact.tenantId === tenant.id)
      .reduce((total, artifact) => total + artifact.size, 0);
    const seatsUsed = store.seatUsage(tenant.id);
    const storageGb = storageBytes / (1024 * 1024 * 1024);
    const estimatedMonthlyCost =
      runsThisMonth * COST_PER_RUN + storageGb * COST_PER_GB_MONTH + seatsUsed * COST_PER_SEAT;
    return {
      tenantId: tenant.id,
      plan: tenant.plan,
      periodStart: monthStart,
      runsThisMonth,
      monthlyRunQuota: tenant.monthlyRunQuota ?? 0,
      apiRateLimitPerMinute: tenant.apiRateLimitPerMinute ?? DEFAULT_TENANT_RATE_LIMIT,
      storageBytes,
      storageQuotaBytes: (tenant.storageQuotaMb ?? 0) * 1024 * 1024,
      seats: tenant.seats,
      seatsUsed,
      currency: 'CNY',
      estimatedMonthlyCost: Math.round(estimatedMonthlyCost * 100) / 100,
    };
  }

  const resolvedAdminDir =
    options.adminDir ?? fileURLToPath(new URL('../../platform-admin/public/', import.meta.url));
  const adminDir = resolvedAdminDir.replace(/[\\/]+$/, '');
  const consoleDir = (
    options.consoleDir ?? fileURLToPath(new URL('../../customer-console/public/', import.meta.url))
  ).replace(/[\\/]+$/, '');

  function authenticate(request: IncomingMessage): RequestContext {
    const claims = verifyAuthToken(bearerToken(request), authSecret);
    if (claims.typ === 'refresh') {
      throw new CloudError(CLOUD_ERRORS.UNAUTHORIZED, 'refresh token cannot be used here', 401);
    }
    if (typeof claims.sub !== 'string') {
      throw new CloudError(CLOUD_ERRORS.UNAUTHORIZED, 'malformed token claims', 401);
    }
    const user = store.findUser(claims.sub);
    if (!user || user.status !== 'active') {
      throw new CloudError(CLOUD_ERRORS.UNAUTHORIZED, 'user is not active', 401);
    }
    const tenant = user.tenantId ? (store.findTenant(user.tenantId) ?? null) : null;
    if (user.tenantId && !tenant) {
      throw new CloudError(CLOUD_ERRORS.UNAUTHORIZED, 'tenant not found', 401);
    }
    return {
      claims: {
        ...claims,
        role: claims.deviceId ? 'member' : user.role,
        tenantId: user.tenantId,
      },
      user,
      tenant,
    };
  }

  function permissionsForUser(user: CloudUser): Permission[] {
    if (user.role === 'platform_admin') {
      return defaultPermissions('platform_admin');
    }
    const tenantId = user.tenantId;
    if (!tenantId) {
      return defaultPermissions(user.role);
    }
    const customRole = user.customRoleId
      ? store.customRoles.find(
          (item) => item.tenantId === tenantId && item.id === user.customRoleId,
        )
      : undefined;
    const policy = store.rolePolicies.find(
      (item) => item.tenantId === tenantId && item.role === user.role,
    );
    const permissions = new Set<Permission>(
      customRole?.permissions ?? policy?.permissions ?? defaultPermissions(user.role),
    );
    const override = store.userPermissionOverrides.find(
      (item) => item.tenantId === tenantId && item.userId === user.id,
    );
    for (const permission of override?.allow ?? []) {
      permissions.add(permission);
    }
    for (const permission of override?.deny ?? []) {
      permissions.delete(permission);
    }
    return Array.from(permissions);
  }

  function effectivePermissions(context: RequestContext): Permission[] {
    return permissionsForUser(context.user);
  }

  function requirePermission(context: RequestContext, permission: Permission): void {
    if (!effectivePermissions(context).includes(permission)) {
      throw new CloudError(CLOUD_ERRORS.FORBIDDEN, 'permission denied', 403);
    }
  }

  function requirePlatform(context: RequestContext): void {
    if (context.user.role !== 'platform_admin') {
      throw new CloudError(CLOUD_ERRORS.FORBIDDEN, 'platform admin required', 403);
    }
  }

  function requireTenant(context: RequestContext): Tenant {
    if (!context.tenant) {
      throw new CloudError(CLOUD_ERRORS.FORBIDDEN, 'tenant context required', 403);
    }
    if (context.tenant.status === 'suspended') {
      throw new CloudError(CLOUD_ERRORS.TENANT_SUSPENDED, 'tenant is suspended', 403);
    }
    return context.tenant;
  }

  function publicPluginListing(listing: PluginListing): Record<string, unknown> {
    return {
      id: listing.id,
      pluginId: listing.pluginId,
      name: listing.name,
      version: listing.version,
      description: listing.description,
      manifest: listing.manifest,
      files: listing.files,
      package: listing.package,
      descriptorSha256: listing.descriptorSha256,
      publisher: listing.publisherId
        ? (store.publishers.find((publisher) => publisher.id === listing.publisherId)?.name ??
          'DingBanTongShi')
        : listing.tenantId
          ? (store.findTenant(listing.tenantId)?.name ?? 'DingBanTongShi')
          : 'DingBanTongShi',
      priceCents: listing.priceCents,
      downloads: store.publisherDownloads.filter((download) => download.listingId === listing.id)
        .length,
      status: listing.status,
      approvedAt: listing.reviewedAt,
    };
  }

  function publicConnectorListing(listing: ConnectorListing): Record<string, unknown> {
    return {
      id: listing.id,
      kind: listing.kind,
      connectorId: listing.connectorId,
      name: listing.name,
      version: listing.version,
      description: listing.description,
      manifest: listing.manifest,
      tags: listing.tags,
      publisher: listing.tenantId
        ? (store.findTenant(listing.tenantId)?.name ?? 'DingBanTongShi')
        : 'DingBanTongShi',
      publisherSignature: listing.publisher,
      status: listing.status,
      approvedAt: listing.reviewedAt,
    };
  }

  function submitPlugin(
    tenantId: string | null,
    actor: string,
    body: Record<string, unknown>,
  ): PluginListing {
    const input = marketplacePluginInput(body);
    const publisherId =
      typeof body.publisherId === 'string' && body.publisherId.trim()
        ? body.publisherId.trim()
        : null;
    if (publisherId) {
      const publisher = store.publishers.find((item) => item.id === publisherId);
      if (!publisher || publisher.status !== 'active') {
        throw new CloudError(CLOUD_ERRORS.VALIDATION_ERROR, 'publisher is not active', 400);
      }
    }
    const priceCents = Math.floor(clampNumber(body.priceCents, 0, 1_000_000, 0));
    if (
      store.pluginListings.some(
        (listing) =>
          listing.pluginId === input.manifest.id &&
          listing.version === input.manifest.version &&
          listing.status !== 'rejected',
      )
    ) {
      throw new CloudError(
        CLOUD_ERRORS.VALIDATION_ERROR,
        'this plugin version already has a pending or approved listing',
        409,
      );
    }
    const listing = store.addPluginListing({
      tenantId,
      publisherId,
      priceCents,
      pluginId: input.manifest.id,
      name: input.manifest.name,
      version: input.manifest.version,
      description: input.manifest.description ?? '',
      manifest: input.manifest as unknown as Record<string, unknown>,
      files: input.files,
      downloadUrl: input.downloadUrl,
      packageSha256: input.packageSha256,
      signature: input.signature,
      descriptorSha256: input.descriptorSha256,
      submittedBy: actor,
    });
    store.auditEvent(tenantId, actor, 'marketplace.plugin.submitted', listing.id, {
      pluginId: listing.pluginId,
      version: listing.version,
    });
    return listing;
  }

  function submitConnector(
    tenantId: string | null,
    actor: string,
    body: Record<string, unknown>,
    approved: boolean,
  ): ConnectorListing {
    const input = marketplaceConnectorInput(body);
    if (!approved && !input.publisher) {
      throw new CloudError(
        CLOUD_ERRORS.VALIDATION_ERROR,
        'tenant connector submissions require a publisher signature',
        400,
      );
    }
    const publisher =
      input.publisher ??
      signConnectorManifest(input.manifest as unknown as ConnectorManifest, {
        privateKeyPem: keys.privateKeyPem,
        keyId: 'dingbantongshi-marketplace',
      });
    if (
      store.connectorListings.some(
        (listing) =>
          listing.connectorId === input.connectorId &&
          listing.version === input.version &&
          listing.kind === input.kind &&
          listing.status !== 'rejected',
      )
    ) {
      throw new CloudError(
        CLOUD_ERRORS.VALIDATION_ERROR,
        'this connector version already has a pending or approved listing',
        409,
      );
    }
    const listing = store.addConnectorListing({
      tenantId,
      kind: input.kind,
      connectorId: input.connectorId,
      name: input.name,
      version: input.version,
      description: input.description,
      manifest: input.manifest as unknown as Record<string, unknown>,
      tags: input.tags,
      publisher,
      submittedBy: actor,
      approved,
    });
    store.auditEvent(
      tenantId,
      actor,
      approved ? 'marketplace.connector.published' : 'marketplace.connector.submitted',
      listing.id,
      { connectorId: listing.connectorId, version: listing.version, kind: listing.kind },
    );
    return listing;
  }

  function reviewListing(
    listing: PluginListing | ConnectorListing,
    context: RequestContext,
    decision: string,
    note: string,
  ): void {
    if (listing.status !== 'pending') {
      throw new CloudError(
        CLOUD_ERRORS.VALIDATION_ERROR,
        `listing is already ${listing.status}`,
        409,
      );
    }
    if (decision !== 'approve' && decision !== 'reject') {
      throw new CloudError(
        CLOUD_ERRORS.VALIDATION_ERROR,
        'decision must be approve or reject',
        400,
      );
    }
    listing.status = decision === 'approve' ? 'approved' : 'rejected';
    listing.reviewedBy = context.user.email;
    listing.reviewedAt = store.now();
    listing.reviewNote = note;
    store.auditEvent(
      listing.tenantId,
      context.user.email,
      `marketplace.${decision === 'approve' ? 'approved' : 'rejected'}`,
      listing.id,
      { name: listing.name, version: listing.version, note },
    );
  }

  function revokeListing(
    kind: 'plugin' | 'connector',
    listing: PluginListing | ConnectorListing,
    context: RequestContext,
    reason: string,
    version: string | null,
  ): MarketplaceRevocation {
    if (listing.status !== 'approved') {
      throw new CloudError(
        CLOUD_ERRORS.VALIDATION_ERROR,
        'only approved listings can be revoked',
        409,
      );
    }
    listing.status = 'revoked';
    listing.revokedAt = store.now();
    listing.revokedBy = context.user.email;
    listing.revokeReason = reason;
    const revocation = store.addMarketplaceRevocation({
      kind,
      targetId:
        kind === 'plugin'
          ? (listing as PluginListing).pluginId
          : (listing as ConnectorListing).connectorId,
      version,
      listingId: listing.id,
      reason,
      revokedBy: context.user.email,
    });
    store.auditEvent(
      listing.tenantId,
      context.user.email,
      `marketplace.${kind}.revoked`,
      listing.id,
      {
        targetId: revocation.targetId,
        version,
        reason,
      },
    );
    return revocation;
  }

  function requireFeature(context: RequestContext, feature: LicenseFeature): void {
    if (context.user.role === 'platform_admin') return;
    const tenant = requireTenant(context);
    if (options.deploymentLicense) {
      const state = deploymentLicenseState(options.deploymentLicense);
      if (state === 'expired') {
        throw new CloudError(CLOUD_ERRORS.LICENSE_EXPIRED, 'deployment license expired', 403);
      }
      if (!options.deploymentLicense.features.includes(feature)) {
        throw new CloudError(
          CLOUD_ERRORS.FORBIDDEN,
          `deployment license does not include ${feature}`,
          403,
        );
      }
      return;
    }
    const license = store.tenantLicense(tenant.id);
    if (!license || license.status === 'revoked') {
      throw new CloudError(CLOUD_ERRORS.LICENSE_INVALID, 'active license required', 403);
    }
    if (store.licenseView(license).state === 'expired') {
      throw new CloudError(CLOUD_ERRORS.LICENSE_EXPIRED, 'license expired', 403);
    }
    const claims = store.claimsFor(license, context.claims.deviceId ?? 'preview');
    if (!claims.features.includes(feature)) {
      throw new CloudError(CLOUD_ERRORS.FORBIDDEN, `license does not include ${feature}`, 403);
    }
  }

  function issueToken(
    user: CloudUser,
    deviceId?: string,
    typ: 'access' | 'refresh' = 'access',
  ): string {
    const ttl = typ === 'refresh' ? REFRESH_TTL_SECONDS : ACCESS_TTL_SECONDS;
    return createAuthToken(
      {
        sub: user.id,
        tenantId: user.tenantId,
        role: user.role,
        deviceId,
        typ,
        exp: Math.floor(Date.now() / 1000) + ttl,
      },
      authSecret,
    );
  }

  function issuePasswordSetupToken(user: CloudUser): string {
    return createAuthToken(
      {
        sub: user.id,
        tenantId: user.tenantId,
        role: user.role,
        typ: 'password_setup',
        exp: Math.floor(Date.now() / 1000) + PASSWORD_SETUP_TTL_SECONDS,
      },
      authSecret,
    );
  }

  function authenticateScim(request: IncomingMessage): Tenant {
    const hash = Buffer.from(hashScimToken(bearerToken(request)), 'hex');
    const config = store.scimConfigs.find((item) => {
      const candidate = Buffer.from(item.tokenHash, 'hex');
      return candidate.length === hash.length && timingSafeEqual(candidate, hash);
    });
    const tenant = config ? store.findTenant(config.tenantId) : undefined;
    if (!config || !tenant || tenant.status !== 'active') {
      throw new CloudError(CLOUD_ERRORS.UNAUTHORIZED, 'invalid SCIM token', 401);
    }
    return tenant;
  }

  function requireApprovedDevice(context: RequestContext): Device {
    requirePermission(context, 'summary:upload');
    const deviceId = context.claims.deviceId;
    if (!deviceId) {
      throw new CloudError(
        CLOUD_ERRORS.VALIDATION_ERROR,
        'this action requires an activated device',
        400,
      );
    }
    const device = store.devices.find((item) => item.id === deviceId);
    if (!device || device.status !== 'approved' || device.tenantId !== context.user.tenantId) {
      throw new CloudError(CLOUD_ERRORS.FORBIDDEN, 'device is not approved', 403);
    }
    return device;
  }

  function licenseForTenant(tenantId: string) {
    const license = store.tenantLicense(tenantId);
    return license ? store.licenseView(license) : null;
  }

  function pilotMetrics() {
    const cutoff = Date.now() - CLIENT_HEALTH_WINDOW_MS;
    const sessions = store.clientSessions.filter(
      (session) => new Date(session.startedAt).getTime() >= cutoff,
    ).length;
    const crashes = store.crashReports.filter(
      (report) => new Date(report.receivedAt).getTime() >= cutoff,
    ).length;
    const runs = store.summaries.filter(
      (summary) => new Date(summary.startedAt).getTime() >= cutoff,
    );
    const failedRuns = runs.filter((summary) => summary.status === 'failed').length;
    return {
      clientSessions7d: sessions,
      crashReports7d: crashes,
      crashRate: sessions === 0 ? 0 : crashes / sessions,
      runs7d: runs.length,
      failedRuns7d: failedRuns,
      successRate7d: runs.length === 0 ? 0 : (runs.length - failedRuns) / runs.length,
    };
  }

  async function serveStatic(
    dir: string,
    prefix: string,
    pathname: string,
    response: ServerResponse,
  ): Promise<boolean> {
    const relative = pathname.replace(new RegExp(`^${prefix}/?`), '') || 'index.html';
    const target = normalize(join(dir, relative));
    if (target !== dir && !target.startsWith(`${dir}${sep}`)) {
      throw new CloudError(CLOUD_ERRORS.NOT_FOUND, 'not found', 404);
    }
    try {
      const file = await readFile(target);
      response.writeHead(200, {
        'Content-Type': MIME_TYPES[extname(target)] ?? 'application/octet-stream',
        'Content-Length': file.length,
      });
      response.end(file);
      return true;
    } catch {
      return false;
    }
  }

  async function serveAdmin(pathname: string, response: ServerResponse): Promise<boolean> {
    return serveStatic(adminDir, '/admin', pathname, response);
  }

  async function serveConsole(pathname: string, response: ServerResponse): Promise<boolean> {
    return serveStatic(consoleDir, '/console', pathname, response);
  }

  const draftStreams = new Map<string, Set<ServerResponse>>();
  const ssoStates = new Map<string, { tenantId: string; returnTo: string; expiresAt: number }>();
  function draftStreamSet(tenantId: string): Set<ServerResponse> {
    let subscribers = draftStreams.get(tenantId);
    if (!subscribers) {
      subscribers = new Set();
      draftStreams.set(tenantId, subscribers);
    }
    return subscribers;
  }
  function broadcastDraft(tenantId: string, draft: DraftRecord): void {
    const subscribers = draftStreams.get(tenantId);
    if (!subscribers) {
      return;
    }
    const payload = `data: ${JSON.stringify({ type: 'draft.updated', draft })}\n\n`;
    for (const subscriber of subscribers) {
      try {
        if (!subscriber.writableEnded) {
          subscriber.write(payload);
        }
      } catch {
        subscribers.delete(subscriber);
      }
    }
  }

  return async function handler(request: IncomingMessage, response: ServerResponse): Promise<void> {
    response.setHeader('Access-Control-Allow-Origin', '*');
    response.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    response.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');

    if (request.method === 'OPTIONS') {
      response.writeHead(204);
      response.end();
      return;
    }

    const url = new URL(request.url ?? '/', 'http://localhost');
    const pathname = url.pathname;
    const segments = pathname.split('/').filter(Boolean);
    const method = request.method ?? 'GET';
    const incomingTrace = request.headers['x-dingbantongshi-trace-id'];
    const traceId =
      typeof incomingTrace === 'string' && incomingTrace.trim()
        ? incomingTrace.trim().slice(0, 100)
        : randomBytes(8).toString('hex');
    response.setHeader('X-DingBanTongShi-Trace-Id', traceId);

    try {
      if (pathname === '/health') {
        sendJson(response, 200, { ok: true, service: 'dingbantongshi-cloud-api' });
        return;
      }
      if (pathname.startsWith('/console')) {
        if (await serveConsole(pathname, response)) {
          return;
        }
        if (pathname === '/console' || pathname === '/console/') {
          sendJson(response, 404, { error: { code: 'NOT_FOUND', message: 'console UI missing' } });
          return;
        }
      }
      if (pathname.startsWith('/admin')) {
        if (await serveAdmin(pathname, response)) {
          return;
        }
        if (pathname === '/admin' || pathname === '/admin/') {
          sendJson(response, 404, { error: { code: 'NOT_FOUND', message: 'admin UI missing' } });
          return;
        }
      }
      if (pathname === '/v1/meta/keys') {
        sendJson(response, 200, {
          algorithm: 'ed25519',
          licensePublicKey: keys.publicKeyPem,
          publicKeyRaw: publicKeyRawBase64(keys.publicKeyPem),
          contentPublicKey: keys.publicKeyPem,
        });
        return;
      }

      if (pathname === '/v1/internal/instances/heartbeat' && method === 'POST') {
        if (!options.internalToken) {
          throw new CloudError(
            CLOUD_ERRORS.INTERNAL_ERROR,
            'internal telemetry is not configured',
            503,
          );
        }
        const provided = request.headers['x-internal-token'];
        if (
          typeof provided !== 'string' ||
          !internalTokenMatches(provided, options.internalToken)
        ) {
          throw new CloudError(CLOUD_ERRORS.UNAUTHORIZED, 'invalid internal token', 401);
        }
        limitPublic(request, 'instance-heartbeat', 1200);
        const input = parseInstanceHeartbeat(await readBody(request));
        const result = store.applyInstanceHeartbeat(input);
        sendJson(response, 202, {
          ok: true,
          instance: result.instance,
          receivedLogs: result.logs,
          generatedAt: new Date().toISOString(),
        });
        return;
      }

      const pluginDownloadMatch = /^\/v1\/marketplace\/plugins\/([^/]+)\/download$/.exec(pathname);
      if (pluginDownloadMatch && method === 'GET') {
        limitPublic(request, 'plugin-downloads', 120);
        const listing = store.pluginListings.find(
          (item) => item.id === decodeURIComponent(pluginDownloadMatch[1]!),
        );
        if (!listing || listing.status !== 'approved') {
          throw new CloudError(CLOUD_ERRORS.NOT_FOUND, 'plugin listing not found', 404);
        }
        if (listing.publisherId) {
          const publisher = store.publishers.find((item) => item.id === listing.publisherId);
          if (!publisher || publisher.status !== 'active') {
            throw new CloudError(CLOUD_ERRORS.VALIDATION_ERROR, 'publisher is not active', 409);
          }
          store.addPublisherDownload({
            publisherId: publisher.id,
            listingId: listing.id,
            pluginId: listing.pluginId,
            version: listing.version,
            priceCents: listing.priceCents,
            revenueSharePercent: publisher.revenueSharePercent,
          });
        }
        response.writeHead(302, { Location: listing.package.downloadUrl });
        response.end();
        return;
      }

      if (pathname === '/v1/marketplace/plugins' && method === 'GET') {
        sendJson(
          response,
          200,
          store.pluginListings
            .filter((listing) => listing.status === 'approved')
            .map(publicPluginListing),
        );
        return;
      }

      if (pathname === '/v1/marketplace/connectors' && method === 'GET') {
        sendJson(
          response,
          200,
          store.connectorListings
            .filter((listing) => listing.status === 'approved' && listing.kind === 'connector')
            .map(publicConnectorListing),
        );
        return;
      }

      if (pathname === '/v1/marketplace/connector-templates' && method === 'GET') {
        sendJson(
          response,
          200,
          store.connectorListings
            .filter((listing) => listing.status === 'approved' && listing.kind === 'template')
            .map(publicConnectorListing),
        );
        return;
      }

      if (pathname === '/v1/marketplace/revocations' && method === 'GET') {
        sendJson(response, 200, store.signedMarketplaceRevocations());
        return;
      }

      if (pathname === '/v1/public/leads' && method === 'POST') {
        limitPublic(request, 'leads', 10);
        const body = await readBody(request);
        const name = requiredString(body, 'name', 100);
        const email = requiredString(body, 'email', 200).toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          throw new CloudError(CLOUD_ERRORS.VALIDATION_ERROR, 'email is invalid', 400);
        }
        const lead = {
          id: store.id('lead'),
          name,
          email,
          company: String(body.company ?? '').slice(0, 200),
          message: String(body.message ?? '').slice(0, 2000),
          sourcePage: String(body.sourcePage ?? '').slice(0, 200),
          utmSource: String(body.utmSource ?? '').slice(0, 100),
          utmMedium: String(body.utmMedium ?? '').slice(0, 100),
          utmCampaign: String(body.utmCampaign ?? '').slice(0, 100),
          createdAt: store.now(),
        };
        store.leads.unshift(lead);
        store.auditEvent(null, 'website', 'lead.created', lead.id, {
          sourcePage: lead.sourcePage,
          utmSource: lead.utmSource,
        });
        sendJson(response, 202, { ok: true });
        return;
      }

      if (pathname === '/v1/public/download-events' && method === 'POST') {
        limitPublic(request, 'downloads', 60);
        const body = await readBody(request);
        const event = {
          id: store.id('download'),
          version: String(body.version ?? 'unknown').slice(0, 50),
          sourcePage: String(body.sourcePage ?? '').slice(0, 200),
          source: String(body.source ?? '').slice(0, 100),
          referrer: String(body.referrer ?? '').slice(0, 500),
          utmSource: String(body.utmSource ?? '').slice(0, 100),
          utmMedium: String(body.utmMedium ?? '').slice(0, 100),
          utmCampaign: String(body.utmCampaign ?? '').slice(0, 100),
          createdAt: store.now(),
        };
        store.downloadEvents.unshift(event);
        sendJson(response, 202, { ok: true });
        return;
      }

      if (pathname === '/v1/auth/login' && method === 'POST') {
        const body = await readBody(request);
        const email = requiredString(body, 'email', 200);
        const password = requiredString(body, 'password', 200);
        const key = loginKey(request, email);
        assertLoginAllowed(key);
        let user: CloudUser | undefined = store.findUserByEmail(email);
        let authSource: 'password' | 'ldap' = 'password';
        const localValid =
          Boolean(user) &&
          user!.status === 'active' &&
          verifyPassword(password, user!.passwordHash);
        if (!localValid) {
          user = undefined;
          const ldapConfig = store.ldapConfigs.find(
            (config) => config.enabled && ldapConfigMatchesEmail(config, email),
          );
          if (ldapConfig) {
            user =
              (await authenticateLdapUser(
                store,
                ldapConfig,
                options.ldapAuthenticator ?? ldaptsAuthenticator,
                email,
                password,
                authSecret,
              )) ?? undefined;
            authSource = 'ldap';
          }
          if (!user) {
            recordLoginFailure(key);
            throw new CloudError(CLOUD_ERRORS.UNAUTHORIZED, 'invalid email or password', 401);
          }
        }
        if (!user) {
          recordLoginFailure(key);
          throw new CloudError(CLOUD_ERRORS.UNAUTHORIZED, 'invalid email or password', 401);
        }

        if (user.totpSecret) {
          const code = typeof body.totpCode === 'string' ? body.totpCode.trim() : '';
          if (!code) {
            sendJson(response, 200, { mfaRequired: true, email: user.email });
            return;
          }
          const totpValid = /^\d{6}$/.test(code) && verifyTotp(user.totpSecret, code);
          const recoveryIndex = totpValid
            ? -1
            : matchRecoveryCode(code, user.totpRecoveryCodes ?? []);
          if (!totpValid && recoveryIndex < 0) {
            recordLoginFailure(key);
            throw new CloudError(CLOUD_ERRORS.UNAUTHORIZED, 'invalid authentication code', 401);
          }
          if (recoveryIndex >= 0) {
            user.totpRecoveryCodes?.splice(recoveryIndex, 1);
            store.auditEvent(user.tenantId, user.email, 'auth.totp_recovery_used', user.id, {
              remaining: user.totpRecoveryCodes?.length ?? 0,
            });
          }
        }
        clearLoginFailures(key);

        const tenant = user.tenantId ? (store.findTenant(user.tenantId) ?? null) : null;
        let device: Device | undefined;
        if (tenant && typeof body.deviceId === 'string') {
          device = store
            .tenantDevices(tenant.id)
            .find((item) => item.id === body.deviceId && item.status === 'approved');
        }
        store.auditEvent(user.tenantId, user.email, 'auth.login', user.id, {
          deviceId: device?.id ?? null,
          mfa: Boolean(user.totpSecret),
          source: authSource,
        });
        sendJson(response, 200, {
          token: issueToken(user, device?.id, 'access'),
          refreshToken: issueToken(user, device?.id, 'refresh'),
          expiresIn: ACCESS_TTL_SECONDS,
          user: publicUser(user),
          tenant,
          license: tenant ? licenseForTenant(tenant.id) : null,
          contentPublicKeyRaw: publicKeyRawBase64(keys.publicKeyPem),
        });
        return;
      }

      if (pathname === '/v1/auth/set-password' && method === 'POST') {
        limitPublic(request, 'set-password', 20);
        const body = await readBody(request);
        const token = requiredString(body, 'token', 2_000);
        const password = requiredString(body, 'password', 200);
        if (password.length < 10) {
          throw new CloudError(
            CLOUD_ERRORS.VALIDATION_ERROR,
            'password must be at least 10 characters',
            400,
          );
        }
        const claims = verifyAuthToken(token, authSecret);
        if (claims.typ !== 'password_setup') {
          throw new CloudError(CLOUD_ERRORS.UNAUTHORIZED, 'invalid password setup token', 401);
        }
        const user = store.findUser(claims.sub);
        if (!user || !user.passwordHash.startsWith('invited:')) {
          throw new CloudError(
            CLOUD_ERRORS.UNAUTHORIZED,
            'password setup token is no longer valid',
            401,
          );
        }
        user.passwordHash = hashPassword(password);
        user.status = 'active';
        store.auditEvent(user.tenantId, user.email, 'auth.password_set', user.id, {});
        sendJson(response, 200, { ok: true, user: publicUser(user) });
        return;
      }

      if (pathname === '/v1/auth/refresh' && method === 'POST') {
        const body = await readBody(request);
        const refreshToken = requiredString(body, 'refreshToken', 2_000);
        const claims = verifyAuthToken(refreshToken, authSecret);
        if (claims.typ !== 'refresh') {
          throw new CloudError(CLOUD_ERRORS.UNAUTHORIZED, 'invalid refresh token', 401);
        }
        const user = store.findUser(claims.sub);
        if (!user || user.status !== 'active') {
          throw new CloudError(CLOUD_ERRORS.UNAUTHORIZED, 'user is not active', 401);
        }
        const tenant = user.tenantId ? (store.findTenant(user.tenantId) ?? null) : null;
        if (user.tenantId && !tenant) {
          throw new CloudError(CLOUD_ERRORS.UNAUTHORIZED, 'tenant not found', 401);
        }
        if (claims.deviceId) {
          const device = store.devices.find((item) => item.id === claims.deviceId);
          if (!device || device.tenantId !== user.tenantId) {
            throw new CloudError(CLOUD_ERRORS.UNAUTHORIZED, 'device not found', 401);
          }
        }
        store.auditEvent(user.tenantId, user.email, 'auth.refreshed', user.id, {
          deviceId: claims.deviceId ?? null,
        });
        sendJson(response, 200, {
          token: issueToken(user, claims.deviceId, 'access'),
          refreshToken: issueToken(user, claims.deviceId, 'refresh'),
          expiresIn: ACCESS_TTL_SECONDS,
          user: publicUser(user),
          tenant,
          license: tenant ? licenseForTenant(tenant.id) : null,
        });
        return;
      }

      if (pathname === '/v1/auth/activate' && method === 'POST') {
        const body = await readBody(request);
        const activationCode = requiredString(body, 'activationCode', 100).toUpperCase();
        const deviceName = requiredString(body, 'deviceName', 100);
        const license = store.findLicenseByCode(activationCode);
        if (!license) {
          throw new CloudError(CLOUD_ERRORS.LICENSE_INVALID, 'activation code is invalid', 404);
        }
        if (license.status === 'revoked') {
          throw new CloudError(CLOUD_ERRORS.LICENSE_REVOKED, 'license has been revoked', 403);
        }
        const state = store.licenseView(license).state;
        if (state === 'expired') {
          throw new CloudError(CLOUD_ERRORS.LICENSE_EXPIRED, 'license has expired', 403);
        }
        const tenant = store.findTenant(license.tenantId);
        if (!tenant || tenant.status === 'suspended') {
          throw new CloudError(CLOUD_ERRORS.TENANT_SUSPENDED, 'tenant is suspended', 403);
        }

        const requestedDeviceId =
          typeof body.deviceId === 'string' && body.deviceId.length <= 100
            ? body.deviceId
            : undefined;
        let device = requestedDeviceId
          ? store.devices.find((item) => item.id === requestedDeviceId)
          : undefined;
        if (device && device.tenantId !== tenant.id) {
          throw new CloudError(CLOUD_ERRORS.NOT_FOUND, 'device not found', 404);
        }
        const owner = store.users.find(
          (user) => user.tenantId === tenant.id && user.role === 'owner',
        );
        if (!owner) {
          throw new CloudError(CLOUD_ERRORS.INTERNAL_ERROR, 'tenant owner is missing', 500);
        }
        if (!device) {
          if (
            options.deploymentLicense &&
            store.devices.length >= options.deploymentLicense.maxDevices
          ) {
            throw new CloudError(
              CLOUD_ERRORS.SEAT_LIMIT,
              `deployment license device limit reached: ${options.deploymentLicense.maxDevices}`,
              403,
            );
          }
          if (store.seatUsage(tenant.id) >= license.seats) {
            throw new CloudError(CLOUD_ERRORS.SEAT_LIMIT, 'license seat limit reached', 403);
          }
          device = {
            id: store.id('device'),
            tenantId: tenant.id,
            userId: owner.id,
            name: deviceName,
            version: typeof body.version === 'string' ? body.version.slice(0, 50) : 'unknown',
            status: 'pending',
            lastSeenAt: null,
            createdAt: store.now(),
          };
          store.devices.push(device);
        } else {
          device.name = deviceName;
          device.lastSeenAt = store.now();
        }

        const claims = store.claimsFor(license, device.id);
        store.auditEvent(tenant.id, owner.email, 'device.activated', device.id, {
          deviceName,
          licenseId: license.id,
        });

        sendJson(response, 200, {
          token: issueToken(owner, device.id, 'access'),
          refreshToken: issueToken(owner, device.id, 'refresh'),
          expiresIn: ACCESS_TTL_SECONDS,
          licenseToken: signLicense(claims, keys.privateKeyPem),
          publicKey: keys.publicKeyPem,
          publicKeyRaw: publicKeyRawBase64(keys.publicKeyPem),
          tenant,
          license: store.licenseView(license),
          device,
        });
        return;
      }

      if (pathname === '/v1/auth/sso/start' && method === 'POST') {
        limitPublic(request, 'sso-start', 20);
        const body = await readBody(request);
        const email = stringValue(body.email)?.trim().toLowerCase() ?? '';
        const tenantId = stringValue(body.tenantId)?.trim() ?? '';
        let config: SsoConfig | undefined;
        if (tenantId) {
          config = store.ssoConfigs.find((item) => item.tenantId === tenantId && item.enabled);
        } else if (email.includes('@')) {
          const domain = email.split('@')[1] ?? '';
          const matches = store.ssoConfigs.filter(
            (item) => item.enabled && item.allowedDomains.includes(domain),
          );
          if (matches.length > 1) {
            throw new CloudError(
              CLOUD_ERRORS.VALIDATION_ERROR,
              'multiple tenants match this email domain; provide tenantId',
              400,
            );
          }
          config = matches[0];
        }
        if (!config) {
          throw new CloudError(CLOUD_ERRORS.NOT_FOUND, 'SSO is not configured', 404);
        }
        const tenant = store.findTenant(config.tenantId);
        if (!tenant || tenant.status !== 'active') {
          throw new CloudError(CLOUD_ERRORS.TENANT_SUSPENDED, 'tenant is not active', 403);
        }
        const returnTo =
          typeof body.returnTo === 'string' &&
          body.returnTo.startsWith('/') &&
          !body.returnTo.startsWith('//')
            ? body.returnTo
            : '/console/';
        const state = randomBytes(24).toString('hex');
        ssoStates.set(state, {
          tenantId: config.tenantId,
          returnTo,
          expiresAt: Date.now() + 10 * 60 * 1000,
        });
        const proto =
          stringValue(request.headers['x-forwarded-proto']) ??
          ((request.headers.host ?? '').startsWith('127.0.0.1') ||
          (request.headers.host ?? '').startsWith('localhost')
            ? 'http'
            : 'https');
        const host = request.headers.host ?? '127.0.0.1:8788';
        const callback = `${proto}://${host}/v1/auth/sso/callback`;
        const authorizeUrl = new URL(config.authorizationEndpoint);
        authorizeUrl.searchParams.set('response_type', 'code');
        authorizeUrl.searchParams.set('client_id', config.clientId);
        authorizeUrl.searchParams.set('redirect_uri', callback);
        authorizeUrl.searchParams.set('scope', config.scopes);
        authorizeUrl.searchParams.set('state', state);
        sendJson(response, 200, { authorizeUrl: authorizeUrl.toString(), state });
        return;
      }

      if (pathname === '/v1/auth/sso/callback' && method === 'GET') {
        const state = url.searchParams.get('state') ?? '';
        const code = url.searchParams.get('code') ?? '';
        const record = ssoStates.get(state);
        ssoStates.delete(state);
        if (!record || record.expiresAt < Date.now()) {
          throw new CloudError(CLOUD_ERRORS.VALIDATION_ERROR, 'SSO state is invalid', 400);
        }
        if (!code) {
          throw new CloudError(CLOUD_ERRORS.VALIDATION_ERROR, 'SSO code is missing', 400);
        }
        const config = store.ssoConfigs.find(
          (item) => item.tenantId === record.tenantId && item.enabled,
        );
        if (!config) {
          throw new CloudError(CLOUD_ERRORS.NOT_FOUND, 'SSO is not configured', 404);
        }
        const proto =
          stringValue(request.headers['x-forwarded-proto']) ??
          ((request.headers.host ?? '').startsWith('127.0.0.1') ||
          (request.headers.host ?? '').startsWith('localhost')
            ? 'http'
            : 'https');
        const host = request.headers.host ?? '127.0.0.1:8788';
        const callback = `${proto}://${host}/v1/auth/sso/callback`;
        const tokenResponse = await fetch(config.tokenEndpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            Accept: 'application/json',
          },
          body: new URLSearchParams({
            grant_type: 'authorization_code',
            code,
            client_id: config.clientId,
            client_secret: config.clientSecret,
            redirect_uri: callback,
          }),
        });
        const tokenPayload = (await tokenResponse.json().catch(() => ({}))) as {
          access_token?: string;
        };
        if (!tokenResponse.ok || !tokenPayload.access_token) {
          throw new CloudError(CLOUD_ERRORS.UNAUTHORIZED, 'SSO token exchange failed', 401);
        }
        const userinfoResponse = await fetch(config.userinfoEndpoint, {
          headers: {
            Authorization: `Bearer ${tokenPayload.access_token}`,
            Accept: 'application/json',
          },
        });
        const userinfo = (await userinfoResponse.json().catch(() => ({}))) as Record<
          string,
          unknown
        >;
        if (!userinfoResponse.ok) {
          throw new CloudError(CLOUD_ERRORS.UNAUTHORIZED, 'SSO userinfo failed', 401);
        }
        const email = String(userinfo.email ?? userinfo.preferred_username ?? userinfo.upn ?? '')
          .trim()
          .toLowerCase();
        const domain = email.includes('@') ? email.split('@')[1] : '';
        if (
          !email ||
          !domain ||
          !config.allowedDomains.some((allowed) => allowed.toLowerCase() === domain)
        ) {
          throw new CloudError(CLOUD_ERRORS.FORBIDDEN, 'SSO email domain is not allowed', 403);
        }
        let user = store.findUserByEmail(email);
        if (!user && config.autoCreateUsers) {
          user = {
            id: store.id('user'),
            tenantId: record.tenantId,
            email,
            name:
              typeof userinfo.name === 'string' && userinfo.name.trim()
                ? userinfo.name.trim().slice(0, 100)
                : email,
            role: config.defaultRole,
            passwordHash: 'sso:external',
            status: 'active',
          };
          store.users.push(user);
          store.auditEvent(record.tenantId, email, 'sso.user_created', user.id, {});
        }
        if (!user || user.tenantId !== record.tenantId || user.status !== 'active') {
          throw new CloudError(CLOUD_ERRORS.FORBIDDEN, 'SSO user is not allowed', 403);
        }
        const tenant = store.findTenant(record.tenantId);
        store.auditEvent(record.tenantId, email, 'sso.login', user.id, {});
        const token = issueToken(user);
        const refreshToken = issueToken(user, undefined, 'refresh');
        const payload = Buffer.from(
          JSON.stringify({
            token,
            refreshToken,
            user: publicUser(user),
            tenant,
          }),
        ).toString('base64url');
        response.writeHead(302, {
          Location: `${record.returnTo.split('#')[0]}#sso=${encodeURIComponent(payload)}`,
        });
        response.end();
        return;
      }

      if (segments[0] === 'scim' && segments[1] === 'v2') {
        const tenant = authenticateScim(request);
        const tenantUsers = store.users.filter((user) => user.tenantId === tenant.id);

        if (pathname === '/scim/v2/ServiceProviderConfig' && method === 'GET') {
          sendJson(response, 200, {
            schemas: ['urn:ietf:params:scim:schemas:core:2.0:ServiceProviderConfig'],
            documentationUri: 'https://dingbantongshi.dev/docs/scim',
            patch: { supported: true },
            bulk: { supported: false, maxOperations: 0, maxPayloadSize: 0 },
            filter: { supported: true, maxResults: 200 },
            changePassword: { supported: false },
            sort: { supported: false },
            etag: { supported: false },
            authenticationSchemes: [
              {
                type: 'oauthbearertoken',
                name: 'Bearer token',
                description: 'DingBanTongShi tenant SCIM token',
                primary: true,
              },
            ],
          });
          return;
        }

        if (segments[2] === 'Groups' && segments.length === 3 && method === 'GET') {
          sendJson(response, 200, scimList([], 1, 100));
          return;
        }

        if (segments[2] === 'Users') {
          if (segments.length === 3 && method === 'GET') {
            const filtered = filterScimUsers(tenantUsers, url.searchParams.get('filter'));
            const startIndex = Number(url.searchParams.get('startIndex') ?? 1) || 1;
            const count = Math.min(
              200,
              Math.max(1, Number(url.searchParams.get('count') ?? 100) || 100),
            );
            sendJson(response, 200, scimList(filtered.map(scimUser), startIndex, count));
            return;
          }

          if (segments.length === 3 && method === 'POST') {
            const body = await readBody(request);
            const email =
              typeof body.userName === 'string'
                ? body.userName.trim().toLowerCase()
                : typeof body.externalId === 'string'
                  ? body.externalId.trim().toLowerCase()
                  : '';
            if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
              throw new CloudError(CLOUD_ERRORS.VALIDATION_ERROR, 'userName must be an email', 400);
            }
            if (store.findUserByEmail(email)) {
              throw new CloudError(CLOUD_ERRORS.DUPLICATE, 'email already exists', 409);
            }
            const nameValue = body.name;
            const name =
              nameValue && typeof nameValue === 'object' && !Array.isArray(nameValue)
                ? String(
                    (nameValue as Record<string, unknown>).formatted ??
                      (nameValue as Record<string, unknown>).givenName ??
                      email,
                  ).slice(0, 100)
                : typeof body.displayName === 'string' && body.displayName
                  ? body.displayName.slice(0, 100)
                  : email;
            const requestedRole = Array.isArray(body.roles)
              ? (body.roles[0] as Record<string, unknown> | undefined)?.value
              : undefined;
            if (requestedRole === 'owner') {
              throw new CloudError(CLOUD_ERRORS.VALIDATION_ERROR, 'SCIM cannot grant owner', 400);
            }
            const role =
              typeof requestedRole === 'string' &&
              TENANT_ROLES.includes(requestedRole as TenantRole)
                ? (requestedRole as CloudUser['role'])
                : 'member';
            const enterprise = body[
              'urn:ietf:params:scim:schemas:extension:enterprise:2.0:User'
            ] as Record<string, unknown> | undefined;
            const user: CloudUser = {
              id: store.id('user'),
              tenantId: tenant.id,
              email,
              name,
              role,
              ...(typeof enterprise?.department === 'string' && enterprise.department.trim()
                ? { department: enterprise.department.trim().slice(0, 100) }
                : {}),
              passwordHash: 'invited:scim',
              status: body.active === false ? 'disabled' : 'invited',
            };
            store.users.push(user);
            store.auditEvent(tenant.id, 'SCIM', 'scim.user_created', user.id, {
              email,
              role,
            });
            sendJson(response, 201, scimUser(user));
            return;
          }

          if (segments.length === 4) {
            const target = store.users.find(
              (user) => user.id === routeId(segments, 3) && user.tenantId === tenant.id,
            );
            if (!target) {
              throw new CloudError(CLOUD_ERRORS.NOT_FOUND, 'SCIM user not found', 404);
            }

            if (method === 'GET') {
              sendJson(response, 200, scimUser(target));
              return;
            }

            if (method === 'DELETE') {
              if (target.role === 'owner') {
                throw new CloudError(CLOUD_ERRORS.FORBIDDEN, 'SCIM cannot disable an owner', 403);
              }
              target.status = 'disabled';
              store.auditEvent(tenant.id, 'SCIM', 'scim.user_disabled', target.id, {
                email: target.email,
              });
              response.writeHead(204);
              response.end();
              return;
            }

            if (method === 'PATCH' || method === 'PUT') {
              if (target.role === 'owner') {
                throw new CloudError(CLOUD_ERRORS.FORBIDDEN, 'SCIM cannot modify an owner', 403);
              }
              const body = await readBody(request);
              const operations =
                method === 'PATCH' && Array.isArray(body.Operations) ? body.Operations : [];
              const apply = (path: string, value: unknown): void => {
                const normalized = path.toLowerCase();
                if (!normalized || normalized === 'active' || normalized.endsWith(':active')) {
                  if (typeof value === 'boolean') {
                    target.status = value ? 'active' : 'disabled';
                  }
                  return;
                }
                if (
                  normalized === 'displayname' ||
                  normalized === 'name.formatted' ||
                  normalized === 'name.givenname' ||
                  normalized.endsWith(':displayname')
                ) {
                  if (typeof value === 'string' && value.trim()) {
                    target.name = value.trim().slice(0, 100);
                  }
                  return;
                }
                if (normalized.endsWith('department') || normalized === 'department') {
                  if (typeof value === 'string') {
                    target.department = value.trim().slice(0, 100) || undefined;
                  }
                  return;
                }
                if (normalized === 'roles' || normalized.endsWith(':roles')) {
                  const valueRecord = Array.isArray(value) ? value[0] : value;
                  const roleValue =
                    valueRecord && typeof valueRecord === 'object'
                      ? (valueRecord as Record<string, unknown>).value
                      : valueRecord;
                  if (roleValue === 'owner') {
                    throw new CloudError(
                      CLOUD_ERRORS.VALIDATION_ERROR,
                      'SCIM cannot grant owner',
                      400,
                    );
                  }
                  if (
                    typeof roleValue === 'string' &&
                    TENANT_ROLES.includes(roleValue as TenantRole)
                  ) {
                    target.role = roleValue as CloudUser['role'];
                  }
                }
              };

              if (method === 'PUT') {
                apply('active', body.active);
                apply('displayName', body.displayName);
                apply('roles', body.roles);
              } else {
                for (const operation of operations) {
                  if (!operation || typeof operation !== 'object') {
                    continue;
                  }
                  const record = operation as Record<string, unknown>;
                  apply(typeof record.path === 'string' ? record.path : '', record.value);
                  if (!record.path && record.value && typeof record.value === 'object') {
                    for (const [key, value] of Object.entries(
                      record.value as Record<string, unknown>,
                    )) {
                      apply(key, value);
                    }
                  }
                }
              }
              store.auditEvent(tenant.id, 'SCIM', 'scim.user_updated', target.id, {
                status: target.status,
                role: target.role,
              });
              sendJson(response, 200, scimUser(target));
              return;
            }
          }
        }

        throw new CloudError(CLOUD_ERRORS.NOT_FOUND, 'SCIM route not found', 404);
      }

      const context = authenticate(request);
      limitTenant(context);

      if (pathname === '/v1/me' && method === 'GET') {
        sendJson(response, 200, {
          user: publicUser(context.user),
          tenant: context.tenant,
          license: context.tenant ? licenseForTenant(context.tenant.id) : null,
          deviceId: context.claims.deviceId ?? null,
          permissions: effectivePermissions(context),
        });
        return;
      }

      if (pathname === '/v1/auth/password' && method === 'POST') {
        const body = await readBody(request);
        const currentPassword = requiredString(body, 'currentPassword', 200);
        const newPassword = requiredString(body, 'newPassword', 200);
        if (newPassword.length < 10) {
          throw new CloudError(
            CLOUD_ERRORS.VALIDATION_ERROR,
            'new password must be at least 10 characters',
            400,
          );
        }
        if (!verifyPassword(currentPassword, context.user.passwordHash)) {
          throw new CloudError(CLOUD_ERRORS.UNAUTHORIZED, 'current password is invalid', 401);
        }
        if (currentPassword === newPassword) {
          throw new CloudError(
            CLOUD_ERRORS.VALIDATION_ERROR,
            'new password must differ from the current password',
            400,
          );
        }
        context.user.passwordHash = hashPassword(newPassword);
        store.auditEvent(
          context.user.tenantId,
          context.user.email,
          'auth.password_changed',
          context.user.id,
          {},
        );
        sendJson(response, 200, { ok: true });
        return;
      }

      if (pathname === '/v1/auth/totp' && method === 'GET') {
        sendJson(response, 200, {
          enabled: Boolean(context.user.totpSecret),
          pending: Boolean(context.user.totpPendingSecret),
          recoveryCodesRemaining: context.user.totpRecoveryCodes?.length ?? 0,
        });
        return;
      }

      if (pathname === '/v1/auth/totp/setup' && method === 'POST') {
        if (context.user.totpSecret) {
          throw new CloudError(
            CLOUD_ERRORS.VALIDATION_ERROR,
            'two-factor authentication is already enabled',
            409,
          );
        }
        const secret = generateTotpSecret();
        context.user.totpPendingSecret = secret;
        const label = encodeURIComponent(`DingBanTongShi:${context.user.email}`);
        const otpauthUrl = `otpauth://totp/${label}?secret=${secret}&issuer=DingBanTongShi&algorithm=SHA1&digits=6&period=30`;
        store.auditEvent(
          context.user.tenantId,
          context.user.email,
          'auth.totp_setup',
          context.user.id,
          {},
        );
        sendJson(response, 200, { secret, otpauthUrl });
        return;
      }

      if (pathname === '/v1/auth/totp/enable' && method === 'POST') {
        const body = await readBody(request);
        const code = requiredString(body, 'code', 20).trim();
        const secret = context.user.totpPendingSecret;
        if (!secret) {
          throw new CloudError(CLOUD_ERRORS.VALIDATION_ERROR, 'start two-factor setup first', 409);
        }
        if (!verifyTotp(secret, code)) {
          throw new CloudError(CLOUD_ERRORS.VALIDATION_ERROR, 'invalid authentication code', 400);
        }
        const recoveryCodes = generateRecoveryCodes();
        context.user.totpSecret = secret;
        context.user.totpRecoveryCodes = recoveryCodes.map(hashRecoveryCode);
        delete context.user.totpPendingSecret;
        store.auditEvent(
          context.user.tenantId,
          context.user.email,
          'auth.totp_enabled',
          context.user.id,
          {},
        );
        sendJson(response, 200, { enabled: true, recoveryCodes });
        return;
      }

      if (pathname === '/v1/auth/totp/disable' && method === 'POST') {
        const body = await readBody(request);
        const code = requiredString(body, 'code', 20).trim();
        const valid =
          Boolean(context.user.totpSecret) &&
          ((/^\d{6}$/.test(code) && verifyTotp(context.user.totpSecret!, code)) ||
            matchRecoveryCode(code, context.user.totpRecoveryCodes ?? []) >= 0);
        if (!valid) {
          throw new CloudError(CLOUD_ERRORS.VALIDATION_ERROR, 'invalid authentication code', 400);
        }
        delete context.user.totpSecret;
        delete context.user.totpPendingSecret;
        delete context.user.totpRecoveryCodes;
        store.auditEvent(
          context.user.tenantId,
          context.user.email,
          'auth.totp_disabled',
          context.user.id,
          {},
        );
        sendJson(response, 200, { enabled: false });
        return;
      }

      if (pathname === '/v1/license/status' && method === 'GET') {
        if (!context.tenant) {
          throw new CloudError(CLOUD_ERRORS.FORBIDDEN, 'tenant context required', 403);
        }
        const tenant = context.tenant;
        const license = licenseForTenant(tenant.id);
        const device = context.claims.deviceId
          ? store.tenantDevices(tenant.id).find((item) => item.id === context.claims.deviceId)
          : undefined;
        sendJson(response, 200, {
          license,
          device: device ?? null,
          tenantStatus: tenant.status,
          executionAllowed:
            Boolean(license) &&
            license?.state !== 'expired' &&
            tenant.status === 'active' &&
            device?.status === 'approved',
        });
        return;
      }

      if (pathname === '/v1/org/summary' && method === 'GET') {
        const tenant = requireTenant(context);
        requirePermission(context, 'org:read');
        const license = licenseForTenant(tenant.id);
        const devices = store.tenantDevices(tenant.id);
        const summaries = store.tenantSummaries(tenant.id);
        sendJson(response, 200, {
          tenant: { id: tenant.id, name: tenant.name, status: tenant.status },
          members: store.users.filter((user) => user.tenantId === tenant.id).length,
          devices: devices.length,
          pendingDevices: devices.filter((device) => device.status === 'pending').length,
          runs: summaries.length,
          failedRuns: summaries.filter((summary) => summary.status === 'failed').length,
          license,
        });
        return;
      }

      if (pathname === '/v1/org/members' && method === 'GET') {
        const tenant = requireTenant(context);
        requirePermission(context, 'org:read');
        sendJson(
          response,
          200,
          store.users.filter((user) => user.tenantId === tenant.id).map(publicUser),
        );
        return;
      }

      if (pathname === '/v1/org/members/invite' && method === 'POST') {
        const tenant = requireTenant(context);
        requirePermission(context, 'member:invite');
        const body = await readBody(request);
        const email = requiredString(body, 'email', 200).toLowerCase();
        const name = requiredString(body, 'name', 100);
        if (store.findUserByEmail(email)) {
          throw new CloudError(CLOUD_ERRORS.DUPLICATE, 'email already exists', 409);
        }
        const role =
          typeof body.role === 'string' &&
          ['admin', 'member', 'consultant', 'viewer'].includes(body.role)
            ? (body.role as CloudUser['role'])
            : 'member';
        const customRole =
          typeof body.customRoleId === 'string' && body.customRoleId
            ? store.customRoles.find(
                (item) => item.tenantId === tenant.id && item.id === body.customRoleId,
              )
            : undefined;
        const user: CloudUser = {
          id: store.id('user'),
          tenantId: tenant.id,
          email,
          name,
          role,
          department:
            typeof body.department === 'string' && body.department.trim()
              ? body.department.trim().slice(0, 100)
              : undefined,
          ...(customRole ? { customRoleId: customRole.id } : {}),
          passwordHash: 'invited:no-login',
          status: 'invited',
        };
        store.users.push(user);
        store.auditEvent(tenant.id, context.user.email, 'member.invited', user.id, {
          email,
          role,
        });
        sendJson(response, 201, {
          ...publicUser(user),
          passwordSetupToken: issuePasswordSetupToken(user),
        });
        return;
      }

      if (
        segments[1] === 'org' &&
        segments[2] === 'members' &&
        segments[3] &&
        segments[4] === undefined &&
        method === 'PATCH'
      ) {
        const tenant = requireTenant(context);
        requirePermission(context, 'member:invite');
        const target = store.users.find(
          (user) => user.id === routeId(segments, 3) && user.tenantId === tenant.id,
        );
        if (!target) {
          throw new CloudError(CLOUD_ERRORS.NOT_FOUND, 'member not found', 404);
        }
        if (target.id === context.user.id) {
          throw new CloudError(
            CLOUD_ERRORS.FORBIDDEN,
            'cannot change your own role or status',
            403,
          );
        }
        if (target.role === 'owner' && context.user.role !== 'owner') {
          throw new CloudError(CLOUD_ERRORS.FORBIDDEN, 'only an owner can manage owners', 403);
        }
        const body = await readBody(request);
        const nextRole =
          body.role === undefined
            ? target.role
            : typeof body.role === 'string' && TENANT_ROLES.includes(body.role as TenantRole)
              ? (body.role as CloudUser['role'])
              : null;
        if (!nextRole) {
          throw new CloudError(CLOUD_ERRORS.VALIDATION_ERROR, 'invalid member role', 400);
        }
        const nextStatus =
          body.status === undefined
            ? target.status
            : body.status === 'active' || body.status === 'disabled'
              ? (body.status as CloudUser['status'])
              : null;
        if (!nextStatus) {
          throw new CloudError(CLOUD_ERRORS.VALIDATION_ERROR, 'invalid member status', 400);
        }
        const nextDepartment =
          body.department === undefined
            ? target.department
            : typeof body.department === 'string'
              ? body.department.trim().slice(0, 100) || undefined
              : null;
        if (nextDepartment === null) {
          throw new CloudError(CLOUD_ERRORS.VALIDATION_ERROR, 'invalid department', 400);
        }
        const nextCustomRoleId =
          body.customRoleId === undefined
            ? target.customRoleId
            : body.customRoleId === null
              ? undefined
              : typeof body.customRoleId === 'string' &&
                  store.customRoles.some(
                    (item) => item.tenantId === tenant.id && item.id === body.customRoleId,
                  )
                ? body.customRoleId
                : null;
        if (nextCustomRoleId === null) {
          throw new CloudError(CLOUD_ERRORS.VALIDATION_ERROR, 'invalid custom role', 400);
        }
        if ((target.role === 'owner' || nextRole === 'owner') && nextCustomRoleId) {
          throw new CloudError(
            CLOUD_ERRORS.VALIDATION_ERROR,
            'owners cannot use a custom role',
            400,
          );
        }
        if (target.role === 'owner' && (nextRole !== 'owner' || nextStatus === 'disabled')) {
          const otherOwners = store.users.filter(
            (user) =>
              user.tenantId === tenant.id &&
              user.id !== target.id &&
              user.role === 'owner' &&
              user.status !== 'disabled',
          );
          if (otherOwners.length === 0) {
            throw new CloudError(
              CLOUD_ERRORS.VALIDATION_ERROR,
              'cannot remove the last active owner',
              409,
            );
          }
        }
        const before = {
          role: target.role,
          status: target.status,
          department: target.department ?? null,
        };
        target.role = nextRole;
        target.status = nextStatus;
        target.department = nextDepartment;
        if (nextCustomRoleId) {
          target.customRoleId = nextCustomRoleId;
        } else {
          delete target.customRoleId;
        }
        store.auditEvent(tenant.id, context.user.email, 'member.updated', target.id, {
          before,
          after: {
            role: target.role,
            status: target.status,
            department: target.department ?? null,
            customRoleId: target.customRoleId ?? null,
          },
        });
        sendJson(response, 200, publicUser(target));
        return;
      }

      if (
        segments[1] === 'org' &&
        segments[2] === 'members' &&
        segments[3] &&
        segments[4] === 'reset-password' &&
        method === 'POST'
      ) {
        const tenant = requireTenant(context);
        requirePermission(context, 'member:invite');
        const target = store.users.find(
          (user) => user.id === routeId(segments, 3) && user.tenantId === tenant.id,
        );
        if (!target) {
          throw new CloudError(CLOUD_ERRORS.NOT_FOUND, 'member not found', 404);
        }
        if (target.role === 'owner' && context.user.role !== 'owner') {
          throw new CloudError(CLOUD_ERRORS.FORBIDDEN, 'only an owner can reset an owner', 403);
        }
        target.passwordHash = 'invited:password-reset';
        target.status = target.status === 'disabled' ? 'disabled' : 'invited';
        delete target.totpSecret;
        delete target.totpPendingSecret;
        delete target.totpRecoveryCodes;
        store.auditEvent(tenant.id, context.user.email, 'member.password_reset', target.id, {
          email: target.email,
        });
        sendJson(response, 200, {
          passwordSetupToken: issuePasswordSetupToken(target),
          totpCleared: true,
        });
        return;
      }

      if (pathname === '/v1/org/devices' && method === 'GET') {
        const tenant = requireTenant(context);
        requirePermission(context, 'org:read');
        sendJson(response, 200, store.tenantDevices(tenant.id));
        return;
      }

      if (
        segments[1] === 'org' &&
        segments[2] === 'devices' &&
        segments[4] === 'approve' &&
        method === 'POST'
      ) {
        const tenant = requireTenant(context);
        requirePermission(context, 'device:approve');
        const device = store.devices.find((item) => item.id === routeId(segments, 3));
        assertTenant(tenant.id, device?.tenantId ?? null);
        if (!device) {
          throw new CloudError(CLOUD_ERRORS.NOT_FOUND, 'device not found', 404);
        }
        device.status = 'approved';
        device.lastSeenAt = store.now();
        store.auditEvent(tenant.id, context.user.email, 'device.approved', device.id, {});
        sendJson(response, 200, device);
        return;
      }

      if (
        segments[1] === 'org' &&
        segments[2] === 'devices' &&
        segments[4] === 'unbind' &&
        method === 'POST'
      ) {
        const tenant = requireTenant(context);
        requirePermission(context, 'device:approve');
        const device = store.devices.find((item) => item.id === routeId(segments, 3));
        assertTenant(tenant.id, device?.tenantId ?? null);
        if (!device) {
          throw new CloudError(CLOUD_ERRORS.NOT_FOUND, 'device not found', 404);
        }
        device.status = 'blocked';
        store.auditEvent(tenant.id, context.user.email, 'device.unbound', device.id, {});
        sendJson(response, 200, device);
        return;
      }

      if (pathname === '/v1/org/summaries' && method === 'GET') {
        const tenant = requireTenant(context);
        requirePermission(context, 'summary:read');
        sendJson(
          response,
          200,
          store
            .tenantSummaries(tenant.id)
            .sort((left, right) => right.startedAt.localeCompare(left.startedAt))
            .map(publicSummary),
        );
        return;
      }

      if (pathname === '/v1/org/evidence/retention' && (method === 'GET' || method === 'PUT')) {
        const tenant = requireTenant(context);
        requirePermission(context, 'evidence:manage');
        if (method === 'GET') {
          sendJson(response, 200, {
            retentionDays: tenant.artifactRetentionDays,
            defaultDays: 30,
          });
          return;
        }
        const body = await readBody(request);
        const days = clampNumber(body.retentionDays, 1, 3650, tenant.artifactRetentionDays);
        tenant.artifactRetentionDays = days;
        store.auditEvent(tenant.id, context.user.email, 'evidence.retention_changed', tenant.id, {
          retentionDays: days,
        });
        sendJson(response, 200, { retentionDays: days, defaultDays: 30 });
        return;
      }

      const artifactListMatch = /^\/v1\/org\/summaries\/([^/]+)\/artifacts$/.exec(pathname);
      if (artifactListMatch && method === 'GET') {
        const tenant = requireTenant(context);
        requirePermission(context, 'summary:read');
        const summaryId = decodeURIComponent(artifactListMatch[1] ?? '');
        if (
          !store.summaries.some(
            (summary) => summary.id === summaryId && summary.tenantId === tenant.id,
          )
        ) {
          throw new CloudError(CLOUD_ERRORS.NOT_FOUND, 'run summary not found', 404);
        }
        sendJson(
          response,
          200,
          store.artifacts
            .filter((item) => item.tenantId === tenant.id && item.summaryId === summaryId)
            .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
            .map(publicArtifact),
        );
        return;
      }

      if (pathname === '/v1/org/artifacts' && method === 'GET') {
        const tenant = requireTenant(context);
        requirePermission(context, 'summary:read');
        const kind = url.searchParams.get('kind')?.trim();
        const deviceId = url.searchParams.get('deviceId')?.trim();
        const summaryId = url.searchParams.get('summaryId')?.trim();
        const redaction = url.searchParams.get('redaction')?.trim();
        const query = url.searchParams.get('q')?.trim().toLowerCase();
        const from = Date.parse(url.searchParams.get('from') ?? '');
        const to = Date.parse(url.searchParams.get('to') ?? '');
        const limit = clampNumber(url.searchParams.get('limit'), 1, 500, 200);
        const items = store.artifacts
          .filter((item) => item.tenantId === tenant.id)
          .filter((item) => !kind || item.kind === kind)
          .filter((item) => !deviceId || item.deviceId === deviceId)
          .filter((item) => !summaryId || item.summaryId === summaryId)
          .filter((item) => !redaction || item.redaction === redaction)
          .filter((item) => !query || item.filename.toLowerCase().includes(query))
          .filter((item) => !Number.isFinite(from) || Date.parse(item.createdAt) >= from)
          .filter((item) => !Number.isFinite(to) || Date.parse(item.createdAt) <= to)
          .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
          .slice(0, limit)
          .map(publicArtifact);
        sendJson(response, 200, items);
        return;
      }

      const artifactAuditMatch = /^\/v1\/org\/artifacts\/([^/]+)\/audit$/.exec(pathname);
      if (artifactAuditMatch && method === 'GET') {
        const tenant = requireTenant(context);
        requirePermission(context, 'summary:read');
        const artifactId = decodeURIComponent(artifactAuditMatch[1] ?? '');
        const events = store.audit
          .filter((event) => event.tenantId === tenant.id)
          .filter((event) => event.target === artifactId || event.details.artifactId === artifactId)
          .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
          .slice(0, 200);
        sendJson(response, 200, events);
        return;
      }

      const artifactRedactionMatch = /^\/v1\/org\/artifacts\/([^/]+)\/redaction$/.exec(pathname);
      if (artifactRedactionMatch && method === 'POST') {
        const tenant = requireTenant(context);
        requirePermission(context, 'evidence:manage');
        const artifact = store.artifacts.find(
          (item) =>
            item.id === decodeURIComponent(artifactRedactionMatch[1] ?? '') &&
            item.tenantId === tenant.id,
        );
        if (!artifact) {
          throw new CloudError(CLOUD_ERRORS.NOT_FOUND, 'artifact not found', 404);
        }
        const body = await readBody(request);
        const status = String(body.status ?? '');
        if (status !== 'none' && status !== 'pending' && status !== 'redacted') {
          throw new CloudError(
            CLOUD_ERRORS.VALIDATION_ERROR,
            'redaction status must be none, pending or redacted',
            400,
          );
        }
        artifact.redaction = status;
        artifact.redactedAt = status === 'redacted' ? store.now() : null;
        artifact.redactedBy = status === 'redacted' ? context.user.email : null;
        store.auditEvent(tenant.id, context.user.email, 'artifact.redaction_changed', artifact.id, {
          status,
          artifactId: artifact.id,
        });
        sendJson(response, 200, publicArtifact(artifact));
        return;
      }

      if (
        pathname.startsWith('/v1/org/artifacts/') &&
        method === 'DELETE' &&
        !pathname.includes('/audit') &&
        !pathname.includes('/redaction')
      ) {
        const tenant = requireTenant(context);
        requirePermission(context, 'evidence:manage');
        const artifactId = decodeURIComponent(pathname.slice('/v1/org/artifacts/'.length));
        const artifact = store.artifacts.find(
          (item) => item.id === artifactId && item.tenantId === tenant.id,
        );
        if (!artifact || !artifacts) {
          throw new CloudError(CLOUD_ERRORS.NOT_FOUND, 'artifact not found', 404);
        }
        await artifacts.delete(artifact.storageKey).catch(() => undefined);
        store.artifacts = store.artifacts.filter((item) => item.id !== artifact.id);
        store.auditEvent(tenant.id, context.user.email, 'artifact.deleted', artifact.id, {
          artifactId: artifact.id,
          kind: artifact.kind,
          size: artifact.size,
        });
        sendJson(response, 200, { deleted: true, id: artifact.id });
        return;
      }

      const artifactDownloadMatch = /^\/v1\/org\/artifacts\/([^/]+)$/.exec(pathname);
      if (artifactDownloadMatch && method === 'GET') {
        const tenant = requireTenant(context);
        requirePermission(context, 'summary:read');
        const artifact = store.artifacts.find(
          (item) =>
            item.id === decodeURIComponent(artifactDownloadMatch[1] ?? '') &&
            item.tenantId === tenant.id,
        );
        if (!artifact || !artifacts) {
          throw new CloudError(CLOUD_ERRORS.NOT_FOUND, 'artifact not found', 404);
        }
        const data = await artifacts.get(artifact.storageKey);
        if (!data) {
          throw new CloudError(CLOUD_ERRORS.NOT_FOUND, 'artifact content not found', 404);
        }
        store.auditEvent(tenant.id, context.user.email, 'artifact.downloaded', artifact.id, {
          artifactId: artifact.id,
          deviceId: artifact.deviceId,
          kind: artifact.kind,
          size: artifact.size,
        });
        response.writeHead(200, {
          'Content-Type': artifact.contentType,
          'Content-Length': data.length,
          'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(artifact.filename)}`,
          'Cache-Control': 'private, max-age=300',
        });
        response.end(data);
        return;
      }

      if (pathname === '/v1/org/audit' && method === 'GET') {
        const tenant = requireTenant(context);
        requirePermission(context, 'audit:read');
        sendJson(
          response,
          200,
          store.audit.filter((event) => event.tenantId === tenant.id).slice(0, 200),
        );
        return;
      }

      if (pathname === '/v1/org/audit/export' && method === 'GET') {
        const tenant = requireTenant(context);
        requirePermission(context, 'audit:read');
        requireFeature(context, 'audit.export');
        const from = url.searchParams.get('from');
        const to = url.searchParams.get('to');
        const fromTime = from ? Date.parse(from) : Number.NaN;
        const toTime = to ? Date.parse(to) : Number.NaN;
        const events = store.audit
          .filter((event) => event.tenantId === tenant.id)
          .filter(
            (event) =>
              !from || (Number.isFinite(fromTime) && Date.parse(event.createdAt) >= fromTime),
          )
          .filter(
            (event) => !to || (Number.isFinite(toTime) && Date.parse(event.createdAt) <= toTime),
          )
          .slice(0, 20000);
        sendCsv(
          response,
          `dingbantongshi-audit-${tenant.id}-${new Date().toISOString().slice(0, 10)}.csv`,
          auditRows(events as AuditEvent[]),
        );
        return;
      }

      if (pathname === '/v1/org/content' && method === 'GET') {
        const tenant = requireTenant(context);
        requirePermission(context, 'org:read');
        sendJson(
          response,
          200,
          store.tenantContent(tenant.id).filter((record) =>
            verifyContentRecord(
              record as unknown as Record<string, unknown> & {
                signature: string;
                sha256: string;
              },
              keys.publicKeyPem,
            ),
          ),
        );
        return;
      }

      if (pathname === '/v1/org/content' && method === 'POST') {
        const tenant = requireTenant(context);
        requirePermission(context, 'content:publish');
        const body = await readBody(request);
        const record = store.addContent({
          tenantId: tenant.id,
          name: requiredString(body, 'name', 200),
          type: normalizeContentType(body.type),
          version: requiredString(body, 'version', 50),
          payload: body.payload ?? {},
        });
        store.auditEvent(tenant.id, context.user.email, 'content.published', record.id, {
          name: record.name,
          version: record.version,
        });
        sendJson(response, 201, record);
        return;
      }

      if (pathname === '/v1/org/marketplace/plugins' && method === 'GET') {
        const tenant = requireTenant(context);
        requirePermission(context, 'org:read');
        sendJson(
          response,
          200,
          store.pluginListings
            .filter((listing) => listing.status === 'approved' || listing.tenantId === tenant.id)
            .map(publicPluginListing),
        );
        return;
      }

      if (pathname === '/v1/org/marketplace/plugins' && method === 'POST') {
        const tenant = requireTenant(context);
        requirePermission(context, 'content:publish');
        requireFeature(context, 'marketplace.publish');
        const listing = submitPlugin(tenant.id, context.user.email, await readBody(request));
        sendJson(response, 201, publicPluginListing(listing));
        return;
      }

      if (pathname === '/v1/org/marketplace/connectors' && method === 'GET') {
        const tenant = requireTenant(context);
        requirePermission(context, 'org:read');
        sendJson(
          response,
          200,
          store.connectorListings
            .filter((listing) => listing.status === 'approved' || listing.tenantId === tenant.id)
            .map(publicConnectorListing),
        );
        return;
      }

      if (pathname === '/v1/org/marketplace/connectors' && method === 'POST') {
        const tenant = requireTenant(context);
        requirePermission(context, 'content:publish');
        requireFeature(context, 'connectors.registry');
        const listing = submitConnector(
          tenant.id,
          context.user.email,
          await readBody(request),
          false,
        );
        sendJson(response, 201, publicConnectorListing(listing));
        return;
      }

      if (pathname === '/v1/org/usage' && method === 'GET') {
        const tenant = requireTenant(context);
        requirePermission(context, 'org:read');
        sendJson(response, 200, usageForTenant(tenant));
        return;
      }

      if (pathname === '/v1/org/releases/active' && method === 'GET') {
        const tenant = requireTenant(context);
        requirePermission(context, 'release:read');
        const workflowId = url.searchParams.get('workflowId')?.trim();
        const environment = url.searchParams.get('environment')?.trim();
        if (!workflowId || !environment) {
          throw new CloudError(
            CLOUD_ERRORS.VALIDATION_ERROR,
            'workflowId and environment are required',
            400,
          );
        }
        parseReleaseEnvironment(environment);
        const matching = store.workflowReleases
          .filter(
            (release) =>
              release.tenantId === tenant.id &&
              release.workflowId === workflowId &&
              release.environment === environment,
          )
          .sort((left, right) => right.version - left.version);
        const stable = matching.find((release) => release.status === 'deployed') ?? null;
        const canary = matching.find((release) => release.status === 'canary') ?? null;
        sendJson(response, 200, {
          stable,
          canary,
          rolloutPercent: canary?.rolloutPercent ?? 0,
        });
        return;
      }

      if (pathname === '/v1/org/metrics' && method === 'GET') {
        const tenant = requireTenant(context);
        requirePermission(context, 'metrics:read');
        const now = Date.now();
        const fromParam = Date.parse(url.searchParams.get('from') ?? '');
        const toParam = Date.parse(url.searchParams.get('to') ?? '');
        const from = Number.isFinite(fromParam) ? fromParam : now - 7 * 24 * 60 * 60 * 1000;
        const to = Number.isFinite(toParam) ? toParam : now;
        if (from > to) {
          throw new CloudError(CLOUD_ERRORS.VALIDATION_ERROR, 'from must be before to', 400);
        }
        const slo =
          store.sloConfigs.find((item) => item.tenantId === tenant.id) ??
          defaultSloConfig(tenant.id);
        const metrics = buildTenantMetrics({
          summaries: store.tenantSummaries(tenant.id),
          queueItems: store.queueItems.filter((item) => item.tenantId === tenant.id),
          robots: store.robots.filter((item) => item.tenantId === tenant.id),
          artifacts: store.artifacts.filter((item) => item.tenantId === tenant.id),
          slo,
          from,
          to,
          now,
          offlineMs: ROBOT_OFFLINE_MS,
        });
        sendJson(response, 200, metrics);
        return;
      }

      if (pathname === '/v1/org/slo' && (method === 'GET' || method === 'PUT')) {
        const tenant = requireTenant(context);
        if (method === 'PUT') requirePermission(context, 'slo:manage');
        else requirePermission(context, 'metrics:read');
        requireFeature(context, 'slo');
        let config =
          store.sloConfigs.find((item) => item.tenantId === tenant.id) ??
          defaultSloConfig(tenant.id);
        if (method === 'PUT') {
          const body = await readBody(request);
          const successRateTarget = Number(body.successRateTarget);
          const p95DurationMs = Number(body.p95DurationMs);
          const maxQueueWaitMs = Number(body.maxQueueWaitMs);
          const webhookUrl = typeof body.webhookUrl === 'string' ? body.webhookUrl.trim() : '';
          if (
            !Number.isFinite(successRateTarget) ||
            successRateTarget <= 0 ||
            successRateTarget > 1
          ) {
            throw new CloudError(
              CLOUD_ERRORS.VALIDATION_ERROR,
              'successRateTarget must be between 0 and 1',
              400,
            );
          }
          if (
            !Number.isFinite(p95DurationMs) ||
            p95DurationMs < 1000 ||
            p95DurationMs > 3_600_000
          ) {
            throw new CloudError(CLOUD_ERRORS.VALIDATION_ERROR, 'invalid p95DurationMs', 400);
          }
          if (
            !Number.isFinite(maxQueueWaitMs) ||
            maxQueueWaitMs < 0 ||
            maxQueueWaitMs > 3_600_000
          ) {
            throw new CloudError(CLOUD_ERRORS.VALIDATION_ERROR, 'invalid maxQueueWaitMs', 400);
          }
          if (webhookUrl) {
            let parsed: URL;
            try {
              parsed = new URL(webhookUrl);
            } catch {
              throw new CloudError(CLOUD_ERRORS.VALIDATION_ERROR, 'invalid webhook URL', 400);
            }
            if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
              throw new CloudError(CLOUD_ERRORS.VALIDATION_ERROR, 'invalid webhook URL', 400);
            }
          }
          const alertCooldownMs = clampNumber(
            body.alertCooldownMs,
            60_000,
            86_400_000,
            config.alertCooldownMs,
          );
          let webhookSecretCiphertext = config.webhookSecretCiphertext;
          if (typeof body.webhookSecret === 'string') {
            const secret = body.webhookSecret.trim();
            if (secret.length > 500) {
              throw new CloudError(
                CLOUD_ERRORS.VALIDATION_ERROR,
                'webhook secret is too long',
                400,
              );
            }
            webhookSecretCiphertext = secret ? sealWebhookSecret(secret, authSecret) : null;
          }
          config = {
            tenantId: tenant.id,
            successRateTarget,
            p95DurationMs: Math.round(p95DurationMs),
            maxQueueWaitMs: Math.round(maxQueueWaitMs),
            webhookUrl,
            webhookSecretCiphertext,
            enabled: body.enabled !== false,
            alertCooldownMs,
            lastAlertAt: config.lastAlertAt,
            lastAlertFingerprint: config.lastAlertFingerprint,
            lastAlertStatus: config.lastAlertStatus,
            lastAlertError: config.lastAlertError,
            updatedAt: store.now(),
            updatedBy: context.user.email,
          };
          store.sloConfigs = store.sloConfigs.filter((item) => item.tenantId !== tenant.id);
          store.sloConfigs.push(config);
          store.auditEvent(tenant.id, context.user.email, 'slo.updated', tenant.id, {
            successRateTarget,
            p95DurationMs,
            maxQueueWaitMs,
            webhookConfigured: Boolean(webhookUrl),
            enabled: config.enabled,
            alertCooldownMs,
          });
        }
        sendJson(response, 200, publicSloConfig(config));
        return;
      }

      if (pathname === '/v1/org/slo/evaluate' && method === 'POST') {
        const tenant = requireTenant(context);
        requirePermission(context, 'slo:manage');
        requireFeature(context, 'slo');
        const currentConfig =
          store.sloConfigs.find((item) => item.tenantId === tenant.id) ??
          defaultSloConfig(tenant.id);
        const evaluation = await evaluateTenantSlo(store, tenant.id, {
          manual: true,
          offlineMs: ROBOT_OFFLINE_MS,
          webhookSecret: openWebhookSecret(currentConfig.webhookSecretCiphertext, authSecret),
        });
        const metrics = evaluation.metrics;
        const alertDelivery = evaluation.delivery ?? { sent: false, attempts: 0 };
        if (alertDelivery.attempts > 0) {
          store.auditEvent(
            tenant.id,
            context.user.email,
            alertDelivery.sent ? 'slo.alert_sent' : 'slo.alert_failed',
            tenant.id,
            {
              status: alertDelivery.status,
              attempts: alertDelivery.attempts,
              alerts: metrics.alerts.length,
              error: alertDelivery.error,
            },
          );
        }
        store.auditEvent(tenant.id, context.user.email, 'slo.evaluated', tenant.id, {
          alerts: metrics.alerts.length,
        });
        sendJson(response, 200, {
          metrics,
          alertDelivery,
          config: publicSloConfig(evaluation.config),
        });
        return;
      }

      if (pathname === '/v1/org/releases' && method === 'GET') {
        const tenant = requireTenant(context);
        requirePermission(context, 'release:read');
        const workflowId = url.searchParams.get('workflowId')?.trim();
        const environment = url.searchParams.get('environment')?.trim();
        const status = url.searchParams.get('status')?.trim();
        const releases = store.workflowReleases
          .filter((release) => release.tenantId === tenant.id)
          .filter((release) => !workflowId || release.workflowId === workflowId)
          .filter((release) => !environment || release.environment === environment)
          .filter((release) => !status || release.status === status)
          .sort((left, right) => right.requestedAt.localeCompare(left.requestedAt))
          .slice(0, 200);
        sendJson(response, 200, releases);
        return;
      }

      if (pathname === '/v1/org/releases' && method === 'POST') {
        const tenant = requireTenant(context);
        requirePermission(context, 'release:submit');
        const body = await readBody(request);
        const workflowId = requiredString(body, 'workflowId', 100);
        const environment = parseReleaseEnvironment(body.environment);
        const payload =
          body.payload && typeof body.payload === 'object' && !Array.isArray(body.payload)
            ? (body.payload as Record<string, unknown>)
            : undefined;
        if (!payload) {
          throw new CloudError(CLOUD_ERRORS.VALIDATION_ERROR, 'payload must be an object', 400);
        }
        if (JSON.stringify(payload).length > 5_000_000) {
          throw new CloudError(CLOUD_ERRORS.VALIDATION_ERROR, 'release payload is too large', 400);
        }
        const version =
          store.workflowReleases
            .filter(
              (release) =>
                release.tenantId === tenant.id &&
                release.workflowId === workflowId &&
                release.environment === environment,
            )
            .reduce((max, release) => Math.max(max, release.version), 0) + 1;
        const now = store.now();
        const release: WorkflowRelease = {
          id: store.id('release'),
          tenantId: tenant.id,
          workflowId,
          workflowName:
            typeof body.workflowName === 'string' && body.workflowName.trim()
              ? body.workflowName.trim().slice(0, 200)
              : workflowId,
          environment,
          version,
          status: 'pending',
          rolloutPercent: 0,
          payload,
          checksum: sha256Hex(payload),
          notes: typeof body.notes === 'string' ? body.notes.slice(0, 1000) : '',
          requestedBy: context.user.email,
          requestedAt: now,
          approvedBy: null,
          approvedAt: null,
          rejectedBy: null,
          rejectedAt: null,
          deployedBy: null,
          deployedAt: null,
          rollbackOf: null,
          createdAt: now,
          updatedAt: now,
        };
        store.workflowReleases.push(release);
        store.auditEvent(tenant.id, context.user.email, 'release.submitted', release.id, {
          workflowId,
          environment,
          version,
        });
        sendJson(response, 201, release);
        return;
      }

      if (
        segments[1] === 'org' &&
        segments[2] === 'releases' &&
        segments[4] === 'approve' &&
        method === 'POST'
      ) {
        const tenant = requireTenant(context);
        requirePermission(context, 'release:approve');
        const release = store.workflowReleases.find((item) => item.id === routeId(segments, 3));
        assertTenant(tenant.id, release?.tenantId ?? null);
        if (!release) {
          throw new CloudError(CLOUD_ERRORS.NOT_FOUND, 'release not found', 404);
        }
        if (release.status !== 'pending') {
          throw new CloudError(CLOUD_ERRORS.VALIDATION_ERROR, 'release is not pending', 409);
        }
        if (release.requestedBy === context.user.email && context.user.role !== 'owner') {
          throw new CloudError(
            CLOUD_ERRORS.VALIDATION_ERROR,
            'requester cannot approve their own release',
            409,
          );
        }
        const body = await readBody(request);
        const now = store.now();
        release.status = 'approved';
        release.approvedBy = context.user.email;
        release.approvedAt = now;
        release.updatedAt = now;
        if (typeof body.notes === 'string') release.notes = body.notes.slice(0, 1000);
        store.auditEvent(tenant.id, context.user.email, 'release.approved', release.id, {
          workflowId: release.workflowId,
          environment: release.environment,
          version: release.version,
        });
        sendJson(response, 200, release);
        return;
      }

      if (
        segments[1] === 'org' &&
        segments[2] === 'releases' &&
        segments[4] === 'reject' &&
        method === 'POST'
      ) {
        const tenant = requireTenant(context);
        requirePermission(context, 'release:approve');
        const release = store.workflowReleases.find((item) => item.id === routeId(segments, 3));
        assertTenant(tenant.id, release?.tenantId ?? null);
        if (!release) {
          throw new CloudError(CLOUD_ERRORS.NOT_FOUND, 'release not found', 404);
        }
        if (release.status !== 'pending' && release.status !== 'approved') {
          throw new CloudError(CLOUD_ERRORS.VALIDATION_ERROR, 'release cannot be rejected', 409);
        }
        const body = await readBody(request);
        const now = store.now();
        release.status = 'rejected';
        release.rejectedBy = context.user.email;
        release.rejectedAt = now;
        release.updatedAt = now;
        if (typeof body.notes === 'string') release.notes = body.notes.slice(0, 1000);
        store.auditEvent(tenant.id, context.user.email, 'release.rejected', release.id, {
          workflowId: release.workflowId,
          environment: release.environment,
          version: release.version,
        });
        sendJson(response, 200, release);
        return;
      }

      if (
        segments[1] === 'org' &&
        segments[2] === 'releases' &&
        segments[4] === 'deploy' &&
        method === 'POST'
      ) {
        const tenant = requireTenant(context);
        requirePermission(context, 'release:deploy');
        const release = store.workflowReleases.find((item) => item.id === routeId(segments, 3));
        assertTenant(tenant.id, release?.tenantId ?? null);
        if (!release) {
          throw new CloudError(CLOUD_ERRORS.NOT_FOUND, 'release not found', 404);
        }
        if (release.status !== 'approved' && release.status !== 'canary') {
          throw new CloudError(
            CLOUD_ERRORS.VALIDATION_ERROR,
            'release is not approved or canary',
            409,
          );
        }
        const body = await readBody(request);
        const requestedPercent = clampNumber(body.canaryPercent, 0, 100, 100);
        const canaryPercent =
          requestedPercent >= 1 && requestedPercent <= 99 ? requestedPercent : 100;
        const isCanary = canaryPercent < 100;
        const now = store.now();
        for (const other of store.workflowReleases) {
          if (
            other.id !== release.id &&
            other.tenantId === tenant.id &&
            other.workflowId === release.workflowId &&
            other.environment === release.environment &&
            (isCanary
              ? other.status === 'canary'
              : other.status === 'deployed' || other.status === 'canary')
          ) {
            other.status = 'superseded';
            other.updatedAt = now;
          }
        }
        release.status = isCanary ? 'canary' : 'deployed';
        release.rolloutPercent = canaryPercent;
        release.deployedBy = context.user.email;
        release.deployedAt = now;
        release.rollbackOf = null;
        release.updatedAt = now;
        store.auditEvent(
          tenant.id,
          context.user.email,
          isCanary ? 'release.canary_started' : 'release.deployed',
          release.id,
          {
            workflowId: release.workflowId,
            environment: release.environment,
            version: release.version,
            rolloutPercent: canaryPercent,
          },
        );
        sendJson(response, 200, release);
        return;
      }

      if (
        segments[1] === 'org' &&
        segments[2] === 'releases' &&
        segments[4] === 'rollback' &&
        method === 'POST'
      ) {
        const tenant = requireTenant(context);
        requirePermission(context, 'release:deploy');
        const release = store.workflowReleases.find((item) => item.id === routeId(segments, 3));
        assertTenant(tenant.id, release?.tenantId ?? null);
        if (!release) {
          throw new CloudError(CLOUD_ERRORS.NOT_FOUND, 'release not found', 404);
        }
        if (release.status === 'deployed') {
          sendJson(response, 200, release);
          return;
        }
        if (release.status !== 'approved' && release.status !== 'superseded') {
          throw new CloudError(
            CLOUD_ERRORS.VALIDATION_ERROR,
            'only approved or superseded releases can be rolled back to',
            409,
          );
        }
        const current = store.workflowReleases.find(
          (item) =>
            item.id !== release.id &&
            item.tenantId === tenant.id &&
            item.workflowId === release.workflowId &&
            item.environment === release.environment &&
            item.status === 'deployed',
        );
        const now = store.now();
        if (current) {
          current.status = 'superseded';
          current.updatedAt = now;
        }
        release.status = 'deployed';
        release.deployedBy = context.user.email;
        release.deployedAt = now;
        release.rollbackOf = current?.id ?? null;
        release.updatedAt = now;
        store.auditEvent(tenant.id, context.user.email, 'release.rolled_back', release.id, {
          workflowId: release.workflowId,
          environment: release.environment,
          version: release.version,
          rollbackOf: release.rollbackOf,
        });
        sendJson(response, 200, release);
        return;
      }

      if (pathname === '/v1/org/queues' && method === 'GET') {
        const tenant = requireTenant(context);
        requirePermission(context, 'queue:read');
        sendJson(
          response,
          200,
          store.workQueues
            .filter((queue) => queue.tenantId === tenant.id)
            .map((queue) => {
              const items = store.queueItems.filter((item) => item.queueId === queue.id);
              return {
                ...queue,
                stats: {
                  total: items.length,
                  pending: items.filter((item) => item.status === 'pending').length,
                  processing: items.filter((item) => item.status === 'processing').length,
                  success: items.filter((item) => item.status === 'success').length,
                  failed: items.filter((item) => item.status === 'failed').length,
                  deadLetter: items.filter((item) => item.status === 'dead_letter').length,
                },
              };
            }),
        );
        return;
      }

      if (pathname === '/v1/org/queues' && method === 'POST') {
        const tenant = requireTenant(context);
        requirePermission(context, 'queue:write');
        const body = await readBody(request);
        const robotGroupId =
          typeof body.robotGroupId === 'string' &&
          store.robotGroups.some(
            (group) => group.id === body.robotGroupId && group.tenantId === tenant.id,
          )
            ? body.robotGroupId
            : null;
        const requiredCapabilities = Array.isArray(body.requiredCapabilities)
          ? Array.from(
              new Set(
                body.requiredCapabilities.filter(
                  (item): item is string => typeof item === 'string' && item.trim().length > 0,
                ),
              ),
            )
              .map((item) => item.trim().slice(0, 50))
              .slice(0, 20)
          : [];
        const queue = {
          id: store.id('queue'),
          tenantId: tenant.id,
          name: requiredString(body, 'name', 100),
          description: typeof body.description === 'string' ? body.description.slice(0, 500) : '',
          robotGroupId,
          requiredCapabilities,
          requiredMinVersion:
            typeof body.requiredMinVersion === 'string'
              ? body.requiredMinVersion.trim().slice(0, 50)
              : '',
          status: 'active' as const,
          createdBy: context.user.email,
          createdAt: store.now(),
        };
        store.workQueues.push(queue);
        store.auditEvent(tenant.id, context.user.email, 'queue.created', queue.id, {
          name: queue.name,
        });
        sendJson(response, 201, queue);
        return;
      }

      if (
        segments[1] === 'org' &&
        segments[2] === 'queues' &&
        segments[4] === 'items' &&
        method === 'GET'
      ) {
        const tenant = requireTenant(context);
        requirePermission(context, 'queue:read');
        const queue = store.workQueues.find((item) => item.id === routeId(segments, 3));
        assertTenant(tenant.id, queue?.tenantId ?? null);
        if (!queue) {
          throw new CloudError(CLOUD_ERRORS.NOT_FOUND, 'queue not found', 404);
        }
        const status = url.searchParams.get('status');
        sendJson(
          response,
          200,
          store.queueItems
            .filter((item) => item.queueId === queue.id)
            .filter((item) => !status || item.status === status)
            .sort(
              (left, right) =>
                right.priority - left.priority || left.createdAt.localeCompare(right.createdAt),
            )
            .slice(0, 200),
        );
        return;
      }

      if (
        segments[1] === 'org' &&
        segments[2] === 'queues' &&
        segments[4] === 'items' &&
        method === 'POST'
      ) {
        const tenant = requireTenant(context);
        requirePermission(context, 'queue:write');
        const queue = store.workQueues.find((item) => item.id === routeId(segments, 3));
        assertTenant(tenant.id, queue?.tenantId ?? null);
        if (!queue) {
          throw new CloudError(CLOUD_ERRORS.NOT_FOUND, 'queue not found', 404);
        }
        const body = await readBody(request);
        const idempotencyKey =
          typeof body.idempotencyKey === 'string' && body.idempotencyKey.trim()
            ? body.idempotencyKey.trim().slice(0, 100)
            : null;
        if (idempotencyKey) {
          const existing = store.queueItems.find(
            (item) =>
              item.tenantId === tenant.id &&
              item.queueId === queue.id &&
              item.idempotencyKey === idempotencyKey,
          );
          if (existing) {
            sendJson(response, 200, existing);
            return;
          }
        }
        const item: WorkQueueItem = {
          id: store.id('queue-item'),
          tenantId: tenant.id,
          queueId: queue.id,
          status: 'pending',
          priority: clampNumber(body.priority, 0, 100, 0),
          payload:
            body.payload && typeof body.payload === 'object' && !Array.isArray(body.payload)
              ? (body.payload as Record<string, unknown>)
              : {},
          reference: typeof body.reference === 'string' ? body.reference.slice(0, 200) : null,
          attempts: 0,
          maxAttempts: clampNumber(body.maxAttempts, 1, 10, 3),
          idempotencyKey,
          robotId: null,
          leaseExpiresAt: null,
          lastError: null,
          result: null,
          compensation:
            body.compensation &&
            typeof body.compensation === 'object' &&
            !Array.isArray(body.compensation)
              ? (body.compensation as Record<string, unknown>)
              : null,
          compensationItemId: null,
          compensatedAt: null,
          createdBy: context.user.email,
          createdAt: store.now(),
          traceId:
            typeof body.traceId === 'string' && body.traceId.trim()
              ? body.traceId.trim().slice(0, 100)
              : traceId,
          startedAt: null,
          finishedAt: null,
          updatedAt: store.now(),
        };
        store.queueItems.push(item);
        store.auditEvent(tenant.id, context.user.email, 'queue.item_created', item.id, {
          queueId: queue.id,
          reference: item.reference,
          traceId: item.traceId,
        });
        sendJson(response, 201, item);
        return;
      }

      if (
        segments[1] === 'org' &&
        segments[2] === 'queues' &&
        segments[4] === 'claim' &&
        method === 'POST'
      ) {
        const tenant = requireTenant(context);
        requirePermission(context, 'queue:consume');
        const queue = store.workQueues.find((item) => item.id === routeId(segments, 3));
        assertTenant(tenant.id, queue?.tenantId ?? null);
        if (!queue) {
          throw new CloudError(CLOUD_ERRORS.NOT_FOUND, 'queue not found', 404);
        }
        if (queue.status !== 'active') {
          throw new CloudError(CLOUD_ERRORS.VALIDATION_ERROR, 'queue is paused', 409);
        }
        const body = await readBody(request);
        const robotId =
          typeof body.robotId === 'string' && body.robotId
            ? body.robotId
            : (context.claims.deviceId ?? null);
        const robot = robotId
          ? store.robots.find((item) => item.id === robotId && item.tenantId === tenant.id)
          : undefined;
        if (!robot) {
          throw new CloudError(CLOUD_ERRORS.FORBIDDEN, 'robot is not registered', 403);
        }
        if (robot.draining) {
          // Draining robots finish their current lease but take no new work.
          sendJson(response, 204, {});
          return;
        }
        if (robot.status === 'disabled') {
          throw new CloudError(CLOUD_ERRORS.FORBIDDEN, 'robot is disabled', 403);
        }
        if (robot.status === 'offline' || robotHeartbeatIsStale(robot)) {
          throw new CloudError(CLOUD_ERRORS.FORBIDDEN, 'robot heartbeat is stale', 403);
        }
        if (queue.robotGroupId && robot.groupId !== queue.robotGroupId) {
          throw new CloudError(
            CLOUD_ERRORS.FORBIDDEN,
            'robot is not assigned to the queue group',
            403,
          );
        }
        if (queue.requiredCapabilities.length > 0) {
          const capabilities = new Set(robot.capabilities);
          const missing = queue.requiredCapabilities.filter(
            (capability) => !capabilities.has(capability),
          );
          if (missing.length > 0) {
            throw new CloudError(
              CLOUD_ERRORS.FORBIDDEN,
              `robot is missing required capabilities: ${missing.join(', ')}`,
              403,
            );
          }
        }
        if (!robotVersionMeets(robot.version, queue.requiredMinVersion)) {
          throw new CloudError(
            CLOUD_ERRORS.FORBIDDEN,
            `robot version ${robot.version || 'unknown'} is below required ${queue.requiredMinVersion}`,
            403,
          );
        }
        const now = Date.now();
        const nowIso = store.now();
        const activeCount = store.queueItems.filter(
          (item) =>
            item.robotId === robot.id &&
            item.status === 'processing' &&
            (!item.leaseExpiresAt || new Date(item.leaseExpiresAt).getTime() > now),
        ).length;
        if (activeCount >= (robot.maxConcurrency ?? 1)) {
          sendJson(response, 204, {});
          return;
        }
        const leaseMs = clampNumber(body.leaseSeconds, 30, 3600, 300) * 1000;
        for (const item of store.queueItems) {
          if (
            item.queueId === queue.id &&
            item.status === 'processing' &&
            item.leaseExpiresAt &&
            new Date(item.leaseExpiresAt).getTime() < now
          ) {
            item.status = 'pending';
            item.robotId = null;
            item.leaseExpiresAt = null;
            item.updatedAt = nowIso;
          }
        }
        const candidate = store.queueItems
          .filter((item) => item.queueId === queue.id && item.status === 'pending')
          .sort(
            (left, right) =>
              right.priority - left.priority || left.createdAt.localeCompare(right.createdAt),
          )[0];
        if (!candidate) {
          sendJson(response, 204, {});
          return;
        }
        candidate.status = 'processing';
        candidate.robotId = robot.id;
        robot.status = 'busy';
        candidate.attempts += 1;
        candidate.startedAt = nowIso;
        candidate.leaseExpiresAt = new Date(now + leaseMs).toISOString();
        candidate.updatedAt = nowIso;
        store.auditEvent(tenant.id, context.user.email, 'queue.item_claimed', candidate.id, {
          queueId: queue.id,
          robotId: robot.id,
        });
        sendJson(response, 200, candidate);
        return;
      }

      if (
        segments[1] === 'org' &&
        segments[2] === 'queues' &&
        segments[4] === 'status' &&
        method === 'POST'
      ) {
        const tenant = requireTenant(context);
        requirePermission(context, 'queue:write');
        const queue = store.workQueues.find((item) => item.id === routeId(segments, 3));
        assertTenant(tenant.id, queue?.tenantId ?? null);
        if (!queue) {
          throw new CloudError(CLOUD_ERRORS.NOT_FOUND, 'queue not found', 404);
        }
        const body = await readBody(request);
        queue.status = body.status === 'paused' ? 'paused' : 'active';
        store.auditEvent(tenant.id, context.user.email, 'queue.status_changed', queue.id, {
          status: queue.status,
        });
        sendJson(response, 200, queue);
        return;
      }

      if (
        segments[1] === 'org' &&
        segments[2] === 'queue-items' &&
        segments[4] === 'complete' &&
        method === 'POST'
      ) {
        const tenant = requireTenant(context);
        requirePermission(context, 'queue:consume');
        const item = store.queueItems.find((entry) => entry.id === routeId(segments, 3));
        assertTenant(tenant.id, item?.tenantId ?? null);
        if (!item) {
          throw new CloudError(CLOUD_ERRORS.NOT_FOUND, 'queue item not found', 404);
        }
        const body = await readBody(request);
        const success = body.status === 'success';
        const cancelled = body.status === 'cancelled';
        const leasedRobotId = item.robotId;
        const nowIso = store.now();
        item.result = body.result ?? null;
        item.lastError =
          typeof body.error === 'string' && body.error ? body.error.slice(0, 1000) : null;
        item.updatedAt = nowIso;
        item.leaseExpiresAt = null;
        if (success) {
          item.status = 'success';
          item.finishedAt = nowIso;
        } else if (cancelled) {
          item.status = 'cancelled';
          item.finishedAt = nowIso;
        } else if (item.attempts < item.maxAttempts) {
          item.status = 'pending';
          item.robotId = null;
        } else {
          item.status = 'dead_letter';
          item.finishedAt = nowIso;
          store.auditEvent(tenant.id, context.user.email, 'queue.item_dead_lettered', item.id, {
            attempts: item.attempts,
            maxAttempts: item.maxAttempts,
            lastError: item.lastError,
          });
          enqueueCompensation(store, item, 'system:compensation');
        }
        markRobotIdle(store, leasedRobotId);
        store.auditEvent(tenant.id, context.user.email, 'queue.item_completed', item.id, {
          status: item.status,
        });
        sendJson(response, 200, item);
        return;
      }

      if (
        segments[1] === 'org' &&
        segments[2] === 'queue-items' &&
        segments[4] === 'compensate' &&
        method === 'POST'
      ) {
        const tenant = requireTenant(context);
        requirePermission(context, 'queue:write');
        const item = store.queueItems.find((entry) => entry.id === routeId(segments, 3));
        assertTenant(tenant.id, item?.tenantId ?? null);
        if (!item) {
          throw new CloudError(CLOUD_ERRORS.NOT_FOUND, 'queue item not found', 404);
        }
        if (!['failed', 'cancelled', 'dead_letter'].includes(item.status)) {
          throw new CloudError(
            CLOUD_ERRORS.VALIDATION_ERROR,
            'compensation requires a failed, cancelled or dead-letter item',
            409,
          );
        }
        const compensation = enqueueCompensation(store, item, context.user.email);
        if (!compensation) {
          throw new CloudError(
            CLOUD_ERRORS.VALIDATION_ERROR,
            'queue item has no compensation payload',
            400,
          );
        }
        sendJson(response, 201, compensation);
        return;
      }

      if (
        segments[1] === 'org' &&
        segments[2] === 'queue-items' &&
        segments[4] === 'release' &&
        method === 'POST'
      ) {
        const tenant = requireTenant(context);
        requirePermission(context, 'queue:consume');
        const item = store.queueItems.find((entry) => entry.id === routeId(segments, 3));
        assertTenant(tenant.id, item?.tenantId ?? null);
        if (!item) {
          throw new CloudError(CLOUD_ERRORS.NOT_FOUND, 'queue item not found', 404);
        }
        const leasedRobotId = item.robotId;
        if (item.status !== 'processing') {
          sendJson(response, 200, item);
          return;
        }
        item.status = 'pending';
        item.robotId = null;
        item.leaseExpiresAt = null;
        item.attempts = Math.max(0, item.attempts - 1);
        item.updatedAt = store.now();
        markRobotIdle(store, leasedRobotId);
        store.auditEvent(tenant.id, context.user.email, 'queue.item_released', item.id, {
          queueId: item.queueId,
        });
        sendJson(response, 200, item);
        return;
      }

      if (
        segments[1] === 'org' &&
        segments[2] === 'queue-items' &&
        segments[4] === 'retry' &&
        method === 'POST'
      ) {
        const tenant = requireTenant(context);
        requirePermission(context, 'queue:write');
        const item = store.queueItems.find((entry) => entry.id === routeId(segments, 3));
        assertTenant(tenant.id, item?.tenantId ?? null);
        if (!item) {
          throw new CloudError(CLOUD_ERRORS.NOT_FOUND, 'queue item not found', 404);
        }
        if (
          item.status !== 'failed' &&
          item.status !== 'cancelled' &&
          item.status !== 'dead_letter'
        ) {
          throw new CloudError(
            CLOUD_ERRORS.VALIDATION_ERROR,
            'only failed or cancelled items can be retried',
            409,
          );
        }
        const leasedRobotId = item.robotId;
        const nowIso = store.now();
        item.status = 'pending';
        item.attempts = 0;
        item.robotId = null;
        item.leaseExpiresAt = null;
        item.lastError = null;
        item.result = null;
        item.startedAt = null;
        item.finishedAt = null;
        item.updatedAt = nowIso;
        markRobotIdle(store, leasedRobotId);
        store.auditEvent(tenant.id, context.user.email, 'queue.item_retried', item.id, {});
        sendJson(response, 200, item);
        return;
      }

      if (
        segments[1] === 'org' &&
        segments[2] === 'queue-items' &&
        segments[4] === 'cancel' &&
        method === 'POST'
      ) {
        const tenant = requireTenant(context);
        requirePermission(context, 'queue:write');
        const item = store.queueItems.find((entry) => entry.id === routeId(segments, 3));
        assertTenant(tenant.id, item?.tenantId ?? null);
        if (!item) {
          throw new CloudError(CLOUD_ERRORS.NOT_FOUND, 'queue item not found', 404);
        }
        if (item.status === 'processing') {
          throw new CloudError(CLOUD_ERRORS.VALIDATION_ERROR, 'item is being processed', 409);
        }
        item.status = 'cancelled';
        item.finishedAt = store.now();
        item.updatedAt = store.now();
        store.auditEvent(tenant.id, context.user.email, 'queue.item_cancelled', item.id, {});
        sendJson(response, 200, item);
        return;
      }

      if (pathname === '/v1/org/scheduler/locks' && method === 'GET') {
        const tenant = requireTenant(context);
        requirePermission(context, 'queue:read');
        const now = Date.now();
        sendJson(
          response,
          200,
          store.schedulerLocks
            .filter(
              (lock) => lock.tenantId === tenant.id && new Date(lock.expiresAt).getTime() > now,
            )
            .sort((left, right) => left.key.localeCompare(right.key)),
        );
        return;
      }

      if (
        segments[1] === 'org' &&
        segments[2] === 'scheduler' &&
        segments[3] === 'locks' &&
        segments[4] &&
        segments[5] &&
        method === 'POST'
      ) {
        const tenant = requireTenant(context);
        requirePermission(context, 'queue:consume');
        const key = decodeURIComponent(segments[4]);
        if (!key || key.length > 200) {
          throw new CloudError(CLOUD_ERRORS.VALIDATION_ERROR, 'lock key is invalid', 400);
        }
        const body = await readBody(request);
        const ownerId = requiredString(body, 'ownerId', 200);
        const ttlMs = clampNumber(body.ttlMs, 10_000, 3_600_000, 60_000);
        const now = Date.now();
        const nowIso = store.now();
        const existing = store.schedulerLocks.find(
          (lock) => lock.tenantId === tenant.id && lock.key === key,
        );
        const action = segments[5];
        if (action === 'acquire') {
          if (existing && new Date(existing.expiresAt).getTime() > now) {
            if (existing.ownerId !== ownerId) {
              throw new CloudError(
                CLOUD_ERRORS.VALIDATION_ERROR,
                `scheduler lock is held by ${existing.ownerId}`,
                409,
              );
            }
            existing.expiresAt = new Date(now + ttlMs).toISOString();
            existing.updatedAt = nowIso;
            sendJson(response, 200, existing);
            return;
          }
          const lock = {
            id: existing?.id ?? store.id('scheduler-lock'),
            tenantId: tenant.id,
            key,
            ownerId,
            acquiredAt: nowIso,
            expiresAt: new Date(now + ttlMs).toISOString(),
            updatedAt: nowIso,
          };
          store.schedulerLocks = store.schedulerLocks.filter(
            (item) => !(item.tenantId === tenant.id && item.key === key),
          );
          store.schedulerLocks.push(lock);
          store.auditEvent(tenant.id, context.user.email, 'scheduler.lock_acquired', key, {
            ownerId,
            ttlMs,
          });
          sendJson(response, 201, lock);
          return;
        }
        if (!existing || new Date(existing.expiresAt).getTime() <= now) {
          throw new CloudError(CLOUD_ERRORS.VALIDATION_ERROR, 'scheduler lock is not held', 409);
        }
        if (existing.ownerId !== ownerId) {
          throw new CloudError(CLOUD_ERRORS.VALIDATION_ERROR, 'scheduler lock owner mismatch', 409);
        }
        if (action === 'renew') {
          existing.expiresAt = new Date(now + ttlMs).toISOString();
          existing.updatedAt = nowIso;
          store.auditEvent(tenant.id, context.user.email, 'scheduler.lock_renewed', key, {
            ownerId,
          });
          sendJson(response, 200, existing);
          return;
        }
        if (action === 'release') {
          store.schedulerLocks = store.schedulerLocks.filter((lock) => lock.id !== existing.id);
          store.auditEvent(tenant.id, context.user.email, 'scheduler.lock_released', key, {
            ownerId,
          });
          sendJson(response, 200, { ok: true });
          return;
        }
        throw new CloudError(CLOUD_ERRORS.NOT_FOUND, 'scheduler lock action not found', 404);
      }

      if (pathname === '/v1/org/robot-groups' && method === 'GET') {
        const tenant = requireTenant(context);
        requirePermission(context, 'robot:read');
        sendJson(
          response,
          200,
          store.robotGroups.filter((group) => group.tenantId === tenant.id),
        );
        return;
      }

      if (pathname === '/v1/org/robot-groups' && method === 'POST') {
        const tenant = requireTenant(context);
        requirePermission(context, 'robot:manage');
        const body = await readBody(request);
        const group = {
          id: store.id('robot-group'),
          tenantId: tenant.id,
          name: requiredString(body, 'name', 100),
          description: typeof body.description === 'string' ? body.description.slice(0, 500) : '',
          createdAt: store.now(),
        };
        store.robotGroups.push(group);
        store.auditEvent(tenant.id, context.user.email, 'robot.group_created', group.id, {
          name: group.name,
        });
        sendJson(response, 201, group);
        return;
      }

      if (pathname === '/v1/org/robots' && method === 'GET') {
        const tenant = requireTenant(context);
        requirePermission(context, 'robot:read');
        const now = Date.now();
        sendJson(
          response,
          200,
          store.robots
            .filter((robot) => robot.tenantId === tenant.id)
            .map((robot) => ({ ...robot, status: effectiveRobotStatus(robot, now) })),
        );
        return;
      }

      if (pathname === '/v1/org/robots/self' && method === 'GET') {
        const tenant = requireTenant(context);
        requirePermission(context, 'robot:read');
        const deviceId = context.claims.deviceId;
        if (!deviceId) {
          throw new CloudError(
            CLOUD_ERRORS.VALIDATION_ERROR,
            'robot identity requires an activated device',
            400,
          );
        }
        const robot = store.robots.find(
          (item) => item.tenantId === tenant.id && item.deviceId === deviceId,
        );
        if (!robot) {
          throw new CloudError(CLOUD_ERRORS.NOT_FOUND, 'robot is not registered', 404);
        }
        sendJson(response, 200, {
          ...robot,
          status: effectiveRobotStatus(robot),
          updateRequired: Boolean(robot.targetVersion && robot.targetVersion !== robot.version),
        });
        return;
      }

      if (pathname === '/v1/org/robots/register-self' && method === 'POST') {
        const tenant = requireTenant(context);
        requirePermission(context, 'robot:heartbeat');
        const deviceId = context.claims.deviceId;
        if (!deviceId) {
          throw new CloudError(
            CLOUD_ERRORS.VALIDATION_ERROR,
            'robot identity requires an activated device',
            400,
          );
        }
        const device = store.devices.find((item) => item.id === deviceId);
        if (!device || device.tenantId !== tenant.id || device.status !== 'approved') {
          throw new CloudError(CLOUD_ERRORS.FORBIDDEN, 'device is not approved', 403);
        }
        const body = await readBody(request);
        let robot = store.robots.find(
          (item) => item.tenantId === tenant.id && item.deviceId === deviceId,
        );
        if (!robot) {
          robot = {
            id: store.id('robot'),
            tenantId: tenant.id,
            name:
              typeof body.name === 'string' && body.name.trim()
                ? body.name.trim().slice(0, 100)
                : device.name,
            deviceId,
            groupId:
              typeof body.groupId === 'string' &&
              store.robotGroups.some(
                (group) => group.id === body.groupId && group.tenantId === tenant.id,
              )
                ? body.groupId
                : null,
            status: 'online',
            version: typeof body.version === 'string' ? body.version.slice(0, 50) : device.version,
            capabilities: Array.isArray(body.capabilities)
              ? body.capabilities
                  .filter((item): item is string => typeof item === 'string')
                  .slice(0, 50)
              : [],
            lastHeartbeatAt: store.now(),
            draining: false,
            targetVersion: '',
            maxConcurrency: 1,
            createdAt: store.now(),
          };
          store.robots.push(robot);
          store.auditEvent(tenant.id, context.user.email, 'robot.created', robot.id, {
            name: robot.name,
            selfRegistered: true,
          });
        } else {
          if (robot.status !== 'disabled') robot.status = 'online';
          robot.lastHeartbeatAt = store.now();
          if (typeof body.version === 'string') {
            robot.version = body.version.slice(0, 50);
          }
          if (Array.isArray(body.capabilities)) {
            robot.capabilities = body.capabilities
              .filter((item): item is string => typeof item === 'string')
              .slice(0, 50);
          }
          if (body.groupId === null || body.groupId === '') {
            robot.groupId = null;
          } else if (
            typeof body.groupId === 'string' &&
            store.robotGroups.some(
              (group) => group.id === body.groupId && group.tenantId === tenant.id,
            )
          ) {
            robot.groupId = body.groupId;
          }
        }
        sendJson(response, 200, {
          ...robot,
          updateRequired: Boolean(robot.targetVersion && robot.targetVersion !== robot.version),
        });
        return;
      }

      if (pathname === '/v1/org/robots' && method === 'POST') {
        const tenant = requireTenant(context);
        requirePermission(context, 'robot:manage');
        const body = await readBody(request);
        const robot = {
          id: store.id('robot'),
          tenantId: tenant.id,
          name: requiredString(body, 'name', 100),
          deviceId: typeof body.deviceId === 'string' ? body.deviceId : null,
          groupId:
            typeof body.groupId === 'string' &&
            store.robotGroups.some(
              (group) => group.id === body.groupId && group.tenantId === tenant.id,
            )
              ? body.groupId
              : null,
          status: 'offline' as const,
          version: typeof body.version === 'string' ? body.version.slice(0, 50) : '',
          capabilities: Array.isArray(body.capabilities)
            ? body.capabilities
                .filter((item): item is string => typeof item === 'string')
                .slice(0, 50)
            : [],
          lastHeartbeatAt: null,
          draining: false,
          targetVersion:
            typeof body.targetVersion === 'string' ? body.targetVersion.slice(0, 50) : '',
          maxConcurrency: Math.floor(clampNumber(body.maxConcurrency, 1, 16, 1)),
          createdAt: store.now(),
        };
        store.robots.push(robot);
        store.auditEvent(tenant.id, context.user.email, 'robot.created', robot.id, {
          name: robot.name,
        });
        sendJson(response, 201, robot);
        return;
      }

      if (
        segments[1] === 'org' &&
        segments[2] === 'robots' &&
        segments[4] === 'heartbeat' &&
        method === 'POST'
      ) {
        const tenant = requireTenant(context);
        requirePermission(context, 'robot:heartbeat');
        const robot = store.robots.find((entry) => entry.id === routeId(segments, 3));
        assertTenant(tenant.id, robot?.tenantId ?? null);
        if (!robot) {
          throw new CloudError(CLOUD_ERRORS.NOT_FOUND, 'robot not found', 404);
        }
        const body = await readBody(request);
        if (robot.status !== 'disabled') {
          robot.status =
            body.status === 'busy' ? 'busy' : body.status === 'offline' ? 'offline' : 'online';
        }
        robot.lastHeartbeatAt = store.now();
        if (typeof body.version === 'string') {
          robot.version = body.version.slice(0, 50);
        }
        if (Array.isArray(body.capabilities)) {
          robot.capabilities = body.capabilities
            .filter((item): item is string => typeof item === 'string')
            .slice(0, 50);
        }
        sendJson(response, 200, robot);
        return;
      }

      if (pathname === '/v1/org/remote-sessions' && method === 'GET') {
        const tenant = requireTenant(context);
        requirePermission(context, 'robot:read');
        requireFeature(context, 'remoteOps');
        const now = Date.now();
        for (const session of store.remoteSessions) {
          if (
            session.status === 'approved' &&
            session.expiresAt &&
            new Date(session.expiresAt).getTime() <= now
          ) {
            session.status = 'expired';
          }
        }
        sendJson(
          response,
          200,
          store.remoteSessions
            .filter((session) => session.tenantId === tenant.id)
            .sort((left, right) => right.createdAt.localeCompare(left.createdAt)),
        );
        return;
      }

      if (
        segments[1] === 'org' &&
        segments[2] === 'robots' &&
        segments[4] === 'remote-sessions' &&
        method === 'POST'
      ) {
        const tenant = requireTenant(context);
        requirePermission(context, 'robot:manage');
        requireFeature(context, 'remoteOps');
        const robot = store.robots.find((entry) => entry.id === routeId(segments, 3));
        assertTenant(tenant.id, robot?.tenantId ?? null);
        if (!robot) {
          throw new CloudError(CLOUD_ERRORS.NOT_FOUND, 'robot not found', 404);
        }
        const body = await readBody(request);
        const reason = requiredString(body, 'reason', 500);
        const ttlMinutes = Math.floor(clampNumber(body.ttlMinutes, 5, 120, 30));
        const now = Date.now();
        const requiresApproval = tenant.remoteOpsRequireApproval !== false;
        const session = {
          id: store.id('remote-session'),
          tenantId: tenant.id,
          robotId: robot.id,
          requestedBy: context.user.email,
          approvedBy: requiresApproval ? null : context.user.email,
          status: requiresApproval ? ('pending' as const) : ('approved' as const),
          reason,
          ttlMinutes,
          createdAt: store.now(),
          approvedAt: requiresApproval ? null : store.now(),
          expiresAt: requiresApproval ? null : new Date(now + ttlMinutes * 60_000).toISOString(),
          endedAt: null,
        };
        store.remoteSessions.unshift(session);
        store.auditEvent(tenant.id, context.user.email, 'remote.session_requested', session.id, {
          robotId: robot.id,
          reason,
          ttlMinutes,
          requiresApproval,
        });
        sendJson(response, 201, session);
        return;
      }

      if (
        segments[1] === 'org' &&
        segments[2] === 'remote-sessions' &&
        segments[4] === 'approve' &&
        method === 'POST'
      ) {
        const tenant = requireTenant(context);
        requirePermission(context, 'robot:manage');
        requireFeature(context, 'remoteOps');
        const session = store.remoteSessions.find((entry) => entry.id === routeId(segments, 3));
        assertTenant(tenant.id, session?.tenantId ?? null);
        if (!session) {
          throw new CloudError(CLOUD_ERRORS.NOT_FOUND, 'remote session not found', 404);
        }
        if (session.status !== 'pending') {
          throw new CloudError(
            CLOUD_ERRORS.VALIDATION_ERROR,
            `remote session is ${session.status}`,
            409,
          );
        }
        const nowIso = store.now();
        session.status = 'approved';
        session.approvedBy = context.user.email;
        session.approvedAt = nowIso;
        session.expiresAt = new Date(Date.now() + session.ttlMinutes * 60_000).toISOString();
        store.auditEvent(tenant.id, context.user.email, 'remote.session_approved', session.id, {
          robotId: session.robotId,
          requestedBy: session.requestedBy,
        });
        sendJson(response, 200, session);
        return;
      }

      if (
        segments[1] === 'org' &&
        segments[2] === 'remote-sessions' &&
        segments[4] === 'end' &&
        method === 'POST'
      ) {
        const tenant = requireTenant(context);
        requirePermission(context, 'robot:manage');
        requireFeature(context, 'remoteOps');
        const session = store.remoteSessions.find((entry) => entry.id === routeId(segments, 3));
        assertTenant(tenant.id, session?.tenantId ?? null);
        if (!session) {
          throw new CloudError(CLOUD_ERRORS.NOT_FOUND, 'remote session not found', 404);
        }
        if (session.status === 'ended' || session.status === 'expired') {
          sendJson(response, 200, session);
          return;
        }
        session.status = 'ended';
        session.endedAt = store.now();
        store.auditEvent(tenant.id, context.user.email, 'remote.session_ended', session.id, {
          robotId: session.robotId,
        });
        sendJson(response, 200, session);
        return;
      }

      if (
        segments[1] === 'org' &&
        segments[2] === 'robots' &&
        segments[4] === 'policy' &&
        method === 'POST'
      ) {
        const tenant = requireTenant(context);
        requirePermission(context, 'robot:manage');
        const robot = store.robots.find((entry) => entry.id === routeId(segments, 3));
        assertTenant(tenant.id, robot?.tenantId ?? null);
        if (!robot) {
          throw new CloudError(CLOUD_ERRORS.NOT_FOUND, 'robot not found', 404);
        }
        const body = await readBody(request);
        if (body.targetVersion !== undefined) {
          if (typeof body.targetVersion !== 'string' || body.targetVersion.length > 50) {
            throw new CloudError(CLOUD_ERRORS.VALIDATION_ERROR, 'targetVersion is invalid', 400);
          }
          robot.targetVersion = body.targetVersion.trim();
        }
        if (body.maxConcurrency !== undefined) {
          robot.maxConcurrency = Math.floor(clampNumber(body.maxConcurrency, 1, 16, 1));
        }
        store.auditEvent(tenant.id, context.user.email, 'robot.policy_updated', robot.id, {
          targetVersion: robot.targetVersion,
          maxConcurrency: robot.maxConcurrency,
        });
        sendJson(response, 200, {
          ...robot,
          status: effectiveRobotStatus(robot),
          updateRequired: Boolean(robot.targetVersion && robot.targetVersion !== robot.version),
        });
        return;
      }

      if (
        segments[1] === 'org' &&
        segments[2] === 'robots' &&
        segments[4] === 'status' &&
        method === 'POST'
      ) {
        const tenant = requireTenant(context);
        requirePermission(context, 'robot:manage');
        const robot = store.robots.find((entry) => entry.id === routeId(segments, 3));
        assertTenant(tenant.id, robot?.tenantId ?? null);
        if (!robot) {
          throw new CloudError(CLOUD_ERRORS.NOT_FOUND, 'robot not found', 404);
        }
        const body = await readBody(request);
        robot.status =
          body.status === 'disabled'
            ? 'disabled'
            : body.status === 'offline'
              ? 'offline'
              : 'online';
        store.auditEvent(tenant.id, context.user.email, 'robot.status_changed', robot.id, {
          status: robot.status,
        });
        sendJson(response, 200, { ...robot, status: effectiveRobotStatus(robot) });
        return;
      }

      if (
        segments[1] === 'org' &&
        segments[2] === 'robots' &&
        segments[4] === 'drain' &&
        method === 'POST'
      ) {
        const tenant = requireTenant(context);
        requirePermission(context, 'robot:manage');
        const robot = store.robots.find((entry) => entry.id === routeId(segments, 3));
        assertTenant(tenant.id, robot?.tenantId ?? null);
        if (!robot) {
          throw new CloudError(CLOUD_ERRORS.NOT_FOUND, 'robot not found', 404);
        }
        const body = await readBody(request);
        robot.draining = body.draining === true;
        store.auditEvent(tenant.id, context.user.email, 'robot.drain_changed', robot.id, {
          draining: robot.draining,
        });
        sendJson(response, 200, { ...robot, status: effectiveRobotStatus(robot) });
        return;
      }

      if (pathname === '/v1/org/elements' && method === 'GET') {
        const tenant = requireTenant(context);
        requirePermission(context, 'element:read');
        sendJson(
          response,
          200,
          store.sharedElements
            .filter((element) => element.tenantId === tenant.id)
            .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
            .slice(0, 500),
        );
        return;
      }

      if (
        segments[1] === 'org' &&
        segments[2] === 'elements' &&
        segments.length === 4 &&
        (method === 'PUT' || method === 'DELETE')
      ) {
        const tenant = requireTenant(context);
        requirePermission(context, 'element:write');
        const elementId = routeId(segments, 3);
        if (!elementId || elementId.length > 100) {
          throw new CloudError(CLOUD_ERRORS.VALIDATION_ERROR, 'element id is invalid', 400);
        }
        const existing = store.sharedElements.find(
          (element) => element.id === elementId && element.tenantId === tenant.id,
        );
        if (method === 'DELETE') {
          if (!existing) {
            throw new CloudError(CLOUD_ERRORS.NOT_FOUND, 'element not found', 404);
          }
          store.sharedElements = store.sharedElements.filter((element) => element.id !== elementId);
          store.auditEvent(tenant.id, context.user.email, 'element.deleted', elementId, {});
          sendJson(response, 200, { ok: true });
          return;
        }

        const body = await readBody(request);
        const name = requiredString(body, 'name', 200);
        const kind = body.kind;
        if (kind !== 'web' && kind !== 'desktop' && kind !== 'mobile') {
          throw new CloudError(CLOUD_ERRORS.VALIDATION_ERROR, 'element kind is invalid', 400);
        }
        if (!Array.isArray(body.strategies) || body.strategies.length === 0) {
          throw new CloudError(
            CLOUD_ERRORS.VALIDATION_ERROR,
            'element strategies are required',
            400,
          );
        }
        const strategies = body.strategies
          .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
          .map((item) => item.trim())
          .slice(0, 50);
        if (strategies.length === 0 || strategies.some((item) => item.length > 500_000)) {
          throw new CloudError(
            CLOUD_ERRORS.VALIDATION_ERROR,
            'element strategies are invalid',
            400,
          );
        }
        const screenshot =
          typeof body.screenshot === 'string' && body.screenshot.length <= 400_000
            ? body.screenshot
            : undefined;
        if (body.screenshot !== undefined && screenshot === undefined) {
          throw new CloudError(
            CLOUD_ERRORS.VALIDATION_ERROR,
            'element screenshot is too large',
            400,
          );
        }
        const description =
          typeof body.description === 'string' ? body.description.slice(0, 1000) : '';
        const nowIso = store.now();
        if (existing) {
          existing.name = name;
          existing.kind = kind;
          existing.description = description;
          existing.strategies = strategies;
          if (screenshot !== undefined) {
            existing.screenshot = screenshot;
          }
          existing.updatedAt = nowIso;
          existing.updatedBy = context.user.email;
          store.auditEvent(tenant.id, context.user.email, 'element.updated', existing.id, {
            name,
          });
          sendJson(response, 200, existing);
          return;
        }
        const element = {
          id: elementId,
          tenantId: tenant.id,
          name,
          kind: kind as 'web' | 'desktop' | 'mobile',
          description,
          strategies,
          ...(screenshot ? { screenshot } : {}),
          createdBy: context.user.email,
          createdAt: nowIso,
          updatedBy: context.user.email,
          updatedAt: nowIso,
        };
        store.sharedElements.push(element);
        store.auditEvent(tenant.id, context.user.email, 'element.created', element.id, { name });
        sendJson(response, 201, element);
        return;
      }

      if (pathname === '/v1/org/roles' && method === 'GET') {
        const tenant = requireTenant(context);
        requirePermission(context, 'role:read');
        sendJson(
          response,
          200,
          TENANT_ROLES.map((role) => {
            const policy = store.rolePolicies.find(
              (item) => item.tenantId === tenant.id && item.role === role,
            );
            return {
              role,
              permissions: policy?.permissions ?? defaultPermissions(role),
              defaultPermissions: defaultPermissions(role),
              customized: Boolean(policy),
              updatedAt: policy?.updatedAt ?? null,
              updatedBy: policy?.updatedBy ?? null,
            };
          }),
        );
        return;
      }

      if (pathname === '/v1/org/custom-roles' && method === 'GET') {
        const tenant = requireTenant(context);
        requirePermission(context, 'role:read');
        sendJson(
          response,
          200,
          store.customRoles
            .filter((item) => item.tenantId === tenant.id)
            .sort((left, right) => left.name.localeCompare(right.name)),
        );
        return;
      }

      if (pathname === '/v1/org/custom-roles' && method === 'POST') {
        const tenant = requireTenant(context);
        requirePermission(context, 'role:manage');
        const body = await readBody(request);
        const name = requiredString(body, 'name', 100).trim();
        if (store.customRoles.some((item) => item.tenantId === tenant.id && item.name === name)) {
          throw new CloudError(CLOUD_ERRORS.DUPLICATE, 'custom role name exists', 409);
        }
        const role: CustomRole = {
          id: store.id('custom-role'),
          tenantId: tenant.id,
          name,
          description:
            typeof body.description === 'string'
              ? body.description.trim().slice(0, 500)
              : undefined,
          permissions: normalizePermissions(body.permissions),
          createdAt: store.now(),
          updatedAt: store.now(),
        };
        store.customRoles.push(role);
        store.auditEvent(tenant.id, context.user.email, 'custom_role.created', role.id, {
          name: role.name,
        });
        sendJson(response, 201, role);
        return;
      }

      if (
        segments[1] === 'org' &&
        segments[2] === 'custom-roles' &&
        segments[3] &&
        segments.length === 4
      ) {
        const tenant = requireTenant(context);
        requirePermission(context, 'role:manage');
        const role = store.customRoles.find(
          (item) => item.id === routeId(segments, 3) && item.tenantId === tenant.id,
        );
        if (!role) {
          throw new CloudError(CLOUD_ERRORS.NOT_FOUND, 'custom role not found', 404);
        }
        if (method === 'DELETE') {
          store.customRoles = store.customRoles.filter((item) => item.id !== role.id);
          for (const user of store.users) {
            if (user.customRoleId === role.id) {
              delete user.customRoleId;
            }
          }
          store.auditEvent(tenant.id, context.user.email, 'custom_role.deleted', role.id, {
            name: role.name,
          });
          sendJson(response, 200, { ok: true });
          return;
        }
        if (method === 'PUT') {
          const body = await readBody(request);
          if (body.name !== undefined) {
            const name = requiredString(body, 'name', 100).trim();
            if (
              store.customRoles.some(
                (item) => item.tenantId === tenant.id && item.id !== role.id && item.name === name,
              )
            ) {
              throw new CloudError(CLOUD_ERRORS.DUPLICATE, 'custom role name exists', 409);
            }
            role.name = name;
          }
          if (body.description !== undefined) {
            role.description =
              typeof body.description === 'string'
                ? body.description.trim().slice(0, 500)
                : undefined;
          }
          if (body.permissions !== undefined) {
            role.permissions = normalizePermissions(body.permissions);
          }
          role.updatedAt = store.now();
          store.auditEvent(tenant.id, context.user.email, 'custom_role.updated', role.id, {
            name: role.name,
          });
          sendJson(response, 200, role);
          return;
        }
      }

      if (
        segments[1] === 'org' &&
        segments[2] === 'roles' &&
        segments.length === 4 &&
        method === 'PUT'
      ) {
        const tenant = requireTenant(context);
        requirePermission(context, 'role:manage');
        const role = routeId(segments, 3) as TenantRole;
        if (!TENANT_ROLES.includes(role)) {
          throw new CloudError(CLOUD_ERRORS.VALIDATION_ERROR, 'invalid tenant role', 400);
        }
        const body = await readBody(request);
        const permissions = normalizePermissions(body.permissions);
        if (
          role === 'owner' &&
          ['org:read', 'role:read', 'role:manage'].some(
            (requiredPermission) => !permissions.includes(requiredPermission as Permission),
          )
        ) {
          throw new CloudError(
            CLOUD_ERRORS.VALIDATION_ERROR,
            'owner must retain org:read, role:read and role:manage',
            400,
          );
        }
        let policy = store.rolePolicies.find(
          (item) => item.tenantId === tenant.id && item.role === role,
        );
        if (!policy) {
          policy = {
            tenantId: tenant.id,
            role,
            permissions,
            permissionsVersion: ROLE_POLICY_PERMISSIONS_VERSION,
            updatedAt: store.now(),
            updatedBy: context.user.email,
          };
          store.rolePolicies.push(policy);
        } else {
          policy.permissions = permissions;
          policy.permissionsVersion = ROLE_POLICY_PERMISSIONS_VERSION;
          policy.updatedAt = store.now();
          policy.updatedBy = context.user.email;
        }
        store.auditEvent(tenant.id, context.user.email, 'role.permissions_updated', role, {
          permissions,
        });
        sendJson(response, 200, policy);
        return;
      }

      if (
        segments[1] === 'org' &&
        segments[2] === 'members' &&
        segments[4] === 'permissions' &&
        method === 'GET'
      ) {
        const tenant = requireTenant(context);
        requirePermission(context, 'role:read');
        const user = store.users.find((item) => item.id === routeId(segments, 3));
        assertTenant(tenant.id, user?.tenantId ?? null);
        if (!user) {
          throw new CloudError(CLOUD_ERRORS.NOT_FOUND, 'member not found', 404);
        }
        const override = store.userPermissionOverrides.find(
          (item) => item.tenantId === tenant.id && item.userId === user.id,
        );
        sendJson(response, 200, {
          userId: user.id,
          role: user.role,
          customRoleId: user.customRoleId ?? null,
          allow: override?.allow ?? [],
          deny: override?.deny ?? [],
          effective: permissionsForUser(user),
        });
        return;
      }

      if (
        segments[1] === 'org' &&
        segments[2] === 'members' &&
        segments[4] === 'permissions' &&
        method === 'PUT'
      ) {
        const tenant = requireTenant(context);
        requirePermission(context, 'role:manage');
        const user = store.users.find((item) => item.id === routeId(segments, 3));
        assertTenant(tenant.id, user?.tenantId ?? null);
        if (!user) {
          throw new CloudError(CLOUD_ERRORS.NOT_FOUND, 'member not found', 404);
        }
        if (user.id === context.user.id) {
          throw new CloudError(
            CLOUD_ERRORS.VALIDATION_ERROR,
            'cannot edit your own permission override',
            400,
          );
        }
        const body = await readBody(request);
        const allow = normalizePermissions(body.allow ?? []);
        const deny = normalizePermissions(body.deny ?? []);
        let override = store.userPermissionOverrides.find(
          (item) => item.tenantId === tenant.id && item.userId === user.id,
        );
        if (!override) {
          override = {
            tenantId: tenant.id,
            userId: user.id,
            allow,
            deny,
            updatedAt: store.now(),
            updatedBy: context.user.email,
          };
          store.userPermissionOverrides.push(override);
        } else {
          override.allow = allow;
          override.deny = deny;
          override.updatedAt = store.now();
          override.updatedBy = context.user.email;
        }
        store.auditEvent(tenant.id, context.user.email, 'role.user_override_updated', user.id, {
          allow,
          deny,
        });
        sendJson(response, 200, override);
        return;
      }

      if (pathname === '/v1/org/sso' && method === 'GET') {
        const tenant = requireTenant(context);
        requirePermission(context, 'sso:read');
        requireFeature(context, 'sso');
        const config = store.ssoConfigs.find((item) => item.tenantId === tenant.id);
        sendJson(response, 200, config ? redactSsoConfig(config) : null);
        return;
      }

      if (pathname === '/v1/org/scim' && method === 'GET') {
        const tenant = requireTenant(context);
        requirePermission(context, 'sso:read');
        requireFeature(context, 'scim');
        const config = store.scimConfigs.find((item) => item.tenantId === tenant.id);
        sendJson(response, 200, {
          enabled: Boolean(config),
          endpoint: '/scim/v2',
          createdAt: config?.createdAt ?? null,
          createdBy: config?.createdBy ?? null,
        });
        return;
      }

      if (pathname === '/v1/org/scim/token' && method === 'POST') {
        const tenant = requireTenant(context);
        requirePermission(context, 'sso:manage');
        requireFeature(context, 'scim');
        const token = `fpscim_${randomBytes(24).toString('base64url')}`;
        const existing = store.scimConfigs.find((item) => item.tenantId === tenant.id);
        if (existing) {
          existing.tokenHash = hashScimToken(token);
          existing.createdAt = store.now();
          existing.createdBy = context.user.email;
        } else {
          store.scimConfigs.push({
            tenantId: tenant.id,
            tokenHash: hashScimToken(token),
            createdAt: store.now(),
            createdBy: context.user.email,
          });
        }
        store.auditEvent(tenant.id, context.user.email, 'scim.token_created', tenant.id, {});
        sendJson(response, 200, { token, endpoint: '/scim/v2' });
        return;
      }

      if (pathname === '/v1/org/scim/token' && method === 'DELETE') {
        const tenant = requireTenant(context);
        requirePermission(context, 'sso:manage');
        requireFeature(context, 'scim');
        store.scimConfigs = store.scimConfigs.filter((item) => item.tenantId !== tenant.id);
        store.auditEvent(tenant.id, context.user.email, 'scim.token_revoked', tenant.id, {});
        sendJson(response, 200, { enabled: false });
        return;
      }

      if (pathname === '/v1/org/sso' && method === 'PUT') {
        const tenant = requireTenant(context);
        requirePermission(context, 'sso:manage');
        requireFeature(context, 'sso');
        const body = await readBody(request);
        const existing = store.ssoConfigs.find((item) => item.tenantId === tenant.id);
        const enabled =
          body.enabled === undefined ? (existing?.enabled ?? false) : body.enabled === true;
        const config: SsoConfig = {
          tenantId: tenant.id,
          enabled,
          issuer: stringValue(body.issuer) ?? existing?.issuer ?? '',
          clientId: stringValue(body.clientId) ?? existing?.clientId ?? '',
          clientSecret: stringValue(body.clientSecret) || existing?.clientSecret || '',
          authorizationEndpoint:
            stringValue(body.authorizationEndpoint) ?? existing?.authorizationEndpoint ?? '',
          tokenEndpoint: stringValue(body.tokenEndpoint) ?? existing?.tokenEndpoint ?? '',
          userinfoEndpoint: stringValue(body.userinfoEndpoint) ?? existing?.userinfoEndpoint ?? '',
          scopes: stringValue(body.scopes) ?? existing?.scopes ?? 'openid email profile',
          allowedDomains: Array.isArray(body.allowedDomains)
            ? body.allowedDomains
                .filter((item): item is string => typeof item === 'string')
                .map((item) => item.trim().toLowerCase().replace(/^@/, ''))
                .filter(Boolean)
            : (existing?.allowedDomains ?? []),
          defaultRole:
            typeof body.defaultRole === 'string' &&
            TENANT_ROLES.includes(body.defaultRole as TenantRole)
              ? (body.defaultRole as TenantRole)
              : (existing?.defaultRole ?? 'member'),
          autoCreateUsers:
            body.autoCreateUsers === undefined
              ? (existing?.autoCreateUsers ?? true)
              : body.autoCreateUsers === true,
          updatedAt: store.now(),
          updatedBy: context.user.email,
        };
        if (
          enabled &&
          (!config.issuer ||
            !config.clientId ||
            !config.authorizationEndpoint ||
            !config.tokenEndpoint ||
            !config.userinfoEndpoint ||
            config.allowedDomains.length === 0)
        ) {
          throw new CloudError(
            CLOUD_ERRORS.VALIDATION_ERROR,
            'enabled SSO requires issuer, clientId, endpoints and allowedDomains',
            400,
          );
        }
        if (existing) {
          Object.assign(existing, config);
        } else {
          store.ssoConfigs.push(config);
        }
        store.auditEvent(tenant.id, context.user.email, 'sso.config_updated', tenant.id, {
          enabled,
          allowedDomains: config.allowedDomains,
        });
        sendJson(response, 200, redactSsoConfig(config));
        return;
      }

      if (pathname === '/v1/org/ldap' && method === 'GET') {
        const tenant = requireTenant(context);
        requirePermission(context, 'sso:read');
        requireFeature(context, 'sso');
        const config = store.ldapConfigs.find((item) => item.tenantId === tenant.id);
        sendJson(response, 200, config ? redactLdapConfig(config) : null);
        return;
      }

      if (pathname === '/v1/org/ldap' && method === 'PUT') {
        const tenant = requireTenant(context);
        requirePermission(context, 'sso:manage');
        requireFeature(context, 'sso');
        const body = await readBody(request);
        const existing = store.ldapConfigs.find((item) => item.tenantId === tenant.id);
        const enabled =
          body.enabled === undefined ? (existing?.enabled ?? false) : body.enabled === true;
        const newPassword =
          typeof body.bindPassword === 'string' ? body.bindPassword.slice(0, 500) : '';
        const bindPasswordCiphertext = newPassword
          ? sealWebhookSecret(newPassword, authSecret)
          : (existing?.bindPasswordCiphertext ?? '');
        const config: LdapConfig = {
          tenantId: tenant.id,
          enabled,
          url: (stringValue(body.url) ?? existing?.url ?? '').trim(),
          startTls:
            body.startTls === undefined ? (existing?.startTls ?? false) : body.startTls === true,
          baseDn: (stringValue(body.baseDn) ?? existing?.baseDn ?? '').trim(),
          bindDn: (stringValue(body.bindDn) ?? existing?.bindDn ?? '').trim(),
          bindPasswordCiphertext,
          userFilter: (
            stringValue(body.userFilter) ??
            existing?.userFilter ??
            '(mail={{email}})'
          ).trim(),
          emailAttribute: (
            stringValue(body.emailAttribute) ??
            existing?.emailAttribute ??
            'mail'
          ).trim(),
          nameAttribute: (
            stringValue(body.nameAttribute) ??
            existing?.nameAttribute ??
            'displayName'
          ).trim(),
          groupAttribute: (
            stringValue(body.groupAttribute) ??
            existing?.groupAttribute ??
            'memberOf'
          ).trim(),
          groupRoleMap:
            body.groupRoleMap &&
            typeof body.groupRoleMap === 'object' &&
            !Array.isArray(body.groupRoleMap)
              ? Object.fromEntries(
                  Object.entries(body.groupRoleMap as Record<string, unknown>)
                    .filter(
                      (entry): entry is [string, TenantRole] =>
                        entry[0].trim().length > 0 &&
                        typeof entry[1] === 'string' &&
                        entry[1] !== 'owner' &&
                        TENANT_ROLES.includes(entry[1] as TenantRole),
                    )
                    .map(([group, role]) => [group.trim(), role]),
                )
              : (existing?.groupRoleMap ?? {}),
          allowedDomains: Array.isArray(body.allowedDomains)
            ? body.allowedDomains
                .filter((item): item is string => typeof item === 'string')
                .map((item) => item.trim().toLowerCase().replace(/^@/, ''))
                .filter(Boolean)
            : (existing?.allowedDomains ?? []),
          defaultRole:
            typeof body.defaultRole === 'string' &&
            TENANT_ROLES.includes(body.defaultRole as TenantRole)
              ? (body.defaultRole as TenantRole)
              : (existing?.defaultRole ?? 'member'),
          autoCreateUsers:
            body.autoCreateUsers === undefined
              ? (existing?.autoCreateUsers ?? true)
              : body.autoCreateUsers === true,
          updatedAt: store.now(),
          updatedBy: context.user.email,
        };
        if (enabled) {
          if (!/^ldaps?:\/\//i.test(config.url)) {
            throw new CloudError(
              CLOUD_ERRORS.VALIDATION_ERROR,
              'LDAP URL must start with ldap:// or ldaps://',
              400,
            );
          }
          if (!config.baseDn || !config.bindDn) {
            throw new CloudError(
              CLOUD_ERRORS.VALIDATION_ERROR,
              'enabled LDAP requires baseDn and bindDn',
              400,
            );
          }
          if (!/\{\{\s*(email|username)\s*\}\}/i.test(config.userFilter)) {
            throw new CloudError(
              CLOUD_ERRORS.VALIDATION_ERROR,
              'LDAP userFilter must contain {{email}} or {{username}}',
              400,
            );
          }
          if (!config.emailAttribute || !config.nameAttribute) {
            throw new CloudError(
              CLOUD_ERRORS.VALIDATION_ERROR,
              'enabled LDAP requires emailAttribute and nameAttribute',
              400,
            );
          }
          if (config.allowedDomains.length === 0) {
            throw new CloudError(
              CLOUD_ERRORS.VALIDATION_ERROR,
              'enabled LDAP requires allowedDomains',
              400,
            );
          }
          if (!config.bindPasswordCiphertext) {
            throw new CloudError(
              CLOUD_ERRORS.VALIDATION_ERROR,
              'enabled LDAP requires a bind password',
              400,
            );
          }
        }
        if (existing) {
          Object.assign(existing, config);
        } else {
          store.ldapConfigs.push(config);
        }
        store.auditEvent(tenant.id, context.user.email, 'ldap.config_updated', tenant.id, {
          enabled,
          url: config.url,
          allowedDomains: config.allowedDomains,
        });
        sendJson(response, 200, redactLdapConfig(config));
        return;
      }

      if (pathname === '/v1/org/ldap/test' && method === 'POST') {
        const tenant = requireTenant(context);
        requirePermission(context, 'sso:manage');
        requireFeature(context, 'sso');
        const config = store.ldapConfigs.find((item) => item.tenantId === tenant.id);
        if (!config) {
          throw new CloudError(CLOUD_ERRORS.NOT_FOUND, 'LDAP is not configured', 404);
        }
        const bindPassword = openWebhookSecret(config.bindPasswordCiphertext, authSecret);
        if (bindPassword === null) {
          throw new CloudError(CLOUD_ERRORS.VALIDATION_ERROR, 'LDAP bind password is missing', 400);
        }
        const result = await (options.ldapConnectionTester ?? testLdapConnection)(
          ldapSettingsFromConfig(config, bindPassword),
        );
        sendJson(response, 200, result);
        return;
      }

      if (pathname === '/v1/summaries' && method === 'POST') {
        requirePermission(context, 'summary:upload');
        const deviceId = context.claims.deviceId;
        if (!deviceId) {
          throw new CloudError(
            CLOUD_ERRORS.VALIDATION_ERROR,
            'summary upload requires an activated device',
            400,
          );
        }
        const device = store.devices.find((item) => item.id === deviceId);
        if (!device || device.status !== 'approved') {
          throw new CloudError(CLOUD_ERRORS.FORBIDDEN, 'device is not approved', 403);
        }
        const body = await readBody(request);
        const items = Array.isArray(body.summaries) ? body.summaries : [body];
        if (items.length > 100) {
          throw new CloudError(CLOUD_ERRORS.VALIDATION_ERROR, 'too many summaries', 400);
        }
        if (context.tenant?.monthlyRunQuota && context.tenant.monthlyRunQuota > 0) {
          const monthStart = monthStartIso();
          const used = store.summaries.filter(
            (summary) => summary.tenantId === context.tenant!.id && summary.startedAt >= monthStart,
          ).length;
          if (used + items.length > context.tenant.monthlyRunQuota) {
            throw new CloudError(
              CLOUD_ERRORS.QUOTA_EXCEEDED,
              `monthly run quota exceeded: ${used}/${context.tenant.monthlyRunQuota}`,
              429,
            );
          }
        }
        let accepted = 0;
        let duplicates = 0;
        for (const item of items) {
          const record = item as Record<string, unknown>;
          const id = requiredString(record, 'id', 100);
          if (store.summaries.some((summary) => summary.id === id)) {
            duplicates += 1;
            continue;
          }
          const status = record.status;
          const trigger = record.trigger;
          if (!['success', 'failed', 'cancelled'].includes(String(status))) {
            throw new CloudError(CLOUD_ERRORS.VALIDATION_ERROR, 'invalid summary status', 400);
          }
          if (!['manual', 'schedule', 'recovery'].includes(String(trigger))) {
            throw new CloudError(CLOUD_ERRORS.VALIDATION_ERROR, 'invalid summary trigger', 400);
          }
          const summary: RunSummary = {
            id,
            tenantId: device.tenantId,
            deviceId,
            taskId: String(record.taskId ?? '').slice(0, 100),
            taskName: String(record.taskName ?? '').slice(0, 200),
            status: status as RunSummary['status'],
            startedAt: String(record.startedAt ?? store.now()).slice(0, 50),
            durationMs: Math.max(0, Number(record.durationMs) || 0),
            trigger: trigger as RunSummary['trigger'],
            errorCode: typeof record.errorCode === 'string' ? record.errorCode.slice(0, 100) : null,
            traceId:
              typeof record.traceId === 'string' && record.traceId.trim()
                ? record.traceId.trim().slice(0, 100)
                : traceId,
            uploadedAt: store.now(),
          };
          store.summaries.push(summary);
          accepted += 1;
        }
        device.lastSeenAt = store.now();
        store.auditEvent(device.tenantId, context.user.email, 'summaries.uploaded', deviceId, {
          accepted,
          duplicates,
          traceId,
        });
        sendJson(response, 202, { accepted, duplicates });
        return;
      }

      if (pathname === '/v1/client/artifacts' && method === 'POST') {
        const device = requireApprovedDevice(context);
        if (!artifacts) {
          throw new CloudError(
            CLOUD_ERRORS.INTERNAL_ERROR,
            'artifact storage is not configured',
            503,
          );
        }
        const body = await readBody(request);
        const kind = String(body.kind ?? '');
        if (!['screenshot', 'diagnostic', 'other'].includes(kind)) {
          throw new CloudError(CLOUD_ERRORS.VALIDATION_ERROR, 'invalid artifact kind', 400);
        }
        const filename = requiredString(body, 'filename', 200).replace(/[^A-Za-z0-9._-]+/g, '_');
        const contentType = String(body.contentType ?? 'application/octet-stream').slice(0, 100);
        if (
          !/^(image\/(png|jpeg|webp)|application\/zip|application\/json|text\/plain)$/.test(
            contentType,
          )
        ) {
          throw new CloudError(
            CLOUD_ERRORS.VALIDATION_ERROR,
            'unsupported artifact content type',
            400,
          );
        }
        const encoded = body.data;
        if (typeof encoded !== 'string' || encoded.length === 0 || encoded.length > 7_000_000) {
          throw new CloudError(
            CLOUD_ERRORS.VALIDATION_ERROR,
            'artifact data is missing or too large',
            413,
          );
        }
        const uploaded = Buffer.from(encoded, 'base64');
        if (uploaded.length === 0 || uploaded.length > 5 * 1024 * 1024) {
          throw new CloudError(
            CLOUD_ERRORS.VALIDATION_ERROR,
            'artifact must be between 1 byte and 5MB',
            413,
          );
        }
        const textRedaction = redactArtifactData(uploaded, contentType);
        let data = textRedaction.data;
        let autoRedacted = textRedaction.redacted;
        const redactionRules = [...textRedaction.rules];
        let ocrFailed = false;
        if (contentType.startsWith('image/')) {
          try {
            const imageRedaction = await autoRedactImage(
              uploaded,
              contentType,
              options.ocrRecognition ?? recognizeArtifactImage,
            );
            if (imageRedaction.redacted) {
              data = imageRedaction.data;
              autoRedacted = true;
              redactionRules.push('image-ocr');
            }
          } catch {
            ocrFailed = process.env.DINGBANTONGSHI_ARTIFACT_OCR === '1';
          }
        }
        const quotaTenant = store.findTenant(device.tenantId);
        if (quotaTenant?.storageQuotaMb && quotaTenant.storageQuotaMb > 0) {
          const usedBytes = store.artifacts
            .filter((artifact) => artifact.tenantId === device.tenantId)
            .reduce((total, artifact) => total + artifact.size, 0);
          if (usedBytes + data.length > quotaTenant.storageQuotaMb * 1024 * 1024) {
            throw new CloudError(
              CLOUD_ERRORS.QUOTA_EXCEEDED,
              `artifact storage quota exceeded: ${usedBytes}/${quotaTenant.storageQuotaMb * 1024 * 1024} bytes`,
              429,
            );
          }
        }
        const idempotencyKey =
          typeof body.idempotencyKey === 'string' && body.idempotencyKey.trim()
            ? body.idempotencyKey.trim().slice(0, 100)
            : null;
        if (idempotencyKey) {
          const existing = store.artifacts.find(
            (item) =>
              item.tenantId === device.tenantId &&
              item.deviceId === device.id &&
              item.idempotencyKey === idempotencyKey,
          );
          if (existing) {
            sendJson(response, 200, publicArtifact(existing));
            return;
          }
        }
        const summaryId =
          typeof body.summaryId === 'string' && body.summaryId.trim()
            ? body.summaryId.trim().slice(0, 100)
            : null;
        if (
          summaryId &&
          !store.summaries.some(
            (summary) => summary.id === summaryId && summary.tenantId === device.tenantId,
          )
        ) {
          throw new CloudError(CLOUD_ERRORS.NOT_FOUND, 'run summary not found', 404);
        }
        const id = store.id('artifact');
        const storageKey = `${device.tenantId}/${device.id}/${id}`;
        try {
          await artifacts.put(storageKey, data);
        } catch {
          throw new CloudError(CLOUD_ERRORS.INTERNAL_ERROR, 'artifact storage unavailable', 503);
        }
        const record: ArtifactRecord = {
          id,
          tenantId: device.tenantId,
          deviceId: device.id,
          summaryId,
          kind: kind as ArtifactRecord['kind'],
          idempotencyKey,
          redaction: autoRedacted ? 'redacted' : ocrFailed ? 'pending' : 'none',
          redactedAt: autoRedacted ? store.now() : null,
          redactedBy: autoRedacted ? 'auto' : null,
          filename,
          contentType,
          size: data.length,
          sha256: createHash('sha256').update(data).digest('hex'),
          storageKey,
          createdAt: store.now(),
        };
        store.artifacts.push(record);
        store.auditEvent(device.tenantId, context.user.email, 'artifacts.uploaded', device.id, {
          artifactId: id,
          kind,
          size: data.length,
          redactionRules,
          ocrFailed,
        });
        sendJson(response, 201, publicArtifact(record));
        return;
      }

      if (pathname === '/v1/client/session' && method === 'POST') {
        const device = requireApprovedDevice(context);
        const body = await readBody(request);
        const sessionId =
          typeof body.sessionId === 'string' && body.sessionId.length <= 100
            ? body.sessionId
            : store.id('session');
        if (
          !store.clientSessions.some((item) => item.id === sessionId && item.deviceId === device.id)
        ) {
          store.clientSessions.push({
            id: sessionId,
            tenantId: device.tenantId,
            deviceId: device.id,
            version: typeof body.version === 'string' ? body.version.slice(0, 50) : device.version,
            startedAt: store.now(),
          });
          device.lastSeenAt = store.now();
        }
        sendJson(response, 202, { ok: true, sessionId });
        return;
      }

      if (pathname === '/v1/client/crashes' && method === 'POST') {
        const device = requireApprovedDevice(context);
        const body = await readBody(request);
        const items = Array.isArray(body.crashes) ? body.crashes : [];
        if (items.length > 50) {
          throw new CloudError(CLOUD_ERRORS.VALIDATION_ERROR, 'too many crash reports', 400);
        }
        let accepted = 0;
        let duplicates = 0;
        for (const item of items) {
          const record = item as Record<string, unknown>;
          const id = requiredString(record, 'id', 100);
          if (
            store.crashReports.some((report) => report.id === id && report.deviceId === device.id)
          ) {
            duplicates += 1;
            continue;
          }
          store.crashReports.push({
            id,
            tenantId: device.tenantId,
            deviceId: device.id,
            version:
              typeof record.version === 'string' ? record.version.slice(0, 50) : device.version,
            source: typeof record.source === 'string' ? record.source.slice(0, 50) : 'unknown',
            occurredAt:
              typeof record.occurredAt === 'string' ? record.occurredAt.slice(0, 50) : store.now(),
            errorCode: typeof record.errorCode === 'string' ? record.errorCode.slice(0, 100) : null,
            receivedAt: store.now(),
          });
          accepted += 1;
        }
        device.lastSeenAt = store.now();
        sendJson(response, 202, { accepted, duplicates });
        return;
      }

      if (pathname === '/v1/content/manifest' && method === 'GET') {
        const tenant = requireTenant(context);
        requirePermission(context, 'org:read');
        const since = url.searchParams.get('since') ?? undefined;
        sendJson(response, 200, {
          generatedAt: store.now(),
          publicKey: keys.publicKeyPem,
          items: store.tenantContent(tenant.id, since),
        });
        return;
      }

      if (segments[1] === 'content' && segments[2] && method === 'GET') {
        const tenant = requireTenant(context);
        requirePermission(context, 'org:read');
        const content = store.content.find((item) => item.id === segments[2]);
        if (!content || (content.tenantId !== null && content.tenantId !== tenant.id)) {
          throw new CloudError(CLOUD_ERRORS.NOT_FOUND, 'content not found', 404);
        }
        sendJson(response, 200, content);
        return;
      }

      if (pathname === '/v1/notifications/poll' && method === 'GET') {
        const tenant = requireTenant(context);
        requirePermission(context, 'org:read');
        const since = Number(url.searchParams.get('since') ?? 0);
        const events = store.events
          .filter((event) => event.tenantId === tenant.id && event.id > since)
          .slice(-100);
        sendJson(response, 200, { events, lastEventId: events.at(-1)?.id ?? since });
        return;
      }

      if (pathname === '/v1/client/drafts/stream' && method === 'GET') {
        const tenant = requireTenant(context);
        requirePermission(context, 'draft:read');
        response.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'Access-Control-Allow-Origin': '*',
        });
        response.flushHeaders();
        response.write('retry: 3000\n\n');
        response.write(`data: ${JSON.stringify({ type: 'connected' })}\n\n`);
        const subscribers = draftStreamSet(tenant.id);
        subscribers.add(response);
        const heartbeat = setInterval(() => {
          try {
            if (!response.writableEnded) {
              response.write(': ping\n\n');
            }
          } catch {
            subscribers.delete(response);
          }
        }, 15000);
        const cleanup = (): void => {
          clearInterval(heartbeat);
          subscribers.delete(response);
        };
        request.on('close', cleanup);
        response.on('close', cleanup);
        return;
      }

      if (pathname === '/v1/client/drafts' && method === 'GET') {
        const tenant = requireTenant(context);
        requirePermission(context, 'draft:read');
        const since = url.searchParams.get('since');
        const items = store.drafts
          .filter((draft) => draft.tenantId === tenant.id)
          .filter((draft) => !since || draft.updatedAt > since)
          .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
        sendJson(response, 200, { serverTime: store.now(), items });
        return;
      }

      if (segments[1] === 'client' && segments[2] === 'drafts' && segments[3] && method === 'PUT') {
        const tenant = requireTenant(context);
        requirePermission(context, 'draft:write');
        const draftId = segments[3];
        if (!/^[A-Za-z0-9_-]{1,100}$/.test(draftId)) {
          throw new CloudError(CLOUD_ERRORS.VALIDATION_ERROR, 'invalid draft id', 400);
        }
        const body = await readBody(request);
        const name = requiredString(body, 'name', 200);
        const baseVersion = body.baseVersion;
        if (typeof baseVersion !== 'number' || !Number.isInteger(baseVersion) || baseVersion < 0) {
          throw new CloudError(CLOUD_ERRORS.VALIDATION_ERROR, 'baseVersion is required', 400);
        }
        const payload = body.payload;
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
          throw new CloudError(CLOUD_ERRORS.VALIDATION_ERROR, 'payload must be an object', 400);
        }
        if (JSON.stringify(payload).length > 800_000) {
          throw new CloudError(CLOUD_ERRORS.VALIDATION_ERROR, 'draft payload is too large', 413);
        }

        const existing = store.drafts.find(
          (draft) => draft.id === draftId && draft.tenantId === tenant.id,
        );
        if ((existing?.version ?? 0) !== baseVersion) {
          sendJson(response, 409, {
            error: {
              code: 'DRAFT_CONFLICT',
              message: 'draft has been updated by another user',
            },
            draft: existing ?? null,
          });
          return;
        }

        let record: DraftRecord;
        if (existing) {
          record = existing;
        } else {
          record = {
            id: draftId,
            tenantId: tenant.id,
            name,
            version: 0,
            updatedAt: store.now(),
            updatedBy: context.user.email,
            payload: {},
          };
          store.drafts.push(record);
        }
        record.name = name;
        record.version += 1;
        record.updatedAt = store.now();
        record.updatedBy = context.user.email;
        record.payload = payload as Record<string, unknown>;
        store.auditEvent(tenant.id, context.user.email, 'draft.updated', draftId, {
          version: record.version,
        });
        sendJson(response, 200, record);
        broadcastDraft(tenant.id, record);
        return;
      }

      if (pathname.startsWith('/v1/admin/')) {
        requirePlatform(context);
        if (pathname === '/v1/admin/overview' && method === 'GET') {
          sendJson(response, 200, {
            tenants: store.tenants.length,
            activeTenants: store.tenants.filter((tenant) => tenant.status === 'active').length,
            devices: store.devices.length,
            activeLicenses: store.licenses.filter((license) => license.status === 'active').length,
            runs: store.summaries.length,
            failedRuns: store.summaries.filter((summary) => summary.status === 'failed').length,
            leads: store.leads.length,
            downloadEvents: store.downloadEvents.length,
            ...pilotMetrics(),
          });
          return;
        }

        if (pathname === '/v1/admin/metrics' && method === 'GET') {
          const now = Date.now();
          const totalRuns = store.summaries.length;
          const failedRuns = store.summaries.filter(
            (summary) => summary.status === 'failed',
          ).length;
          const expiringLicenses = store.licenses.filter((license) => {
            if (license.status !== 'active') return false;
            const expires = new Date(license.expiresAt).getTime();
            return expires > now && expires - now <= 30 * 24 * 60 * 60 * 1000;
          }).length;
          sendJson(response, 200, {
            startedAt: store.startedAt,
            uptimeSeconds: Math.floor((now - new Date(store.startedAt).getTime()) / 1000),
            tenants: store.tenants.length,
            activeTenants: store.tenants.filter((tenant) => tenant.status === 'active').length,
            devices: store.devices.length,
            pendingDevices: store.devices.filter((device) => device.status === 'pending').length,
            activeLicenses: store.licenses.filter((license) => license.status === 'active').length,
            expiringLicenses,
            totalRuns,
            failedRuns,
            failureRate: totalRuns === 0 ? 0 : failedRuns / totalRuns,
            leads: store.leads.length,
            downloadEvents: store.downloadEvents.length,
            ...pilotMetrics(),
          });
          return;
        }

        if (pathname === '/v1/admin/instances' && method === 'GET') {
          const now = Date.now();
          const instances = store.instances
            .map((record) => ({
              ...record,
              status: instanceStatus(record, now, INSTANCE_OFFLINE_MS),
            }))
            .sort((left, right) => left.id.localeCompare(right.id));
          const online = instances.filter((instance) => instance.status === 'online');
          const average = (values: number[]): number =>
            values.length === 0
              ? 0
              : Math.round(
                  (values.reduce((total, value) => total + value, 0) / values.length) * 100,
                ) / 100;
          sendJson(response, 200, {
            generatedAt: new Date(now).toISOString(),
            offlineAfterMs: INSTANCE_OFFLINE_MS,
            instances,
            totals: {
              total: instances.length,
              online: online.length,
              offline: instances.length - online.length,
              averageCpuPercent: average(online.map((instance) => instance.metrics.cpuPercent)),
              memoryMb: online.reduce((total, instance) => total + instance.metrics.memoryMb, 0),
              queueDepth: online.reduce(
                (total, instance) => total + instance.metrics.queueDepth,
                0,
              ),
              activeRuns: online.reduce(
                (total, instance) => total + instance.metrics.activeRuns,
                0,
              ),
            },
          });
          return;
        }

        if (pathname === '/v1/admin/instances/logs' && method === 'GET') {
          const limit = Math.min(
            1000,
            Math.max(1, Math.floor(Number(url.searchParams.get('limit') ?? 200) || 200)),
          );
          const level = url.searchParams.get('level')?.trim() || '';
          if (level && !isLogLevel(level)) {
            throw new CloudError(CLOUD_ERRORS.VALIDATION_ERROR, 'invalid log level', 400);
          }
          const instanceId = url.searchParams.get('instanceId')?.trim() || '';
          const query = url.searchParams.get('q')?.trim().toLowerCase() || '';
          const sinceValue = url.searchParams.get('since');
          const since = sinceValue ? Date.parse(sinceValue) : Number.NaN;
          const logs = store.instanceLogs
            .filter((log) => {
              if (level && log.level !== level) return false;
              if (instanceId && log.instanceId !== instanceId) return false;
              if (query && !log.message.toLowerCase().includes(query)) return false;
              if (Number.isFinite(since) && Date.parse(log.at) < since) return false;
              return true;
            })
            .sort((left, right) => right.at.localeCompare(left.at));
          sendJson(response, 200, {
            generatedAt: new Date().toISOString(),
            total: logs.length,
            limit,
            logs: logs.slice(0, limit),
          });
          return;
        }

        if (pathname === '/v1/admin/capacity' && method === 'GET') {
          const hours = Math.min(
            168,
            Math.max(1, Math.floor(Number(url.searchParams.get('hours') ?? 24) || 24)),
          );
          const points = Math.min(
            240,
            Math.max(20, Math.floor(Number(url.searchParams.get('points') ?? 120) || 120)),
          );
          const instanceId = url.searchParams.get('instanceId')?.trim() || undefined;
          const now = Date.now();
          const trend = buildCapacityTrend({
            samples: store.capacitySamples,
            from: now - hours * 60 * 60 * 1000,
            to: now,
            instanceId,
            points,
          });
          const online = store.instances.filter(
            (record) => instanceStatus(record, now, INSTANCE_OFFLINE_MS) === 'online',
          ).length;
          sendJson(response, 200, {
            generatedAt: new Date(now).toISOString(),
            hours,
            ...trend,
            instances: { total: store.instances.length, online },
          });
          return;
        }

        if (pathname === '/v1/admin/backup/native' && method === 'GET') {
          if (!options.nativeBackup) {
            sendJson(response, 200, {
              configured: false,
              reason: 'DATABASE_URL is not configured; native PostgreSQL backup is unavailable',
            });
            return;
          }
          const status = nativeBackupStatus(
            options.nativeBackup.directory,
            options.nativeBackup.targets,
          );
          sendJson(response, 200, {
            ...status,
            drills: listDrillReports(options.nativeBackup.directory).slice(0, 5),
          });
          return;
        }

        if (pathname === '/v1/admin/backup' && method === 'GET') {
          const snapshot = JSON.parse(JSON.stringify(store.snapshot())) as Record<string, unknown>;
          const checksum = sha256Hex(snapshot);
          store.auditEvent(null, context.user.email, 'admin.backup_exported', 'platform', {
            checksum,
          });
          response.setHeader('Cache-Control', 'no-store');
          sendJson(response, 200, {
            version: 1,
            exportedAt: store.now(),
            checksum,
            snapshot,
          });
          return;
        }

        if (pathname === '/v1/admin/restore' && method === 'POST') {
          const body = await readBody(request);
          if (body.confirm !== 'RESTORE') {
            throw new CloudError(
              CLOUD_ERRORS.VALIDATION_ERROR,
              'restore requires confirm=RESTORE',
              400,
            );
          }
          const snapshot = body.snapshot;
          if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
            throw new CloudError(CLOUD_ERRORS.VALIDATION_ERROR, 'snapshot must be an object', 400);
          }
          const expected = typeof body.checksum === 'string' ? body.checksum : '';
          if (!expected || sha256Hex(snapshot) !== expected) {
            throw new CloudError(CLOUD_ERRORS.VALIDATION_ERROR, 'snapshot checksum mismatch', 409);
          }
          store.restore(snapshot as Partial<ReturnType<CloudStore['snapshot']>>);
          store.auditEvent(null, context.user.email, 'admin.restore_completed', 'platform', {
            checksum: expected,
          });
          sendJson(response, 200, {
            restoredAt: store.now(),
            tenants: store.tenants.length,
            users: store.users.length,
          });
          return;
        }

        if (pathname === '/v1/admin/leads' && method === 'GET') {
          sendJson(response, 200, store.leads.slice(0, 500));
          return;
        }

        if (pathname === '/v1/admin/downloads' && method === 'GET') {
          sendJson(response, 200, store.downloadEvents.slice(0, 1000));
          return;
        }

        if (pathname === '/v1/admin/tenants' && method === 'GET') {
          sendJson(
            response,
            200,
            store.tenants.map((tenant) => ({
              ...tenant,
              members: store.users.filter((user) => user.tenantId === tenant.id).length,
              devices: store.tenantDevices(tenant.id).length,
              license: licenseForTenant(tenant.id),
            })),
          );
          return;
        }

        if (pathname === '/v1/admin/tenants' && method === 'POST') {
          if (
            options.deploymentLicense &&
            store.tenants.length >= options.deploymentLicense.maxTenants
          ) {
            throw new CloudError(
              CLOUD_ERRORS.FORBIDDEN,
              `deployment license tenant limit reached: ${options.deploymentLicense.maxTenants}`,
              403,
            );
          }
          const body = await readBody(request);
          const name = requiredString(body, 'name', 100);
          const plan = typeof body.plan === 'string' ? body.plan.slice(0, 50) : 'professional';
          const seats = Math.min(1000, Math.max(1, Number(body.seats) || 5));
          const ownerEmail = requiredString(body, 'ownerEmail', 200).toLowerCase();
          const ownerName = requiredString(body, 'ownerName', 100);
          if (store.findUserByEmail(ownerEmail)) {
            throw new CloudError(CLOUD_ERRORS.DUPLICATE, 'email already exists', 409);
          }
          const tenant: Tenant = {
            id: store.id('tenant'),
            name,
            status: 'active',
            plan,
            seats,
            artifactRetentionDays: 30,
            monthlyRunQuota: Math.floor(clampNumber(body.monthlyRunQuota, 0, 10_000_000, 0)),
            apiRateLimitPerMinute: Math.floor(
              clampNumber(body.apiRateLimitPerMinute, 0, 100_000, DEFAULT_TENANT_RATE_LIMIT),
            ),
            storageQuotaMb: Math.floor(clampNumber(body.storageQuotaMb, 0, 10_000_000, 0)),
            remoteOpsRequireApproval: body.remoteOpsRequireApproval !== false,
            createdAt: store.now(),
          };
          const owner: CloudUser = {
            id: store.id('user'),
            tenantId: tenant.id,
            email: ownerEmail,
            name: ownerName,
            role: 'owner',
            passwordHash: 'invited:no-login',
            status: 'active',
          };
          const license = {
            id: store.id('lic'),
            tenantId: tenant.id,
            plan,
            seats,
            activationCode: `FP-${randomSuffix()}`,
            issuedAt: store.now(),
            expiresAt:
              typeof body.expiresAt === 'string'
                ? body.expiresAt
                : new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString(),
            graceDays: 7,
            features: Array.isArray(body.features)
              ? body.features.filter(
                  (item): item is LicenseFeature =>
                    typeof item === 'string' &&
                    defaultFeaturesForPlan('professional').includes(item as LicenseFeature),
                )
              : defaultFeaturesForPlan(plan),
            status: 'active' as const,
            revokedAt: null,
          };
          store.tenants.push(tenant);
          store.users.push(owner);
          store.licenses.push(license);
          store.auditEvent(null, context.user.email, 'tenant.created', tenant.id, {
            name,
            plan,
            seats,
          });
          store.auditEvent(tenant.id, context.user.email, 'license.issued', license.id, {
            plan,
            seats,
          });
          sendJson(response, 201, {
            tenant,
            owner: publicUser(owner),
            license,
            passwordSetupToken: issuePasswordSetupToken(owner),
          });
          return;
        }

        if (
          segments[2] === 'tenants' &&
          segments[3] &&
          segments[4] === 'quotas' &&
          method === 'POST'
        ) {
          const tenant = store.findTenant(segments[3]);
          if (!tenant) {
            throw new CloudError(CLOUD_ERRORS.NOT_FOUND, 'tenant not found', 404);
          }
          const body = await readBody(request);
          tenant.monthlyRunQuota = Math.floor(
            clampNumber(body.monthlyRunQuota, 0, 10_000_000, tenant.monthlyRunQuota ?? 0),
          );
          tenant.apiRateLimitPerMinute = Math.floor(
            clampNumber(
              body.apiRateLimitPerMinute,
              0,
              100_000,
              tenant.apiRateLimitPerMinute ?? DEFAULT_TENANT_RATE_LIMIT,
            ),
          );
          tenant.storageQuotaMb = Math.floor(
            clampNumber(body.storageQuotaMb, 0, 10_000_000, tenant.storageQuotaMb ?? 0),
          );
          if (body.remoteOpsRequireApproval !== undefined) {
            tenant.remoteOpsRequireApproval = body.remoteOpsRequireApproval !== false;
          }
          store.auditEvent(null, context.user.email, 'tenant.quotas_updated', tenant.id, {
            monthlyRunQuota: tenant.monthlyRunQuota,
            apiRateLimitPerMinute: tenant.apiRateLimitPerMinute,
            storageQuotaMb: tenant.storageQuotaMb,
            remoteOpsRequireApproval: tenant.remoteOpsRequireApproval,
          });
          sendJson(response, 200, tenant);
          return;
        }

        if (
          segments[2] === 'tenants' &&
          segments[3] &&
          (segments[4] === 'suspend' || segments[4] === 'resume') &&
          method === 'POST'
        ) {
          const tenant = store.findTenant(segments[3]);
          if (!tenant) {
            throw new CloudError(CLOUD_ERRORS.NOT_FOUND, 'tenant not found', 404);
          }
          tenant.status = segments[4] === 'suspend' ? 'suspended' : 'active';
          store.auditEvent(null, context.user.email, `tenant.${segments[4]}`, tenant.id, {});
          sendJson(response, 200, tenant);
          return;
        }

        if (pathname === '/v1/admin/licenses' && method === 'GET') {
          sendJson(
            response,
            200,
            store.licenses.map((license) => store.licenseView(license)),
          );
          return;
        }

        if (
          segments[2] === 'licenses' &&
          segments[3] &&
          segments[4] === 'revoke' &&
          method === 'POST'
        ) {
          const license = store.findLicense(segments[3]);
          if (!license) {
            throw new CloudError(CLOUD_ERRORS.NOT_FOUND, 'license not found', 404);
          }
          license.status = 'revoked';
          license.revokedAt = store.now();
          store.auditEvent(license.tenantId, context.user.email, 'license.revoked', license.id, {});
          sendJson(response, 200, store.licenseView(license));
          return;
        }

        if (
          segments[2] === 'licenses' &&
          segments[3] &&
          segments[4] === 'renew' &&
          method === 'POST'
        ) {
          const license = store.findLicense(segments[3]);
          if (!license) {
            throw new CloudError(CLOUD_ERRORS.NOT_FOUND, 'license not found', 404);
          }
          const body = await readBody(request);
          if (typeof body.expiresAt === 'string') {
            license.expiresAt = body.expiresAt;
          }
          if (body.seats !== undefined) {
            license.seats = Math.min(1000, Math.max(1, Number(body.seats) || license.seats));
          }
          license.status = 'active';
          license.revokedAt = null;
          store.auditEvent(license.tenantId, context.user.email, 'license.renewed', license.id, {
            expiresAt: license.expiresAt,
            seats: license.seats,
          });
          sendJson(response, 200, store.licenseView(license));
          return;
        }

        if (pathname === '/v1/admin/devices' && method === 'GET') {
          sendJson(response, 200, store.devices);
          return;
        }

        if (
          segments[2] === 'devices' &&
          segments[3] &&
          segments[4] === 'approve' &&
          method === 'POST'
        ) {
          const device = store.devices.find((item) => item.id === segments[3]);
          if (!device) {
            throw new CloudError(CLOUD_ERRORS.NOT_FOUND, 'device not found', 404);
          }
          device.status = 'approved';
          device.lastSeenAt = store.now();
          store.auditEvent(device.tenantId, context.user.email, 'device.approved', device.id, {
            by: 'platform_admin',
          });
          sendJson(response, 200, device);
          return;
        }

        if (
          segments[2] === 'devices' &&
          segments[3] &&
          segments[4] === 'unbind' &&
          method === 'POST'
        ) {
          const device = store.devices.find((item) => item.id === segments[3]);
          if (!device) {
            throw new CloudError(CLOUD_ERRORS.NOT_FOUND, 'device not found', 404);
          }
          device.status = 'blocked';
          store.auditEvent(
            device.tenantId,
            context.user.email,
            'device.forceUnbound',
            device.id,
            {},
          );
          sendJson(response, 200, device);
          return;
        }

        if (pathname === '/v1/admin/content' && method === 'GET') {
          sendJson(response, 200, store.content);
          return;
        }

        if (pathname === '/v1/admin/content' && method === 'POST') {
          const body = await readBody(request);
          const tenantId =
            typeof body.tenantId === 'string' && body.tenantId ? body.tenantId : null;
          if (tenantId && !store.findTenant(tenantId)) {
            throw new CloudError(CLOUD_ERRORS.NOT_FOUND, 'tenant not found', 404);
          }
          const record = store.addContent({
            tenantId,
            name: requiredString(body, 'name', 200),
            type: normalizeContentType(body.type),
            version: requiredString(body, 'version', 50),
            payload: body.payload ?? {},
          });
          store.auditEvent(tenantId, context.user.email, 'content.published', record.id, {
            name: record.name,
            version: record.version,
          });
          sendJson(response, 201, record);
          return;
        }

        if (pathname === '/v1/admin/marketplace/plugins' && method === 'GET') {
          sendJson(response, 200, store.pluginListings);
          return;
        }

        if (pathname === '/v1/admin/marketplace/plugins' && method === 'POST') {
          const body = await readBody(request);
          const tenantId =
            typeof body.tenantId === 'string' && body.tenantId ? body.tenantId : null;
          if (tenantId && !store.findTenant(tenantId)) {
            throw new CloudError(CLOUD_ERRORS.NOT_FOUND, 'tenant not found', 404);
          }
          const listing = submitPlugin(tenantId, context.user.email, body);
          sendJson(response, 201, listing);
          return;
        }

        const pluginMarketAction =
          /^\/v1\/admin\/marketplace\/plugins\/([^/]+)\/(review|revoke)$/.exec(pathname);
        if (pluginMarketAction && method === 'POST') {
          const listing = store.pluginListings.find(
            (item) => item.id === decodeURIComponent(pluginMarketAction[1]!),
          );
          if (!listing)
            throw new CloudError(CLOUD_ERRORS.NOT_FOUND, 'plugin listing not found', 404);
          const body = await readBody(request);
          if (pluginMarketAction[2] === 'review') {
            reviewListing(
              listing,
              context,
              String(body.decision ?? ''),
              typeof body.note === 'string' ? body.note.slice(0, 2_000) : '',
            );
            sendJson(response, 200, listing);
          } else {
            const reason = requiredString(body, 'reason', 1_000);
            const requestedVersion =
              body.version === '*'
                ? null
                : typeof body.version === 'string' && body.version.trim()
                  ? body.version.trim()
                  : listing.version;
            const revocation = revokeListing('plugin', listing, context, reason, requestedVersion);
            sendJson(response, 200, { listing, revocation });
          }
          return;
        }

        if (pathname === '/v1/admin/marketplace/connectors' && method === 'GET') {
          sendJson(response, 200, store.connectorListings);
          return;
        }

        if (pathname === '/v1/admin/marketplace/connectors' && method === 'POST') {
          const body = await readBody(request);
          const tenantId =
            typeof body.tenantId === 'string' && body.tenantId ? body.tenantId : null;
          if (tenantId && !store.findTenant(tenantId)) {
            throw new CloudError(CLOUD_ERRORS.NOT_FOUND, 'tenant not found', 404);
          }
          const listing = submitConnector(
            tenantId,
            context.user.email,
            body,
            body.approved !== false,
          );
          sendJson(response, 201, listing);
          return;
        }

        const connectorMarketAction =
          /^\/v1\/admin\/marketplace\/connectors\/([^/]+)\/(review|revoke)$/.exec(pathname);
        if (connectorMarketAction && method === 'POST') {
          const listing = store.connectorListings.find(
            (item) => item.id === decodeURIComponent(connectorMarketAction[1]!),
          );
          if (!listing) {
            throw new CloudError(CLOUD_ERRORS.NOT_FOUND, 'connector listing not found', 404);
          }
          const body = await readBody(request);
          if (connectorMarketAction[2] === 'review') {
            reviewListing(
              listing,
              context,
              String(body.decision ?? ''),
              typeof body.note === 'string' ? body.note.slice(0, 2_000) : '',
            );
            sendJson(response, 200, listing);
          } else {
            const reason = requiredString(body, 'reason', 1_000);
            const requestedVersion =
              body.version === '*'
                ? null
                : typeof body.version === 'string' && body.version.trim()
                  ? body.version.trim()
                  : listing.version;
            const revocation = revokeListing(
              'connector',
              listing,
              context,
              reason,
              requestedVersion,
            );
            sendJson(response, 200, { listing, revocation });
          }
          return;
        }

        if (pathname === '/v1/admin/marketplace/revocations' && method === 'GET') {
          sendJson(response, 200, store.marketplaceRevocations);
          return;
        }

        if (pathname === '/v1/admin/usage' && method === 'GET') {
          const rows = store.tenants.map(usageForTenant);
          sendJson(response, 200, {
            tenants: rows,
            totals: {
              tenants: rows.length,
              runsThisMonth: rows.reduce((total, row) => total + row.runsThisMonth, 0),
              storageBytes: rows.reduce((total, row) => total + row.storageBytes, 0),
              seatsUsed: rows.reduce((total, row) => total + row.seatsUsed, 0),
              estimatedMonthlyCost:
                Math.round(rows.reduce((total, row) => total + row.estimatedMonthlyCost, 0) * 100) /
                100,
              currency: 'CNY',
            },
          });
          return;
        }

        if (pathname === '/v1/admin/backup/drill' && method === 'POST') {
          const startedAt = Date.now();
          try {
            const snapshot = JSON.parse(
              JSON.stringify(store.snapshot()),
            ) as Partial<CloudStoreSnapshot>;
            const restored = new CloudStore(keys);
            restored.restore(snapshot);
            const restoredSnapshot = restored.snapshot();
            const fields: Array<keyof CloudStoreSnapshot> = [
              'tenants',
              'users',
              'devices',
              'licenses',
              'content',
              'summaries',
              'workQueues',
              'queueItems',
              'artifacts',
              'pluginListings',
              'connectorListings',
              'marketplaceRevocations',
            ];
            const mismatches = fields.filter((field) => {
              const left = snapshot[field];
              const right = restoredSnapshot[field];
              return Array.isArray(left) && Array.isArray(right) && left.length !== right.length;
            });
            const report = {
              ok: mismatches.length === 0,
              checkedAt: store.now(),
              durationMs: Date.now() - startedAt,
              mismatches,
              counts: Object.fromEntries(
                fields.map((field) => [
                  field,
                  Array.isArray(restoredSnapshot[field]) ? restoredSnapshot[field].length : 0,
                ]),
              ),
            };
            store.auditEvent(
              null,
              context.user.email,
              report.ok ? 'backup.drill_passed' : 'backup.drill_failed',
              'drill',
              report,
            );
            sendJson(response, 200, report);
            return;
          } catch (error) {
            store.auditEvent(null, context.user.email, 'backup.drill_failed', 'drill', {
              error: error instanceof Error ? error.message : String(error),
            });
            throw new CloudError(
              CLOUD_ERRORS.INTERNAL_ERROR,
              `backup drill failed: ${error instanceof Error ? error.message : String(error)}`,
              500,
            );
          }
        }

        if (pathname === '/v1/admin/publishers' && method === 'GET') {
          sendJson(
            response,
            200,
            store.publishers.map((publisher) => {
              const downloads = store.publisherDownloads.filter(
                (download) => download.publisherId === publisher.id,
              );
              return {
                ...publisher,
                downloads: downloads.length,
                publisherRevenueCents: downloads.reduce(
                  (total, download) => total + download.publisherAmountCents,
                  0,
                ),
                unsettledCents: downloads
                  .filter((download) => !download.settledAt)
                  .reduce((total, download) => total + download.publisherAmountCents, 0),
              };
            }),
          );
          return;
        }

        if (pathname === '/v1/admin/publishers' && method === 'POST') {
          const body = await readBody(request);
          const name = requiredString(body, 'name', 120);
          const email = requiredString(body, 'email', 200).toLowerCase();
          if (store.publishers.some((publisher) => publisher.email === email)) {
            throw new CloudError(CLOUD_ERRORS.DUPLICATE, 'publisher email already exists', 409);
          }
          const publisher = store.addPublisher({
            name,
            email,
            revenueSharePercent: clampNumber(body.revenueSharePercent, 0, 100, 70),
            payoutNote: typeof body.payoutNote === 'string' ? body.payoutNote.slice(0, 500) : '',
          });
          store.auditEvent(null, context.user.email, 'publisher.created', publisher.id, {
            name,
            email,
          });
          sendJson(response, 201, publisher);
          return;
        }

        if (
          segments[2] === 'publishers' &&
          segments[3] &&
          segments[4] === 'status' &&
          method === 'POST'
        ) {
          const publisher = store.publishers.find((item) => item.id === segments[3]);
          if (!publisher) {
            throw new CloudError(CLOUD_ERRORS.NOT_FOUND, 'publisher not found', 404);
          }
          const body = await readBody(request);
          publisher.status = body.status === 'suspended' ? 'suspended' : 'active';
          publisher.updatedAt = store.now();
          store.auditEvent(null, context.user.email, 'publisher.status_changed', publisher.id, {
            status: publisher.status,
          });
          sendJson(response, 200, publisher);
          return;
        }

        if (
          segments[2] === 'publishers' &&
          segments[3] &&
          segments[4] === 'downloads' &&
          method === 'GET'
        ) {
          const publisher = store.publishers.find((item) => item.id === segments[3]);
          if (!publisher) {
            throw new CloudError(CLOUD_ERRORS.NOT_FOUND, 'publisher not found', 404);
          }
          sendJson(
            response,
            200,
            store.publisherDownloads.filter((download) => download.publisherId === publisher.id),
          );
          return;
        }

        if (
          segments[2] === 'publishers' &&
          segments[3] &&
          segments[4] === 'settle' &&
          method === 'POST'
        ) {
          const publisher = store.publishers.find((item) => item.id === segments[3]);
          if (!publisher) {
            throw new CloudError(CLOUD_ERRORS.NOT_FOUND, 'publisher not found', 404);
          }
          const body = await readBody(request);
          const periodStart =
            typeof body.periodStart === 'string' ? body.periodStart : '0000-01-01';
          const periodEnd = typeof body.periodEnd === 'string' ? body.periodEnd : '9999-12-31';
          const now = store.now();
          let settledCents = 0;
          let settledCount = 0;
          for (const download of store.publisherDownloads) {
            if (
              download.publisherId === publisher.id &&
              !download.settledAt &&
              download.createdAt >= periodStart &&
              download.createdAt <= periodEnd
            ) {
              download.settledAt = now;
              settledCents += download.publisherAmountCents;
              settledCount += 1;
            }
          }
          store.auditEvent(null, context.user.email, 'publisher.settled', publisher.id, {
            periodStart,
            periodEnd,
            settledCount,
            settledCents,
          });
          sendJson(response, 200, {
            publisherId: publisher.id,
            settledCount,
            settledCents,
            currency: 'CNY',
            settledAt: now,
          });
          return;
        }

        if (pathname === '/v1/admin/publisher-downloads' && method === 'GET') {
          sendJson(response, 200, store.publisherDownloads);
          return;
        }

        if (pathname === '/v1/admin/billing/export' && method === 'GET') {
          const rows = store.tenants.map(usageForTenant);
          sendCsv(response, `dingbantongshi-billing-${new Date().toISOString().slice(0, 10)}.csv`, [
            [
              '企业 ID',
              '企业',
              '套餐',
              '本月运行',
              '运行配额',
              '证据字节',
              '席位使用',
              '预估月成本',
              '币种',
            ],
            ...rows.map((row) => [
              row.tenantId,
              store.findTenant(row.tenantId)?.name ?? '',
              row.plan,
              row.runsThisMonth,
              row.monthlyRunQuota,
              row.storageBytes,
              row.seatsUsed,
              row.estimatedMonthlyCost.toFixed(2),
              row.currency,
            ]),
          ]);
          store.auditEvent(null, context.user.email, 'billing.exported', 'billing', {
            tenants: rows.length,
          });
          return;
        }

        if (
          segments[2] === 'licenses' &&
          segments[3] &&
          segments[4] === 'features' &&
          method === 'POST'
        ) {
          const license = store.licenses.find((item) => item.id === segments[3]);
          if (!license) {
            throw new CloudError(CLOUD_ERRORS.NOT_FOUND, 'license not found', 404);
          }
          const body = await readBody(request);
          const allowed = new Set(defaultFeaturesForPlan('professional'));
          const features = Array.isArray(body.features)
            ? Array.from(
                new Set(
                  body.features.filter(
                    (item): item is LicenseFeature =>
                      typeof item === 'string' && allowed.has(item as LicenseFeature),
                  ),
                ),
              )
            : defaultFeaturesForPlan(license.plan);
          license.features = features;
          store.auditEvent(null, context.user.email, 'license.features_updated', license.id, {
            features,
          });
          sendJson(response, 200, license);
          return;
        }

        if (pathname === '/v1/admin/audit' && method === 'GET') {
          sendJson(response, 200, store.audit.slice(0, 200));
          return;
        }

        if (pathname === '/v1/admin/audit/export' && method === 'GET') {
          sendCsv(
            response,
            `dingbantongshi-platform-audit-${new Date().toISOString().slice(0, 10)}.csv`,
            auditRows(store.audit.slice(0, 20000)),
          );
          return;
        }
      }

      throw new CloudError(CLOUD_ERRORS.NOT_FOUND, 'route not found', 404);
    } catch (error) {
      sendError(response, error);
    }
  };
}

function normalizeContentType(value: unknown): ContentRecord['type'] {
  return ['template', 'action_pack', 'client', 'workflow'].includes(String(value))
    ? (value as ContentRecord['type'])
    : 'template';
}

function randomSuffix(): string {
  return Math.random().toString(36).slice(2, 10).toUpperCase();
}
