import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

import { signConnectorManifest, type ConnectorManifest } from '@dingbantongshi/connector-contract';
import { OFFICIAL_TEMPLATE_SEEDS } from './templateSeeds.js';
import {
  MAX_CAPACITY_SAMPLES,
  MAX_INSTANCE_LOGS,
  TELEMETRY_RETENTION_MS,
  type CapacitySample,
  type InstanceHeartbeatInput,
  type InstanceLogRecord,
  type InstanceRecord,
} from './instanceTelemetry.js';
import {
  defaultFeaturesForPlan,
  defaultPermissions,
  licenseState,
  signContent,
  type AuditEvent,
  type CloudUser,
  type CustomRole,
  type ContentRecord,
  type Device,
  type KeyPairPem,
  type LdapConfig,
  type LicenseClaims,
  type LicenseRecord,
  type LicenseState,
  type Robot,
  type RobotGroup,
  type Role,
  type RolePolicy,
  type ScimConfig,
  type RunSummary,
  type SharedElement,
  type SloConfig,
  type SsoConfig,
  type Tenant,
  type UserPermissionOverride,
  type WorkflowRelease,
  type WorkQueue,
  type WorkQueueItem,
  type ConnectorListing,
  type MarketplaceRevocation,
  type RemoteSession,
  type SchedulerLock,
  type MarketplaceRevocationPayload,
  type PluginListing,
  type PluginPackageSignature,
  type PublisherAccount,
  type PublisherDownload,
  type SignedContent,
} from '@dingbantongshi/cloud-domain';

export const ROLE_POLICY_PERMISSIONS_VERSION = 1;

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, hash] = stored.split(':');
  if (!salt || !hash) {
    return false;
  }
  const candidate = scryptSync(password, salt, 64);
  const expected = Buffer.from(hash, 'hex');
  return candidate.length === expected.length && timingSafeEqual(candidate, expected);
}

export interface CloudEvent {
  id: number;
  tenantId: string | null;
  type: string;
  createdAt: string;
  data: Record<string, unknown>;
}

export interface LeadRecord {
  id: string;
  name: string;
  email: string;
  company: string;
  message: string;
  sourcePage: string;
  utmSource: string;
  utmMedium: string;
  utmCampaign: string;
  createdAt: string;
}

export interface ClientSessionRecord {
  id: string;
  tenantId: string;
  deviceId: string;
  version: string;
  startedAt: string;
}

export interface CrashReportRecord {
  id: string;
  tenantId: string;
  deviceId: string;
  version: string;
  source: string;
  occurredAt: string;
  errorCode: string | null;
  receivedAt: string;
}

export interface DraftRecord {
  id: string;
  tenantId: string;
  name: string;
  version: number;
  updatedAt: string;
  updatedBy: string;
  payload: Record<string, unknown>;
}

export interface ArtifactRecord {
  id: string;
  tenantId: string;
  deviceId: string;
  summaryId: string | null;
  kind: 'screenshot' | 'diagnostic' | 'other';
  idempotencyKey: string | null;
  redaction: 'none' | 'pending' | 'redacted';
  redactedAt: string | null;
  redactedBy: string | null;
  filename: string;
  contentType: string;
  size: number;
  sha256: string;
  storageKey: string;
  createdAt: string;
}

export interface DownloadEventRecord {
  id: string;
  version: string;
  sourcePage: string;
  source: string;
  referrer: string;
  utmSource: string;
  utmMedium: string;
  utmCampaign: string;
  createdAt: string;
}

export interface CloudStoreSnapshot {
  tenants: Tenant[];
  users: CloudUser[];
  devices: Device[];
  licenses: LicenseRecord[];
  content: ContentRecord[];
  summaries: RunSummary[];
  audit: AuditEvent[];
  events: CloudEvent[];
  leads: LeadRecord[];
  downloadEvents: DownloadEventRecord[];
  clientSessions: ClientSessionRecord[];
  crashReports: CrashReportRecord[];
  drafts: DraftRecord[];
  artifacts: ArtifactRecord[];
  workQueues: WorkQueue[];
  queueItems: WorkQueueItem[];
  workflowReleases: WorkflowRelease[];
  sloConfigs: SloConfig[];
  robotGroups: RobotGroup[];
  robots: Robot[];
  rolePolicies: RolePolicy[];
  customRoles: CustomRole[];
  userPermissionOverrides: UserPermissionOverride[];
  sharedElements: SharedElement[];
  ssoConfigs: SsoConfig[];
  ldapConfigs: LdapConfig[];
  scimConfigs: ScimConfig[];
  pluginListings: PluginListing[];
  publishers: PublisherAccount[];
  publisherDownloads: PublisherDownload[];
  connectorListings: ConnectorListing[];
  marketplaceRevocations: MarketplaceRevocation[];
  schedulerLocks: SchedulerLock[];
  remoteSessions: RemoteSession[];
  instances: InstanceRecord[];
  instanceLogs: InstanceLogRecord[];
  capacitySamples: CapacitySample[];
  nextEventId: number;
}

