import { createHash, createPublicKey, sign, verify } from 'node:crypto';

export const CONNECTOR_MANIFEST_VERSION = 1;
export const CONNECTOR_SIGNATURE_VERSION = 1;

export type ConnectorAuth =
  | { type: 'none' }
  | { type: 'basic'; usernameSecret: string; passwordSecret: string }
  | { type: 'bearer'; tokenSecret: string }
  | { type: 'apiKey'; in: 'header' | 'query'; name: string; secret: string }
  | {
      type: 'oauth2';
      tokenUrl: string;
      clientIdSecret: string;
      clientSecretSecret: string;
      scopes?: string[];
      /** Optional refresh-token secret; enables refresh-token grants and rotation. */
      refreshTokenSecret?: string;
    };

export type ConnectorHttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
export type ConnectorInputType = 'string' | 'number' | 'boolean' | 'json';

export interface ConnectorOperationInput {
  name: string;
  type: ConnectorInputType;
  required?: boolean;
  description?: string;
}

export interface ConnectorOperation {
  id: string;
  method: ConnectorHttpMethod;
  path: string;
  headers?: Record<string, string>;
  body?: 'none' | 'json' | 'form';
  input?: ConnectorOperationInput[];
  pagination?: {
    mode: 'none' | 'page' | 'cursor';
    pageParam?: string;
    cursorParam?: string;
    limitParam?: string;
    nextPath?: string;
    maxPages?: number;
  };
  retry?: { attempts: number; backoffMs: number };
  rateLimitPerMinute?: number;
  deprecated?: { since: string; message: string; replacement?: string };
}

export interface ConnectorManifest {
  schemaVersion: typeof CONNECTOR_MANIFEST_VERSION;
  id: string;
  name: string;
  version: string;
  description?: string;
  baseUrl: string;
  auth: ConnectorAuth;
  permissions: Array<'network' | 'secrets'>;
  operations: ConnectorOperation[];
  minClientVersion?: string;
  signature?: string;
}

export interface ConnectorValidation {
  valid: boolean;
  errors: string[];
  manifest?: ConnectorManifest;
}

const ID_PATTERN = /^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/i;
const VERSION_PATTERN = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;
const OPERATION_ID = /^[a-z][a-zA-Z0-9_-]*$/;

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

function parseVersion(value: string): number[] {
  return value
    .trim()
    .replace(/^v/i, '')
    .split(/[.+-]/)
    .slice(0, 3)
    .map((part) => {
      const parsed = Number.parseInt(part, 10);
      return Number.isFinite(parsed) ? parsed : 0;
    });
}

/** Compare major.minor.patch; pre-release suffixes share the same base version. */
export function connectorVersionMeets(actual: string, required: string): boolean {
  if (!required.trim()) return true;
  const left = parseVersion(actual);
  const right = parseVersion(required);
  for (let index = 0; index < 3; index += 1) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) return difference > 0;
  }
  return true;
}

