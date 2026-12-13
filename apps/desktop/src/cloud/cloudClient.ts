import type { LocalRun } from '../runtime/model';
import { t } from '../i18n';

const SESSION_KEY = 'dingbantongshi.cloud.session.v1';
const ADMIN_SESSION_KEY = 'dingbantongshi.cloud.admin.v1';

export interface CloudSession {
  baseUrl: string;
  token: string;
  refreshToken?: string;
  tenantId: string;
  tenantName: string;
  deviceId: string;
  licenseState: string;
  plan: string;
  expiresAt: string;
  licenseToken?: string;
  publicKeyRaw?: string;
}

export interface CloudAdminSession {
  baseUrl: string;
  token: string;
  refreshToken?: string;
  user: { id: string; name: string; email: string; role: string };
  tenant: { id: string; name: string };
  contentPublicKeyRaw?: string;
}

export interface OrgLicense {
  id: string;
  plan: string;
  seats: number;
  activationCode: string;
  expiresAt: string;
  graceDays: number;
  status: string;
  state: string;
}

export interface OrgOverview {
  tenant: { id: string; name: string; status: string };
  members: number;
  devices: number;
  pendingDevices: number;
  runs: number;
  failedRuns: number;
  license: OrgLicense | null;
}

export interface OrgMember {
  id: string;
  email: string;
  name: string;
  role: string;
  department?: string;
  customRoleId?: string;
  status: string;
}

export interface OrgDevice {
  id: string;
  tenantId: string;
  userId: string;
  name: string;
  version: string;
  status: string;
  lastSeenAt: string | null;
  createdAt: string;
}

export interface OrgSummary {
  id: string;
  taskName: string;
  status: 'success' | 'failed' | 'cancelled';
  startedAt: string;
  durationMs: number;
  trigger: string;
  errorCode: string | null;
}

export interface OrgContent {
  id: string;
  tenantId?: string | null;
  name: string;
  type: string;
  version: string;
  publishedAt: string;
  payload?: unknown;
  signature?: string;
  sha256?: string;
}

export interface OrgAuditEvent {
  id: string;
  actor: string;
  action: string;
  target: string;
  createdAt: string;
  details: Record<string, unknown>;
}

export interface OrgWorkQueue {
  id: string;
  tenantId: string;
  name: string;
  description: string;
  robotGroupId: string | null;
  requiredCapabilities: string[];
  requiredMinVersion: string;
  status: 'active' | 'paused';
  createdBy: string;
  createdAt: string;
  stats: {
    total: number;
    pending: number;
    processing: number;
    success: number;
    failed: number;
    deadLetter: number;
  };
}

export interface OrgQueueItem {
  id: string;
  tenantId: string;
  queueId: string;
  status: 'pending' | 'processing' | 'success' | 'failed' | 'cancelled' | 'dead_letter';
  priority: number;
  payload: Record<string, unknown>;
  reference: string | null;
  attempts: number;
  maxAttempts: number;
  robotId: string | null;
  leaseExpiresAt: string | null;
  lastError: string | null;
  result: unknown;
  createdBy: string;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  updatedAt: string;
}

export interface OrgRobotGroup {
  id: string;
  tenantId: string;
  name: string;
  description: string;
  createdAt: string;
}

export interface OrgSharedElement {
  id: string;
  tenantId: string;
  name: string;
  kind: 'web' | 'desktop' | 'mobile';
  description: string;
  strategies: string[];
  screenshot?: string;
  createdBy: string;
  createdAt: string;
  updatedBy: string;
  updatedAt: string;
}

export type ReleaseEnvironment = 'dev' | 'test' | 'prod';
export type ReleaseStatus =
  'pending' | 'approved' | 'rejected' | 'canary' | 'deployed' | 'superseded';

export interface OrgSloConfig {
  tenantId: string;
  successRateTarget: number;
  p95DurationMs: number;
  maxQueueWaitMs: number;
  webhookUrl: string;
  webhookSecretConfigured: boolean;
  enabled: boolean;
  alertCooldownMs: number;
  lastAlertAt: string | null;
  lastAlertFingerprint: string | null;
  lastAlertStatus: 'sent' | 'failed' | null;
  lastAlertError: string | null;
  updatedAt: string;
  updatedBy: string;
}

export interface OrgSloAlert {
  code: 'success_rate' | 'p95_duration' | 'queue_wait' | 'dead_letter' | 'pending_redaction';
  severity: 'warning' | 'breach';
  actual: number;
  target: number;
}

export interface OrgMetrics {
  window: { from: string; to: string };
  runs: {
    total: number;
    success: number;
    failed: number;
    cancelled: number;
    successRate: number;
    p50DurationMs: number;
    p95DurationMs: number;
  };
  queue: {
    total: number;
    pending: number;
    processing: number;
    success: number;
    failed: number;
    deadLetter: number;
    averageWaitMs: number;
    maxWaitMs: number;
  };
  robots: {
    total: number;
    online: number;
    busy: number;
    draining: number;
    offline: number;
    disabled: number;
  };
  evidence: { total: number; bytes: number; pendingRedaction: number };
  topErrors: Array<{ code: string; count: number }>;
  daily: Array<{
    date: string;
    runs: number;
    successRate: number;
    averageDurationMs: number;
  }>;
  slo: Array<{
    key: OrgSloAlert['code'];
    actual: number;
    target: number;
    status: 'pass' | 'warn' | 'breach' | 'unknown';
  }>;
  alerts: OrgSloAlert[];
}