export class CloudStore {
  readonly startedAt = new Date().toISOString();
  tenants: Tenant[] = [];
  users: CloudUser[] = [];
  devices: Device[] = [];
  licenses: LicenseRecord[] = [];
  content: ContentRecord[] = [];
  summaries: RunSummary[] = [];
  audit: AuditEvent[] = [];
  events: CloudEvent[] = [];
  leads: LeadRecord[] = [];
  downloadEvents: DownloadEventRecord[] = [];
  clientSessions: ClientSessionRecord[] = [];
  crashReports: CrashReportRecord[] = [];
  drafts: DraftRecord[] = [];
  artifacts: ArtifactRecord[] = [];
  workQueues: WorkQueue[] = [];
  queueItems: WorkQueueItem[] = [];
  workflowReleases: WorkflowRelease[] = [];
  sloConfigs: SloConfig[] = [];
  robotGroups: RobotGroup[] = [];
  robots: Robot[] = [];
  rolePolicies: RolePolicy[] = [];
  customRoles: CustomRole[] = [];
  userPermissionOverrides: UserPermissionOverride[] = [];
  sharedElements: SharedElement[] = [];
  ssoConfigs: SsoConfig[] = [];
  ldapConfigs: LdapConfig[] = [];
  scimConfigs: ScimConfig[] = [];
  pluginListings: PluginListing[] = [];
  publishers: PublisherAccount[] = [];
  publisherDownloads: PublisherDownload[] = [];
  connectorListings: ConnectorListing[] = [];
  marketplaceRevocations: MarketplaceRevocation[] = [];
  schedulerLocks: SchedulerLock[] = [];
  remoteSessions: RemoteSession[] = [];
  instances: InstanceRecord[] = [];
  instanceLogs: InstanceLogRecord[] = [];
  capacitySamples: CapacitySample[] = [];
  private nextEventId = 1;

  constructor(private readonly keys: KeyPairPem) {}

  id(prefix: string): string {
    return `${prefix}-${Date.now().toString(36)}-${randomBytes(4).toString('hex')}`;
  }

  snapshot(): CloudStoreSnapshot {
    return {
      tenants: this.tenants,
      users: this.users,
      devices: this.devices,
      licenses: this.licenses,
      content: this.content,
      summaries: this.summaries,
      audit: this.audit,
      events: this.events,
      leads: this.leads,
      downloadEvents: this.downloadEvents,
      clientSessions: this.clientSessions,
      crashReports: this.crashReports,
      drafts: this.drafts,
      artifacts: this.artifacts,
      workQueues: this.workQueues,
      queueItems: this.queueItems,
      workflowReleases: this.workflowReleases,
      sloConfigs: this.sloConfigs,
      robotGroups: this.robotGroups,
      robots: this.robots,
      rolePolicies: this.rolePolicies,
      customRoles: this.customRoles,
      userPermissionOverrides: this.userPermissionOverrides,
      sharedElements: this.sharedElements,
      ssoConfigs: this.ssoConfigs,
      ldapConfigs: this.ldapConfigs,
      scimConfigs: this.scimConfigs,
      pluginListings: this.pluginListings,
      publishers: this.publishers,
      publisherDownloads: this.publisherDownloads,
      connectorListings: this.connectorListings,
      marketplaceRevocations: this.marketplaceRevocations,
      schedulerLocks: this.schedulerLocks,
      remoteSessions: this.remoteSessions,
      instances: this.instances,
      instanceLogs: this.instanceLogs,
      capacitySamples: this.capacitySamples,
      nextEventId: this.nextEventId,
    };
  }

