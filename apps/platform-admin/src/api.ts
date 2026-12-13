export interface PlatformUser {
  id: string;
  name: string;
  email: string;
  role: string;
}

export interface PlatformSession {
  baseUrl: string;
  token: string;
  refreshToken?: string;
  user: PlatformUser;
}

export interface PlatformOverview {
  tenants: number;
  activeTenants: number;
  devices: number;
  activeLicenses: number;
  runs: number;
  failedRuns: number;
  successRate7d: number | null;
  clientSessions7d: number;
  crashRate: number | null;
}

export interface PlatformLicense {
  id: string;
  tenantId: string;
  plan: string;
  seats: number;
  activationCode: string;
  issuedAt: string;
  expiresAt: string;
  graceDays: number;
  features: string[];
  status: string;
  state: string;
}

export interface PlatformTenant {
  id: string;
  name: string;
  status: string;
  plan: string;
  seats: number;
  members: number;
  devices: number;
  monthlyRunQuota: number;
  apiRateLimitPerMinute: number;
  storageQuotaMb: number;
  artifactRetentionDays?: number;
  createdAt: string;
  license: PlatformLicense | null;
}

export interface PluginListing {
  id: string;
  tenantId: string | null;
  pluginId: string;
  name: string;
  version: string;
  manifest: { permissions?: string[] } & Record<string, unknown>;
  package?: { downloadUrl?: string; sha256?: string };
  publisherId?: string | null;
  submittedBy?: string;
  submittedAt: string;
  status: string;
  reviewNote?: string | null;
}

export interface ConnectorListing {
  id: string;
  tenantId: string | null;
  kind: 'connector' | 'template';
  connectorId: string;
  name: string;
  version: string;
  manifest: Record<string, unknown>;
  tags: string[];
  submittedBy?: string;
  submittedAt: string;
  status: string;
  reviewNote?: string | null;
}

export interface MarketplaceRevocation {
  id: string;
  kind: 'plugin' | 'connector';
  targetId: string;
  version: string | null;
  reason: string;
  revokedAt: string;
  revokedBy: string;
}

export interface PlatformPublisher {
  id: string;
  name: string;
  email: string;
  revenueSharePercent: number;
  status: string;
  downloads: number;
  publisherRevenueCents: number;
  unsettledCents: number;
  payoutNote?: string;
  createdAt: string;
}

export interface PlatformLead {
  id: string;
  name: string;
  email: string;
  company?: string;
  sourcePage: string;
  message?: string;
  createdAt: string;
}

export interface DownloadEvent {
  id: string;
  version: string;
  sourcePage: string;
  source: string;
  utmSource?: string | null;
  referrer?: string | null;
  createdAt: string;
}

export interface PlatformContent {
  id: string;
  tenantId: string | null;
  name: string;
  type: 'template' | 'action_pack' | 'client' | 'workflow';
  version: string;
  payload: unknown;
  publishedAt: string;
  signature: string;
  sha256: string;
}

export interface PlatformDevice {
  id: string;
  tenantId: string;
  userId: string;
  name: string;
  version: string;
  status: string;
  lastSeenAt: string | null;
  createdAt: string;
}

export interface InstanceMetrics {
  cpuPercent: number;
  memoryMb: number;
  diskFreeMb: number;
  queueDepth: number;
  activeRuns: number;
  requestsPerMinute: number;
}

export interface PlatformInstance {
  id: string;
  version: string;
  role: string;
  region: string;
  startedAt: string | null;
  lastHeartbeatAt: string;
  status: 'online' | 'offline';
  metrics: InstanceMetrics;
}

export interface PlatformInstances {
  generatedAt: string;
  offlineAfterMs: number;
  instances: PlatformInstance[];
  totals: {
    total: number;
    online: number;
    offline: number;
    averageCpuPercent: number;
    memoryMb: number;
    queueDepth: number;
    activeRuns: number;
  };
}

export interface CapacityPoint {
  at: string;
  cpuPercent: number;
  memoryMb: number;
  queueDepth: number;
  activeRuns: number;
  samples: number;
}

export interface CapacityTrend {
  generatedAt: string;
  hours: number;
  window: { from: string; to: string; bucketMs: number };
  series: CapacityPoint[];
  byInstance: Array<{
    instanceId: string;
    samples: number;
    averageCpuPercent: number;
    maxCpuPercent: number;
    maxMemoryMb: number;
    maxQueueDepth: number;
    lastSampleAt: string | null;
  }>;
  summary: {
    samples: number;
    instances: number;
    averageCpuPercent: number;
    maxCpuPercent: number;
    maxMemoryMb: number;
    maxQueueDepth: number;
  };
  instances: { total: number; online: number };
}

export interface InstanceLog {
  id: string;
  instanceId: string;
  level: 'debug' | 'info' | 'warn' | 'error';
  message: string;
  at: string;
  fields: Record<string, unknown>;
}

export interface CreateTenantResult {
  tenant: PlatformTenant;
  owner: PlatformUser;
  license: PlatformLicense;
  passwordSetupToken: string;
}