export interface OrgRelease {
  id: string;
  tenantId: string;
  workflowId: string;
  workflowName: string;
  environment: ReleaseEnvironment;
  version: number;
  status: ReleaseStatus;
  rolloutPercent: number;
  payload: Record<string, unknown>;
  checksum: string;
  notes: string;
  requestedBy: string;
  requestedAt: string;
  approvedBy: string | null;
  approvedAt: string | null;
  rejectedBy: string | null;
  rejectedAt: string | null;
  deployedBy: string | null;
  deployedAt: string | null;
  rollbackOf: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface OrgRobot {
  id: string;
  tenantId: string;
  name: string;
  deviceId: string | null;
  groupId: string | null;
  status: 'online' | 'offline' | 'busy' | 'disabled' | 'draining';
  version: string;
  capabilities: string[];
  lastHeartbeatAt: string | null;
  draining: boolean;
  createdAt: string;
}

export interface OrgRolePolicy {
  role: string;
  permissions: string[];
  defaultPermissions: string[];
  customized: boolean;
  updatedAt: string | null;
  updatedBy: string | null;
}

export interface OrgUserPermissions {
  userId: string;
  role: string;
  allow: string[];
  deny: string[];
  effective: string[];
}

export interface OrgSsoConfig {
  tenantId: string;
  enabled: boolean;
  issuer: string;
  clientId: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  userinfoEndpoint: string;
  scopes: string;
  allowedDomains: string[];
  defaultRole: string;
  autoCreateUsers: boolean;
  hasClientSecret: boolean;
  updatedAt: string;
  updatedBy: string;
}

export interface CrashReportSummary {
  id: string;
  source: string;
  version: string;
  occurredAt: string;
  errorCode?: string | null;
}

export interface CloudDraft {
  id: string;
  tenantId: string;
  name: string;
  version: number;
  updatedAt: string;
  updatedBy: string;
  payload: Record<string, unknown>;
}

export interface CloudDraftList {
  serverTime: string;
  items: CloudDraft[];
}

export type DraftPushResult =
  { conflict: false; draft: CloudDraft } | { conflict: true; draft: CloudDraft | null };

export interface CloudStatus {
  executionAllowed: boolean;
  tenantStatus: string;
  license: {
    state: string;
    plan: string;
    expiresAt: string;
    seats: number;
    activationCode: string;
  } | null;
  device: { id: string; status: string; name: string } | null;
}

export interface ActivationResult {
  session: CloudSession;
  status: CloudStatus;
}

interface ApiErrorBody {
  error?: { code?: string; message?: string };
}

class CloudRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly payload?: unknown,
  ) {
    super(message);
    this.name = 'CloudRequestError';
  }
}

function normalizeBaseUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  const url = new URL(trimmed);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(t('ui.cloud.cloudClientTs.theCloudAddressMustStartWithHttpOr'));
  }
  return trimmed;
}

async function request<T>(
  baseUrl: string,
  path: string,
  options: { method?: string; token?: string; body?: unknown } = {},
): Promise<T> {
  const response = await fetch(`${normalizeBaseUrl(baseUrl)}${path}`, {
    method: options.method ?? 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });

  if (response.status === 204) {
    return undefined as T;
  }
  const payload = (await response.json().catch(() => ({}))) as ApiErrorBody & T;
  if (!response.ok) {
    throw new CloudRequestError(
      payload.error?.message ??
        t('ui.cloud.cloudClientTs.cloudRequestFailed', { status: response.status }),
      response.status,
      payload,
    );
  }
  return payload;
}

interface RefreshableSession {
  baseUrl: string;
  token: string;
  refreshToken?: string;
}

async function refreshSession<S extends RefreshableSession>(
  session: S,
  persist: (session: S) => void,
): Promise<void> {
  if (!session.refreshToken) {
    throw new Error(t('ui.cloud.cloudClientTs.theCloudSessionHasExpiredPleaseLogIn'));
  }
  const response = await request<{ token: string; refreshToken: string }>(
    session.baseUrl,
    '/v1/auth/refresh',
    {
      method: 'POST',
      body: { refreshToken: session.refreshToken },
    },
  );
  session.token = response.token;
  session.refreshToken = response.refreshToken;
  persist(session);
}

async function authedRequest<T, S extends RefreshableSession>(
  session: S,
  path: string,
  options: { method?: string; body?: unknown },
  persist: (session: S) => void,
): Promise<T> {
  try {
    return await request<T>(session.baseUrl, path, { ...options, token: session.token });
  } catch (error) {
    if (!(error instanceof CloudRequestError) || error.status !== 401) {
      throw error;
    }
    await refreshSession(session, persist);
    return request<T>(session.baseUrl, path, { ...options, token: session.token });
  }
}

export function loadCloudSession(): CloudSession | null {
  try {
    const text = localStorage.getItem(SESSION_KEY);
    return text ? (JSON.parse(text) as CloudSession) : null;
  } catch {
    return null;
  }
}

export const DEFAULT_CLOUD_BASE_URL = 'http://127.0.0.1:8788';

export function resolveCloudBaseUrl(): string {
  return (loadCloudSession()?.baseUrl?.trim() || DEFAULT_CLOUD_BASE_URL).replace(/\/+$/, '');
}

export function saveCloudSession(session: CloudSession): void {
  localStorage.setItem(SESSION_KEY, JSON.stringify(session));
}

export function clearCloudSession(): void {
  localStorage.removeItem(SESSION_KEY);
}

export function loadAdminSession(): CloudAdminSession | null {
  try {
    const text = localStorage.getItem(ADMIN_SESSION_KEY);
    return text ? (JSON.parse(text) as CloudAdminSession) : null;
  } catch {
    return null;
  }
}

export function saveAdminSession(session: CloudAdminSession): void {
  localStorage.setItem(ADMIN_SESSION_KEY, JSON.stringify(session));
}

export function clearAdminSession(): void {
  localStorage.removeItem(ADMIN_SESSION_KEY);
}