  restore(snapshot: Partial<CloudStoreSnapshot>): void {
    const arrays: Array<
      keyof Pick<
        CloudStoreSnapshot,
        | 'tenants'
        | 'users'
        | 'devices'
        | 'licenses'
        | 'content'
        | 'summaries'
        | 'audit'
        | 'events'
        | 'leads'
        | 'downloadEvents'
        | 'clientSessions'
        | 'crashReports'
        | 'drafts'
        | 'artifacts'
        | 'workQueues'
        | 'queueItems'
        | 'workflowReleases'
        | 'sloConfigs'
        | 'robotGroups'
        | 'robots'
        | 'rolePolicies'
        | 'customRoles'
        | 'userPermissionOverrides'
        | 'sharedElements'
        | 'ssoConfigs'
        | 'ldapConfigs'
        | 'scimConfigs'
        | 'pluginListings'
        | 'publishers'
        | 'publisherDownloads'
        | 'connectorListings'
        | 'marketplaceRevocations'
        | 'schedulerLocks'
        | 'remoteSessions'
        | 'instances'
        | 'instanceLogs'
        | 'capacitySamples'
      >
    > = [
      'tenants',
      'users',
      'devices',
      'licenses',
      'content',
      'summaries',
      'audit',
      'events',
      'leads',
      'downloadEvents',
      'clientSessions',
      'crashReports',
      'drafts',
      'artifacts',
      'workQueues',
      'queueItems',
      'workflowReleases',
      'sloConfigs',
      'robotGroups',
      'robots',
      'rolePolicies',
      'customRoles',
      'userPermissionOverrides',
      'sharedElements',
      'ssoConfigs',
      'ldapConfigs',
      'scimConfigs',
      'pluginListings',
      'publishers',
      'publisherDownloads',
      'connectorListings',
      'marketplaceRevocations',
      'schedulerLocks',
      'remoteSessions',
      'instances',
      'instanceLogs',
      'capacitySamples',
    ];
    for (const key of arrays) {
      const value = snapshot[key];
      if (Array.isArray(value)) {
        (this as unknown as Record<string, unknown>)[key] = value;
      }
    }
    this.rolePolicies = this.rolePolicies.map((policy) => {
      if (policy.permissionsVersion === ROLE_POLICY_PERMISSIONS_VERSION) {
        return policy;
      }
      return {
        ...policy,
        permissions: Array.from(
          new Set([...policy.permissions, ...defaultPermissions(policy.role)]),
        ),
        permissionsVersion: ROLE_POLICY_PERMISSIONS_VERSION,
      };
    });
    this.workQueues = this.workQueues.map((queue) => ({
      ...queue,
      robotGroupId: queue.robotGroupId ?? null,
      requiredCapabilities: Array.isArray(queue.requiredCapabilities)
        ? queue.requiredCapabilities
        : [],
      requiredMinVersion:
        typeof queue.requiredMinVersion === 'string' ? queue.requiredMinVersion : '',
    }));
    this.robots = this.robots.map((robot) => ({
      ...robot,
      draining: robot.draining === true,
      targetVersion: typeof robot.targetVersion === 'string' ? robot.targetVersion : '',
      maxConcurrency:
        Number.isFinite(robot.maxConcurrency) && (robot.maxConcurrency ?? 0) > 0
          ? Math.min(16, Math.floor(robot.maxConcurrency!))
          : 1,
    }));
    this.queueItems = this.queueItems.map((item) => ({
      ...item,
      idempotencyKey: item.idempotencyKey ?? null,
      compensation:
        item.compensation && typeof item.compensation === 'object' ? item.compensation : null,
      compensationItemId: item.compensationItemId ?? null,
      compensatedAt: item.compensatedAt ?? null,
    }));
    this.licenses = this.licenses.map((license) => ({
      ...license,
      features:
        Array.isArray(license.features) && license.features.length > 0
          ? license.features
          : defaultFeaturesForPlan(license.plan),
    }));
    this.tenants = this.tenants.map((tenant) => ({
      ...tenant,
      artifactRetentionDays:
        Number.isFinite(tenant.artifactRetentionDays) && tenant.artifactRetentionDays > 0
          ? Math.floor(tenant.artifactRetentionDays)
          : 30,
      monthlyRunQuota:
        Number.isFinite(tenant.monthlyRunQuota) && (tenant.monthlyRunQuota ?? 0) > 0
          ? Math.floor(tenant.monthlyRunQuota!)
          : 0,
      apiRateLimitPerMinute:
        Number.isFinite(tenant.apiRateLimitPerMinute) && (tenant.apiRateLimitPerMinute ?? 0) > 0
          ? Math.floor(tenant.apiRateLimitPerMinute!)
          : 600,
      storageQuotaMb:
        Number.isFinite(tenant.storageQuotaMb) && (tenant.storageQuotaMb ?? 0) > 0
          ? Math.floor(tenant.storageQuotaMb!)
          : 0,
      remoteOpsRequireApproval: tenant.remoteOpsRequireApproval !== false,
    }));
    this.sloConfigs = this.sloConfigs.map((config) => ({
      ...config,
      alertCooldownMs:
        Number.isFinite(config.alertCooldownMs) && config.alertCooldownMs > 0
          ? Math.floor(config.alertCooldownMs)
          : 15 * 60 * 1000,
      webhookSecretCiphertext:
        typeof config.webhookSecretCiphertext === 'string' ? config.webhookSecretCiphertext : null,
      lastAlertAt: config.lastAlertAt ?? null,
      lastAlertFingerprint: config.lastAlertFingerprint ?? null,
      lastAlertStatus:
        config.lastAlertStatus === 'sent' || config.lastAlertStatus === 'failed'
          ? config.lastAlertStatus
          : null,
      lastAlertError: config.lastAlertError ?? null,
    }));
    this.artifacts = this.artifacts.map((artifact) => ({
      ...artifact,
      idempotencyKey: artifact.idempotencyKey ?? null,
      redaction:
        artifact.redaction === 'pending' || artifact.redaction === 'redacted'
          ? artifact.redaction
          : 'none',
      redactedAt: artifact.redactedAt ?? null,
      redactedBy: artifact.redactedBy ?? null,
    }));
    this.pluginListings = this.pluginListings.map((listing) => ({
      ...listing,
      tenantId: listing.tenantId ?? null,
      publisherId: listing.publisherId ?? null,
      priceCents: Number.isFinite(listing.priceCents)
        ? Math.max(0, Math.floor(listing.priceCents))
        : 0,
      files: listing.files && typeof listing.files === 'object' ? listing.files : {},
      description: typeof listing.description === 'string' ? listing.description : '',
      reviewNote: typeof listing.reviewNote === 'string' ? listing.reviewNote : '',
      reviewedBy: listing.reviewedBy ?? null,
      reviewedAt: listing.reviewedAt ?? null,
      revokedAt: listing.revokedAt ?? null,
      revokedBy: listing.revokedBy ?? null,
      revokeReason: typeof listing.revokeReason === 'string' ? listing.revokeReason : '',
    }));
    this.connectorListings = this.connectorListings.map((listing) => ({
      ...listing,
      tenantId: listing.tenantId ?? null,
      kind: listing.kind === 'template' ? 'template' : 'connector',
      description: typeof listing.description === 'string' ? listing.description : '',
      tags: Array.isArray(listing.tags) ? listing.tags.map(String).slice(0, 20) : [],
      publisher: listing.publisher ?? null,
      reviewNote: typeof listing.reviewNote === 'string' ? listing.reviewNote : '',
      reviewedBy: listing.reviewedBy ?? null,
      reviewedAt: listing.reviewedAt ?? null,
      revokedAt: listing.revokedAt ?? null,
      revokedBy: listing.revokedBy ?? null,
      revokeReason: typeof listing.revokeReason === 'string' ? listing.revokeReason : '',
    }));
    if (this.connectorListings.length === 0) this.seedConnectorTemplates();
    this.connectorListings = this.connectorListings.map((listing) => {
      if (listing.publisher || listing.tenantId !== null || listing.status !== 'approved') {
        return listing;
      }
      try {
        return {
          ...listing,
          publisher: signConnectorManifest(listing.manifest as unknown as ConnectorManifest, {
            privateKeyPem: this.keys.privateKeyPem,
            keyId: 'dingbantongshi-marketplace',
          }),
        };
      } catch {
        return listing;
      }
    });
    this.marketplaceRevocations = this.marketplaceRevocations
      .filter((item) => item.kind === 'plugin' || item.kind === 'connector')
      .map((item) => ({
        ...item,
        version: item.version ?? null,
        reason: typeof item.reason === 'string' ? item.reason : '',
      }));
    this.publishers = this.publishers.map((publisher) => ({
      ...publisher,
      status: publisher.status === 'suspended' ? 'suspended' : 'active',
      revenueSharePercent: Math.min(100, Math.max(0, Number(publisher.revenueSharePercent) || 70)),
      payoutNote: typeof publisher.payoutNote === 'string' ? publisher.payoutNote : '',
    }));
    this.publisherDownloads = this.publisherDownloads.map((download) => ({
      ...download,
      settledAt: download.settledAt ?? null,
    }));
    const now = Date.now();
    this.schedulerLocks = this.schedulerLocks.filter(
      (lock) => new Date(lock.expiresAt).getTime() > now,
    );
    this.remoteSessions = this.remoteSessions.map((session) => ({
      ...session,
      status:
        session.status === 'pending' || session.status === 'approved' || session.status === 'ended'
          ? session.status
          : 'expired',
      approvedBy: session.approvedBy ?? null,
      approvedAt: session.approvedAt ?? null,
      expiresAt: session.expiresAt ?? null,
      endedAt: session.endedAt ?? null,
    }));
    const maxEventId = this.events.reduce((max, event) => Math.max(max, event.id), 0);
    this.nextEventId = Math.max(Number(snapshot.nextEventId) || 1, maxEventId + 1);
  }