function validateAuth(
  auth: unknown,
  permissions: Array<'network' | 'secrets'>,
  errors: string[],
): void {
  if (!auth || typeof auth !== 'object' || Array.isArray(auth)) {
    errors.push('auth must be an object');
    return;
  }
  const value = auth as Record<string, unknown>;
  const type = value.type;
  if (!['none', 'basic', 'bearer', 'apiKey', 'oauth2'].includes(String(type))) {
    errors.push('auth.type must be none, basic, bearer, apiKey or oauth2');
    return;
  }
  if (type !== 'none' && !permissions.includes('secrets')) {
    errors.push('connectors with auth must declare the secrets permission');
  }
  if (type === 'basic') {
    if (typeof value.usernameSecret !== 'string' || !value.usernameSecret) {
      errors.push('basic auth requires usernameSecret');
    }
    if (typeof value.passwordSecret !== 'string' || !value.passwordSecret) {
      errors.push('basic auth requires passwordSecret');
    }
  } else if (type === 'bearer' && (typeof value.tokenSecret !== 'string' || !value.tokenSecret)) {
    errors.push('bearer auth requires tokenSecret');
  } else if (type === 'apiKey') {
    if (value.in !== 'header' && value.in !== 'query') {
      errors.push('apiKey auth requires in=header or in=query');
    }
    if (typeof value.name !== 'string' || !value.name) errors.push('apiKey auth requires name');
    if (typeof value.secret !== 'string' || !value.secret)
      errors.push('apiKey auth requires secret');
  } else if (type === 'oauth2') {
    if (typeof value.tokenUrl !== 'string' || !isHttpUrl(value.tokenUrl)) {
      errors.push('oauth2 tokenUrl must be an http(s) URL');
    }
    if (typeof value.clientIdSecret !== 'string' || !value.clientIdSecret) {
      errors.push('oauth2 auth requires clientIdSecret');
    }
    if (typeof value.clientSecretSecret !== 'string' || !value.clientSecretSecret) {
      errors.push('oauth2 auth requires clientSecretSecret');
    }
  }
}

function validateOperation(
  operation: unknown,
  index: number,
  operationIds: Set<string>,
  errors: string[],
): void {
  const path = `/operations/${index}`;
  if (!operation || typeof operation !== 'object' || Array.isArray(operation)) {
    errors.push(`${path} must be an object`);
    return;
  }
  const value = operation as Record<string, unknown>;
  if (typeof value.id !== 'string' || !OPERATION_ID.test(value.id)) {
    errors.push(`${path}.id is invalid`);
  } else if (operationIds.has(value.id)) {
    errors.push(`${path}.id is duplicated`);
  } else {
    operationIds.add(value.id);
  }
  if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(String(value.method))) {
    errors.push(`${path}.method is invalid`);
  }
  if (
    typeof value.path !== 'string' ||
    !value.path.startsWith('/') ||
    value.path.startsWith('//')
  ) {
    errors.push(`${path}.path must be a relative path starting with /`);
  }
  if (value.body !== undefined && !['none', 'json', 'form'].includes(String(value.body))) {
    errors.push(`${path}.body must be none, json or form`);
  }
  if (value.retry !== undefined) {
    const retry = value.retry as Record<string, unknown>;
    const attempts = Number(retry.attempts);
    const backoff = Number(retry.backoffMs);
    if (!Number.isInteger(attempts) || attempts < 1 || attempts > 10) {
      errors.push(`${path}.retry.attempts must be between 1 and 10`);
    }
    if (!Number.isFinite(backoff) || backoff < 0 || backoff > 60_000) {
      errors.push(`${path}.retry.backoffMs is invalid`);
    }
  }
  if (value.rateLimitPerMinute !== undefined) {
    const rate = Number(value.rateLimitPerMinute);
    if (!Number.isFinite(rate) || rate < 0 || rate > 100_000) {
      errors.push(`${path}.rateLimitPerMinute is invalid`);
    }
  }
  if (value.input !== undefined) {
    if (!Array.isArray(value.input)) {
      errors.push(`${path}.input must be an array`);
    } else {
      const names = new Set<string>();
      value.input.forEach((field, fieldIndex) => {
        const record = field as Record<string, unknown>;
        if (typeof record.name !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(record.name)) {
          errors.push(`${path}.input/${fieldIndex}.name is invalid`);
        } else if (names.has(record.name)) {
          errors.push(`${path}.input/${fieldIndex}.name is duplicated`);
        } else {
          names.add(record.name);
        }
        if (!['string', 'number', 'boolean', 'json'].includes(String(record.type))) {
          errors.push(`${path}.input/${fieldIndex}.type is invalid`);
        }
      });
    }
  }
  if (value.pagination !== undefined) {
    const pagination = value.pagination as Record<string, unknown>;
    if (!['none', 'page', 'cursor'].includes(String(pagination.mode))) {
      errors.push(`${path}.pagination.mode must be none, page or cursor`);
    }
    if (pagination.mode === 'page' && typeof pagination.pageParam !== 'string') {
      errors.push(`${path}.pagination.pageParam is required for page mode`);
    }
    if (pagination.mode === 'cursor' && typeof pagination.cursorParam !== 'string') {
      errors.push(`${path}.pagination.cursorParam is required for cursor mode`);
    }
    if (pagination.maxPages !== undefined) {
      const maxPages = Number(pagination.maxPages);
      if (!Number.isInteger(maxPages) || maxPages < 1 || maxPages > 1000) {
        errors.push(`${path}.pagination.maxPages must be between 1 and 1000`);
      }
    }
  }
  if (value.deprecated !== undefined) {
    const deprecated = value.deprecated as Record<string, unknown>;
    if (typeof deprecated.since !== 'string' || !VERSION_PATTERN.test(deprecated.since)) {
      errors.push(`${path}.deprecated.since must be semver`);
    }
    if (typeof deprecated.message !== 'string' || !deprecated.message.trim()) {
      errors.push(`${path}.deprecated.message is required`);
    }
  }
}

