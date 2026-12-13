export interface WebUser {
  id: string;
  name: string;
  email: string;
  role: string;
}

export interface WebTenant {
  id: string;
  name: string;
  status?: string;
}

export interface OrgLicense {
  plan: string;
  seats: number;
  expiresAt: string;
  graceDays: number;
  state: string;
  status?: string;
}

export interface Session {
  baseUrl: string;
  token: string;
  refreshToken?: string;
  user: WebUser;
  tenant: WebTenant;
  permissions: string[];
}

export interface OrgOverview {
  tenant: WebTenant;
  members: number;
  devices: number;
  pendingDevices: number;
  runs: number;
  failedRuns: number;
  license: OrgLicense | null;
}

export interface OrgUsage {
  runsThisMonth: number;
  monthlyRunQuota: number;
  apiRateLimitPerMinute: number;
  storageBytes: number;
  storageQuotaBytes: number;
  seats: number;
  seatsUsed: number;
  estimatedMonthlyCost: number;
  currency?: string;
}

export interface OrgAuditEvent {
  id: string;
  actor: string;
  action: string;
  target: string;
  details?: unknown;
  createdAt: string;
}

export interface OrgDevice {
  id: string;
  name: string;
  status: string;
  platform?: string;
  version?: string;
  lastSeenAt?: string | null;
  createdAt?: string;
}

export interface OrgWorkQueue {
  id: string;
  name: string;
  description: string;
  robotGroupId: string | null;
  requiredCapabilities: string[];
  requiredMinVersion: string;
  status: 'active' | 'paused';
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
  queueId: string;
  status: 'pending' | 'processing' | 'success' | 'failed' | 'cancelled' | 'dead_letter';
  priority: number;
  payload: Record<string, unknown>;
  reference: string | null;
  attempts: number;
  maxAttempts: number;
  robotId: string | null;
  lastError: string | null;
  result: unknown;
  createdAt: string;
  updatedAt: string;
}

export interface OrgRobotGroup {
  id: string;
  name: string;
  description: string;
  createdAt: string;
}

export interface OrgRobot {
  id: string;
  name: string;
  deviceId: string | null;
  groupId: string | null;
  status: 'online' | 'offline' | 'busy' | 'disabled' | 'draining';
  version: string;
  capabilities: string[];
  lastHeartbeatAt: string | null;
  draining: boolean;
  targetVersion?: string | null;
  maxConcurrency?: number;
}

export interface OrgMember {
  id: string;
  name: string;
  email: string;
  role: string;
  status: string;
  department?: string;
  customRoleId?: string;
}

export interface OrgRolePolicy {
  role: string;
  permissions: string[];
  defaultPermissions: string[];
  customized: boolean;
  updatedAt: string | null;
  updatedBy: string | null;
}

export interface OrgCustomRole {
  id: string;
  name: string;
  description?: string;
  permissions: string[];
  createdAt: string;
  updatedAt: string;
}

export interface OrgUserPermissions {
  userId: string;
  role: string;
  allow: string[];
  deny: string[];
  effective: string[];
}

