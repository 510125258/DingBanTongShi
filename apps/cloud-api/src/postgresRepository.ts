import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { Pool, type PoolClient } from 'pg';
import type {
  AuditEvent,
  CloudUser,
  ContentRecord,
  CustomRole,
  Device,
  LdapConfig,
  LicenseRecord,
  Robot,
  RobotGroup,
  RolePolicy,
  RunSummary,
  ScimConfig,
  SharedElement,
  SloConfig,
  SsoConfig,
  Tenant,
  UserPermissionOverride,
  WorkflowRelease,
  WorkQueue,
  WorkQueueItem,
  ConnectorListing,
  MarketplaceRevocation,
  PluginListing,
  PluginPackageSignature,
  PublisherAccount,
  PublisherDownload,
  RemoteSession,
  SchedulerLock,
} from '@dingbantongshi/cloud-domain';

import type {
  ArtifactRecord,
  ClientSessionRecord,
  CloudEvent,
  CloudStoreSnapshot,
  CrashReportRecord,
  DownloadEventRecord,
  DraftRecord,
  LeadRecord,
} from './store.js';
import {
  normalizeMetrics,
  type CapacitySample,
  type InstanceLogRecord,
  type InstanceRecord,
} from './instanceTelemetry.js';

type DbRow = Record<string, unknown>;

export interface PostgresRepository {
  load(): Promise<CloudStoreSnapshot | null>;
  loadLegacySnapshot(): Promise<unknown | null>;
  save(snapshot: CloudStoreSnapshot): Promise<void>;
  close(): Promise<void>;
}

function text(row: DbRow, key: string): string {
  return String(row[key] ?? '');
}

function nullableText(row: DbRow, key: string): string | null {
  const value = row[key];
  return value === null || value === undefined ? null : String(value);
}

function number(row: DbRow, key: string, fallback = 0): number {
  const value = Number(row[key]);
  return Number.isFinite(value) ? value : fallback;
}

function bool(row: DbRow, key: string, fallback = false): boolean {
  const value = row[key];
  return typeof value === 'boolean' ? value : fallback;
}

function timestamp(row: DbRow, key: string): string | null {
  const value = row[key];
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) return value.toISOString();
  const parsed = new Date(String(value));
  return Number.isNaN(parsed.getTime()) ? String(value) : parsed.toISOString();
}

function timestampRequired(row: DbRow, key: string): string {
  return timestamp(row, key) ?? new Date(0).toISOString();
}

function textArray(row: DbRow, key: string): string[] {
  const value = row[key];
  return Array.isArray(value) ? value.map((item) => String(item)) : [];
}

async function selectRows(client: Pool | PoolClient, sql: string): Promise<DbRow[]> {
  const result = await client.query(sql);
  return result.rows as DbRow[];
}

function mapTenant(row: DbRow): Tenant {
  return {
    id: text(row, 'id'),
    name: text(row, 'name'),
    status: row.status === 'suspended' ? 'suspended' : 'active',
    plan: text(row, 'plan') || 'professional',
    seats: number(row, 'seats', 5),
    artifactRetentionDays: number(row, 'artifact_retention_days', 30),
    monthlyRunQuota: number(row, 'monthly_run_quota', 0),
    apiRateLimitPerMinute: number(row, 'api_rate_limit_per_minute', 600),
    storageQuotaMb: number(row, 'storage_quota_mb', 0),
    remoteOpsRequireApproval: bool(row, 'remote_ops_require_approval', true),
    createdAt: timestampRequired(row, 'created_at'),
  };
}

function mapUser(row: DbRow): CloudUser {
  const user: CloudUser = {
    id: text(row, 'id'),
    tenantId: nullableText(row, 'tenant_id'),
    email: text(row, 'email'),
    name: text(row, 'name'),
    role: text(row, 'role') as CloudUser['role'],
    passwordHash: text(row, 'password_hash'),
    status: (nullableText(row, 'status') ?? 'invited') as CloudUser['status'],
  };
  const department = nullableText(row, 'department');
  const customRoleId = nullableText(row, 'custom_role_id');
  const totpSecret = nullableText(row, 'totp_secret');
  const totpPendingSecret = nullableText(row, 'totp_pending_secret');
  if (department) user.department = department;
  if (customRoleId) user.customRoleId = customRoleId;
  if (totpSecret) user.totpSecret = totpSecret;
  if (totpPendingSecret) user.totpPendingSecret = totpPendingSecret;
  if (Array.isArray(row.totp_recovery_codes)) {
    user.totpRecoveryCodes = row.totp_recovery_codes.map(String);
  }
  return user;
}

function mapDevice(row: DbRow): Device {
  return {
    id: text(row, 'id'),
    tenantId: text(row, 'tenant_id'),
    userId: nullableText(row, 'user_id') ?? '',
    name: text(row, 'name'),
    version: text(row, 'version'),
    status: text(row, 'status') as Device['status'],
    lastSeenAt: timestamp(row, 'last_seen_at'),
    createdAt: timestampRequired(row, 'created_at'),
  };
}

function mapLicense(row: DbRow): LicenseRecord {
  return {
    id: text(row, 'id'),
    tenantId: text(row, 'tenant_id'),
    plan: text(row, 'plan'),
    seats: number(row, 'seats'),
    activationCode: text(row, 'activation_code'),
    issuedAt: timestampRequired(row, 'issued_at'),
    expiresAt: timestampRequired(row, 'expires_at'),
    graceDays: number(row, 'grace_days', 7),
    features: textArray(row, 'features') as LicenseRecord['features'],
    status: text(row, 'status') === 'revoked' ? 'revoked' : 'active',
    revokedAt: timestamp(row, 'revoked_at'),
  };
}

function mapContent(row: DbRow): ContentRecord {
  return {
    id: text(row, 'id'),
    tenantId: nullableText(row, 'tenant_id'),
    name: text(row, 'name'),
    type: text(row, 'type') as ContentRecord['type'],
    version: text(row, 'version'),
    payload: row.payload,
    publishedAt: timestampRequired(row, 'published_at'),
    signature: text(row, 'signature'),
    sha256: text(row, 'sha256'),
  };
}

function jsonObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function stringMap(value: unknown): Record<string, string> {
  const record = jsonObject(value);
  return Object.fromEntries(
    Object.entries(record)
      .filter((entry): entry is [string, string] => typeof entry[1] === 'string')
      .map(([key, item]) => [key, item]),
  );
}

function parsePackageSignature(value: unknown): PluginPackageSignature {
  const record = jsonObject(value);
  return {
    schemaVersion: 1,
    algorithm: 'ed25519',
    keyId: text(record, 'keyId'),
    publicKey: text(record, 'publicKey'),
    signature: text(record, 'signature'),
  };
}

function mapPublisher(row: DbRow): PublisherAccount {
  return {
    id: text(row, 'id'),
    name: text(row, 'name'),
    email: text(row, 'email'),
    status: text(row, 'status') === 'suspended' ? 'suspended' : 'active',
    revenueSharePercent: number(row, 'revenue_share_percent', 70),
    payoutNote: text(row, 'payout_note'),
    createdAt: timestampRequired(row, 'created_at'),
    updatedAt: timestampRequired(row, 'updated_at'),
  };
}

function mapPublisherDownload(row: DbRow): PublisherDownload {
  return {
    id: text(row, 'id'),
    publisherId: text(row, 'publisher_id'),
    listingId: text(row, 'listing_id'),
    pluginId: text(row, 'plugin_id'),
    version: text(row, 'version'),
    priceCents: number(row, 'price_cents'),
    publisherAmountCents: number(row, 'publisher_amount_cents'),
    platformAmountCents: number(row, 'platform_amount_cents'),
    createdAt: timestampRequired(row, 'created_at'),
    settledAt: timestamp(row, 'settled_at'),
  };
}

function mapPluginListing(row: DbRow): PluginListing {
  const packageRecord = jsonObject(row.package);
  return {
    id: text(row, 'id'),
    tenantId: nullableText(row, 'tenant_id'),
    publisherId: nullableText(row, 'publisher_id'),
    priceCents: number(row, 'price_cents'),
    pluginId: text(row, 'plugin_id'),
    name: text(row, 'name'),
    version: text(row, 'version'),
    description: text(row, 'description'),
    manifest: jsonObject(row.manifest),
    files: stringMap(row.files),
    package: {
      downloadUrl: text(packageRecord, 'downloadUrl'),
      sha256: text(packageRecord, 'sha256'),
      signature: parsePackageSignature(packageRecord.signature),
    },
    descriptorSha256: text(row, 'descriptor_sha256'),
    status: text(row, 'status') as PluginListing['status'],
    submittedBy: text(row, 'submitted_by'),
    submittedAt: timestampRequired(row, 'submitted_at'),
    reviewedBy: nullableText(row, 'reviewed_by'),
    reviewedAt: timestamp(row, 'reviewed_at'),
    reviewNote: text(row, 'review_note'),
    revokedAt: timestamp(row, 'revoked_at'),
    revokedBy: nullableText(row, 'revoked_by'),
    revokeReason: text(row, 'revoke_reason'),
  };
}