export function validateConnectorManifest(input: unknown): ConnectorValidation {
  const errors: string[] = [];
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { valid: false, errors: ['manifest must be an object'] };
  }
  const value = input as Record<string, unknown>;
  if (value.schemaVersion !== CONNECTOR_MANIFEST_VERSION) {
    errors.push(`schemaVersion must be ${CONNECTOR_MANIFEST_VERSION}`);
  }
  if (typeof value.id !== 'string' || !ID_PATTERN.test(value.id) || value.id.length > 80) {
    errors.push('id must be 1-80 characters using letters, digits, dot, dash or underscore');
  }
  if (typeof value.name !== 'string' || !value.name.trim() || value.name.length > 120) {
    errors.push('name is required (max 120 characters)');
  }
  if (typeof value.version !== 'string' || !VERSION_PATTERN.test(value.version)) {
    errors.push('version must be semver, for example 1.2.0');
  }
  if (typeof value.baseUrl !== 'string' || !isHttpUrl(value.baseUrl)) {
    errors.push('baseUrl must be an http(s) URL');
  }
  const permissions = Array.isArray(value.permissions)
    ? value.permissions.filter(
        (item): item is 'network' | 'secrets' => item === 'network' || item === 'secrets',
      )
    : [];
  if (!permissions.includes('network')) {
    errors.push('connector must declare the network permission');
  }
  validateAuth(value.auth, permissions, errors);
  const operationIds = new Set<string>();
  if (!Array.isArray(value.operations) || value.operations.length === 0) {
    errors.push('operations must be a non-empty array');
  } else {
    value.operations.forEach((operation, index) => {
      validateOperation(operation, index, operationIds, errors);
    });
  }
  if (value.minClientVersion !== undefined) {
    if (
      typeof value.minClientVersion !== 'string' ||
      !VERSION_PATTERN.test(value.minClientVersion)
    ) {
      errors.push('minClientVersion must be semver when provided');
    }
  }
  if (value.signature !== undefined && typeof value.signature !== 'string') {
    errors.push('signature must be a string');
  }
  if (errors.length > 0) return { valid: false, errors };
  return {
    valid: true,
    errors: [],
    manifest: {
      schemaVersion: CONNECTOR_MANIFEST_VERSION,
      id: String(value.id),
      name: String(value.name),
      version: String(value.version),
      ...(typeof value.description === 'string' ? { description: value.description } : {}),
      baseUrl: String(value.baseUrl),
      auth: value.auth as ConnectorAuth,
      permissions: [...new Set(permissions)],
      operations: value.operations as ConnectorOperation[],
      ...(typeof value.minClientVersion === 'string'
        ? { minClientVersion: value.minClientVersion }
        : {}),
      ...(typeof value.signature === 'string' ? { signature: value.signature } : {}),
    },
  };
}