export interface OrgSloConfig {
  successRateTarget: number;
  p95DurationMs: number;
  maxQueueWaitMs: number;
  webhookUrl: string;
  webhookSecretConfigured: boolean;
  enabled: boolean;
  alertCooldownMs: number;
  lastAlertAt: string | null;
  lastAlertError: string | null;
  updatedAt: string;
  updatedBy: string;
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
  robots: { total: number; online: number; busy: number };
  evidence: { total: number; bytes: number; pendingRedaction: number };
  topErrors: Array<{ code: string; count: number }>;
  daily: Array<{
    date: string;
    runs: number;
    successRate: number;
    averageDurationMs: number;
  }>;
  slo: Array<{
    key: 'success_rate' | 'p95_duration' | 'queue_wait' | 'dead_letter' | 'pending_redaction';
    actual: number;
    target: number;
    status: 'pass' | 'warn' | 'breach' | 'unknown';
  }>;
  alerts: Array<{
    code: string;
    severity: 'warning' | 'breach';
    actual: number;
    target: number;
  }>;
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

export interface OrgArtifact {
  id: string;
  tenantId: string;
  deviceId: string;
  summaryId: string | null;
  kind: 'screenshot' | 'diagnostic' | 'other';
  redaction: 'none' | 'pending' | 'redacted';
  redactedAt: string | null;
  redactedBy: string | null;
  filename: string;
  contentType: string;
  size: number;
  sha256: string;
  createdAt: string;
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

export type ReleaseEnvironment = 'dev' | 'test' | 'prod';
export type ReleaseStatus =
  'pending' | 'approved' | 'rejected' | 'canary' | 'deployed' | 'superseded';

export interface OrgRelease {
  id: string;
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
}

export interface OrgSharedElement {
  id: string;
  name: string;
  kind: 'web' | 'desktop' | 'mobile';
  description: string;
  strategies: string[];
  createdBy: string;
  createdAt: string;
  updatedBy: string;
  updatedAt: string;
}

export interface OrgRemoteSession {
  id: string;
  robotId: string;
  requestedBy: string;
  approvedBy: string | null;
  status: 'pending' | 'approved' | 'ended' | 'expired';
  reason: string;
  ttlMinutes: number;
  createdAt: string;
  approvedAt: string | null;
  expiresAt: string | null;
  endedAt: string | null;
}

export interface OrgSchedulerLock {
  id: string;
  key: string;
  ownerId: string;
  acquiredAt: string;
  expiresAt: string;
  updatedAt: string;
}

export interface MarketplacePlugin {
  id: string;
  name: string;
  version: string;
  description: string;
  publisher: string;
  status?: string;
  manifest?: { permissions?: string[] };
}

export interface MarketplaceConnector {
  id: string;
  name: string;
  version: string;
  kind: 'connector' | 'template';
  description: string;
  tags: string[];
  publisher: string;
  status?: string;
}

export interface OrgSsoConfig {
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

export interface OrgScimStatus {
  enabled: boolean;
  endpoint: string;
  createdAt: string | null;
  createdBy: string | null;
}

const SESSION_KEY = 'dingbantongshi.console.session.v2';

export function normalizeBaseUrl(value: string): string {
  return value.trim().replace(/\/+$/, '');
}

export function loadSession(): Session | null {
  try {
    const text = sessionStorage.getItem(SESSION_KEY);
    return text ? (JSON.parse(text) as Session) : null;
  } catch {
    return null;
  }
}

function saveSession(session: Session): void {
  sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
}

export function clearSession(): void {
  sessionStorage.removeItem(SESSION_KEY);
}

export function storeSsoSession(baseUrl: string, payload: string): Session | null {
  try {
    const normalized = payload.replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
    const decoded = JSON.parse(
      new TextDecoder().decode(Uint8Array.from(atob(padded), (char) => char.charCodeAt(0))),
    ) as {
      token?: string;
      refreshToken?: string;
      user?: WebUser;
      tenant?: WebTenant;
    };
    if (!decoded.token || !decoded.user || !decoded.tenant) {
      return null;
    }
    const session: Session = {
      baseUrl: normalizeBaseUrl(baseUrl),
      token: decoded.token,
      refreshToken: decoded.refreshToken,
      user: decoded.user,
      tenant: decoded.tenant,
      permissions: [],
    };
    saveSession(session);
    return session;
  } catch {
    return null;
  }
}

interface LoginResponse {
  mfaRequired?: boolean;
  token?: string;
  refreshToken?: string;
  user?: WebUser;
  tenant?: WebTenant;
}

export type LoginResult = { mfaRequired: true } | { mfaRequired: false; session: Session };

export async function login(
  baseUrl: string,
  email: string,
  password: string,
  totpCode?: string,
): Promise<LoginResult> {
  const base = normalizeBaseUrl(baseUrl);
  const response = await fetch(`${base}/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, ...(totpCode ? { totpCode } : {}) }),
  });
  const payload = (await response.json().catch(() => ({}))) as LoginResponse & {
    error?: { message?: string };
  };
  if (!response.ok) {
    throw new Error(payload.error?.message || `登录失败（${response.status}）`);
  }
  if (payload.mfaRequired) {
    return { mfaRequired: true };
  }
  if (!payload.token || !payload.user || !payload.tenant) {
    throw new Error('云端返回的登录信息不完整。');
  }
  if (payload.user.role === 'platform_admin') {
    throw new Error('平台管理员请使用平台运营后台登录。');
  }
  const session: Session = {
    baseUrl: base,
    token: payload.token,
    refreshToken: payload.refreshToken,
    user: payload.user,
    tenant: payload.tenant,
    permissions: [],
  };
  saveSession(session);
  return { mfaRequired: false, session };
}

export async function startSso(baseUrl: string, email: string): Promise<string> {
  const base = normalizeBaseUrl(baseUrl);
  const response = await fetch(`${base}/v1/auth/sso/start`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, returnTo: '/console/' }),
  });
  const payload = (await response.json().catch(() => ({}))) as {
    authorizeUrl?: string;
    error?: { message?: string };
  };
  if (!response.ok || !payload.authorizeUrl) {
    throw new Error(payload.error?.message || `SSO 登录失败（${response.status}）`);
  }
  return payload.authorizeUrl;
}

async function refreshSession(session: Session): Promise<Session | null> {
  if (!session.refreshToken) {
    return null;
  }
  const response = await fetch(`${session.baseUrl}/v1/auth/refresh`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refreshToken: session.refreshToken }),
  });
  if (!response.ok) {
    return null;
  }
  const payload = (await response.json().catch(() => ({}))) as {
    token?: string;
    refreshToken?: string;
  };
  if (!payload.token) {
    return null;
  }
  const next: Session = {
    ...session,
    token: payload.token,
    refreshToken: payload.refreshToken ?? session.refreshToken,
  };
  saveSession(next);
  return next;
}

export async function request<T>(
  path: string,
  options: { method?: string; body?: unknown } = {},
): Promise<T> {
  let session = loadSession();
  if (!session) {
    throw new Error('登录已失效，请重新登录。');
  }
  const send = (current: Session) =>
    fetch(`${current.baseUrl}${path}`, {
      method: options.method ?? 'GET',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${current.token}`,
      },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });

  let response = await send(session);
  if (response.status === 401) {
    const refreshed = await refreshSession(session);
    if (!refreshed) {
      clearSession();
      throw new Error('登录已失效，请重新登录。');
    }
    session = refreshed;
    response = await send(session);
  }
  if (response.status === 204) {
    return null as T;
  }
  const payload = (await response.json().catch(() => ({}))) as T & {
    error?: { message?: string };
  };
  if (!response.ok) {
    if (response.status === 401) {
      clearSession();
    }
    throw new Error(payload.error?.message || `请求失败（${response.status}）`);
  }
  return payload;
}

export async function fetchMe(): Promise<Session> {
  const current = loadSession();
  if (!current) {
    throw new Error('登录已失效，请重新登录。');
  }
  const payload = await request<{
    user: WebUser;
    tenant: WebTenant;
    permissions?: string[];
  }>('/v1/me');
  const next: Session = {
    ...current,
    user: payload.user,
    tenant: payload.tenant,
    permissions: payload.permissions ?? [],
  };
  saveSession(next);
  return next;
}

export function fetchOverview(): Promise<OrgOverview> {
  return request<OrgOverview>('/v1/org/summary');
}

export function fetchUsage(): Promise<OrgUsage> {
  return request<OrgUsage>('/v1/org/usage');
}

export function fetchAudit(): Promise<OrgAuditEvent[]> {
  return request<OrgAuditEvent[]>('/v1/org/audit');
}

export function fetchDevices(): Promise<OrgDevice[]> {
  return request<OrgDevice[]>('/v1/org/devices');
}

export function approveDevice(deviceId: string): Promise<OrgDevice> {
  return request<OrgDevice>(`/v1/org/devices/${deviceId}/approve`, {
    method: 'POST',
    body: {},
  });
}

export function unbindDevice(deviceId: string): Promise<OrgDevice> {
  return request<OrgDevice>(`/v1/org/devices/${deviceId}/unbind`, {
    method: 'POST',
    body: {},
  });
}

export function fetchMembers(): Promise<OrgMember[]> {
  return request<OrgMember[]>('/v1/org/members');
}

export function inviteMember(input: {
  name: string;
  email: string;
  role: string;
  department?: string;
}): Promise<{ passwordSetupToken?: string }> {
  return request<{ passwordSetupToken?: string }>('/v1/org/members/invite', {
    method: 'POST',
    body: input,
  });
}

export function updateMember(
  memberId: string,
  input: {
    role?: string;
    status?: 'active' | 'disabled';
    department?: string;
    customRoleId?: string | null;
  },
): Promise<OrgMember> {
  return request<OrgMember>(`/v1/org/members/${memberId}`, {
    method: 'PATCH',
    body: input,
  });
}

export function resetMemberPassword(
  memberId: string,
): Promise<{ passwordSetupToken: string; totpCleared: boolean }> {
  return request<{ passwordSetupToken: string; totpCleared: boolean }>(
    `/v1/org/members/${memberId}/reset-password`,
    { method: 'POST', body: {} },
  );
}

export function fetchQueues(): Promise<OrgWorkQueue[]> {
  return request<OrgWorkQueue[]>('/v1/org/queues');
}

export function createQueue(input: {
  name: string;
  description?: string;
  robotGroupId?: string | null;
  requiredCapabilities?: string[];
  requiredMinVersion?: string;
}): Promise<OrgWorkQueue> {
  return request<OrgWorkQueue>('/v1/org/queues', { method: 'POST', body: input });
}

export function changeQueueStatus(
  queueId: string,
  status: 'active' | 'paused',
): Promise<OrgWorkQueue> {
  return request<OrgWorkQueue>(`/v1/org/queues/${queueId}/status`, {
    method: 'POST',
    body: { status },
  });
}

export function fetchQueueItems(queueId: string): Promise<OrgQueueItem[]> {
  return request<OrgQueueItem[]>(`/v1/org/queues/${queueId}/items`);
}

export function addQueueItem(
  queueId: string,
  input: {
    payload: Record<string, unknown>;
    reference?: string;
    priority?: number;
  },
): Promise<OrgQueueItem> {
  return request<OrgQueueItem>(`/v1/org/queues/${queueId}/items`, {
    method: 'POST',
    body: input,
  });
}

export function retryQueueItem(itemId: string): Promise<OrgQueueItem> {
  return request<OrgQueueItem>(`/v1/org/queue-items/${itemId}/retry`, {
    method: 'POST',
    body: {},
  });
}

export function cancelQueueItem(itemId: string): Promise<OrgQueueItem> {
  return request<OrgQueueItem>(`/v1/org/queue-items/${itemId}/cancel`, {
    method: 'POST',
    body: {},
  });
}

export function fetchRobotGroups(): Promise<OrgRobotGroup[]> {
  return request<OrgRobotGroup[]>('/v1/org/robot-groups');
}

export function createRobotGroup(input: {
  name: string;
  description?: string;
}): Promise<OrgRobotGroup> {
  return request<OrgRobotGroup>('/v1/org/robot-groups', { method: 'POST', body: input });
}

export function fetchRobots(): Promise<OrgRobot[]> {
  return request<OrgRobot[]>('/v1/org/robots');
}

export function registerRobot(input: {
  name: string;
  deviceId?: string;
  groupId?: string;
  capabilities?: string[];
}): Promise<OrgRobot> {
  return request<OrgRobot>('/v1/org/robots', { method: 'POST', body: input });
}

export function changeRobotStatus(
  robotId: string,
  status: 'online' | 'offline' | 'disabled',
): Promise<OrgRobot> {
  return request<OrgRobot>(`/v1/org/robots/${robotId}/status`, {
    method: 'POST',
    body: { status },
  });
}

export function setRobotDraining(robotId: string, draining: boolean): Promise<OrgRobot> {
  return request<OrgRobot>(`/v1/org/robots/${robotId}/drain`, {
    method: 'POST',
    body: { draining },
  });
}

export function heartbeatRobot(robotId: string): Promise<OrgRobot> {
  return request<OrgRobot>(`/v1/org/robots/${robotId}/heartbeat`, {
    method: 'POST',
    body: { status: 'online' },
  });
}

export function updateRobotPolicy(
  robotId: string,
  input: { targetVersion: string; maxConcurrency: number },
): Promise<OrgRobot> {
  return request<OrgRobot>(`/v1/org/robots/${robotId}/policy`, {
    method: 'POST',
    body: input,
  });
}

export function fetchRoles(): Promise<OrgRolePolicy[]> {
  return request<OrgRolePolicy[]>('/v1/org/roles');
}

export function updateRolePermissions(role: string, permissions: string[]): Promise<OrgRolePolicy> {
  return request<OrgRolePolicy>(`/v1/org/roles/${role}`, {
    method: 'PUT',
    body: { permissions },
  });
}

export function fetchCustomRoles(): Promise<OrgCustomRole[]> {
  return request<OrgCustomRole[]>('/v1/org/custom-roles');
}

export function createCustomRole(input: {
  name: string;
  description?: string;
  permissions: string[];
}): Promise<OrgCustomRole> {
  return request<OrgCustomRole>('/v1/org/custom-roles', { method: 'POST', body: input });
}

export function updateCustomRole(
  roleId: string,
  input: { name: string; description?: string; permissions: string[] },
): Promise<OrgCustomRole> {
  return request<OrgCustomRole>(`/v1/org/custom-roles/${roleId}`, {
    method: 'PUT',
    body: input,
  });
}

export function deleteCustomRole(roleId: string): Promise<{ ok: boolean }> {
  return request<{ ok: boolean }>(`/v1/org/custom-roles/${roleId}`, { method: 'DELETE' });
}

export function fetchMemberPermissions(userId: string): Promise<OrgUserPermissions> {
  return request<OrgUserPermissions>(`/v1/org/members/${userId}/permissions`);
}

export function updateMemberPermissions(
  userId: string,
  input: { allow: string[]; deny: string[] },
): Promise<OrgUserPermissions> {
  return request<OrgUserPermissions>(`/v1/org/members/${userId}/permissions`, {
    method: 'PUT',
    body: input,
  });
}

export function fetchSso(): Promise<OrgSsoConfig | null> {
  return request<OrgSsoConfig | null>('/v1/org/sso');
}

export function saveSso(
  input: Partial<OrgSsoConfig> & { clientSecret?: string },
): Promise<OrgSsoConfig> {
  return request<OrgSsoConfig>('/v1/org/sso', { method: 'PUT', body: input });
}

export function fetchScim(): Promise<OrgScimStatus> {
  return request<OrgScimStatus>('/v1/org/scim');
}

export function issueScimToken(): Promise<{ token: string; endpoint: string }> {
  return request<{ token: string; endpoint: string }>('/v1/org/scim/token', {
    method: 'POST',
    body: {},
  });
}

export function revokeScimToken(): Promise<{ enabled: boolean }> {
  return request<{ enabled: boolean }>('/v1/org/scim/token', { method: 'DELETE' });
}

export function fetchMetrics(days = 7): Promise<OrgMetrics> {
  const from = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  const to = new Date().toISOString();
  return request<OrgMetrics>(
    `/v1/org/metrics?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
  );
}

export function fetchSlo(): Promise<OrgSloConfig> {
  return request<OrgSloConfig>('/v1/org/slo');
}

export function updateSlo(input: {
  successRateTarget: number;
  p95DurationMs: number;
  maxQueueWaitMs: number;
  webhookUrl: string;
  webhookSecret?: string;
  enabled: boolean;
  alertCooldownMs: number;
}): Promise<OrgSloConfig> {
  return request<OrgSloConfig>('/v1/org/slo', { method: 'PUT', body: input });
}

export function evaluateSlo(): Promise<{
  metrics: OrgMetrics;
  alertDelivery: { sent: boolean; error?: string };
  config: OrgSloConfig;
}> {
  return request<{
    metrics: OrgMetrics;
    alertDelivery: { sent: boolean; error?: string };
    config: OrgSloConfig;
  }>('/v1/org/slo/evaluate', { method: 'POST', body: {} });
}

export function fetchSummaries(): Promise<OrgSummary[]> {
  return request<OrgSummary[]>('/v1/org/summaries');
}

export function fetchArtifacts(
  filters: {
    kind?: string;
    redaction?: string;
    q?: string;
  } = {},
): Promise<OrgArtifact[]> {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value) params.set(key, value);
  }
  const suffix = params.toString() ? `?${params.toString()}` : '';
  return request<OrgArtifact[]>(`/v1/org/artifacts${suffix}`);
}

export function setArtifactRedaction(
  artifactId: string,
  status: 'none' | 'pending' | 'redacted',
): Promise<OrgArtifact> {
  return request<OrgArtifact>(`/v1/org/artifacts/${artifactId}/redaction`, {
    method: 'POST',
    body: { status },
  });
}

export async function downloadArtifact(artifactId: string): Promise<Blob> {
  const session = loadSession();
  if (!session) {
    throw new Error('登录已失效，请重新登录。');
  }
  const response = await fetch(`${session.baseUrl}/v1/org/artifacts/${artifactId}`, {
    headers: { Authorization: `Bearer ${session.token}` },
  });
  if (!response.ok) {
    throw new Error(`下载证据失败（${response.status}）`);
  }
  return response.blob();
}

export function deleteArtifact(artifactId: string): Promise<{ deleted: boolean }> {
  return request<{ deleted: boolean }>(`/v1/org/artifacts/${artifactId}`, {
    method: 'DELETE',
  });
}

export function fetchArtifactAudit(artifactId: string): Promise<OrgAuditEvent[]> {
  return request<OrgAuditEvent[]>(`/v1/org/artifacts/${artifactId}/audit`);
}

export function fetchEvidenceRetention(): Promise<{
  retentionDays: number;
  defaultDays: number;
}> {
  return request<{ retentionDays: number; defaultDays: number }>('/v1/org/evidence/retention');
}

export function updateEvidenceRetention(retentionDays: number): Promise<{
  retentionDays: number;
  defaultDays: number;
}> {
  return request<{ retentionDays: number; defaultDays: number }>('/v1/org/evidence/retention', {
    method: 'PUT',
    body: { retentionDays },
  });
}

export function fetchContent(): Promise<OrgContent[]> {
  return request<OrgContent[]>('/v1/org/content');
}

export function publishContent(input: {
  name: string;
  type: string;
  version: string;
  payload: unknown;
}): Promise<OrgContent> {
  return request<OrgContent>('/v1/org/content', { method: 'POST', body: input });
}

export function fetchReleases(
  filters: {
    environment?: ReleaseEnvironment;
    status?: ReleaseStatus;
  } = {},
): Promise<OrgRelease[]> {
  const params = new URLSearchParams();
  if (filters.environment) params.set('environment', filters.environment);
  if (filters.status) params.set('status', filters.status);
  const suffix = params.toString() ? `?${params.toString()}` : '';
  return request<OrgRelease[]>(`/v1/org/releases${suffix}`);
}

export function createRelease(input: {
  workflowId: string;
  workflowName: string;
  environment: ReleaseEnvironment;
  payload: Record<string, unknown>;
  notes?: string;
}): Promise<OrgRelease> {
  return request<OrgRelease>('/v1/org/releases', { method: 'POST', body: input });
}

export function releaseAction(
  releaseId: string,
  action: 'approve' | 'reject' | 'deploy' | 'rollback',
  input: { notes?: string; canaryPercent?: number } = {},
): Promise<OrgRelease> {
  return request<OrgRelease>(`/v1/org/releases/${releaseId}/${action}`, {
    method: 'POST',
    body: input,
  });
}

export function fetchSharedElements(): Promise<OrgSharedElement[]> {
  return request<OrgSharedElement[]>('/v1/org/elements');
}

export function deleteSharedElement(elementId: string): Promise<void> {
  return request<void>(`/v1/org/elements/${elementId}`, { method: 'DELETE' });
}

export function fetchRemoteSessions(): Promise<OrgRemoteSession[]> {
  return request<OrgRemoteSession[]>('/v1/org/remote-sessions');
}

export function remoteSessionAction(
  sessionId: string,
  action: 'approve' | 'end',
): Promise<OrgRemoteSession> {
  return request<OrgRemoteSession>(`/v1/org/remote-sessions/${sessionId}/${action}`, {
    method: 'POST',
    body: {},
  });
}

export function fetchSchedulerLocks(): Promise<OrgSchedulerLock[]> {
  return request<OrgSchedulerLock[]>('/v1/org/scheduler/locks');
}

export function fetchMarketplacePlugins(): Promise<MarketplacePlugin[]> {
  return request<MarketplacePlugin[]>('/v1/org/marketplace/plugins');
}

export function fetchMarketplaceConnectors(): Promise<MarketplaceConnector[]> {
  return request<MarketplaceConnector[]>('/v1/org/marketplace/connectors');
}

export function submitMarketplacePlugin(input: {
  manifest: Record<string, unknown>;
  files: Record<string, string>;
  package: { downloadUrl: string; sha256: string; signature: Record<string, unknown> };
}): Promise<MarketplacePlugin> {
  return request<MarketplacePlugin>('/v1/org/marketplace/plugins', {
    method: 'POST',
    body: input,
  });
}

export function submitMarketplaceConnector(input: {
  kind: 'connector' | 'template';
  manifest: Record<string, unknown>;
  publisher: Record<string, unknown>;
  tags: string[];
}): Promise<MarketplaceConnector> {
  return request<MarketplaceConnector>('/v1/org/marketplace/connectors', {
    method: 'POST',
    body: input,
  });
}

export async function downloadAuditCsv(): Promise<Blob> {
  const session = loadSession();
  if (!session) {
    throw new Error('登录已失效，请重新登录。');
  }
  const response = await fetch(`${session.baseUrl}/v1/org/audit/export`, {
    headers: { Authorization: `Bearer ${session.token}` },
  });
  if (!response.ok) {
    throw new Error(`导出审计失败（${response.status}）`);
  }
  return response.blob();
}