export interface PlatformAuditEvent {
  id: string;
  tenantId?: string | null;
  actor: string;
  action: string;
  target: string;
  details?: unknown;
  createdAt: string;
}

export interface NativeBackupStatus {
  configured: boolean;
  lastBackup?: string | null;
  ageSeconds?: number | null;
  withinRpo?: boolean | null;
  count?: number;
  targets?: { rtoMinutes?: number };
}

const SESSION_KEY = 'dingbantongshi.platform.session.v2';

export function normalizeBaseUrl(value: string): string {
  return value.trim().replace(/\/+$/, '');
}

export function loadSession(): PlatformSession | null {
  try {
    const text = sessionStorage.getItem(SESSION_KEY);
    return text ? (JSON.parse(text) as PlatformSession) : null;
  } catch {
    return null;
  }
}

function saveSession(session: PlatformSession): void {
  sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
}

export function clearSession(): void {
  sessionStorage.removeItem(SESSION_KEY);
}

interface LoginResponse {
  mfaRequired?: boolean;
  token?: string;
  refreshToken?: string;
  user?: PlatformUser;
}

export type LoginResult = { mfaRequired: true } | { mfaRequired: false; session: PlatformSession };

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
  if (!payload.token || !payload.user) {
    throw new Error('云端返回的登录信息不完整。');
  }
  if (payload.user.role !== 'platform_admin') {
    throw new Error('该账号不是平台管理员。');
  }
  const session: PlatformSession = {
    baseUrl: base,
    token: payload.token,
    refreshToken: payload.refreshToken,
    user: payload.user,
  };
  saveSession(session);
  return { mfaRequired: false, session };
}