export type AdminLoginResult =
  { mfaRequired: true; email: string } | { mfaRequired: false; session: CloudAdminSession };

export async function loginCloudAdmin(
  baseUrl: string,
  email: string,
  password: string,
  totpCode?: string,
): Promise<AdminLoginResult> {
  const response = await request<{
    mfaRequired?: boolean;
    token?: string;
    refreshToken?: string;
    user?: { id: string; name: string; email: string; role: string };
    tenant?: { id: string; name: string };
    contentPublicKeyRaw?: string;
  }>(baseUrl, '/v1/auth/login', {
    method: 'POST',
    body: { email, password, ...(totpCode ? { totpCode } : {}) },
  });
  if (response.mfaRequired) {
    return { mfaRequired: true, email };
  }
  if (!response.token || !response.user || !response.tenant) {
    throw new Error(t('ui.cloud.cloudClientTs.theLoginInformationReturnedByTheCloudIs'));
  }
  if (response.user.role === 'platform_admin') {
    throw new Error(t('ui.cloud.cloudClientTs.platformAdministratorsShouldLogInToThePlatform'));
  }
  const session: CloudAdminSession = {
    baseUrl: normalizeBaseUrl(baseUrl),
    token: response.token,
    refreshToken: response.refreshToken,
    user: response.user,
    tenant: response.tenant,
    ...(response.contentPublicKeyRaw ? { contentPublicKeyRaw: response.contentPublicKeyRaw } : {}),
  };
  saveAdminSession(session);
  return { mfaRequired: false, session };
}

async function adminRequest<T>(
  session: CloudAdminSession,
  path: string,
  options: { method?: string; body?: unknown } = {},
): Promise<T> {
  return authedRequest<T, CloudAdminSession>(session, path, options, saveAdminSession);
}

export async function changePassword(
  session: CloudAdminSession,
  currentPassword: string,
  newPassword: string,
): Promise<{ ok: boolean }> {
  return adminRequest<{ ok: boolean }>(session, '/v1/auth/password', {
    method: 'POST',
    body: { currentPassword, newPassword },
  });
}

export interface TotpStatus {
  enabled: boolean;
  pending: boolean;
  recoveryCodesRemaining: number;
}

export async function fetchTotpStatus(session: CloudAdminSession): Promise<TotpStatus> {
  return adminRequest<TotpStatus>(session, '/v1/auth/totp');
}

export async function setupTotp(
  session: CloudAdminSession,
): Promise<{ secret: string; otpauthUrl: string }> {
  return adminRequest<{ secret: string; otpauthUrl: string }>(session, '/v1/auth/totp/setup', {
    method: 'POST',
  });
}

export async function enableTotp(
  session: CloudAdminSession,
  code: string,
): Promise<{ enabled: boolean; recoveryCodes: string[] }> {
  return adminRequest<{ enabled: boolean; recoveryCodes: string[] }>(
    session,
    '/v1/auth/totp/enable',
    { method: 'POST', body: { code } },
  );
}

export async function disableTotp(
  session: CloudAdminSession,
  code: string,
): Promise<{ enabled: boolean }> {
  return adminRequest<{ enabled: boolean }>(session, '/v1/auth/totp/disable', {
    method: 'POST',
    body: { code },
  });
}

export async function fetchOrgOverview(session: CloudAdminSession): Promise<OrgOverview> {
  return adminRequest<OrgOverview>(session, '/v1/org/summary');
}

export interface OrgCustomRole {
  id: string;
  tenantId: string;
  name: string;
  description?: string;
  permissions: string[];
  createdAt: string;
  updatedAt: string;
}

export async function fetchOrgCustomRoles(session: CloudAdminSession): Promise<OrgCustomRole[]> {
  return adminRequest<OrgCustomRole[]>(session, '/v1/org/custom-roles');
}

export async function createOrgCustomRole(
  session: CloudAdminSession,
  input: { name: string; description?: string; permissions: string[] },
): Promise<OrgCustomRole> {
  return adminRequest<OrgCustomRole>(session, '/v1/org/custom-roles', {
    method: 'POST',
    body: input,
  });
}

export async function updateOrgCustomRole(
  session: CloudAdminSession,
  roleId: string,
  input: { name: string; description?: string; permissions: string[] },
): Promise<OrgCustomRole> {
  return adminRequest<OrgCustomRole>(session, `/v1/org/custom-roles/${roleId}`, {
    method: 'PUT',
    body: input,
  });
}

export async function deleteOrgCustomRole(
  session: CloudAdminSession,
  roleId: string,
): Promise<{ ok: boolean }> {
  return adminRequest<{ ok: boolean }>(session, `/v1/org/custom-roles/${roleId}`, {
    method: 'DELETE',
  });
}

export async function fetchOrgMembers(session: CloudAdminSession): Promise<OrgMember[]> {
  return adminRequest<OrgMember[]>(session, '/v1/org/members');
}

export async function updateOrgMember(
  session: CloudAdminSession,
  memberId: string,
  input: {
    role?: string;
    status?: 'active' | 'disabled';
    department?: string;
    customRoleId?: string | null;
  },
): Promise<OrgMember> {
  return adminRequest<OrgMember>(session, `/v1/org/members/${memberId}`, {
    method: 'PATCH',
    body: input,
  });
}

export async function resetOrgMemberPassword(
  session: CloudAdminSession,
  memberId: string,
): Promise<{ passwordSetupToken: string; totpCleared: boolean }> {
  return adminRequest<{ passwordSetupToken: string; totpCleared: boolean }>(
    session,
    `/v1/org/members/${memberId}/reset-password`,
    { method: 'POST' },
  );
}

