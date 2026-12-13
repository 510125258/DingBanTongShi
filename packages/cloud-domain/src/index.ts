import { createHash, generateKeyPairSync, sign, verify } from 'node:crypto';

export type Role = 'platform_admin' | 'owner' | 'admin' | 'member' | 'consultant' | 'viewer';

export type Permission =
  | 'org:read'
  | 'member:invite'
  | 'device:approve'
  | 'content:publish'
  | 'release:read'
  | 'release:submit'
  | 'release:approve'
  | 'release:deploy'
  | 'license:read'
  | 'summary:read'
  | 'summary:upload'
  | 'metrics:read'
  | 'slo:manage'
  | 'evidence:manage'
  | 'draft:read'
  | 'draft:write'
  | 'element:read'
  | 'element:write'
  | 'queue:read'
  | 'queue:write'
  | 'queue:consume'
  | 'robot:read'
  | 'robot:manage'
  | 'robot:heartbeat'
  | 'role:read'
  | 'role:manage'
  | 'sso:read'
  | 'sso:manage'
  | 'audit:read'
  | 'admin:manage';

const ROLE_PERMISSIONS: Record<Role, Permission[]> = {
  platform_admin: ['admin:manage'],
  owner: [
    'org:read',
    'member:invite',
    'device:approve',
    'content:publish',
    'release:read',
    'release:submit',
    'release:approve',
    'release:deploy',
    'license:read',
    'summary:read',
    'summary:upload',
    'metrics:read',
    'slo:manage',
    'evidence:manage',
    'draft:read',
    'draft:write',
    'element:read',
    'element:write',
    'queue:read',
    'queue:write',
    'queue:consume',
    'robot:read',
    'robot:manage',
    'robot:heartbeat',
    'role:read',
    'role:manage',
    'sso:read',
    'sso:manage',
    'audit:read',
  ],
  admin: [
    'org:read',
    'member:invite',
    'device:approve',
    'content:publish',
    'release:read',
    'release:submit',
    'release:approve',
    'release:deploy',
    'license:read',
    'summary:read',
    'summary:upload',
    'metrics:read',
    'slo:manage',
    'evidence:manage',
    'draft:read',
    'draft:write',
    'element:read',
    'element:write',
    'queue:read',
    'queue:write',
    'queue:consume',
    'robot:read',
    'robot:manage',
    'robot:heartbeat',
    'role:read',
    'role:manage',
    'sso:read',
    'sso:manage',
    'audit:read',
  ],
  member: [
    'org:read',
    'release:read',
    'release:submit',
    'license:read',
    'summary:read',
    'metrics:read',
    'summary:upload',
    'draft:read',
    'draft:write',
    'element:read',
    'element:write',
    'queue:read',
    'queue:write',
    'queue:consume',
    'robot:read',
    'robot:heartbeat',
    'role:read',
  ],
  consultant: [
    'org:read',
    'content:publish',
    'release:read',
    'release:submit',
    'summary:read',
    'metrics:read',
    'draft:read',
    'draft:write',
    'element:read',
    'element:write',
    'queue:read',
    'queue:write',
    'robot:read',
    'role:read',
  ],
  viewer: [
    'org:read',
    'release:read',
    'summary:read',
    'metrics:read',
    'draft:read',
    'element:read',
    'queue:read',
    'robot:read',
    'role:read',
  ],
};

export function can(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}

export function defaultPermissions(role: Role): Permission[] {
  return [...ROLE_PERMISSIONS[role]];
}

export const ALL_PERMISSIONS: Permission[] = Array.from(
  new Set(Object.values(ROLE_PERMISSIONS).flat()),
);

export interface KeyPairPem {
  publicKeyPem: string;
  privateKeyPem: string;
}

export function generateSigningKeyPair(): KeyPairPem {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return {
    publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  };
}

export function publicKeyRawBase64(publicKeyPem: string): string {
  const der = Buffer.from(
    publicKeyPem
      .replace(/-----BEGIN PUBLIC KEY-----/, '')
      .replace(/-----END PUBLIC KEY-----/, '')
      .replace(/\s+/g, ''),
    'base64',
  );
  if (der.length < 32) {
    throw new Error('PUBLIC_KEY_INVALID');
  }
  return der.subarray(der.length - 32).toString('base64');
}