async function refreshSession(session: PlatformSession): Promise<PlatformSession | null> {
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
  const next: PlatformSession = {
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
  const send = (current: PlatformSession) =>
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

export function fetchOverview(): Promise<PlatformOverview> {
  return request<PlatformOverview>('/v1/admin/overview');
}

export function fetchTenants(): Promise<PlatformTenant[]> {
  return request<PlatformTenant[]>('/v1/admin/tenants');
}

export function createTenant(input: {
  name: string;
  ownerName: string;
  ownerEmail: string;
  plan: string;
  seats: number;
  monthlyRunQuota: number;
  apiRateLimitPerMinute: number;
  storageQuotaMb: number;
}): Promise<CreateTenantResult> {
  return request<CreateTenantResult>('/v1/admin/tenants', { method: 'POST', body: input });
}

export function updateTenantQuotas(
  tenantId: string,
  input: {
    monthlyRunQuota: number;
    apiRateLimitPerMinute: number;
    storageQuotaMb: number;
  },
): Promise<PlatformTenant> {
  return request<PlatformTenant>(`/v1/admin/tenants/${tenantId}/quotas`, {
    method: 'POST',
    body: input,
  });
}

export function changeTenantStatus(
  tenantId: string,
  action: 'suspend' | 'resume',
): Promise<PlatformTenant> {
  return request<PlatformTenant>(`/v1/admin/tenants/${tenantId}/${action}`, {
    method: 'POST',
    body: {},
  });
}

export function fetchLicenses(): Promise<PlatformLicense[]> {
  return request<PlatformLicense[]>('/v1/admin/licenses');
}

export function updateLicenseFeatures(
  licenseId: string,
  features: string[],
): Promise<PlatformLicense> {
  return request<PlatformLicense>(`/v1/admin/licenses/${licenseId}/features`, {
    method: 'POST',
    body: { features },
  });
}

export function revokeLicense(licenseId: string): Promise<PlatformLicense> {
  return request<PlatformLicense>(`/v1/admin/licenses/${licenseId}/revoke`, {
    method: 'POST',
    body: {},
  });
}

export function renewLicense(licenseId: string, expiresAt: string): Promise<PlatformLicense> {
  return request<PlatformLicense>(`/v1/admin/licenses/${licenseId}/renew`, {
    method: 'POST',
    body: { expiresAt },
  });
}

export function fetchDevices(): Promise<PlatformDevice[]> {
  return request<PlatformDevice[]>('/v1/admin/devices');
}

export function forceUnbindDevice(deviceId: string): Promise<PlatformDevice> {
  return request<PlatformDevice>(`/v1/admin/devices/${deviceId}/unbind`, {
    method: 'POST',
    body: {},
  });
}

export function fetchPluginListings(): Promise<PluginListing[]> {
  return request<PluginListing[]>('/v1/admin/marketplace/plugins');
}

export function importPlugin(input: {
  manifest: Record<string, unknown>;
  files: Record<string, string>;
  package: { downloadUrl: string; sha256: string; signature: Record<string, unknown> };
}): Promise<PluginListing> {
  return request<PluginListing>('/v1/admin/marketplace/plugins', {
    method: 'POST',
    body: input,
  });
}

export function reviewPlugin(
  listingId: string,
  decision: 'approve' | 'reject',
  note: string,
): Promise<PluginListing> {
  return request<PluginListing>(`/v1/admin/marketplace/plugins/${listingId}/review`, {
    method: 'POST',
    body: { decision, note },
  });
}

export function revokePlugin(listingId: string, reason: string): Promise<unknown> {
  return request<unknown>(`/v1/admin/marketplace/plugins/${listingId}/revoke`, {
    method: 'POST',
    body: { reason },
  });
}

export function fetchConnectorListings(): Promise<ConnectorListing[]> {
  return request<ConnectorListing[]>('/v1/admin/marketplace/connectors');
}

export function publishConnector(input: {
  kind: 'connector' | 'template';
  manifest: Record<string, unknown>;
  tags: string[];
}): Promise<ConnectorListing> {
  return request<ConnectorListing>('/v1/admin/marketplace/connectors', {
    method: 'POST',
    body: input,
  });
}

export function reviewConnector(
  listingId: string,
  decision: 'approve' | 'reject',
  note: string,
): Promise<ConnectorListing> {
  return request<ConnectorListing>(`/v1/admin/marketplace/connectors/${listingId}/review`, {
    method: 'POST',
    body: { decision, note },
  });
}

export function revokeConnector(listingId: string, reason: string): Promise<unknown> {
  return request<unknown>(`/v1/admin/marketplace/connectors/${listingId}/revoke`, {
    method: 'POST',
    body: { reason },
  });
}

export function fetchRevocations(): Promise<MarketplaceRevocation[]> {
  return request<MarketplaceRevocation[]>('/v1/admin/marketplace/revocations');
}

export function fetchPublishers(): Promise<PlatformPublisher[]> {
  return request<PlatformPublisher[]>('/v1/admin/publishers');
}

export function createPublisher(input: {
  name: string;
  email: string;
  revenueSharePercent: number;
  payoutNote?: string;
}): Promise<PlatformPublisher> {
  return request<PlatformPublisher>('/v1/admin/publishers', { method: 'POST', body: input });
}

export function settlePublisher(publisherId: string): Promise<unknown> {
  return request<unknown>(`/v1/admin/publishers/${publisherId}/settle`, {
    method: 'POST',
    body: {},
  });
}

export function setPublisherStatus(
  publisherId: string,
  status: 'active' | 'suspended',
): Promise<PlatformPublisher> {
  return request<PlatformPublisher>(`/v1/admin/publishers/${publisherId}/status`, {
    method: 'POST',
    body: { status },
  });
}

export function fetchLeads(): Promise<PlatformLead[]> {
  return request<PlatformLead[]>('/v1/admin/leads');
}

export function fetchDownloads(): Promise<DownloadEvent[]> {
  return request<DownloadEvent[]>('/v1/admin/downloads');
}

export function fetchContent(): Promise<PlatformContent[]> {
  return request<PlatformContent[]>('/v1/admin/content');
}

export function publishContent(input: {
  name: string;
  type: PlatformContent['type'];
  version: string;
  tenantId?: string | null;
  payload: unknown;
}): Promise<PlatformContent> {
  return request<PlatformContent>('/v1/admin/content', { method: 'POST', body: input });
}

export function fetchInstances(): Promise<PlatformInstances> {
  return request<PlatformInstances>('/v1/admin/instances');
}

export function fetchCapacity(hours: string): Promise<CapacityTrend> {
  return request<CapacityTrend>(`/v1/admin/capacity?hours=${encodeURIComponent(hours)}`);
}

export function fetchInstanceLogs(input: {
  level?: string;
  instanceId?: string;
  query?: string;
}): Promise<{ logs: InstanceLog[]; total: number; limit: number }> {
  const params = new URLSearchParams({ limit: '200' });
  if (input.level) params.set('level', input.level);
  if (input.instanceId) params.set('instanceId', input.instanceId);
  if (input.query) params.set('q', input.query);
  return request<{ logs: InstanceLog[]; total: number; limit: number }>(
    `/v1/admin/instances/logs?${params.toString()}`,
  );
}

export function fetchBackupSnapshot(): Promise<unknown> {
  return request<unknown>('/v1/admin/backup');
}

export async function exportBillingCsv(): Promise<Blob> {
  const session = loadSession();
  if (!session) {
    throw new Error('登录已失效，请重新登录。');
  }
  const response = await fetch(`${session.baseUrl}/v1/admin/billing/export`, {
    headers: { Authorization: `Bearer ${session.token}` },
  });
  if (!response.ok) {
    throw new Error(`导出失败（${response.status}）`);
  }
  return response.blob();
}

export function runBackupDrill(): Promise<{
  ok: boolean;
  durationMs: number;
  counts?: { tenants?: number; users?: number; artifacts?: number };
  mismatches?: string[];
}> {
  return request('/v1/admin/backup/drill', { method: 'POST', body: {} });
}

export function fetchNativeBackup(): Promise<NativeBackupStatus> {
  return request<NativeBackupStatus>('/v1/admin/backup/native');
}

export function fetchAudit(): Promise<PlatformAuditEvent[]> {
  return request<PlatformAuditEvent[]>('/v1/admin/audit');
}