export interface ConnectorPublisherSignature {
  schemaVersion: typeof CONNECTOR_SIGNATURE_VERSION;
  algorithm: 'ed25519';
  keyId: string;
  publicKey: string;
  signature: string;
}

function canonicalJson(value: unknown): string {
  if (value === undefined) return 'null';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`;
}

/** The descriptor excludes the manifest's optional signature field. */
export function connectorDescriptorPayload(manifest: ConnectorManifest): string {
  const { signature: _signature, ...descriptor } = manifest;
  return canonicalJson(descriptor);
}

export function connectorDescriptorSha256(manifest: ConnectorManifest): string {
  return createHash('sha256').update(connectorDescriptorPayload(manifest)).digest('hex');
}

export function signConnectorManifest(
  manifest: ConnectorManifest,
  options: { privateKeyPem: string; keyId: string },
): ConnectorPublisherSignature {
  const publicKey = createPublicKey(options.privateKeyPem)
    .export({ type: 'spki', format: 'pem' })
    .toString();
  return {
    schemaVersion: CONNECTOR_SIGNATURE_VERSION,
    algorithm: 'ed25519',
    keyId: options.keyId.trim().slice(0, 200),
    publicKey,
    signature: sign(
      null,
      Buffer.from(connectorDescriptorPayload(manifest)),
      options.privateKeyPem,
    ).toString('base64url'),
  };
}

export function verifyConnectorManifestSignature(
  manifest: ConnectorManifest,
  signatureInput: unknown,
  trustedKeys?: Record<string, string>,
): ConnectorPublisherSignature {
  if (!signatureInput || typeof signatureInput !== 'object' || Array.isArray(signatureInput)) {
    throw new Error('connector publisher signature must be an object');
  }
  const value = signatureInput as Record<string, unknown>;
  if (value.schemaVersion !== CONNECTOR_SIGNATURE_VERSION) {
    throw new Error(`connector signature schemaVersion must be ${CONNECTOR_SIGNATURE_VERSION}`);
  }
  if (value.algorithm !== 'ed25519') {
    throw new Error('connector signature algorithm must be ed25519');
  }
  if (typeof value.keyId !== 'string' || !value.keyId.trim()) {
    throw new Error('connector signature keyId is required');
  }
  if (typeof value.publicKey !== 'string' || !value.publicKey.includes('PUBLIC KEY')) {
    throw new Error('connector signature publicKey must be a PEM public key');
  }
  if (typeof value.signature !== 'string' || !value.signature.trim()) {
    throw new Error('connector signature is required');
  }
  const signature: ConnectorPublisherSignature = {
    schemaVersion: CONNECTOR_SIGNATURE_VERSION,
    algorithm: 'ed25519',
    keyId: value.keyId.trim().slice(0, 200),
    publicKey: value.publicKey.trim(),
    signature: value.signature.trim(),
  };
  if (trustedKeys) {
    const trusted = trustedKeys[signature.keyId];
    if (!trusted || trusted.trim() !== signature.publicKey) {
      throw new Error(`connector signing key is not trusted: ${signature.keyId}`);
    }
  }
  const valid = verify(
    null,
    Buffer.from(connectorDescriptorPayload(manifest)),
    signature.publicKey,
    Buffer.from(signature.signature, 'base64url'),
  );
  if (!valid) throw new Error('connector signature is invalid');
  return signature;
}

export function activeConnectorOperations(manifest: ConnectorManifest): ConnectorOperation[] {
  return manifest.operations.filter((operation) => !operation.deprecated);
}

export function connectorOperation(
  manifest: ConnectorManifest,
  operationId: string,
): ConnectorOperation | undefined {
  return manifest.operations.find((operation) => operation.id === operationId);
}