export async function fetchOrgDevices(session: CloudAdminSession): Promise<OrgDevice[]> {
  return adminRequest<OrgDevice[]>(session, '/v1/org/devices');
}

export async function fetchOrgSummaries(session: CloudAdminSession): Promise<OrgSummary[]> {
  return adminRequest<OrgSummary[]>(session, '/v1/org/summaries');
}

export interface OrgArtifact {
  id: string;
  tenantId: string;
  deviceId: string;
  summaryId: string | null;
  kind: 'screenshot' | 'diagnostic' | 'other';
  idempotencyKey?: string | null;
  redaction: 'none' | 'pending' | 'redacted';
  redactedAt: string | null;
  redactedBy: string | null;
  filename: string;
  contentType: string;
  size: number;
  sha256: string;
  createdAt: string;
}

export async function fetchOrgArtifacts(
  session: CloudAdminSession,
  filters: {
    kind?: string;
    deviceId?: string;
    summaryId?: string;
    redaction?: string;
    q?: string;
    limit?: number;
  } = {},
): Promise<OrgArtifact[]> {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined && value !== '') query.set(key, String(value));
  }
  const suffix = query.toString() ? `?${query.toString()}` : '';
  return adminRequest<OrgArtifact[]>(session, `/v1/org/artifacts${suffix}`);
}

export async function setOrgArtifactRedaction(
  session: CloudAdminSession,
  artifactId: string,
  status: 'none' | 'pending' | 'redacted',
): Promise<OrgArtifact> {
  return adminRequest<OrgArtifact>(session, `/v1/org/artifacts/${artifactId}/redaction`, {
    method: 'POST',
    body: { status },
  });
}

export async function deleteOrgArtifact(
  session: CloudAdminSession,
  artifactId: string,
): Promise<void> {
  await adminRequest<{ deleted: boolean }>(session, `/v1/org/artifacts/${artifactId}`, {
    method: 'DELETE',
  });
}

export async function fetchOrgArtifactAudit(
  session: CloudAdminSession,
  artifactId: string,
): Promise<OrgAuditEvent[]> {
  return adminRequest<OrgAuditEvent[]>(session, `/v1/org/artifacts/${artifactId}/audit`);
}

export async function fetchEvidenceRetention(
  session: CloudAdminSession,
): Promise<{ retentionDays: number; defaultDays: number }> {
  return adminRequest<{ retentionDays: number; defaultDays: number }>(
    session,
    '/v1/org/evidence/retention',
  );
}

export async function updateEvidenceRetention(
  session: CloudAdminSession,
  retentionDays: number,
): Promise<{ retentionDays: number; defaultDays: number }> {
  return adminRequest<{ retentionDays: number; defaultDays: number }>(
    session,
    '/v1/org/evidence/retention',
    { method: 'PUT', body: { retentionDays } },
  );
}