  now(): string {
    return new Date().toISOString();
  }

  applyInstanceHeartbeat(
    input: InstanceHeartbeatInput,
    now = Date.now(),
  ): { instance: InstanceRecord; logs: number; sample: CapacitySample } {
    const at = new Date(now).toISOString();
    const existing = this.instances.find((item) => item.id === input.instanceId);
    const instance: InstanceRecord = {
      id: input.instanceId,
      version: input.version,
      role: input.role,
      region: input.region,
      startedAt: input.startedAt ?? existing?.startedAt ?? at,
      lastHeartbeatAt: at,
      metrics: input.metrics,
    };
    if (existing) {
      Object.assign(existing, instance);
    } else {
      this.instances.push(instance);
    }
    for (const log of input.logs) {
      const parsed = log.at ? new Date(log.at).getTime() : Number.NaN;
      this.instanceLogs.push({
        id: this.id('instance-log'),
        instanceId: input.instanceId,
        level: log.level,
        message: log.message,
        at: Number.isFinite(parsed) ? new Date(parsed).toISOString() : at,
        fields: log.fields ?? {},
      });
    }
    const sample: CapacitySample = {
      id: this.id('capacity'),
      instanceId: input.instanceId,
      at,
      metrics: input.metrics,
    };
    this.capacitySamples.push(sample);
    const cutoff = now - TELEMETRY_RETENTION_MS;
    this.instanceLogs = this.instanceLogs
      .filter((log) => new Date(log.at).getTime() >= cutoff)
      .slice(-MAX_INSTANCE_LOGS);
    this.capacitySamples = this.capacitySamples
      .filter((item) => new Date(item.at).getTime() >= cutoff)
      .slice(-MAX_CAPACITY_SAMPLES);
    return { instance, logs: input.logs.length, sample };
  }

  auditEvent(
    tenantId: string | null,
    actor: string,
    action: string,
    target: string,
    details: Record<string, unknown> = {},
  ): AuditEvent {
    const event: AuditEvent = {
      id: this.id('audit'),
      tenantId,
      actor,
      action,
      target,
      createdAt: this.now(),
      details,
    };
    this.audit.unshift(event);
    this.events.push({
      id: this.nextEventId++,
      tenantId,
      type: action,
      createdAt: event.createdAt,
      data: details,
    });
    return event;
  }

  findTenant(id: string): Tenant | undefined {
    return this.tenants.find((tenant) => tenant.id === id);
  }

  findUserByEmail(email: string): CloudUser | undefined {
    return this.users.find((user) => user.email.toLowerCase() === email.toLowerCase());
  }

  findUser(id: string): CloudUser | undefined {
    return this.users.find((user) => user.id === id);
  }

  findLicense(id: string): LicenseRecord | undefined {
    return this.licenses.find((license) => license.id === id);
  }

  findLicenseByCode(code: string): LicenseRecord | undefined {
    return this.licenses.find((license) => license.activationCode === code);
  }

  tenantLicense(tenantId: string): LicenseRecord | undefined {
    return this.licenses.find(
      (license) => license.tenantId === tenantId && license.status === 'active',
    );
  }

  licenseView(license: LicenseRecord): LicenseRecord & { state: LicenseState } {
    if (license.status === 'revoked') {
      return { ...license, state: 'expired' };
    }
    const claims = this.claimsFor(license, 'preview');
    return { ...license, state: licenseState(claims) };
  }

  claimsFor(license: LicenseRecord, deviceId: string): LicenseClaims {
    return {
      licenseId: license.id,
      tenantId: license.tenantId,
      plan: license.plan,
      seats: license.seats,
      deviceId,
      issuedAt: license.issuedAt,
      expiresAt: license.expiresAt,
      graceDays: license.graceDays,
      scopes: ['run', 'sync', 'content'],
      features:
        Array.isArray(license.features) && license.features.length > 0
          ? license.features
          : defaultFeaturesForPlan(license.plan),
    };
  }

  tenantDevices(tenantId: string): Device[] {
    return this.devices.filter((device) => device.tenantId === tenantId);
  }