function mapConnectorListing(row: DbRow): ConnectorListing {
  return {
    id: text(row, 'id'),
    tenantId: nullableText(row, 'tenant_id'),
    kind: text(row, 'kind') === 'template' ? 'template' : 'connector',
    connectorId: text(row, 'connector_id'),
    name: text(row, 'name'),
    version: text(row, 'version'),
    description: text(row, 'description'),
    manifest: jsonObject(row.manifest),
    tags: textArray(row, 'tags'),
    publisher: (row.publisher as ConnectorListing['publisher']) ?? null,
    status: text(row, 'status') as ConnectorListing['status'],
    submittedBy: text(row, 'submitted_by'),
    submittedAt: timestampRequired(row, 'submitted_at'),
    reviewedBy: nullableText(row, 'reviewed_by'),
    reviewedAt: timestamp(row, 'reviewed_at'),
    reviewNote: text(row, 'review_note'),
    revokedAt: timestamp(row, 'revoked_at'),
    revokedBy: nullableText(row, 'revoked_by'),
    revokeReason: text(row, 'revoke_reason'),
  };
}

function mapRemoteSession(row: DbRow): RemoteSession {
  return {
    id: text(row, 'id'),
    tenantId: text(row, 'tenant_id'),
    robotId: text(row, 'robot_id'),
    requestedBy: text(row, 'requested_by'),
    approvedBy: nullableText(row, 'approved_by'),
    status: text(row, 'status') as RemoteSession['status'],
    reason: text(row, 'reason'),
    ttlMinutes: number(row, 'ttl_minutes', 30),
    createdAt: timestampRequired(row, 'created_at'),
    approvedAt: timestamp(row, 'approved_at'),
    expiresAt: timestamp(row, 'expires_at'),
    endedAt: timestamp(row, 'ended_at'),
  };
}

function mapSchedulerLock(row: DbRow): SchedulerLock {
  return {
    id: text(row, 'id'),
    tenantId: text(row, 'tenant_id'),
    key: text(row, 'lock_key'),
    ownerId: text(row, 'owner_id'),
    acquiredAt: timestampRequired(row, 'acquired_at'),
    expiresAt: timestampRequired(row, 'expires_at'),
    updatedAt: timestampRequired(row, 'updated_at'),
  };
}

function mapMarketplaceRevocation(row: DbRow): MarketplaceRevocation {
  return {
    id: text(row, 'id'),
    kind: text(row, 'kind') === 'connector' ? 'connector' : 'plugin',
    targetId: text(row, 'target_id'),
    version: nullableText(row, 'version'),
    listingId: text(row, 'listing_id'),
    reason: text(row, 'reason'),
    revokedAt: timestampRequired(row, 'revoked_at'),
    revokedBy: text(row, 'revoked_by'),
  };
}

function mapSummary(row: DbRow): RunSummary {
  return {
    id: text(row, 'id'),
    tenantId: text(row, 'tenant_id'),
    deviceId: text(row, 'device_id'),
    taskId: text(row, 'task_id'),
    taskName: text(row, 'task_name'),
    status: text(row, 'status') as RunSummary['status'],
    startedAt: timestampRequired(row, 'started_at'),
    durationMs: number(row, 'duration_ms'),
    trigger: text(row, 'trigger') as RunSummary['trigger'],
    errorCode: nullableText(row, 'error_code'),
    ...(nullableText(row, 'trace_id') ? { traceId: nullableText(row, 'trace_id')! } : {}),
    uploadedAt: timestampRequired(row, 'uploaded_at'),
  };
}

function mapAudit(row: DbRow): AuditEvent {
  return {
    id: text(row, 'id'),
    tenantId: nullableText(row, 'tenant_id'),
    actor: text(row, 'actor'),
    action: text(row, 'action'),
    target: text(row, 'target'),
    createdAt: timestampRequired(row, 'created_at'),
    details: (row.details as Record<string, unknown>) ?? {},
  };
}

function mapEvent(row: DbRow): CloudEvent {
  return {
    id: number(row, 'id'),
    tenantId: nullableText(row, 'tenant_id'),
    type: text(row, 'type'),
    createdAt: timestampRequired(row, 'created_at'),
    data: (row.data as Record<string, unknown>) ?? {},
  };
}

function mapLead(row: DbRow): LeadRecord {
  return {
    id: text(row, 'id'),
    name: text(row, 'name'),
    email: text(row, 'email'),
    company: text(row, 'company'),
    message: text(row, 'message'),
    sourcePage: text(row, 'source_page'),
    utmSource: text(row, 'utm_source'),
    utmMedium: text(row, 'utm_medium'),
    utmCampaign: text(row, 'utm_campaign'),
    createdAt: timestampRequired(row, 'created_at'),
  };
}

function mapDownload(row: DbRow): DownloadEventRecord {
  return {
    id: text(row, 'id'),
    version: text(row, 'version'),
    sourcePage: text(row, 'source_page'),
    source: text(row, 'source'),
    referrer: text(row, 'referrer'),
    utmSource: text(row, 'utm_source'),
    utmMedium: text(row, 'utm_medium'),
    utmCampaign: text(row, 'utm_campaign'),
    createdAt: timestampRequired(row, 'created_at'),
  };
}

function mapSession(row: DbRow): ClientSessionRecord {
  return {
    id: text(row, 'id'),
    tenantId: text(row, 'tenant_id'),
    deviceId: text(row, 'device_id'),
    version: text(row, 'version'),
    startedAt: timestampRequired(row, 'started_at'),
  };
}

function mapCrash(row: DbRow): CrashReportRecord {
  return {
    id: text(row, 'id'),
    tenantId: text(row, 'tenant_id'),
    deviceId: text(row, 'device_id'),
    version: text(row, 'version'),
    source: text(row, 'source'),
    occurredAt: timestampRequired(row, 'occurred_at'),
    errorCode: nullableText(row, 'error_code'),
    receivedAt: timestampRequired(row, 'received_at'),
  };
}

function mapDraft(row: DbRow): DraftRecord {
  return {
    id: text(row, 'id'),
    tenantId: text(row, 'tenant_id'),
    name: text(row, 'name'),
    version: number(row, 'version', 1),
    updatedAt: timestampRequired(row, 'updated_at'),
    updatedBy: text(row, 'updated_by'),
    payload: (row.payload as Record<string, unknown>) ?? {},
  };
}

function mapArtifact(row: DbRow): ArtifactRecord {
  return {
    id: text(row, 'id'),
    tenantId: text(row, 'tenant_id'),
    deviceId: text(row, 'device_id'),
    summaryId: nullableText(row, 'summary_id'),
    kind: text(row, 'kind') as ArtifactRecord['kind'],
    idempotencyKey: nullableText(row, 'idempotency_key'),
    redaction: row.redaction === 'pending' || row.redaction === 'redacted' ? row.redaction : 'none',
    redactedAt: timestamp(row, 'redacted_at'),
    redactedBy: nullableText(row, 'redacted_by'),
    filename: text(row, 'filename'),
    contentType: text(row, 'content_type'),
    size: number(row, 'size'),
    sha256: text(row, 'sha256'),
    storageKey: text(row, 'storage_key'),
    createdAt: timestampRequired(row, 'created_at'),
  };
}

function mapRobotGroup(row: DbRow): RobotGroup {
  return {
    id: text(row, 'id'),
    tenantId: text(row, 'tenant_id'),
    name: text(row, 'name'),
    description: text(row, 'description'),
    createdAt: timestampRequired(row, 'created_at'),
  };
}

function mapRobot(row: DbRow): Robot {
  return {
    id: text(row, 'id'),
    tenantId: text(row, 'tenant_id'),
    name: text(row, 'name'),
    deviceId: nullableText(row, 'device_id'),
    groupId: nullableText(row, 'group_id'),
    status: text(row, 'status') as Robot['status'],
    version: text(row, 'version'),
    capabilities: textArray(row, 'capabilities'),
    lastHeartbeatAt: timestamp(row, 'last_heartbeat_at'),
    draining: row.draining === true,
    createdAt: timestampRequired(row, 'created_at'),
  };
}

function mapWorkQueue(row: DbRow): WorkQueue {
  return {
    id: text(row, 'id'),
    tenantId: text(row, 'tenant_id'),
    name: text(row, 'name'),
    description: text(row, 'description'),
    robotGroupId: nullableText(row, 'robot_group_id'),
    requiredCapabilities: textArray(row, 'required_capabilities'),
    requiredMinVersion: String(row.required_min_version ?? ''),
    status: text(row, 'status') as WorkQueue['status'],
    createdBy: text(row, 'created_by'),
    createdAt: timestampRequired(row, 'created_at'),
  };
}