export async function downloadOrgArtifact(
  session: CloudAdminSession,
  artifactId: string,
): Promise<{ dataBase64: string; contentType: string }> {
  const response = await fetch(
    `${session.baseUrl.replace(/\/+$/, '')}/v1/org/artifacts/${encodeURIComponent(artifactId)}`,
    { headers: { Authorization: `Bearer ${session.token}` } },
  );
  if (!response.ok) {
    throw new Error(`download failed: HTTP ${response.status}`);
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  let binary = '';
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return {
    dataBase64: window.btoa(binary),
    contentType: response.headers.get('content-type') ?? 'application/octet-stream',
  };
}

export async function fetchOrgContent(session: CloudAdminSession): Promise<OrgContent[]> {
  return adminRequest<OrgContent[]>(session, '/v1/org/content');
}

export async function publishOrgContent(
  session: CloudAdminSession,
  input: { name: string; type: 'template'; version: string; payload: unknown },
): Promise<OrgContent> {
  return adminRequest<OrgContent>(session, '/v1/org/content', {
    method: 'POST',
    body: input,
  });
}

export async function fetchOrgAudit(session: CloudAdminSession): Promise<OrgAuditEvent[]> {
  return adminRequest<OrgAuditEvent[]>(session, '/v1/org/audit');
}

export async function fetchOrgAuditCsv(
  session: CloudAdminSession,
  retried = false,
): Promise<string> {
  const response = await fetch(`${normalizeBaseUrl(session.baseUrl)}/v1/org/audit/export`, {
    headers: { Authorization: `Bearer ${session.token}` },
  });
  if (response.status === 401 && !retried && session.refreshToken) {
    await refreshSession(session, saveAdminSession);
    return fetchOrgAuditCsv(session, true);
  }
  if (!response.ok) {
    throw new Error(t('ui.cloud.cloudClientTs.exportAuditFailed', { status: response.status }));
  }
  return response.text();
}

export async function fetchOrgQueues(session: CloudAdminSession): Promise<OrgWorkQueue[]> {
  return adminRequest<OrgWorkQueue[]>(session, '/v1/org/queues');
}

export async function createOrgQueue(
  session: CloudAdminSession,
  input: {
    name: string;
    description?: string;
    robotGroupId?: string | null;
    requiredCapabilities?: string[];
    requiredMinVersion?: string;
  },
): Promise<OrgWorkQueue> {
  return adminRequest<OrgWorkQueue>(session, '/v1/org/queues', {
    method: 'POST',
    body: input,
  });
}

export async function retryOrgQueueItem(
  session: CloudAdminSession,
  itemId: string,
): Promise<OrgQueueItem> {
  return adminRequest<OrgQueueItem>(session, `/v1/org/queue-items/${itemId}/retry`, {
    method: 'POST',
    body: {},
  });
}

export async function changeOrgQueueStatus(
  session: CloudAdminSession,
  queueId: string,
  status: 'active' | 'paused',
): Promise<OrgWorkQueue> {
  return adminRequest<OrgWorkQueue>(session, `/v1/org/queues/${queueId}/status`, {
    method: 'POST',
    body: { status },
  });
}

export async function fetchOrgQueueItems(
  session: CloudAdminSession,
  queueId: string,
  status?: OrgQueueItem['status'],
): Promise<OrgQueueItem[]> {
  const suffix = status ? `?status=${encodeURIComponent(status)}` : '';
  return adminRequest<OrgQueueItem[]>(session, `/v1/org/queues/${queueId}/items${suffix}`);
}

export async function addOrgQueueItem(
  session: CloudAdminSession,
  queueId: string,
  input: {
    payload: Record<string, unknown>;
    reference?: string;
    priority?: number;
    maxAttempts?: number;
  },
): Promise<OrgQueueItem> {
  return adminRequest<OrgQueueItem>(session, `/v1/org/queues/${queueId}/items`, {
    method: 'POST',
    body: input,
  });
}

export async function claimOrgQueueItem(
  session: CloudAdminSession,
  queueId: string,
  robotId?: string,
): Promise<OrgQueueItem | null> {
  const response = await fetch(
    `${normalizeBaseUrl(session.baseUrl)}/v1/org/queues/${queueId}/claim`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${session.token}`,
      },
      body: JSON.stringify(robotId ? { robotId } : {}),
    },
  );
  if (response.status === 204) {
    return null;
  }
  const payload = (await response.json().catch(() => ({}))) as ApiErrorBody & OrgQueueItem;
  if (!response.ok) {
    throw new CloudRequestError(
      payload.error?.message ??
        t('ui.cloud.cloudClientTs.failedToClaimQueueItem', { status: response.status }),
      response.status,
      payload,
    );
  }
  return payload;
}

export async function completeOrgQueueItem(
  session: CloudAdminSession,
  itemId: string,
  input: { status: 'success' | 'failed' | 'cancelled'; result?: unknown; error?: string },
): Promise<OrgQueueItem> {
  return adminRequest<OrgQueueItem>(session, `/v1/org/queue-items/${itemId}/complete`, {
    method: 'POST',
    body: input,
  });
}

export async function cancelOrgQueueItem(
  session: CloudAdminSession,
  itemId: string,
): Promise<OrgQueueItem> {
  return adminRequest<OrgQueueItem>(session, `/v1/org/queue-items/${itemId}/cancel`, {
    method: 'POST',
    body: {},
  });
}

export async function fetchOrgRobotGroups(session: CloudAdminSession): Promise<OrgRobotGroup[]> {
  return adminRequest<OrgRobotGroup[]>(session, '/v1/org/robot-groups');
}

export async function createOrgRobotGroup(
  session: CloudAdminSession,
  input: { name: string; description?: string },
): Promise<OrgRobotGroup> {
  return adminRequest<OrgRobotGroup>(session, '/v1/org/robot-groups', {
    method: 'POST',
    body: input,
  });
}

export async function fetchOrgRobots(session: CloudAdminSession): Promise<OrgRobot[]> {
  return adminRequest<OrgRobot[]>(session, '/v1/org/robots');
}

export async function createOrgRobot(
  session: CloudAdminSession,
  input: {
    name: string;
    deviceId?: string;
    groupId?: string;
    version?: string;
    capabilities?: string[];
  },
): Promise<OrgRobot> {
  return adminRequest<OrgRobot>(session, '/v1/org/robots', {
    method: 'POST',
    body: input,
  });
}

export async function heartbeatOrgRobot(
  session: CloudAdminSession,
  robotId: string,
  input: { status: 'online' | 'busy' | 'offline'; version?: string; capabilities?: string[] },
): Promise<OrgRobot> {
  return adminRequest<OrgRobot>(session, `/v1/org/robots/${robotId}/heartbeat`, {
    method: 'POST',
    body: input,
  });
}

export async function changeOrgRobotStatus(
  session: CloudAdminSession,
  robotId: string,
  status: 'online' | 'offline' | 'disabled',
): Promise<OrgRobot> {
  return adminRequest<OrgRobot>(session, `/v1/org/robots/${robotId}/status`, {
    method: 'POST',
    body: { status },
  });
}

export async function setOrgRobotDraining(
  session: CloudAdminSession,
  robotId: string,
  draining: boolean,
): Promise<OrgRobot> {
  return adminRequest<OrgRobot>(session, `/v1/org/robots/${robotId}/drain`, {
    method: 'POST',
    body: { draining },
  });
}

export async function fetchOrgMetrics(session: CloudAdminSession, days = 7): Promise<OrgMetrics> {
  const query = new URLSearchParams({
    from: new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString(),
    to: new Date().toISOString(),
  });
  return adminRequest<OrgMetrics>(session, `/v1/org/metrics?${query.toString()}`);
}

export async function fetchOrgSlo(session: CloudAdminSession): Promise<OrgSloConfig> {
  return adminRequest<OrgSloConfig>(session, '/v1/org/slo');
}

export async function updateOrgSlo(
  session: CloudAdminSession,
  input: {
    successRateTarget: number;
    p95DurationMs: number;
    maxQueueWaitMs: number;
    webhookUrl: string;
    webhookSecret?: string;
    enabled: boolean;
    alertCooldownMs: number;
  },
): Promise<OrgSloConfig> {
  return adminRequest<OrgSloConfig>(session, '/v1/org/slo', {
    method: 'PUT',
    body: input,
  });
}

export async function evaluateOrgSlo(session: CloudAdminSession): Promise<{
  metrics: OrgMetrics;
  alertDelivery: { sent: boolean; attempts?: number; status?: number; error?: string };
  config: OrgSloConfig;
}> {
  return adminRequest<{
    metrics: OrgMetrics;
    alertDelivery: { sent: boolean; attempts?: number; status?: number; error?: string };
    config: OrgSloConfig;
  }>(session, '/v1/org/slo/evaluate', { method: 'POST', body: {} });
}

export async function fetchOrgReleases(
  session: CloudAdminSession,
  filters: { workflowId?: string; environment?: ReleaseEnvironment; status?: ReleaseStatus } = {},
): Promise<OrgRelease[]> {
  const query = new URLSearchParams();
  if (filters.workflowId) query.set('workflowId', filters.workflowId);
  if (filters.environment) query.set('environment', filters.environment);
  if (filters.status) query.set('status', filters.status);
  const suffix = query.toString() ? `?${query.toString()}` : '';
  return adminRequest<OrgRelease[]>(session, `/v1/org/releases${suffix}`);
}

export async function createOrgRelease(
  session: CloudAdminSession,
  input: {
    workflowId: string;
    workflowName: string;
    environment: ReleaseEnvironment;
    payload: Record<string, unknown>;
    notes?: string;
  },
): Promise<OrgRelease> {
  return adminRequest<OrgRelease>(session, '/v1/org/releases', {
    method: 'POST',
    body: input,
  });
}

export async function approveOrgRelease(
  session: CloudAdminSession,
  releaseId: string,
  notes?: string,
): Promise<OrgRelease> {
  return adminRequest<OrgRelease>(session, `/v1/org/releases/${releaseId}/approve`, {
    method: 'POST',
    body: { notes },
  });
}

export async function rejectOrgRelease(
  session: CloudAdminSession,
  releaseId: string,
  notes?: string,
): Promise<OrgRelease> {
  return adminRequest<OrgRelease>(session, `/v1/org/releases/${releaseId}/reject`, {
    method: 'POST',
    body: { notes },
  });
}

export async function deployOrgRelease(
  session: CloudAdminSession,
  releaseId: string,
  canaryPercent?: number,
): Promise<OrgRelease> {
  return adminRequest<OrgRelease>(session, `/v1/org/releases/${releaseId}/deploy`, {
    method: 'POST',
    body: canaryPercent ? { canaryPercent } : {},
  });
}

export async function fetchActiveOrgRelease(
  session: CloudAdminSession | CloudSession,
  workflowId: string,
  environment: ReleaseEnvironment,
): Promise<{ stable: OrgRelease | null; canary: OrgRelease | null; rolloutPercent: number }> {
  const query = new URLSearchParams({ workflowId, environment });
  const path = `/v1/org/releases/active?${query.toString()}`;
  type ActiveRelease = {
    stable: OrgRelease | null;
    canary: OrgRelease | null;
    rolloutPercent: number;
  };
  return 'user' in session
    ? adminRequest<ActiveRelease>(session, path)
    : authedRequest<ActiveRelease, CloudSession>(session, path, {}, saveCloudSession);
}

export async function rollbackOrgRelease(
  session: CloudAdminSession,
  releaseId: string,
): Promise<OrgRelease> {
  return adminRequest<OrgRelease>(session, `/v1/org/releases/${releaseId}/rollback`, {
    method: 'POST',
    body: {},
  });
}

export async function fetchOrgRoles(session: CloudAdminSession): Promise<OrgRolePolicy[]> {
  return adminRequest<OrgRolePolicy[]>(session, '/v1/org/roles');
}

export async function updateOrgRolePermissions(
  session: CloudAdminSession,
  role: string,
  permissions: string[],
): Promise<OrgRolePolicy> {
  return adminRequest<OrgRolePolicy>(session, `/v1/org/roles/${role}`, {
    method: 'PUT',
    body: { permissions },
  });
}

export async function fetchOrgMemberPermissions(
  session: CloudAdminSession,
  userId: string,
): Promise<OrgUserPermissions> {
  return adminRequest<OrgUserPermissions>(session, `/v1/org/members/${userId}/permissions`);
}

export async function updateOrgMemberPermissions(
  session: CloudAdminSession,
  userId: string,
  input: { allow: string[]; deny: string[] },
): Promise<OrgUserPermissions> {
  return adminRequest<OrgUserPermissions>(session, `/v1/org/members/${userId}/permissions`, {
    method: 'PUT',
    body: input,
  });
}

export async function fetchOrgSso(session: CloudAdminSession): Promise<OrgSsoConfig | null> {
  return adminRequest<OrgSsoConfig | null>(session, '/v1/org/sso');
}

export async function saveOrgSso(
  session: CloudAdminSession,
  input: Partial<OrgSsoConfig> & { clientSecret?: string },
): Promise<OrgSsoConfig> {
  return adminRequest<OrgSsoConfig>(session, '/v1/org/sso', {
    method: 'PUT',
    body: input,
  });
}

export interface OrgLdapConfig {
  tenantId: string;
  enabled: boolean;
  url: string;
  startTls: boolean;
  baseDn: string;
  bindDn: string;
  userFilter: string;
  emailAttribute: string;
  nameAttribute: string;
  groupAttribute: string;
  groupRoleMap: Record<string, string>;
  allowedDomains: string[];
  defaultRole: string;
  autoCreateUsers: boolean;
  hasBindPassword: boolean;
  updatedAt: string;
  updatedBy: string;
}

export async function fetchOrgLdap(session: CloudAdminSession): Promise<OrgLdapConfig | null> {
  return adminRequest<OrgLdapConfig | null>(session, '/v1/org/ldap');
}

export async function saveOrgLdap(
  session: CloudAdminSession,
  input: Partial<OrgLdapConfig> & { bindPassword?: string },
): Promise<OrgLdapConfig> {
  return adminRequest<OrgLdapConfig>(session, '/v1/org/ldap', {
    method: 'PUT',
    body: input,
  });
}

export async function testOrgLdap(
  session: CloudAdminSession,
): Promise<{ ok: boolean; message: string; entries: number }> {
  return adminRequest<{ ok: boolean; message: string; entries: number }>(
    session,
    '/v1/org/ldap/test',
    { method: 'POST' },
  );
}

export interface OrgScimStatus {
  enabled: boolean;
  endpoint: string;
  createdAt: string | null;
  createdBy: string | null;
}

export async function fetchOrgScim(session: CloudAdminSession): Promise<OrgScimStatus> {
  return adminRequest<OrgScimStatus>(session, '/v1/org/scim');
}

export async function issueOrgScimToken(
  session: CloudAdminSession,
): Promise<{ token: string; endpoint: string }> {
  return adminRequest<{ token: string; endpoint: string }>(session, '/v1/org/scim/token', {
    method: 'POST',
  });
}

export async function revokeOrgScimToken(
  session: CloudAdminSession,
): Promise<{ enabled: boolean }> {
  return adminRequest<{ enabled: boolean }>(session, '/v1/org/scim/token', {
    method: 'DELETE',
  });
}

export async function inviteOrgMember(
  session: CloudAdminSession,
  input: { email: string; name: string; role: string; department?: string },
): Promise<{ passwordSetupToken?: string }> {
  return adminRequest<{ passwordSetupToken?: string }>(session, '/v1/org/members/invite', {
    method: 'POST',
    body: input,
  });
}

export async function approveOrgDevice(
  session: CloudAdminSession,
  deviceId: string,
): Promise<OrgDevice> {
  return adminRequest<OrgDevice>(session, `/v1/org/devices/${deviceId}/approve`, {
    method: 'POST',
    body: {},
  });
}

export async function activateCloud(
  baseUrl: string,
  activationCode: string,
  deviceName: string,
): Promise<ActivationResult> {
  const response = await request<{
    token: string;
    refreshToken?: string;
    tenant: { id: string; name: string };
    license: { state: string; plan: string; expiresAt: string };
    device: { id: string; status: string; name: string };
    licenseToken: string;
    publicKeyRaw: string;
  }>(baseUrl, '/v1/auth/activate', {
    method: 'POST',
    body: { activationCode, deviceName },
  });

  const session: CloudSession = {
    baseUrl: normalizeBaseUrl(baseUrl),
    token: response.token,
    refreshToken: response.refreshToken,
    tenantId: response.tenant.id,
    tenantName: response.tenant.name,
    deviceId: response.device.id,
    licenseState: response.license.state,
    plan: response.license.plan,
    expiresAt: response.license.expiresAt,
    licenseToken: response.licenseToken,
    publicKeyRaw: response.publicKeyRaw,
  };
  saveCloudSession(session);

  try {
    return { session, status: await fetchCloudStatus(session) };
  } catch {
    return {
      session,
      status: {
        executionAllowed: false,
        tenantStatus: 'active',
        license: {
          state: response.license.state,
          plan: response.license.plan,
          expiresAt: response.license.expiresAt,
          seats: 0,
          activationCode: '',
        },
        device: response.device,
      },
    };
  }
}

export async function fetchCloudStatus(session: CloudSession): Promise<CloudStatus> {
  return authedRequest<CloudStatus, CloudSession>(
    session,
    '/v1/license/status',
    {},
    saveCloudSession,
  );
}

export async function fetchOrgElements(session: CloudSession): Promise<OrgSharedElement[]> {
  return authedRequest<OrgSharedElement[], CloudSession>(
    session,
    '/v1/org/elements',
    {},
    saveCloudSession,
  );
}

export async function saveOrgElement(
  session: CloudSession,
  element: {
    id: string;
    name: string;
    kind: 'web' | 'desktop' | 'mobile';
    description?: string;
    strategies: string[];
    screenshot?: string;
  },
): Promise<OrgSharedElement> {
  return authedRequest<OrgSharedElement, CloudSession>(
    session,
    `/v1/org/elements/${encodeURIComponent(element.id)}`,
    {
      method: 'PUT',
      body: {
        name: element.name,
        kind: element.kind,
        description: element.description ?? '',
        strategies: element.strategies,
        screenshot: element.screenshot ?? '',
      },
    },
    saveCloudSession,
  );
}

export async function deleteOrgElement(session: CloudSession, elementId: string): Promise<void> {
  await authedRequest<{ ok: boolean }, CloudSession>(
    session,
    `/v1/org/elements/${encodeURIComponent(elementId)}`,
    { method: 'DELETE' },
    saveCloudSession,
  );
}

export async function fetchDeviceQueues(session: CloudSession): Promise<OrgWorkQueue[]> {
  return authedRequest<OrgWorkQueue[], CloudSession>(
    session,
    '/v1/org/queues',
    {},
    saveCloudSession,
  );
}

export async function registerSelfRobot(
  session: CloudSession,
  input: {
    name?: string;
    version?: string;
    capabilities?: string[];
    groupId?: string | null;
  },
): Promise<OrgRobot> {
  return authedRequest<OrgRobot, CloudSession>(
    session,
    '/v1/org/robots/register-self',
    { method: 'POST', body: input },
    saveCloudSession,
  );
}

export async function heartbeatSelfRobot(
  session: CloudSession,
  robotId: string,
  input: { status: 'online' | 'busy' | 'offline'; version?: string; capabilities?: string[] },
): Promise<OrgRobot> {
  return authedRequest<OrgRobot, CloudSession>(
    session,
    `/v1/org/robots/${robotId}/heartbeat`,
    { method: 'POST', body: input },
    saveCloudSession,
  );
}

export async function claimDeviceQueueItem(
  session: CloudSession,
  queueId: string,
  robotId: string,
): Promise<OrgQueueItem | null> {
  const item = await authedRequest<OrgQueueItem, CloudSession>(
    session,
    `/v1/org/queues/${queueId}/claim`,
    { method: 'POST', body: { robotId } },
    saveCloudSession,
  );
  return item ?? null;
}

export async function completeDeviceQueueItem(
  session: CloudSession,
  itemId: string,
  input: { status: 'success' | 'failed' | 'cancelled'; result?: unknown; error?: string },
): Promise<OrgQueueItem> {
  return authedRequest<OrgQueueItem, CloudSession>(
    session,
    `/v1/org/queue-items/${itemId}/complete`,
    { method: 'POST', body: input },
    saveCloudSession,
  );
}

export async function fetchOrgSummary(session: CloudSession): Promise<Record<string, unknown>> {
  return authedRequest<Record<string, unknown>, CloudSession>(
    session,
    '/v1/org/summary',
    {},
    saveCloudSession,
  );
}

export async function fetchCloudDrafts(
  session: CloudSession,
  since?: string,
): Promise<CloudDraftList> {
  const suffix = since ? `?since=${encodeURIComponent(since)}` : '';
  return authedRequest<CloudDraftList, CloudSession>(
    session,
    `/v1/client/drafts${suffix}`,
    {},
    saveCloudSession,
  );
}

export async function openDraftStream(
  session: CloudSession,
  onDraft: (draft: CloudDraft) => void,
  signal: AbortSignal,
): Promise<void> {
  const connect = (): Promise<Response> =>
    fetch(`${normalizeBaseUrl(session.baseUrl)}/v1/client/drafts/stream`, {
      headers: {
        Accept: 'text/event-stream',
        Authorization: `Bearer ${session.token}`,
      },
      signal,
    });

  let response = await connect();
  if (response.status === 401) {
    await refreshSession(session, saveCloudSession);
    response = await connect();
  }
  if (!response.ok || !response.body) {
    throw new Error(
      t('ui.cloud.cloudClientTs.cloudRealTimeConnectionFailed', { status: response.status }),
    );
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        return;
      }
      buffer += decoder.decode(value, { stream: true });
      let boundary = buffer.indexOf('\n\n');
      while (boundary >= 0) {
        const chunk = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        for (const line of chunk.split('\n')) {
          if (!line.startsWith('data:')) {
            continue;
          }
          const data = line.slice(5).trim();
          if (!data) {
            continue;
          }
          try {
            const event = JSON.parse(data) as { type?: string; draft?: CloudDraft };
            if (event.type === 'draft.updated' && event.draft) {
              onDraft(event.draft);
            }
          } catch {
            // Ignore malformed SSE payloads and keep the stream alive.
          }
        }
        boundary = buffer.indexOf('\n\n');
      }
    }
  } finally {
    reader.releaseLock();
  }
}

export async function pushCloudDraft(
  session: CloudSession,
  input: { id: string; name: string; payload: Record<string, unknown> },
  baseVersion: number,
): Promise<DraftPushResult> {
  try {
    const draft = await authedRequest<CloudDraft, CloudSession>(
      session,
      `/v1/client/drafts/${encodeURIComponent(input.id)}`,
      {
        method: 'PUT',
        body: {
          name: input.name,
          payload: input.payload,
          baseVersion,
        },
      },
      saveCloudSession,
    );
    return { conflict: false, draft };
  } catch (error) {
    if (error instanceof CloudRequestError && error.status === 409) {
      const payload = error.payload as { draft?: CloudDraft | null } | undefined;
      return { conflict: true, draft: payload?.draft ?? null };
    }
    throw error;
  }
}

export interface RunArtifact {
  id: string;
  filename: string;
  contentType: string;
  size: number;
  kind: 'screenshot' | 'diagnostic' | 'other';
  createdAt: string;
}

export async function uploadRunArtifact(
  session: CloudSession,
  input: {
    summaryId: string;
    kind: RunArtifact['kind'];
    filename: string;
    contentType: string;
    dataBase64: string;
  },
): Promise<RunArtifact> {
  return authedRequest<RunArtifact, CloudSession>(
    session,
    '/v1/client/artifacts',
    { method: 'POST', body: input },
    saveCloudSession,
  );
}

export async function uploadSummaries(
  session: CloudSession,
  runs: LocalRun[],
): Promise<{ accepted: number; duplicates: number }> {
  const summaries = runs
    .filter((run) => run.summaryStatus === 'pending')
    .map((run) => ({
      id: run.id,
      taskId: run.taskId,
      taskName: run.taskName,
      status: run.status,
      startedAt: run.startedAt,
      durationMs: run.durationMs,
      trigger: run.trigger,
      errorCode: run.error?.code ?? null,
    }));

  if (summaries.length === 0) {
    return { accepted: 0, duplicates: 0 };
  }

  return authedRequest<{ accepted: number; duplicates: number }, CloudSession>(
    session,
    '/v1/summaries',
    {
      method: 'POST',
      body: { summaries },
    },
    saveCloudSession,
  );
}

export async function reportClientSession(session: CloudSession, sessionId: string): Promise<void> {
  await authedRequest<{ ok: boolean }, CloudSession>(
    session,
    '/v1/client/session',
    { method: 'POST', body: { sessionId } },
    saveCloudSession,
  );
}

export async function uploadCrashReports(
  session: CloudSession,
  crashes: CrashReportSummary[],
): Promise<{ accepted: number; duplicates: number }> {
  return authedRequest<{ accepted: number; duplicates: number }, CloudSession>(
    session,
    '/v1/client/crashes',
    { method: 'POST', body: { crashes } },
    saveCloudSession,
  );
}