  seatUsage(tenantId: string): number {
    return this.devices.filter(
      (device) => device.tenantId === tenantId && device.status !== 'blocked',
    ).length;
  }

  tenantContent(tenantId: string, since?: string): ContentRecord[] {
    return this.content
      .filter((item) => item.tenantId === null || item.tenantId === tenantId)
      .filter((item) => (since ? item.publishedAt > since : true))
      .sort((left, right) => right.publishedAt.localeCompare(left.publishedAt));
  }

  addContent(options: {
    tenantId: string | null;
    name: string;
    type: ContentRecord['type'];
    version: string;
    payload: unknown;
  }): ContentRecord {
    const signed = signContent(
      {
        id: this.id('content'),
        tenantId: options.tenantId,
        name: options.name,
        type: options.type,
        version: options.version,
        payload: options.payload,
        publishedAt: this.now(),
      },
      this.keys.privateKeyPem,
    );
    const record = {
      ...(signed.payload as Record<string, unknown>),
      signature: signed.signature,
      sha256: signed.sha256,
    } as unknown as ContentRecord;
    this.content.unshift(record);
    return record;
  }

  addPluginListing(options: {
    tenantId: string | null;
    publisherId?: string | null;
    priceCents?: number;
    pluginId: string;
    name: string;
    version: string;
    description: string;
    manifest: Record<string, unknown>;
    files: Record<string, string>;
    downloadUrl: string;
    packageSha256: string;
    signature: PluginPackageSignature;
    descriptorSha256: string;
    submittedBy: string;
  }): PluginListing {
    const listing: PluginListing = {
      id: this.id('plugin'),
      tenantId: options.tenantId,
      publisherId: options.publisherId ?? null,
      priceCents: Math.max(0, Math.floor(options.priceCents ?? 0)),
      pluginId: options.pluginId,
      name: options.name,
      version: options.version,
      description: options.description,
      manifest: options.manifest,
      files: options.files,
      package: {
        downloadUrl: options.downloadUrl,
        sha256: options.packageSha256,
        signature: options.signature,
      },
      descriptorSha256: options.descriptorSha256,
      status: 'pending',
      submittedBy: options.submittedBy,
      submittedAt: this.now(),
      reviewedBy: null,
      reviewedAt: null,
      reviewNote: '',
      revokedAt: null,
      revokedBy: null,
      revokeReason: '',
    };
    this.pluginListings.unshift(listing);
    return listing;
  }

  addPublisher(options: {
    name: string;
    email: string;
    revenueSharePercent?: number;
    payoutNote?: string;
  }): PublisherAccount {
    const now = this.now();
    const publisher: PublisherAccount = {
      id: this.id('publisher'),
      name: options.name,
      email: options.email,
      status: 'active',
      revenueSharePercent: Math.min(100, Math.max(0, options.revenueSharePercent ?? 70)),
      payoutNote: options.payoutNote ?? '',
      createdAt: now,
      updatedAt: now,
    };
    this.publishers.push(publisher);
    return publisher;
  }

  addPublisherDownload(options: {
    publisherId: string;
    listingId: string;
    pluginId: string;
    version: string;
    priceCents: number;
    revenueSharePercent: number;
  }): PublisherDownload {
    const publisherAmountCents = Math.round(
      (options.priceCents * options.revenueSharePercent) / 100,
    );
    const download: PublisherDownload = {
      id: this.id('publisher-download'),
      publisherId: options.publisherId,
      listingId: options.listingId,
      pluginId: options.pluginId,
      version: options.version,
      priceCents: options.priceCents,
      publisherAmountCents,
      platformAmountCents: options.priceCents - publisherAmountCents,
      createdAt: this.now(),
      settledAt: null,
    };
    this.publisherDownloads.unshift(download);
    return download;
  }

  addConnectorListing(options: {
    tenantId: string | null;
    kind: ConnectorListing['kind'];
    connectorId: string;
    name: string;
    version: string;
    description: string;
    manifest: Record<string, unknown>;
    tags: string[];
    publisher?: ConnectorListing['publisher'];
    submittedBy: string;
    approved?: boolean;
  }): ConnectorListing {
    const listing: ConnectorListing = {
      id: this.id('connector'),
      tenantId: options.tenantId,
      kind: options.kind,
      connectorId: options.connectorId,
      name: options.name,
      version: options.version,
      description: options.description,
      manifest: options.manifest,
      tags: options.tags,
      publisher:
        options.publisher ??
        (options.approved
          ? signConnectorManifest(options.manifest as unknown as ConnectorManifest, {
              privateKeyPem: this.keys.privateKeyPem,
              keyId: 'dingbantongshi-marketplace',
            })
          : null),
      status: options.approved ? 'approved' : 'pending',
      submittedBy: options.submittedBy,
      submittedAt: this.now(),
      reviewedBy: options.approved ? options.submittedBy : null,
      reviewedAt: options.approved ? this.now() : null,
      reviewNote: options.approved ? 'official' : '',
      revokedAt: null,
      revokedBy: null,
      revokeReason: '',
    };
    this.connectorListings.unshift(listing);
    return listing;
  }

  addMarketplaceRevocation(options: {
    kind: MarketplaceRevocation['kind'];
    targetId: string;
    version: string | null;
    listingId: string;
    reason: string;
    revokedBy: string;
  }): MarketplaceRevocation {
    const revocation: MarketplaceRevocation = {
      id: this.id('revocation'),
      kind: options.kind,
      targetId: options.targetId,
      version: options.version,
      listingId: options.listingId,
      reason: options.reason,
      revokedAt: this.now(),
      revokedBy: options.revokedBy,
    };
    this.marketplaceRevocations.unshift(revocation);
    return revocation;
  }