export function canonicalJson(value: unknown): string {
  if (value === undefined) {
    return 'null';
  }
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`;
}

export function sha256Hex(value: unknown): string {
  return createHash('sha256').update(canonicalJson(value)).digest('hex');
}

export const LICENSE_FEATURES = [
  'cloud.queue',
  'cloud.robots',
  'sso',
  'scim',
  'slo',
  'audit.export',
  'remoteOps',
  'marketplace.publish',
  'connectors.registry',
  'evidence.extended',
] as const;

export type LicenseFeature = (typeof LICENSE_FEATURES)[number];

export function defaultFeaturesForPlan(plan: string): LicenseFeature[] {
  const normalized = plan.toLowerCase();
  if (normalized.includes('community') || normalized.includes('free')) return [];
  if (normalized.includes('team') || normalized.includes('starter')) {
    return ['cloud.queue', 'cloud.robots', 'marketplace.publish', 'connectors.registry'];
  }
  if (normalized.includes('business') || normalized.includes('professional')) {
    return [...LICENSE_FEATURES];
  }
  // Unknown plans keep the historical professional entitlement to avoid a
  // silent regression when a deployment uses a custom plan name.
  return [...LICENSE_FEATURES];
}

export interface LicenseClaims {
  licenseId: string;
  tenantId: string;
  plan: string;
  seats: number;
  deviceId: string;
  issuedAt: string;
  expiresAt: string;
  graceDays: number;
  scopes: string[];
  features: LicenseFeature[];
}

export interface DeploymentLicenseClaims {
  licenseId: string;
  deploymentId: string;
  customer: string;
  issuedAt: string;
  expiresAt: string;
  graceDays: number;
  maxTenants: number;
  maxDevices: number;
  features: LicenseFeature[];
}

export type LicenseState = 'active' | 'grace' | 'expired';

export function licenseState(
  claims: Pick<LicenseClaims, 'expiresAt' | 'graceDays'>,
  now: Date = new Date(),
): LicenseState {
  const expires = new Date(claims.expiresAt).getTime();
  if (Number.isNaN(expires)) {
    return 'expired';
  }
  if (now.getTime() <= expires) {
    return 'active';
  }
  const graceEnds = expires + claims.graceDays * 24 * 60 * 60 * 1000;
  return now.getTime() <= graceEnds ? 'grace' : 'expired';
}

export function signLicense(claims: LicenseClaims, privateKeyPem: string): string {
  const payload = Buffer.from(canonicalJson(claims)).toString('base64url');
  const signature = sign(null, Buffer.from(payload), privateKeyPem).toString('base64url');
  return `${payload}.${signature}`;
}

export function verifyLicense(token: string, publicKeyPem: string): LicenseClaims {
  const [payload, signature] = token.split('.');
  if (!payload || !signature) {
    throw new Error('LICENSE_TOKEN_MALFORMED');
  }
  const valid = verify(
    null,
    Buffer.from(payload),
    publicKeyPem,
    Buffer.from(signature, 'base64url'),
  );
  if (!valid) {
    throw new Error('LICENSE_SIGNATURE_INVALID');
  }
  return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as LicenseClaims;
}

export function signDeploymentLicense(
  claims: DeploymentLicenseClaims,
  privateKeyPem: string,
): string {
  const payload = Buffer.from(canonicalJson(claims)).toString('base64url');
  const signature = sign(null, Buffer.from(payload), privateKeyPem).toString('base64url');
  return `${payload}.${signature}`;
}

export function verifyDeploymentLicense(
  token: string,
  publicKeyPem: string,
): DeploymentLicenseClaims {
  const [payload, signature] = token.split('.');
  if (!payload || !signature) {
    throw new Error('DEPLOYMENT_LICENSE_TOKEN_MALFORMED');
  }
  const valid = verify(
    null,
    Buffer.from(payload),
    publicKeyPem,
    Buffer.from(signature, 'base64url'),
  );
  if (!valid) throw new Error('DEPLOYMENT_LICENSE_SIGNATURE_INVALID');
  return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as DeploymentLicenseClaims;
}

export function deploymentLicenseState(
  claims: DeploymentLicenseClaims,
  now: Date = new Date(),
): LicenseState {
  return licenseState(claims, now);
}

export interface SignedContent<T = unknown> {
  payload: T;
  sha256: string;
  signature: string;
}

export function signContent<T>(payload: T, privateKeyPem: string): SignedContent<T> {
  const canonical = canonicalJson(payload);
  return {
    payload,
    sha256: createHash('sha256').update(canonical).digest('hex'),
    signature: sign(null, Buffer.from(canonical), privateKeyPem).toString('base64url'),
  };
}

export function verifyContent<T>(content: SignedContent<T>, publicKeyPem: string): boolean {
  if (sha256Hex(content.payload) !== content.sha256) {
    return false;
  }
  return verify(
    null,
    Buffer.from(canonicalJson(content.payload)),
    publicKeyPem,
    Buffer.from(content.signature, 'base64url'),
  );
}

/** Verify a content record whose signature covers all fields except signature/sha256. */
export function verifyContentRecord(
  record: Record<string, unknown> & { signature: string; sha256: string },
  publicKeyPem: string,
): boolean {
  const { signature, sha256, ...payload } = record;
  return verifyContent({ payload, sha256, signature }, publicKeyPem);
}

export interface Tenant {
  id: string;
  name: string;
  status: 'active' | 'suspended';
  plan: string;
  seats: number;
  /** Days to keep run evidence; the API falls back to the server default when missing. */
  artifactRetentionDays: number;
  /** Billable run summaries per calendar month; 0 means unlimited. */
  monthlyRunQuota?: number;
  /** Authenticated API requests per minute for this tenant; 0 uses the server default. */
  apiRateLimitPerMinute?: number;
  /** Artifact storage quota in MB; 0 means unlimited. */
  storageQuotaMb?: number;
  /** Require a second operator to approve remote-control sessions. */
  remoteOpsRequireApproval?: boolean;
  createdAt: string;
}

export interface CloudUser {
  id: string;
  tenantId: string | null;
  email: string;
  name: string;
  role: Role;
  department?: string;
  customRoleId?: string;
  passwordHash: string;
  totpSecret?: string;
  totpPendingSecret?: string;
  totpRecoveryCodes?: string[];
  status: 'active' | 'invited' | 'disabled';
}

export interface Device {
  id: string;
  tenantId: string;
  userId: string;
  name: string;
  version: string;
  status: 'pending' | 'approved' | 'blocked';
  lastSeenAt: string | null;
  createdAt: string;
}

export type ReleaseEnvironment = 'dev' | 'test' | 'prod';

export type ReleaseStatus =
  'pending' | 'approved' | 'rejected' | 'canary' | 'deployed' | 'superseded';

export interface WorkflowRelease {
  id: string;
  tenantId: string;
  workflowId: string;
  workflowName: string;
  environment: ReleaseEnvironment;
  version: number;
  status: ReleaseStatus;
  /** Percentage of runs that receive this release while it is a canary. */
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

export interface RobotGroup {
  id: string;
  tenantId: string;
  name: string;
  description: string;
  createdAt: string;
}

export interface Robot {
  id: string;
  tenantId: string;
  name: string;
  deviceId: string | null;
  groupId: string | null;
  status: 'online' | 'offline' | 'busy' | 'disabled' | 'draining';
  version: string;
  capabilities: string[];
  lastHeartbeatAt: string | null;
  /** Stop claiming new work while keeping the current lease running. */
  draining: boolean;
  /** Desired client version; empty means no version lock. */
  targetVersion?: string;
  /** Maximum concurrent processing items for this robot. */
  maxConcurrency?: number;
  createdAt: string;
}

export interface WorkQueue {
  id: string;
  tenantId: string;
  name: string;
  description: string;
  /** Only robots in this group may claim items; null means any robot. */
  robotGroupId: string | null;
  /** Robots must advertise every capability to claim items. */
  requiredCapabilities: string[];
  /** Minimum robot version allowed to claim; empty means no version gate. */
  requiredMinVersion: string;
  status: 'active' | 'paused';
  createdBy: string;
  createdAt: string;
}

export type QueueItemStatus =
  'pending' | 'processing' | 'success' | 'failed' | 'cancelled' | 'dead_letter';

export interface WorkQueueItem {
  id: string;
  tenantId: string;
  queueId: string;
  status: QueueItemStatus;
  priority: number;
  payload: Record<string, unknown>;
  reference: string | null;
  attempts: number;
  maxAttempts: number;
  idempotencyKey: string | null;
  robotId: string | null;
  leaseExpiresAt: string | null;
  lastError: string | null;
  result: unknown;
  /** Payload for the compensation item created after terminal failure. */
  compensation?: Record<string, unknown> | null;
  compensationItemId?: string | null;
  compensatedAt?: string | null;
  createdBy: string;
  createdAt: string;
  /** Correlation id shared by queue item, run and cloud request. */
  traceId?: string;
  startedAt: string | null;
  finishedAt: string | null;
  updatedAt: string;
}

export interface RemoteSession {
  id: string;
  tenantId: string;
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

export interface SchedulerLock {
  id: string;
  tenantId: string;
  key: string;
  ownerId: string;
  acquiredAt: string;
  expiresAt: string;
  updatedAt: string;
}

export interface SharedElement {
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

export type TenantRole = Exclude<Role, 'platform_admin'>;

export interface CustomRole {
  id: string;
  tenantId: string;
  name: string;
  description?: string;
  permissions: Permission[];
  createdAt: string;
  updatedAt: string;
}

export interface RolePolicy {
  tenantId: string;
  role: TenantRole;
  permissions: Permission[];
  // Bumped when the built-in permission catalog changes so policies saved
  // against an older catalog are topped up with newly added defaults once.
  permissionsVersion?: number;
  updatedAt: string;
  updatedBy: string;
}

export interface UserPermissionOverride {
  tenantId: string;
  userId: string;
  allow: Permission[];
  deny: Permission[];
  updatedAt: string;
  updatedBy: string;
}

export interface ScimConfig {
  tenantId: string;
  tokenHash: string;
  createdAt: string;
  createdBy: string;
}

export interface SsoConfig {
  tenantId: string;
  enabled: boolean;
  issuer: string;
  clientId: string;
  clientSecret: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  userinfoEndpoint: string;
  scopes: string;
  allowedDomains: string[];
  defaultRole: TenantRole;
  autoCreateUsers: boolean;
  updatedAt: string;
  updatedBy: string;
}

export interface LdapConfig {
  tenantId: string;
  enabled: boolean;
  url: string;
  startTls: boolean;
  baseDn: string;
  bindDn: string;
  bindPasswordCiphertext: string;
  userFilter: string;
  emailAttribute: string;
  nameAttribute: string;
  groupAttribute: string;
  /** Directory group DN (or CN) to tenant role mapping. */
  groupRoleMap: Record<string, TenantRole>;
  allowedDomains: string[];
  defaultRole: TenantRole;
  autoCreateUsers: boolean;
  updatedAt: string;
  updatedBy: string;
}

export interface LicenseRecord {
  id: string;
  tenantId: string;
  plan: string;
  seats: number;
  activationCode: string;
  issuedAt: string;
  expiresAt: string;
  graceDays: number;
  features: LicenseFeature[];
  status: 'active' | 'revoked';
  revokedAt: string | null;
}

export interface ContentRecord {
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

export type MarketplaceStatus = 'pending' | 'approved' | 'rejected' | 'revoked';
export type ConnectorListingKind = 'connector' | 'template';

export interface PluginPackageSignature {
  schemaVersion: 1;
  algorithm: 'ed25519';
  keyId: string;
  publicKey: string;
  signature: string;
}

/** A plugin release submitted for marketplace review; the package itself stays on the publisher URL. */
export interface PublisherAccount {
  id: string;
  name: string;
  email: string;
  status: 'active' | 'suspended';
  revenueSharePercent: number;
  payoutNote: string;
  createdAt: string;
  updatedAt: string;
}

export interface PublisherDownload {
  id: string;
  publisherId: string;
  listingId: string;
  pluginId: string;
  version: string;
  priceCents: number;
  publisherAmountCents: number;
  platformAmountCents: number;
  createdAt: string;
  settledAt: string | null;
}

export interface PluginListing {
  id: string;
  tenantId: string | null;
  publisherId: string | null;
  priceCents: number;
  pluginId: string;
  name: string;
  version: string;
  description: string;
  manifest: Record<string, unknown>;
  files: Record<string, string>;
  package: {
    downloadUrl: string;
    sha256: string;
    signature: PluginPackageSignature;
  };
  descriptorSha256: string;
  status: MarketplaceStatus;
  submittedBy: string;
  submittedAt: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
  reviewNote: string;
  revokedAt: string | null;
  revokedBy: string | null;
  revokeReason: string;
}

/** A reviewed connector manifest; kind=template marks a reusable connector template. */
export interface ConnectorListing {
  id: string;
  tenantId: string | null;
  kind: ConnectorListingKind;
  connectorId: string;
  name: string;
  version: string;
  description: string;
  manifest: Record<string, unknown>;
  tags: string[];
  publisher: {
    schemaVersion: 1;
    algorithm: 'ed25519';
    keyId: string;
    publicKey: string;
    signature: string;
  } | null;
  status: MarketplaceStatus;
  submittedBy: string;
  submittedAt: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
  reviewNote: string;
  revokedAt: string | null;
  revokedBy: string | null;
  revokeReason: string;
}

export interface MarketplaceRevocation {
  id: string;
  kind: 'plugin' | 'connector';
  targetId: string;
  version: string | null;
  listingId: string;
  reason: string;
  revokedAt: string;
  revokedBy: string;
}

export interface MarketplaceRevocationPayload {
  schemaVersion: 1;
  generatedAt: string;
  plugins: Array<{
    pluginId: string;
    version: string | null;
    reason: string;
    revokedAt: string;
  }>;
  connectors: Array<{
    connectorId: string;
    version: string | null;
    reason: string;
    revokedAt: string;
  }>;
}

export interface SloConfig {
  tenantId: string;
  successRateTarget: number;
  p95DurationMs: number;
  maxQueueWaitMs: number;
  webhookUrl: string;
  /** AES-GCM ciphertext; never returned by the API. */
  webhookSecretCiphertext: string | null;
  enabled: boolean;
  alertCooldownMs: number;
  lastAlertAt: string | null;
  lastAlertFingerprint: string | null;
  lastAlertStatus: 'sent' | 'failed' | null;
  lastAlertError: string | null;
  updatedAt: string;
  updatedBy: string;
}

export interface RunSummary {
  id: string;
  tenantId: string;
  deviceId: string;
  taskId: string;
  taskName: string;
  status: 'success' | 'failed' | 'cancelled';
  startedAt: string;
  durationMs: number;
  trigger: 'manual' | 'schedule' | 'recovery';
  errorCode: string | null;
  /** Correlation id shared by queue item, run and cloud request. */
  traceId?: string;
  uploadedAt: string;
}

export interface AuditEvent {
  id: string;
  tenantId: string | null;
  actor: string;
  action: string;
  target: string;
  createdAt: string;
  details: Record<string, unknown>;
}

export const CLOUD_ERRORS = {
  UNAUTHORIZED: 'UNAUTHORIZED',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  LICENSE_INVALID: 'LICENSE_INVALID',
  LICENSE_REVOKED: 'LICENSE_REVOKED',
  LICENSE_EXPIRED: 'LICENSE_EXPIRED',
  SEAT_LIMIT: 'SEAT_LIMIT',
  TENANT_SUSPENDED: 'TENANT_SUSPENDED',
  RATE_LIMITED: 'RATE_LIMITED',
  QUOTA_EXCEEDED: 'QUOTA_EXCEEDED',
  DUPLICATE: 'DUPLICATE',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
} as const;

export type CloudErrorCode = (typeof CLOUD_ERRORS)[keyof typeof CLOUD_ERRORS];

export class CloudError extends Error {
  constructor(
    readonly code: CloudErrorCode,
    message: string,
    readonly status = 400,
  ) {
    super(message);
    this.name = 'CloudError';
  }
}

export function assertTenant(expectedTenantId: string, actualTenantId: string | null): void {
  if (!actualTenantId || actualTenantId !== expectedTenantId) {
    throw new CloudError(CLOUD_ERRORS.NOT_FOUND, 'resource not found', 404);
  }
}

export function canManageTenant(role: Role): boolean {
  return role === 'owner' || role === 'admin';
}

export function canManagePlatform(role: Role): boolean {
  return role === 'platform_admin';
}