function mapSloConfig(row: DbRow): SloConfig {
  return {
    tenantId: text(row, 'tenant_id'),
    successRateTarget: number(row, 'success_rate_target', 0.9),
    p95DurationMs: number(row, 'p95_duration_ms', 120000),
    maxQueueWaitMs: number(row, 'max_queue_wait_ms', 60000),
    webhookUrl: text(row, 'webhook_url'),
    webhookSecretCiphertext: nullableText(row, 'webhook_secret_ciphertext'),
    enabled: row.enabled === true,
    alertCooldownMs: number(row, 'alert_cooldown_ms', 900000),
    lastAlertAt: timestamp(row, 'last_alert_at'),
    lastAlertFingerprint: nullableText(row, 'last_alert_fingerprint'),
    lastAlertStatus:
      row.last_alert_status === 'sent' || row.last_alert_status === 'failed'
        ? row.last_alert_status
        : null,
    lastAlertError: nullableText(row, 'last_alert_error'),
    updatedAt: timestampRequired(row, 'updated_at'),
    updatedBy: text(row, 'updated_by'),
  };
}

function mapWorkflowRelease(row: DbRow): WorkflowRelease {
  return {
    id: text(row, 'id'),
    tenantId: text(row, 'tenant_id'),
    workflowId: text(row, 'workflow_id'),
    workflowName: text(row, 'workflow_name'),
    environment: text(row, 'environment') as WorkflowRelease['environment'],
    version: number(row, 'version'),
    status: text(row, 'status') as WorkflowRelease['status'],
    rolloutPercent: number(row, 'rollout_percent', 100),
    payload: (row.payload as Record<string, unknown>) ?? {},
    checksum: text(row, 'checksum'),
    notes: text(row, 'notes'),
    requestedBy: text(row, 'requested_by'),
    requestedAt: timestampRequired(row, 'requested_at'),
    approvedBy: nullableText(row, 'approved_by'),
    approvedAt: timestamp(row, 'approved_at'),
    rejectedBy: nullableText(row, 'rejected_by'),
    rejectedAt: timestamp(row, 'rejected_at'),
    deployedBy: nullableText(row, 'deployed_by'),
    deployedAt: timestamp(row, 'deployed_at'),
    rollbackOf: nullableText(row, 'rollback_of'),
    createdAt: timestampRequired(row, 'created_at'),
    updatedAt: timestampRequired(row, 'updated_at'),
  };
}

function mapQueueItem(row: DbRow): WorkQueueItem {
  return {
    id: text(row, 'id'),
    tenantId: text(row, 'tenant_id'),
    queueId: text(row, 'queue_id'),
    status: text(row, 'status') as WorkQueueItem['status'],
    priority: number(row, 'priority'),
    payload: (row.payload as Record<string, unknown>) ?? {},
    reference: nullableText(row, 'reference'),
    attempts: number(row, 'attempts'),
    maxAttempts: number(row, 'max_attempts', 3),
    idempotencyKey: nullableText(row, 'idempotency_key'),
    robotId: nullableText(row, 'robot_id'),
    leaseExpiresAt: timestamp(row, 'lease_expires_at'),
    lastError: nullableText(row, 'last_error'),
    result: row.result ?? null,
    createdBy: text(row, 'created_by'),
    createdAt: timestampRequired(row, 'created_at'),
    ...(nullableText(row, 'trace_id') ? { traceId: nullableText(row, 'trace_id')! } : {}),
    startedAt: timestamp(row, 'started_at'),
    finishedAt: timestamp(row, 'finished_at'),
    updatedAt: timestampRequired(row, 'updated_at'),
  };
}

function mapRolePolicy(row: DbRow): RolePolicy {
  return {
    tenantId: text(row, 'tenant_id'),
    role: text(row, 'role') as RolePolicy['role'],
    permissions: textArray(row, 'permissions') as RolePolicy['permissions'],
    updatedAt: timestampRequired(row, 'updated_at'),
    updatedBy: text(row, 'updated_by'),
  };
}

function mapCustomRole(row: DbRow): CustomRole {
  return {
    id: text(row, 'id'),
    tenantId: text(row, 'tenant_id'),
    name: text(row, 'name'),
    ...(nullableText(row, 'description') ? { description: text(row, 'description') } : {}),
    permissions: textArray(row, 'permissions') as CustomRole['permissions'],
    createdAt: timestampRequired(row, 'created_at'),
    updatedAt: timestampRequired(row, 'updated_at'),
  };
}

function mapOverride(row: DbRow): UserPermissionOverride {
  return {
    tenantId: text(row, 'tenant_id'),
    userId: text(row, 'user_id'),
    allow: textArray(row, 'allow') as UserPermissionOverride['allow'],
    deny: textArray(row, 'deny') as UserPermissionOverride['deny'],
    updatedAt: timestampRequired(row, 'updated_at'),
    updatedBy: text(row, 'updated_by'),
  };
}

function mapSharedElement(row: DbRow): SharedElement {
  return {
    id: text(row, 'id'),
    tenantId: text(row, 'tenant_id'),
    name: text(row, 'name'),
    kind: text(row, 'kind') as SharedElement['kind'],
    description: text(row, 'description'),
    strategies: textArray(row, 'strategies'),
    ...(nullableText(row, 'screenshot') ? { screenshot: text(row, 'screenshot') } : {}),
    createdBy: text(row, 'created_by'),
    createdAt: timestampRequired(row, 'created_at'),
    updatedBy: text(row, 'updated_by'),
    updatedAt: timestampRequired(row, 'updated_at'),
  };
}

function mapSso(row: DbRow): SsoConfig {
  return {
    tenantId: text(row, 'tenant_id'),
    enabled: bool(row, 'enabled'),
    issuer: text(row, 'issuer'),
    clientId: text(row, 'client_id'),
    clientSecret: text(row, 'client_secret'),
    authorizationEndpoint: text(row, 'authorization_endpoint'),
    tokenEndpoint: text(row, 'token_endpoint'),
    userinfoEndpoint: text(row, 'userinfo_endpoint'),
    scopes: text(row, 'scopes'),
    allowedDomains: textArray(row, 'allowed_domains'),
    defaultRole: text(row, 'default_role') as SsoConfig['defaultRole'],
    autoCreateUsers: bool(row, 'auto_create_users'),
    updatedAt: timestampRequired(row, 'updated_at'),
    updatedBy: text(row, 'updated_by'),
  };
}

function mapLdap(row: DbRow): LdapConfig {
  return {
    tenantId: text(row, 'tenant_id'),
    enabled: bool(row, 'enabled'),
    url: text(row, 'url'),
    startTls: bool(row, 'start_tls'),
    baseDn: text(row, 'base_dn'),
    bindDn: text(row, 'bind_dn'),
    bindPasswordCiphertext: text(row, 'bind_password_ciphertext'),
    userFilter: text(row, 'user_filter'),
    emailAttribute: text(row, 'email_attribute'),
    nameAttribute: text(row, 'name_attribute'),
    groupAttribute: text(row, 'group_attribute'),
    groupRoleMap:
      row.group_role_map && typeof row.group_role_map === 'object'
        ? (row.group_role_map as Record<string, LdapConfig['defaultRole']>)
        : {},
    allowedDomains: textArray(row, 'allowed_domains'),
    defaultRole: text(row, 'default_role') as LdapConfig['defaultRole'],
    autoCreateUsers: bool(row, 'auto_create_users'),
    updatedAt: timestampRequired(row, 'updated_at'),
    updatedBy: text(row, 'updated_by'),
  };
}

function mapScim(row: DbRow): ScimConfig {
  return {
    tenantId: text(row, 'tenant_id'),
    tokenHash: text(row, 'token_hash'),
    createdAt: timestampRequired(row, 'created_at'),
    createdBy: text(row, 'created_by'),
  };
}

async function migrate(client: Pool, migrationsDir: string): Promise<void> {
  await client.query(`
    create table if not exists dingbantongshi_schema_migrations (
      name text primary key,
      applied_at timestamptz not null default now()
    )
  `);
  const files = readdirSync(migrationsDir)
    .filter((file) => file.endsWith('.sql'))
    .sort();
  for (const file of files) {
    const sql = readFileSync(join(migrationsDir, file), 'utf8');
    if (sql.startsWith('-- dingbantongshi:skip')) continue;
    const applied = await client.query(
      'select 1 from dingbantongshi_schema_migrations where name = $1',
      [file],
    );
    if ((applied.rowCount ?? 0) > 0) continue;
    const connection = await client.connect();
    try {
      await connection.query('begin');
      await connection.query(sql);
      await connection.query('insert into dingbantongshi_schema_migrations (name) values ($1)', [
        file,
      ]);
      await connection.query('commit');
    } catch (error) {
      await connection.query('rollback').catch(() => {});
      throw new Error(`migration ${file} failed: ${String(error)}`, { cause: error });
    } finally {
      connection.release();
    }
  }
}

function mapInstance(row: DbRow): InstanceRecord {
  return {
    id: text(row, 'id'),
    version: text(row, 'version'),
    role: text(row, 'role') as InstanceRecord['role'],
    region: text(row, 'region'),
    startedAt: timestamp(row, 'started_at'),
    lastHeartbeatAt: timestampRequired(row, 'last_heartbeat_at'),
    metrics: normalizeMetrics(row.metrics),
  };
}