  signedMarketplaceRevocations(): SignedContent<MarketplaceRevocationPayload> {
    const payload: MarketplaceRevocationPayload = {
      schemaVersion: 1,
      generatedAt: this.now(),
      plugins: this.marketplaceRevocations
        .filter((item) => item.kind === 'plugin')
        .map((item) => ({
          pluginId: item.targetId,
          version: item.version,
          reason: item.reason,
          revokedAt: item.revokedAt,
        })),
      connectors: this.marketplaceRevocations
        .filter((item) => item.kind === 'connector')
        .map((item) => ({
          connectorId: item.targetId,
          version: item.version,
          reason: item.reason,
          revokedAt: item.revokedAt,
        })),
    };
    return signContent(payload, this.keys.privateKeyPem);
  }

  tenantSummaries(tenantId: string): RunSummary[] {
    return this.summaries.filter((summary) => summary.tenantId === tenantId);
  }

  seedConnectorTemplates(): number {
    let added = 0;
    const addTemplate = (options: Parameters<CloudStore['addConnectorListing']>[0]): void => {
      if (
        this.connectorListings.some(
          (listing) =>
            listing.kind === options.kind &&
            listing.connectorId === options.connectorId &&
            listing.version === options.version,
        )
      ) {
        return;
      }
      this.addConnectorListing(options);
      added += 1;
    };
    addTemplate({
      tenantId: null,
      kind: 'template',
      connectorId: 'github.issues',
      name: 'GitHub Issues',
      version: '1.0.0',
      description: '列出仓库 Issue，按页聚合结果。',
      manifest: {
        schemaVersion: 1,
        id: 'github.issues',
        name: 'GitHub Issues',
        version: '1.0.0',
        description: '列出仓库 Issue，按页聚合结果。',
        baseUrl: 'https://api.github.com',
        auth: { type: 'bearer', tokenSecret: 'github-token' },
        permissions: ['network', 'secrets'],
        operations: [
          {
            id: 'listIssues',
            method: 'GET',
            path: '/repos/{owner}/{repo}/issues',
            body: 'none',
            input: [
              { name: 'owner', type: 'string', required: true },
              { name: 'repo', type: 'string', required: true },
              { name: 'state', type: 'string' },
            ],
            pagination: {
              mode: 'page',
              pageParam: 'page',
              limitParam: 'per_page',
              maxPages: 10,
            },
            retry: { attempts: 3, backoffMs: 500 },
            rateLimitPerMinute: 60,
          },
        ],
      },
      tags: ['开发', 'Issue', '官方模板'],
      submittedBy: 'system',
      approved: true,
    });
    addTemplate({
      tenantId: null,
      kind: 'template',
      connectorId: 'slack.messages',
      name: 'Slack 消息',
      version: '1.0.0',
      description: '向 Slack 频道发送文本消息。',
      manifest: {
        schemaVersion: 1,
        id: 'slack.messages',
        name: 'Slack 消息',
        version: '1.0.0',
        description: '向 Slack 频道发送文本消息。',
        baseUrl: 'https://slack.com/api',
        auth: { type: 'bearer', tokenSecret: 'slack-token' },
        permissions: ['network', 'secrets'],
        operations: [
          {
            id: 'postMessage',
            method: 'POST',
            path: '/chat.postMessage',
            body: 'json',
            input: [
              { name: 'channel', type: 'string', required: true },
              { name: 'text', type: 'string', required: true },
            ],
            retry: { attempts: 2, backoffMs: 500 },
            rateLimitPerMinute: 60,
          },
        ],
      },
      tags: ['通知', 'IM', '官方模板'],
      submittedBy: 'system',
      approved: true,
    });
    addTemplate({
      tenantId: null,
      kind: 'template',
      connectorId: 'webhook.generic',
      name: '通用 Webhook',
      version: '1.0.0',
      description: '向自定义 Webhook 地址发送 JSON 事件。',
      manifest: {
        schemaVersion: 1,
        id: 'webhook.generic',
        name: '通用 Webhook',
        version: '1.0.0',
        description: '向自定义 Webhook 地址发送 JSON 事件。',
        baseUrl: 'https://example.com',
        auth: { type: 'none' },
        permissions: ['network'],
        operations: [
          {
            id: 'postEvent',
            method: 'POST',
            path: '/hooks/{key}',
            body: 'json',
            input: [
              { name: 'key', type: 'string', required: true },
              { name: 'payload', type: 'json', required: true },
            ],
            retry: { attempts: 3, backoffMs: 1000 },
          },
        ],
      },
      tags: ['Webhook', '通用', '官方模板'],
      submittedBy: 'system',
      approved: true,
    });
    addTemplate({
      tenantId: null,
      kind: 'template',
      connectorId: 'crm.contacts',
      name: 'CRM 客户查询',
      version: '1.0.0',
      description: '按关键词分页查询 CRM 客户，返回客户编号、名称和联系方式。',
      manifest: {
        schemaVersion: 1,
        id: 'crm.contacts',
        name: 'CRM 客户查询',
        version: '1.0.0',
        description: '按关键词分页查询 CRM 客户。',
        baseUrl: 'https://api.example-crm.com',
        auth: { type: 'bearer', tokenSecret: 'crm-token' },
        permissions: ['network', 'secrets'],
        operations: [
          {
            id: 'listContacts',
            method: 'GET',
            path: '/contacts',
            body: 'none',
            input: [
              { name: 'keyword', type: 'string' },
              { name: 'owner', type: 'string' },
            ],
            pagination: {
              mode: 'page',
              pageParam: 'page',
              limitParam: 'pageSize',
              maxPages: 20,
            },
            retry: { attempts: 3, backoffMs: 500 },
            rateLimitPerMinute: 120,
          },
        ],
      },
      tags: ['CRM', '客户', '官方模板'],
      submittedBy: 'system',
      approved: true,
    });
    addTemplate({
      tenantId: null,
      kind: 'template',
      connectorId: 'shop.orders',
      name: '电商订单同步',
      version: '1.0.0',
      description: '分页拉取订单，按状态和更新时间过滤，适合订单汇总和发货处理。',
      manifest: {
        schemaVersion: 1,
        id: 'shop.orders',
        name: '电商订单同步',
        version: '1.0.0',
        description: '分页拉取电商订单。',
        baseUrl: 'https://api.example-shop.com',
        auth: { type: 'bearer', tokenSecret: 'shop-token' },
        permissions: ['network', 'secrets'],
        operations: [
          {
            id: 'listOrders',
            method: 'GET',
            path: '/orders',
            body: 'none',
            input: [
              { name: 'status', type: 'string' },
              { name: 'updatedSince', type: 'string' },
            ],
            pagination: {
              mode: 'page',
              pageParam: 'page',
              limitParam: 'limit',
              maxPages: 50,
            },
            retry: { attempts: 3, backoffMs: 1000 },
            rateLimitPerMinute: 60,
          },
        ],
      },
      tags: ['电商', '订单', '官方模板'],
      submittedBy: 'system',
      approved: true,
    });
    addTemplate({
      tenantId: null,
      kind: 'template',
      connectorId: 'finance.invoices',
      name: '财务发票查验',
      version: '1.0.0',
      description: '按月查询发票并提交发票号查验，适合财务对账和发票归档。',
      manifest: {
        schemaVersion: 1,
        id: 'finance.invoices',
        name: '财务发票查验',
        version: '1.0.0',
        description: '查询发票并提交查验。',
        baseUrl: 'https://api.example-finance.com',
        auth: { type: 'bearer', tokenSecret: 'finance-token' },
        permissions: ['network', 'secrets'],
        operations: [
          {
            id: 'listInvoices',
            method: 'GET',
            path: '/invoices',
            body: 'none',
            input: [{ name: 'month', type: 'string' }],
            pagination: {
              mode: 'page',
              pageParam: 'page',
              limitParam: 'size',
              maxPages: 30,
            },
            retry: { attempts: 3, backoffMs: 1000 },
            rateLimitPerMinute: 60,
          },
          {
            id: 'verifyInvoice',
            method: 'POST',
            path: '/invoices/verify',
            body: 'json',
            input: [
              { name: 'invoiceNo', type: 'string', required: true },
              { name: 'amount', type: 'number' },
            ],
            retry: { attempts: 2, backoffMs: 1000 },
            rateLimitPerMinute: 30,
          },
        ],
      },
      tags: ['财务', '发票', '官方模板'],
      submittedBy: 'system',
      approved: true,
    });
    return added;
  }

  /**
   * Adds official templates that are missing from an existing store. Seeded
   * stores are never re-seeded, so shipping a new template needs this merge.
   */
  syncOfficialTemplates(): number {
    let added = 0;
    for (const template of OFFICIAL_TEMPLATE_SEEDS) {
      const exists = this.content.some(
        (record) =>
          record.tenantId === null && record.type === 'template' && record.name === template.name,
      );
      if (exists) continue;
      this.addContent({
        tenantId: null,
        name: template.name,
        type: 'template',
        version: template.version,
        payload: {
          kind: 'dingbantongshi.template.v1',
          name: template.name,
          summary: template.summary,
          icon: template.icon,
          estimate: template.estimate,
          workflow: template.workflow,
        },
      });
      added += 1;
    }
    return added;
  }

  seed(): void {
    const createdAt = this.now();
    const tenant: Tenant = {
      id: 'tenant-yunfan',
      name: '云帆贸易',
      status: 'active',
      plan: 'professional',
      seats: 10,
      artifactRetentionDays: 30,
      monthlyRunQuota: 0,
      apiRateLimitPerMinute: 600,
      storageQuotaMb: 0,
      remoteOpsRequireApproval: true,
      createdAt,
    };
    this.tenants.push(tenant);

    const adminTotpSecret = process.env.DINGBANTONGSHI_ADMIN_TOTP_SECRET?.trim();
    const configuredAdminPassword = process.env.DINGBANTONGSHI_ADMIN_PASSWORD?.trim();
    if (process.env.NODE_ENV === 'production' && !configuredAdminPassword) {
      throw new Error('DINGBANTONGSHI_ADMIN_PASSWORD is required when NODE_ENV=production');
    }
    const platformAdmin: CloudUser = {
      id: 'user-platform-admin',
      tenantId: null,
      email: 'admin@dingbantongshi.dev',
      name: '平台运营',
      role: 'platform_admin',
      passwordHash: hashPassword(configuredAdminPassword || 'DingBanTongShi!2026'),
      ...(adminTotpSecret ? { totpSecret: adminTotpSecret } : {}),
      status: 'active',
    };
    const owner: CloudUser = {
      id: 'user-yunfan-owner',
      tenantId: tenant.id,
      email: 'owner@yunfan.example',
      name: '张敏',
      role: 'owner',
      passwordHash: hashPassword('Yunfan!2026'),
      status: 'active',
    };
    const member: CloudUser = {
      id: 'user-yunfan-member',
      tenantId: tenant.id,
      email: 'member@yunfan.example',
      name: '李娜',
      role: 'member',
      passwordHash: hashPassword('Member!2026'),
      status: 'active',
    };
    this.users.push(platformAdmin, owner, member);

    const license: LicenseRecord = {
      id: 'lic-yunfan-2026',
      tenantId: tenant.id,
      plan: 'professional',
      seats: 10,
      activationCode: 'FP-YUNFAN-2026',
      issuedAt: createdAt,
      expiresAt: '2027-12-07T23:59:59.000Z',
      graceDays: 7,
      features: defaultFeaturesForPlan('professional'),
      status: 'active',
      revokedAt: null,
    };
    this.licenses.push(license);

    this.devices.push({
      id: 'device-yunfan-finance',
      tenantId: tenant.id,
      userId: owner.id,
      name: '财务-PC1',
      version: '0.0.0',
      status: 'approved',
      lastSeenAt: createdAt,
      createdAt,
    });

    const robotGroup: RobotGroup = {
      id: 'robot-group-yunfan-finance',
      tenantId: tenant.id,
      name: '财务机器人组',
      description: '负责对账、开票和订单汇总',
      createdAt,
    };
    this.robotGroups.push(robotGroup);
    this.robots.push({
      id: 'robot-yunfan-finance-1',
      tenantId: tenant.id,
      name: '财务-PC1',
      deviceId: 'device-yunfan-finance',
      groupId: robotGroup.id,
      status: 'online',
      version: '0.0.0',
      capabilities: ['browser', 'desktop', 'excel'],
      lastHeartbeatAt: createdAt,
      draining: false,
      createdAt,
    });

    const orderQueue: WorkQueue = {
      id: 'queue-yunfan-orders',
      tenantId: tenant.id,
      name: '订单处理队列',
      description: '订单汇总、开票和回传队列',
      robotGroupId: null,
      requiredCapabilities: [],
      requiredMinVersion: '',
      status: 'active',
      createdBy: owner.email,
      createdAt,
    };
    this.workQueues.push(orderQueue);
    this.queueItems.push(
      {
        id: 'queue-item-seed-1',
        tenantId: tenant.id,
        queueId: orderQueue.id,
        status: 'pending',
        priority: 5,
        payload: { orderNo: 'SO-20261208-001', customer: '云帆示例客户' },
        reference: 'SO-20261208-001',
        attempts: 0,
        maxAttempts: 3,
        idempotencyKey: null,
        robotId: null,
        leaseExpiresAt: null,
        lastError: null,
        result: null,
        createdBy: owner.email,
        createdAt,
        startedAt: null,
        finishedAt: null,
        updatedAt: createdAt,
      },
      {
        id: 'queue-item-seed-2',
        tenantId: tenant.id,
        queueId: orderQueue.id,
        status: 'success',
        priority: 3,
        payload: { orderNo: 'SO-20261207-018', customer: '示例客户' },
        reference: 'SO-20261207-018',
        attempts: 1,
        maxAttempts: 3,
        idempotencyKey: null,
        robotId: 'robot-yunfan-finance-1',
        leaseExpiresAt: null,
        lastError: null,
        result: { invoice: 'INV-20261207-018' },
        createdBy: owner.email,
        createdAt,
        startedAt: createdAt,
        finishedAt: createdAt,
        updatedAt: createdAt,
      },
    );

    this.syncOfficialTemplates();

    this.seedConnectorTemplates();

    this.summaries.push(
      {
        id: 'summary-seed-1',
        tenantId: tenant.id,
        deviceId: 'device-yunfan-finance',
        taskId: 'task-1',
        taskName: '每日对账',
        status: 'success',
        startedAt: createdAt,
        durationMs: 18400,
        trigger: 'schedule',
        errorCode: null,
        uploadedAt: createdAt,
      },
      {
        id: 'summary-seed-2',
        tenantId: tenant.id,
        deviceId: 'device-yunfan-finance',
        taskId: 'task-2',
        taskName: '订单汇总',
        status: 'failed',
        startedAt: createdAt,
        durationMs: 7200,
        trigger: 'manual',
        errorCode: 'ELEMENT_NOT_FOUND',
        uploadedAt: createdAt,
      },
    );

    this.leads.push(
      {
        id: 'lead-seed-1',
        name: '陈女士',
        email: 'chen@example.com',
        company: '小型贸易公司',
        message: '想了解财务对账模板能否接我们的支付平台。',
        sourcePage: '/scenarios/finance-reconciliation',
        utmSource: 'baidu',
        utmMedium: 'organic',
        utmCampaign: '',
        createdAt,
      },
      {
        id: 'lead-seed-2',
        name: '刘先生',
        email: 'liu@example.com',
        company: '电商工作室',
        message: '需要每天导出多个店铺订单。',
        sourcePage: '/templates/ecommerce-orders-export',
        utmSource: 'google',
        utmMedium: 'cpc',
        utmCampaign: 'orders-2026',
        createdAt,
      },
    );
    this.downloadEvents.push(
      {
        id: 'download-seed-1',
        version: '0.0.0',
        sourcePage: '/',
        source: 'cta',
        referrer: '',
        utmSource: 'baidu',
        utmMedium: 'organic',
        utmCampaign: '',
        createdAt,
      },
      {
        id: 'download-seed-2',
        version: '0.0.0',
        sourcePage: '/download',
        source: 'download-page',
        referrer: 'https://www.baidu.com/',
        utmSource: 'baidu',
        utmMedium: 'organic',
        utmCampaign: '',
        createdAt,
      },
    );

    this.auditEvent(null, 'system', 'tenant.created', tenant.id, { name: tenant.name });
    this.auditEvent(tenant.id, 'system', 'license.issued', license.id, {
      plan: license.plan,
      seats: license.seats,
    });
  }
}

export type { Role };