function mapInstanceLog(row: DbRow): InstanceLogRecord {
  return {
    id: text(row, 'id'),
    instanceId: text(row, 'instance_id'),
    level: text(row, 'level') as InstanceLogRecord['level'],
    message: text(row, 'message'),
    at: timestampRequired(row, 'at'),
    fields: (row.fields as Record<string, unknown>) ?? {},
  };
}

function mapCapacitySample(row: DbRow): CapacitySample {
  return {
    id: text(row, 'id'),
    instanceId: text(row, 'instance_id'),
    at: timestampRequired(row, 'at'),
    metrics: normalizeMetrics(row.metrics),
  };
}

export async function openPostgresRepository(
  databaseUrl: string,
  migrationsDir: string,
): Promise<PostgresRepository> {
  const pool = new Pool({
    connectionString: databaseUrl,
    max: 6,
    connectionTimeoutMillis: 10_000,
  });
  const advisoryLockKey = 72_461_935;
  let lockClient: PoolClient | undefined;
  try {
    lockClient = await pool.connect();
    const lock = await lockClient.query<{ locked: boolean }>(
      'select pg_try_advisory_lock($1) as locked',
      [advisoryLockKey],
    );
    if (!lock.rows[0]?.locked) {
      throw new Error('another DingBanTongShi Cloud API instance holds the PostgreSQL store lock');
    }
    await migrate(pool, migrationsDir);
  } catch (error) {
    if (lockClient) lockClient.release();
    await pool.end().catch(() => {});
    throw error;
  }

  const repository: PostgresRepository = {
    async load() {
      const tenants = await selectRows(
        pool,
        'select * from dingbantongshi_tenants order by created_at',
      );
      if (tenants.length === 0) return null;
      const [
        users,
        devices,
        licenses,
        content,
        summaries,
        audit,
        events,
        leads,
        downloads,
        sessions,
        crashes,
        drafts,
        artifacts,
        robotGroups,
        robots,
        queues,
        queueItems,
        releases,
        sloConfigs,
        rolePolicies,
        customRoles,
        overrides,
        elements,
        sso,
        ldap,
        scim,
        pluginListings,
        publishers,
        publisherDownloads,
        connectorListings,
        marketplaceRevocations,
        schedulerLocks,
        remoteSessions,
        instances,
        instanceLogs,
        capacitySamples,
      ] = await Promise.all([
        selectRows(pool, 'select * from dingbantongshi_users order by email'),
        selectRows(pool, 'select * from dingbantongshi_devices order by created_at'),
        selectRows(pool, 'select * from dingbantongshi_licenses order by issued_at'),
        selectRows(
          pool,
          'select * from dingbantongshi_content_packages order by published_at desc',
        ),
        selectRows(
          pool,
          'select * from dingbantongshi_execution_summaries order by started_at desc',
        ),
        selectRows(pool, 'select * from dingbantongshi_audit_events order by created_at desc'),
        selectRows(pool, 'select * from dingbantongshi_cloud_events order by id'),
        selectRows(pool, 'select * from dingbantongshi_leads order by created_at desc'),
        selectRows(pool, 'select * from dingbantongshi_download_events order by created_at desc'),
        selectRows(pool, 'select * from dingbantongshi_client_sessions order by started_at desc'),
        selectRows(pool, 'select * from dingbantongshi_crash_reports order by received_at desc'),
        selectRows(pool, 'select * from dingbantongshi_drafts order by updated_at desc'),
        selectRows(pool, 'select * from dingbantongshi_artifacts order by created_at desc'),
        selectRows(pool, 'select * from dingbantongshi_robot_groups order by created_at'),
        selectRows(pool, 'select * from dingbantongshi_robots order by created_at'),
        selectRows(pool, 'select * from dingbantongshi_work_queues order by created_at'),
        selectRows(pool, 'select * from dingbantongshi_queue_items order by created_at'),
        selectRows(
          pool,
          'select * from dingbantongshi_workflow_releases order by requested_at desc',
        ),
        selectRows(pool, 'select * from dingbantongshi_slo_configs order by tenant_id'),
        selectRows(pool, 'select * from dingbantongshi_role_policies order by tenant_id, role'),
        selectRows(pool, 'select * from dingbantongshi_custom_roles order by created_at'),
        selectRows(
          pool,
          'select * from dingbantongshi_user_permission_overrides order by tenant_id, user_id',
        ),
        selectRows(pool, 'select * from dingbantongshi_shared_elements order by updated_at desc'),
        selectRows(pool, 'select * from dingbantongshi_sso_configs order by tenant_id'),
        selectRows(pool, 'select * from dingbantongshi_ldap_configs order by tenant_id'),
        selectRows(pool, 'select * from dingbantongshi_scim_configs order by tenant_id'),
        selectRows(pool, 'select * from dingbantongshi_plugin_listings order by submitted_at desc'),
        selectRows(pool, 'select * from dingbantongshi_publishers order by created_at'),
        selectRows(
          pool,
          'select * from dingbantongshi_publisher_downloads order by created_at desc',
        ),
        selectRows(
          pool,
          'select * from dingbantongshi_connector_listings order by submitted_at desc',
        ),
        selectRows(
          pool,
          'select * from dingbantongshi_marketplace_revocations order by revoked_at desc',
        ),
        selectRows(pool, 'select * from dingbantongshi_scheduler_locks order by expires_at'),
        selectRows(pool, 'select * from dingbantongshi_remote_sessions order by created_at desc'),
        selectRows(pool, 'select * from dingbantongshi_instances order by id'),
        selectRows(pool, 'select * from dingbantongshi_instance_logs order by at desc'),
        selectRows(pool, 'select * from dingbantongshi_capacity_samples order by at desc'),
      ]);
      const eventRows = events.map(mapEvent);
      return {
        tenants: tenants.map(mapTenant),
        users: users.map(mapUser),
        devices: devices.map(mapDevice),
        licenses: licenses.map(mapLicense),
        content: content.map(mapContent),
        summaries: summaries.map(mapSummary),
        audit: audit.map(mapAudit),
        events: eventRows,
        leads: leads.map(mapLead),
        downloadEvents: downloads.map(mapDownload),
        clientSessions: sessions.map(mapSession),
        crashReports: crashes.map(mapCrash),
        drafts: drafts.map(mapDraft),
        artifacts: artifacts.map(mapArtifact),
        workQueues: queues.map(mapWorkQueue),
        queueItems: queueItems.map(mapQueueItem),
        workflowReleases: releases.map(mapWorkflowRelease),
        sloConfigs: sloConfigs.map(mapSloConfig),
        robotGroups: robotGroups.map(mapRobotGroup),
        robots: robots.map(mapRobot),
        rolePolicies: rolePolicies.map(mapRolePolicy),
        customRoles: customRoles.map(mapCustomRole),
        userPermissionOverrides: overrides.map(mapOverride),
        sharedElements: elements.map(mapSharedElement),
        ssoConfigs: sso.map(mapSso),
        ldapConfigs: ldap.map(mapLdap),
        scimConfigs: scim.map(mapScim),
        pluginListings: pluginListings.map(mapPluginListing),
        publishers: publishers.map(mapPublisher),
        publisherDownloads: publisherDownloads.map(mapPublisherDownload),
        connectorListings: connectorListings.map(mapConnectorListing),
        marketplaceRevocations: marketplaceRevocations.map(mapMarketplaceRevocation),
        schedulerLocks: schedulerLocks.map(mapSchedulerLock),
        remoteSessions: remoteSessions.map(mapRemoteSession),
        instances: instances.map(mapInstance),
        instanceLogs: instanceLogs.map(mapInstanceLog),
        capacitySamples: capacitySamples.map(mapCapacitySample),
        nextEventId: eventRows.reduce((max, event) => Math.max(max, event.id), 0) + 1,
      };
    },

    async loadLegacySnapshot() {
      const exists = await pool.query<{ table: string | null }>(
        "select to_regclass('public.dingbantongshi_store_snapshot')::text as table",
      );
      if (!exists.rows[0]?.table) return null;
      const result = await pool.query<{ snapshot: unknown }>(
        'select snapshot from dingbantongshi_store_snapshot where id = 1',
      );
      return result.rows[0]?.snapshot ?? null;
    },

    async save(snapshot) {
      const connection = await pool.connect();
      try {
        await connection.query('begin');
        for (const table of [
          'dingbantongshi_capacity_samples',
          'dingbantongshi_instance_logs',
          'dingbantongshi_instances',
          'dingbantongshi_remote_sessions',
          'dingbantongshi_scheduler_locks',
          'dingbantongshi_marketplace_revocations',
          'dingbantongshi_connector_listings',
          'dingbantongshi_publisher_downloads',
          'dingbantongshi_publishers',
          'dingbantongshi_plugin_listings',
          'dingbantongshi_cloud_events',
          'dingbantongshi_queue_items',
          'dingbantongshi_work_queues',
          'dingbantongshi_workflow_releases',
          'dingbantongshi_slo_configs',
          'dingbantongshi_robots',
          'dingbantongshi_robot_groups',
          'dingbantongshi_shared_elements',
          'dingbantongshi_user_permission_overrides',
          'dingbantongshi_custom_roles',
          'dingbantongshi_role_policies',
          'dingbantongshi_sso_configs',
          'dingbantongshi_ldap_configs',
          'dingbantongshi_scim_configs',
          'dingbantongshi_artifacts',
          'dingbantongshi_drafts',
          'dingbantongshi_crash_reports',
          'dingbantongshi_client_sessions',
          'dingbantongshi_execution_summaries',
          'dingbantongshi_content_packages',
          'dingbantongshi_licenses',
          'dingbantongshi_devices',
          'dingbantongshi_users',
          'dingbantongshi_audit_events',
          'dingbantongshi_leads',
          'dingbantongshi_download_events',
          'dingbantongshi_tenants',
        ]) {
          await connection.query(`delete from ${table}`);
        }

        const insert = async (sql: string, rows: unknown[]) => {
          if (rows.length === 0) return;
          await connection.query(sql, [JSON.stringify(rows)]);
        };

        await insert(
          `insert into dingbantongshi_tenants (id,name,status,plan,seats,artifact_retention_days,monthly_run_quota,api_rate_limit_per_minute,storage_quota_mb,remote_ops_require_approval,created_at)
           select id,name,status,plan,seats,artifact_retention_days,monthly_run_quota,api_rate_limit_per_minute,storage_quota_mb,remote_ops_require_approval,created_at::timestamptz
           from jsonb_to_recordset($1::jsonb) as x(id text,name text,status text,plan text,seats integer,artifact_retention_days integer,monthly_run_quota integer,api_rate_limit_per_minute integer,storage_quota_mb integer,remote_ops_require_approval boolean,created_at text)`,
          snapshot.tenants.map((row) => ({
            id: row.id,
            name: row.name,
            status: row.status,
            plan: row.plan,
            seats: row.seats,
            artifact_retention_days: row.artifactRetentionDays,
            monthly_run_quota: row.monthlyRunQuota ?? 0,
            api_rate_limit_per_minute: row.apiRateLimitPerMinute ?? 600,
            storage_quota_mb: row.storageQuotaMb ?? 0,
            remote_ops_require_approval: row.remoteOpsRequireApproval !== false,
            created_at: row.createdAt,
          })),
        );
        await insert(
          `insert into dingbantongshi_users (id,tenant_id,email,name,role,department,custom_role_id,password_hash,totp_secret,totp_pending_secret,totp_recovery_codes,status)
           select id,tenant_id,email,name,role,department,custom_role_id,password_hash,totp_secret,totp_pending_secret,totp_recovery_codes,status
           from jsonb_to_recordset($1::jsonb) as x(id text,tenant_id text,email text,name text,role text,department text,custom_role_id text,password_hash text,totp_secret text,totp_pending_secret text,totp_recovery_codes text[],status text)`,
          snapshot.users.map((row) => ({
            id: row.id,
            tenant_id: row.tenantId,
            email: row.email,
            name: row.name,
            role: row.role,
            department: row.department ?? null,
            custom_role_id: row.customRoleId ?? null,
            password_hash: row.passwordHash,
            totp_secret: row.totpSecret ?? null,
            totp_pending_secret: row.totpPendingSecret ?? null,
            totp_recovery_codes: row.totpRecoveryCodes ?? null,
            status: row.status,
          })),
        );
        await insert(
          `insert into dingbantongshi_devices (id,tenant_id,user_id,name,version,status,last_seen_at,created_at)
           select id,tenant_id,user_id,name,version,status,last_seen_at::timestamptz,created_at::timestamptz
           from jsonb_to_recordset($1::jsonb) as x(id text,tenant_id text,user_id text,name text,version text,status text,last_seen_at text,created_at text)`,
          snapshot.devices.map((row) => ({
            id: row.id,
            tenant_id: row.tenantId,
            user_id: row.userId || null,
            name: row.name,
            version: row.version,
            status: row.status,
            last_seen_at: row.lastSeenAt,
            created_at: row.createdAt,
          })),
        );
        await insert(
          `insert into dingbantongshi_licenses (id,tenant_id,plan,seats,activation_code,issued_at,expires_at,grace_days,features,status,revoked_at)
           select id,tenant_id,plan,seats,activation_code,issued_at::timestamptz,expires_at::timestamptz,grace_days,features,status,revoked_at::timestamptz
           from jsonb_to_recordset($1::jsonb) as x(id text,tenant_id text,plan text,seats integer,activation_code text,issued_at text,expires_at text,grace_days integer,features text[],status text,revoked_at text)`,
          snapshot.licenses.map((row) => ({
            id: row.id,
            tenant_id: row.tenantId,
            plan: row.plan,
            seats: row.seats,
            activation_code: row.activationCode,
            issued_at: row.issuedAt,
            expires_at: row.expiresAt,
            grace_days: row.graceDays,
            features: row.features,
            status: row.status,
            revoked_at: row.revokedAt,
          })),
        );
        await insert(
          `insert into dingbantongshi_content_packages (id,tenant_id,name,type,version,payload,signature,sha256,published_at)
           select id,tenant_id,name,type,version,payload,signature,sha256,published_at::timestamptz
           from jsonb_to_recordset($1::jsonb) as x(id text,tenant_id text,name text,type text,version text,payload jsonb,signature text,sha256 text,published_at text)`,
          snapshot.content.map((row) => ({
            id: row.id,
            tenant_id: row.tenantId,
            name: row.name,
            type: row.type,
            version: row.version,
            payload: row.payload ?? {},
            signature: row.signature,
            sha256: row.sha256,
            published_at: row.publishedAt,
          })),
        );
        await insert(
          `insert into dingbantongshi_execution_summaries (id,tenant_id,device_id,task_id,task_name,status,started_at,duration_ms,trigger,error_code,trace_id,uploaded_at)
           select id,tenant_id,device_id,task_id,task_name,status,started_at::timestamptz,duration_ms,trigger,error_code,trace_id,uploaded_at::timestamptz
           from jsonb_to_recordset($1::jsonb) as x(id text,tenant_id text,device_id text,task_id text,task_name text,status text,started_at text,duration_ms integer,trigger text,error_code text,trace_id text,uploaded_at text)`,
          snapshot.summaries.map((row) => ({
            id: row.id,
            tenant_id: row.tenantId,
            device_id: row.deviceId,
            task_id: row.taskId,
            task_name: row.taskName,
            status: row.status,
            started_at: row.startedAt,
            duration_ms: row.durationMs,
            trigger: row.trigger,
            error_code: row.errorCode,
            trace_id: row.traceId ?? null,
            uploaded_at: row.uploadedAt,
          })),
        );
        await insert(
          `insert into dingbantongshi_audit_events (id,tenant_id,actor,action,target,details,created_at)
           select id,tenant_id,actor,action,target,details,created_at::timestamptz
           from jsonb_to_recordset($1::jsonb) as x(id text,tenant_id text,actor text,action text,target text,details jsonb,created_at text)`,
          snapshot.audit.map((row) => ({
            id: row.id,
            tenant_id: row.tenantId,
            actor: row.actor,
            action: row.action,
            target: row.target,
            details: row.details ?? {},
            created_at: row.createdAt,
          })),
        );
        await insert(
          `insert into dingbantongshi_cloud_events (id,tenant_id,type,created_at,data)
           select id,tenant_id,type,created_at::timestamptz,data
           from jsonb_to_recordset($1::jsonb) as x(id bigint,tenant_id text,type text,created_at text,data jsonb)`,
          snapshot.events.map((row) => ({
            id: row.id,
            tenant_id: row.tenantId,
            type: row.type,
            created_at: row.createdAt,
            data: row.data ?? {},
          })),
        );
        await insert(
          `insert into dingbantongshi_leads (id,name,email,company,message,source_page,utm_source,utm_medium,utm_campaign,created_at)
           select id,name,email,company,message,source_page,utm_source,utm_medium,utm_campaign,created_at::timestamptz
           from jsonb_to_recordset($1::jsonb) as x(id text,name text,email text,company text,message text,source_page text,utm_source text,utm_medium text,utm_campaign text,created_at text)`,
          snapshot.leads.map((row) => ({
            id: row.id,
            name: row.name,
            email: row.email,
            company: row.company,
            message: row.message,
            source_page: row.sourcePage,
            utm_source: row.utmSource,
            utm_medium: row.utmMedium,
            utm_campaign: row.utmCampaign,
            created_at: row.createdAt,
          })),
        );
        await insert(
          `insert into dingbantongshi_download_events (id,version,source_page,source,referrer,utm_source,utm_medium,utm_campaign,created_at)
           select id,version,source_page,source,referrer,utm_source,utm_medium,utm_campaign,created_at::timestamptz
           from jsonb_to_recordset($1::jsonb) as x(id text,version text,source_page text,source text,referrer text,utm_source text,utm_medium text,utm_campaign text,created_at text)`,
          snapshot.downloadEvents.map((row) => ({
            id: row.id,
            version: row.version,
            source_page: row.sourcePage,
            source: row.source,
            referrer: row.referrer,
            utm_source: row.utmSource,
            utm_medium: row.utmMedium,
            utm_campaign: row.utmCampaign,
            created_at: row.createdAt,
          })),
        );
        await insert(
          `insert into dingbantongshi_robot_groups (id,tenant_id,name,description,created_at)
           select id,tenant_id,name,description,created_at::timestamptz
           from jsonb_to_recordset($1::jsonb) as x(id text,tenant_id text,name text,description text,created_at text)`,
          snapshot.robotGroups.map((row) => ({
            id: row.id,
            tenant_id: row.tenantId,
            name: row.name,
            description: row.description,
            created_at: row.createdAt,
          })),
        );
        await insert(
          `insert into dingbantongshi_robots (id,tenant_id,name,device_id,group_id,status,version,capabilities,last_heartbeat_at,draining,target_version,max_concurrency,created_at)
           select id,tenant_id,name,device_id,group_id,status,version,capabilities,last_heartbeat_at::timestamptz,draining,target_version,max_concurrency,created_at::timestamptz
           from jsonb_to_recordset($1::jsonb) as x(id text,tenant_id text,name text,device_id text,group_id text,status text,version text,capabilities text[],last_heartbeat_at text,draining boolean,target_version text,max_concurrency integer,created_at text)`,
          snapshot.robots.map((row) => ({
            id: row.id,
            tenant_id: row.tenantId,
            name: row.name,
            device_id: row.deviceId,
            group_id: row.groupId,
            status: row.status,
            version: row.version,
            capabilities: row.capabilities,
            last_heartbeat_at: row.lastHeartbeatAt,
            draining: row.draining === true,
            created_at: row.createdAt,
          })),
        );
        await insert(
          `insert into dingbantongshi_work_queues (id,tenant_id,name,description,robot_group_id,required_capabilities,required_min_version,status,created_by,created_at)
           select id,tenant_id,name,description,robot_group_id,required_capabilities,required_min_version,status,created_by,created_at::timestamptz
           from jsonb_to_recordset($1::jsonb) as x(id text,tenant_id text,name text,description text,robot_group_id text,required_capabilities text[],required_min_version text,status text,created_by text,created_at text)`,
          snapshot.workQueues.map((row) => ({
            id: row.id,
            tenant_id: row.tenantId,
            name: row.name,
            description: row.description,
            robot_group_id: row.robotGroupId,
            required_capabilities: row.requiredCapabilities,
            required_min_version: row.requiredMinVersion,
            status: row.status,
            created_by: row.createdBy,
            created_at: row.createdAt,
          })),
        );
        await insert(
          `insert into dingbantongshi_workflow_releases (id,tenant_id,workflow_id,workflow_name,environment,version,status,rollout_percent,payload,checksum,notes,requested_by,requested_at,approved_by,approved_at,rejected_by,rejected_at,deployed_by,deployed_at,rollback_of,created_at,updated_at)
           select id,tenant_id,workflow_id,workflow_name,environment,version,status,rollout_percent,payload,checksum,notes,requested_by,requested_at::timestamptz,approved_by,approved_at::timestamptz,rejected_by,rejected_at::timestamptz,deployed_by,deployed_at::timestamptz,rollback_of,created_at::timestamptz,updated_at::timestamptz
           from jsonb_to_recordset($1::jsonb) as x(id text,tenant_id text,workflow_id text,workflow_name text,environment text,version integer,status text,rollout_percent integer,payload jsonb,checksum text,notes text,requested_by text,requested_at text,approved_by text,approved_at text,rejected_by text,rejected_at text,deployed_by text,deployed_at text,rollback_of text,created_at text,updated_at text)`,
          snapshot.workflowReleases.map((row) => ({
            id: row.id,
            tenant_id: row.tenantId,
            workflow_id: row.workflowId,
            workflow_name: row.workflowName,
            environment: row.environment,
            version: row.version,
            status: row.status,
            rollout_percent: row.rolloutPercent,
            payload: row.payload,
            checksum: row.checksum,
            notes: row.notes,
            requested_by: row.requestedBy,
            requested_at: row.requestedAt,
            approved_by: row.approvedBy,
            approved_at: row.approvedAt,
            rejected_by: row.rejectedBy,
            rejected_at: row.rejectedAt,
            deployed_by: row.deployedBy,
            deployed_at: row.deployedAt,
            rollback_of: row.rollbackOf,
            created_at: row.createdAt,
            updated_at: row.updatedAt,
          })),
        );
        await insert(
          `insert into dingbantongshi_slo_configs (tenant_id,success_rate_target,p95_duration_ms,max_queue_wait_ms,webhook_url,webhook_secret_ciphertext,enabled,alert_cooldown_ms,last_alert_at,last_alert_fingerprint,last_alert_status,last_alert_error,updated_at,updated_by)
           select tenant_id,success_rate_target,p95_duration_ms,max_queue_wait_ms,webhook_url,webhook_secret_ciphertext,enabled,alert_cooldown_ms,last_alert_at::timestamptz,last_alert_fingerprint,last_alert_status,last_alert_error,updated_at::timestamptz,updated_by
           from jsonb_to_recordset($1::jsonb) as x(tenant_id text,success_rate_target double precision,p95_duration_ms integer,max_queue_wait_ms integer,webhook_url text,webhook_secret_ciphertext text,enabled boolean,alert_cooldown_ms bigint,last_alert_at text,last_alert_fingerprint text,last_alert_status text,last_alert_error text,updated_at text,updated_by text)`,
          snapshot.sloConfigs.map((row) => ({
            tenant_id: row.tenantId,
            success_rate_target: row.successRateTarget,
            p95_duration_ms: row.p95DurationMs,
            max_queue_wait_ms: row.maxQueueWaitMs,
            webhook_url: row.webhookUrl,
            webhook_secret_ciphertext: row.webhookSecretCiphertext,
            enabled: row.enabled,
            alert_cooldown_ms: row.alertCooldownMs,
            last_alert_at: row.lastAlertAt,
            last_alert_fingerprint: row.lastAlertFingerprint,
            last_alert_status: row.lastAlertStatus,
            last_alert_error: row.lastAlertError,
            updated_at: row.updatedAt,
            updated_by: row.updatedBy,
          })),
        );
        await insert(
          `insert into dingbantongshi_queue_items (id,tenant_id,queue_id,status,priority,payload,reference,attempts,max_attempts,idempotency_key,robot_id,lease_expires_at,last_error,result,compensation,compensation_item_id,compensated_at,created_by,created_at,started_at,finished_at,updated_at,trace_id)
           select id,tenant_id,queue_id,status,priority,payload,reference,attempts,max_attempts,idempotency_key,robot_id,lease_expires_at::timestamptz,last_error,result,compensation,compensation_item_id,compensated_at::timestamptz,created_by,created_at::timestamptz,started_at::timestamptz,finished_at::timestamptz,updated_at::timestamptz,trace_id
           from jsonb_to_recordset($1::jsonb) as x(id text,tenant_id text,queue_id text,status text,priority integer,payload jsonb,reference text,attempts integer,max_attempts integer,idempotency_key text,robot_id text,lease_expires_at text,last_error text,result jsonb,compensation jsonb,compensation_item_id text,compensated_at text,created_by text,created_at text,started_at text,finished_at text,updated_at text,trace_id text)`,
          snapshot.queueItems.map((row) => ({
            id: row.id,
            tenant_id: row.tenantId,
            queue_id: row.queueId,
            status: row.status,
            priority: row.priority,
            payload: row.payload ?? {},
            reference: row.reference,
            attempts: row.attempts,
            max_attempts: row.maxAttempts,
            idempotency_key: row.idempotencyKey,
            robot_id: row.robotId,
            lease_expires_at: row.leaseExpiresAt,
            last_error: row.lastError,
            result: row.result ?? null,
            created_by: row.createdBy,
            created_at: row.createdAt,
            started_at: row.startedAt,
            finished_at: row.finishedAt,
            updated_at: row.updatedAt,
            trace_id: row.traceId ?? null,
          })),
        );
        await insert(
          `insert into dingbantongshi_client_sessions (id,tenant_id,device_id,version,started_at)
           select id,tenant_id,device_id,version,started_at::timestamptz
           from jsonb_to_recordset($1::jsonb) as x(id text,tenant_id text,device_id text,version text,started_at text)`,
          snapshot.clientSessions.map((row) => ({
            id: row.id,
            tenant_id: row.tenantId,
            device_id: row.deviceId,
            version: row.version,
            started_at: row.startedAt,
          })),
        );
        await insert(
          `insert into dingbantongshi_crash_reports (id,tenant_id,device_id,version,source,occurred_at,error_code,received_at)
           select id,tenant_id,device_id,version,source,occurred_at::timestamptz,error_code,received_at::timestamptz
           from jsonb_to_recordset($1::jsonb) as x(id text,tenant_id text,device_id text,version text,source text,occurred_at text,error_code text,received_at text)`,
          snapshot.crashReports.map((row) => ({
            id: row.id,
            tenant_id: row.tenantId,
            device_id: row.deviceId,
            version: row.version,
            source: row.source,
            occurred_at: row.occurredAt,
            error_code: row.errorCode,
            received_at: row.receivedAt,
          })),
        );
        await insert(
          `insert into dingbantongshi_drafts (id,tenant_id,name,version,updated_at,updated_by,payload)
           select id,tenant_id,name,version,updated_at::timestamptz,updated_by,payload
           from jsonb_to_recordset($1::jsonb) as x(id text,tenant_id text,name text,version integer,updated_at text,updated_by text,payload jsonb)`,
          snapshot.drafts.map((row) => ({
            id: row.id,
            tenant_id: row.tenantId,
            name: row.name,
            version: row.version,
            updated_at: row.updatedAt,
            updated_by: row.updatedBy,
            payload: row.payload ?? {},
          })),
        );
        await insert(
          `insert into dingbantongshi_artifacts (id,tenant_id,device_id,summary_id,kind,idempotency_key,redaction,redacted_at,redacted_by,filename,content_type,size,sha256,storage_key,created_at)
           select id,tenant_id,device_id,summary_id,kind,idempotency_key,redaction,redacted_at::timestamptz,redacted_by,filename,content_type,size,sha256,storage_key,created_at::timestamptz
           from jsonb_to_recordset($1::jsonb) as x(id text,tenant_id text,device_id text,summary_id text,kind text,idempotency_key text,redaction text,redacted_at text,redacted_by text,filename text,content_type text,size integer,sha256 text,storage_key text,created_at text)`,
          snapshot.artifacts.map((row) => ({
            id: row.id,
            tenant_id: row.tenantId,
            device_id: row.deviceId,
            summary_id: row.summaryId,
            kind: row.kind,
            idempotency_key: row.idempotencyKey,
            redaction: row.redaction,
            redacted_at: row.redactedAt,
            redacted_by: row.redactedBy,
            filename: row.filename,
            content_type: row.contentType,
            size: row.size,
            sha256: row.sha256,
            storage_key: row.storageKey,
            created_at: row.createdAt,
          })),
        );
        await insert(
          `insert into dingbantongshi_role_policies (tenant_id,role,permissions,updated_at,updated_by)
           select tenant_id,role,permissions,updated_at::timestamptz,updated_by
           from jsonb_to_recordset($1::jsonb) as x(tenant_id text,role text,permissions text[],updated_at text,updated_by text)`,
          snapshot.rolePolicies.map((row) => ({
            tenant_id: row.tenantId,
            role: row.role,
            permissions: row.permissions,
            updated_at: row.updatedAt,
            updated_by: row.updatedBy,
          })),
        );
        await insert(
          `insert into dingbantongshi_custom_roles (id,tenant_id,name,description,permissions,created_at,updated_at)
           select id,tenant_id,name,description,permissions,created_at::timestamptz,updated_at::timestamptz
           from jsonb_to_recordset($1::jsonb) as x(id text,tenant_id text,name text,description text,permissions text[],created_at text,updated_at text)`,
          snapshot.customRoles.map((row) => ({
            id: row.id,
            tenant_id: row.tenantId,
            name: row.name,
            description: row.description ?? null,
            permissions: row.permissions,
            created_at: row.createdAt,
            updated_at: row.updatedAt,
          })),
        );
        await insert(
          `insert into dingbantongshi_user_permission_overrides (tenant_id,user_id,allow,deny,updated_at,updated_by)
           select tenant_id,user_id,allow,deny,updated_at::timestamptz,updated_by
           from jsonb_to_recordset($1::jsonb) as x(tenant_id text,user_id text,allow text[],deny text[],updated_at text,updated_by text)`,
          snapshot.userPermissionOverrides.map((row) => ({
            tenant_id: row.tenantId,
            user_id: row.userId,
            allow: row.allow,
            deny: row.deny,
            updated_at: row.updatedAt,
            updated_by: row.updatedBy,
          })),
        );
        await insert(
          `insert into dingbantongshi_shared_elements (id,tenant_id,name,kind,description,strategies,screenshot,created_by,created_at,updated_by,updated_at)
           select id,tenant_id,name,kind,description,strategies,screenshot,created_by,created_at::timestamptz,updated_by,updated_at::timestamptz
           from jsonb_to_recordset($1::jsonb) as x(id text,tenant_id text,name text,kind text,description text,strategies text[],screenshot text,created_by text,created_at text,updated_by text,updated_at text)`,
          snapshot.sharedElements.map((row) => ({
            id: row.id,
            tenant_id: row.tenantId,
            name: row.name,
            kind: row.kind,
            description: row.description,
            strategies: row.strategies,
            screenshot: row.screenshot ?? null,
            created_by: row.createdBy,
            created_at: row.createdAt,
            updated_by: row.updatedBy,
            updated_at: row.updatedAt,
          })),
        );
        await insert(
          `insert into dingbantongshi_sso_configs (tenant_id,enabled,issuer,client_id,client_secret,authorization_endpoint,token_endpoint,userinfo_endpoint,scopes,allowed_domains,default_role,auto_create_users,updated_at,updated_by)
           select tenant_id,enabled,issuer,client_id,client_secret,authorization_endpoint,token_endpoint,userinfo_endpoint,scopes,allowed_domains,default_role,auto_create_users,updated_at::timestamptz,updated_by
           from jsonb_to_recordset($1::jsonb) as x(tenant_id text,enabled boolean,issuer text,client_id text,client_secret text,authorization_endpoint text,token_endpoint text,userinfo_endpoint text,scopes text,allowed_domains text[],default_role text,auto_create_users boolean,updated_at text,updated_by text)`,
          snapshot.ssoConfigs.map((row) => ({
            tenant_id: row.tenantId,
            enabled: row.enabled,
            issuer: row.issuer,
            client_id: row.clientId,
            client_secret: row.clientSecret,
            authorization_endpoint: row.authorizationEndpoint,
            token_endpoint: row.tokenEndpoint,
            userinfo_endpoint: row.userinfoEndpoint,
            scopes: row.scopes,
            allowed_domains: row.allowedDomains,
            default_role: row.defaultRole,
            auto_create_users: row.autoCreateUsers,
            updated_at: row.updatedAt,
            updated_by: row.updatedBy,
          })),
        );
        await insert(
          `insert into dingbantongshi_ldap_configs (tenant_id,enabled,url,start_tls,base_dn,bind_dn,bind_password_ciphertext,user_filter,email_attribute,name_attribute,group_attribute,group_role_map,allowed_domains,default_role,auto_create_users,updated_at,updated_by)
           select tenant_id,enabled,url,start_tls,base_dn,bind_dn,bind_password_ciphertext,user_filter,email_attribute,name_attribute,group_attribute,group_role_map,allowed_domains,default_role,auto_create_users,updated_at::timestamptz,updated_by
           from jsonb_to_recordset($1::jsonb) as x(tenant_id text,enabled boolean,url text,start_tls boolean,base_dn text,bind_dn text,bind_password_ciphertext text,user_filter text,email_attribute text,name_attribute text,group_attribute text,group_role_map jsonb,allowed_domains text[],default_role text,auto_create_users boolean,updated_at text,updated_by text)`,
          snapshot.ldapConfigs.map((row) => ({
            tenant_id: row.tenantId,
            enabled: row.enabled,
            url: row.url,
            start_tls: row.startTls,
            base_dn: row.baseDn,
            bind_dn: row.bindDn,
            bind_password_ciphertext: row.bindPasswordCiphertext,
            user_filter: row.userFilter,
            email_attribute: row.emailAttribute,
            name_attribute: row.nameAttribute,
            group_attribute: row.groupAttribute,
            group_role_map: JSON.stringify(row.groupRoleMap),
            allowed_domains: row.allowedDomains,
            default_role: row.defaultRole,
            auto_create_users: row.autoCreateUsers,
            updated_at: row.updatedAt,
            updated_by: row.updatedBy,
          })),
        );
        await insert(
          `insert into dingbantongshi_scim_configs (tenant_id,token_hash,created_at,created_by)
           select tenant_id,token_hash,created_at::timestamptz,created_by
           from jsonb_to_recordset($1::jsonb) as x(tenant_id text,token_hash text,created_at text,created_by text)`,
          snapshot.scimConfigs.map((row) => ({
            tenant_id: row.tenantId,
            token_hash: row.tokenHash,
            created_at: row.createdAt,
            created_by: row.createdBy,
          })),
        );

        await insert(
          `insert into dingbantongshi_plugin_listings (id,tenant_id,publisher_id,price_cents,plugin_id,name,version,description,manifest,files,package,descriptor_sha256,status,submitted_by,submitted_at,reviewed_by,reviewed_at,review_note,revoked_at,revoked_by,revoke_reason)
           select id,tenant_id,publisher_id,price_cents,plugin_id,name,version,description,manifest,files,package,descriptor_sha256,status,submitted_by,submitted_at::timestamptz,reviewed_by,reviewed_at::timestamptz,review_note,revoked_at::timestamptz,revoked_by,revoke_reason
           from jsonb_to_recordset($1::jsonb) as x(id text,tenant_id text,publisher_id text,price_cents integer,plugin_id text,name text,version text,description text,manifest jsonb,files jsonb,package jsonb,descriptor_sha256 text,status text,submitted_by text,submitted_at text,reviewed_by text,reviewed_at text,review_note text,revoked_at text,revoked_by text,revoke_reason text)`,
          snapshot.pluginListings.map((row) => ({
            id: row.id,
            tenant_id: row.tenantId,
            publisher_id: row.publisherId,
            price_cents: row.priceCents,
            plugin_id: row.pluginId,
            name: row.name,
            version: row.version,
            description: row.description,
            manifest: row.manifest,
            files: row.files,
            package: row.package,
            descriptor_sha256: row.descriptorSha256,
            status: row.status,
            submitted_by: row.submittedBy,
            submitted_at: row.submittedAt,
            reviewed_by: row.reviewedBy,
            reviewed_at: row.reviewedAt,
            review_note: row.reviewNote,
            revoked_at: row.revokedAt,
            revoked_by: row.revokedBy,
            revoke_reason: row.revokeReason,
          })),
        );
        await insert(
          `insert into dingbantongshi_connector_listings (id,tenant_id,kind,connector_id,name,version,description,manifest,tags,publisher,status,submitted_by,submitted_at,reviewed_by,reviewed_at,review_note,revoked_at,revoked_by,revoke_reason)
           select id,tenant_id,kind,connector_id,name,version,description,manifest,tags,publisher,status,submitted_by,submitted_at::timestamptz,reviewed_by,reviewed_at::timestamptz,review_note,revoked_at::timestamptz,revoked_by,revoke_reason
           from jsonb_to_recordset($1::jsonb) as x(id text,tenant_id text,kind text,connector_id text,name text,version text,description text,manifest jsonb,tags text[],publisher jsonb,status text,submitted_by text,submitted_at text,reviewed_by text,reviewed_at text,review_note text,revoked_at text,revoked_by text,revoke_reason text)`,
          snapshot.connectorListings.map((row) => ({
            id: row.id,
            tenant_id: row.tenantId,
            kind: row.kind,
            connector_id: row.connectorId,
            name: row.name,
            version: row.version,
            description: row.description,
            manifest: row.manifest,
            tags: row.tags,
            publisher: row.publisher,
            status: row.status,
            submitted_by: row.submittedBy,
            submitted_at: row.submittedAt,
            reviewed_by: row.reviewedBy,
            reviewed_at: row.reviewedAt,
            review_note: row.reviewNote,
            revoked_at: row.revokedAt,
            revoked_by: row.revokedBy,
            revoke_reason: row.revokeReason,
          })),
        );
        await insert(
          `insert into dingbantongshi_marketplace_revocations (id,kind,target_id,version,listing_id,reason,revoked_at,revoked_by)
           select id,kind,target_id,version,listing_id,reason,revoked_at::timestamptz,revoked_by
           from jsonb_to_recordset($1::jsonb) as x(id text,kind text,target_id text,version text,listing_id text,reason text,revoked_at text,revoked_by text)`,
          snapshot.marketplaceRevocations.map((row) => ({
            id: row.id,
            kind: row.kind,
            target_id: row.targetId,
            version: row.version,
            listing_id: row.listingId,
            reason: row.reason,
            revoked_at: row.revokedAt,
            revoked_by: row.revokedBy,
          })),
        );

        await insert(
          `insert into dingbantongshi_scheduler_locks (id,tenant_id,lock_key,owner_id,acquired_at,expires_at,updated_at)
           select id,tenant_id,lock_key,owner_id,acquired_at::timestamptz,expires_at::timestamptz,updated_at::timestamptz
           from jsonb_to_recordset($1::jsonb) as x(id text,tenant_id text,lock_key text,owner_id text,acquired_at text,expires_at text,updated_at text)`,
          snapshot.schedulerLocks.map((row) => ({
            id: row.id,
            tenant_id: row.tenantId,
            lock_key: row.key,
            owner_id: row.ownerId,
            acquired_at: row.acquiredAt,
            expires_at: row.expiresAt,
            updated_at: row.updatedAt,
          })),
        );

        await insert(
          `insert into dingbantongshi_remote_sessions (id,tenant_id,robot_id,requested_by,approved_by,status,reason,ttl_minutes,created_at,approved_at,expires_at,ended_at)
           select id,tenant_id,robot_id,requested_by,approved_by,status,reason,ttl_minutes,created_at::timestamptz,approved_at::timestamptz,expires_at::timestamptz,ended_at::timestamptz
           from jsonb_to_recordset($1::jsonb) as x(id text,tenant_id text,robot_id text,requested_by text,approved_by text,status text,reason text,ttl_minutes integer,created_at text,approved_at text,expires_at text,ended_at text)`,
          snapshot.remoteSessions.map((row) => ({
            id: row.id,
            tenant_id: row.tenantId,
            robot_id: row.robotId,
            requested_by: row.requestedBy,
            approved_by: row.approvedBy,
            status: row.status,
            reason: row.reason,
            ttl_minutes: row.ttlMinutes,
            created_at: row.createdAt,
            approved_at: row.approvedAt,
            expires_at: row.expiresAt,
            ended_at: row.endedAt,
          })),
        );

        await insert(
          `insert into dingbantongshi_publishers (id,name,email,status,revenue_share_percent,payout_note,created_at,updated_at)
           select id,name,email,status,revenue_share_percent,payout_note,created_at::timestamptz,updated_at::timestamptz
           from jsonb_to_recordset($1::jsonb) as x(id text,name text,email text,status text,revenue_share_percent integer,payout_note text,created_at text,updated_at text)`,
          snapshot.publishers.map((row) => ({
            id: row.id,
            name: row.name,
            email: row.email,
            status: row.status,
            revenue_share_percent: row.revenueSharePercent,
            payout_note: row.payoutNote,
            created_at: row.createdAt,
            updated_at: row.updatedAt,
          })),
        );
        await insert(
          `insert into dingbantongshi_publisher_downloads (id,publisher_id,listing_id,plugin_id,version,price_cents,publisher_amount_cents,platform_amount_cents,created_at,settled_at)
           select id,publisher_id,listing_id,plugin_id,version,price_cents,publisher_amount_cents,platform_amount_cents,created_at::timestamptz,settled_at::timestamptz
           from jsonb_to_recordset($1::jsonb) as x(id text,publisher_id text,listing_id text,plugin_id text,version text,price_cents integer,publisher_amount_cents integer,platform_amount_cents integer,created_at text,settled_at text)`,
          snapshot.publisherDownloads.map((row) => ({
            id: row.id,
            publisher_id: row.publisherId,
            listing_id: row.listingId,
            plugin_id: row.pluginId,
            version: row.version,
            price_cents: row.priceCents,
            publisher_amount_cents: row.publisherAmountCents,
            platform_amount_cents: row.platformAmountCents,
            created_at: row.createdAt,
            settled_at: row.settledAt,
          })),
        );

        await insert(
          `insert into dingbantongshi_instances (id,version,role,region,started_at,last_heartbeat_at,metrics)
           select id,version,role,region,started_at::timestamptz,last_heartbeat_at::timestamptz,metrics
           from jsonb_to_recordset($1::jsonb) as x(id text,version text,role text,region text,started_at text,last_heartbeat_at text,metrics jsonb)`,
          snapshot.instances.map((row) => ({
            id: row.id,
            version: row.version,
            role: row.role,
            region: row.region,
            started_at: row.startedAt,
            last_heartbeat_at: row.lastHeartbeatAt,
            metrics: row.metrics,
          })),
        );
        await insert(
          `insert into dingbantongshi_instance_logs (id,instance_id,level,message,at,fields)
           select id,instance_id,level,message,at::timestamptz,fields
           from jsonb_to_recordset($1::jsonb) as x(id text,instance_id text,level text,message text,at text,fields jsonb)`,
          snapshot.instanceLogs.map((row) => ({
            id: row.id,
            instance_id: row.instanceId,
            level: row.level,
            message: row.message,
            at: row.at,
            fields: row.fields ?? {},
          })),
        );
        await insert(
          `insert into dingbantongshi_capacity_samples (id,instance_id,at,metrics)
           select id,instance_id,at::timestamptz,metrics
           from jsonb_to_recordset($1::jsonb) as x(id text,instance_id text,at text,metrics jsonb)`,
          snapshot.capacitySamples.map((row) => ({
            id: row.id,
            instance_id: row.instanceId,
            at: row.at,
            metrics: row.metrics,
          })),
        );

        await connection.query('commit');
      } catch (error) {
        await connection.query('rollback').catch(() => {});
        throw error;
      } finally {
        connection.release();
      }
    },

    async close() {
      try {
        if (lockClient) {
          await lockClient.query('select pg_advisory_unlock($1)', [advisoryLockKey]);
          lockClient.release();
          lockClient = undefined;
        }
        await pool.end();
      } catch {
        // The session lock is released when the connection closes.
      }
    },
  };

  return repository;
}
