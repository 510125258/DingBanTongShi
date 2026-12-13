export interface PluginRevocation {
  pluginId: string;
  version: string | null;
  reason: string;
  revokedAt: string;
}

export interface ConnectorPublisherSignature {
  schemaVersion: 1;
  algorithm: 'ed25519';
  keyId: string;
  publicKey: string;
  signature: string;
}

export interface RevocationPayload {
  schemaVersion: 1;
  generatedAt: string;
  plugins: PluginRevocation[];
  connectors: Array<{
    connectorId: string;
    version: string | null;
    reason: string;
    revokedAt: string;
  }>;
}

interface SignedRevocations {
  payload: RevocationPayload;
  sha256: string;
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

function pemBytes(pem: string): ArrayBuffer {
  const base64 = pem
    .replace(/-----BEGIN PUBLIC KEY-----/, '')
    .replace(/-----END PUBLIC KEY-----/, '')
    .replace(/\s+/g, '');
  const raw = atob(base64);
  return Uint8Array.from(raw, (character) => character.charCodeAt(0)).buffer;
}

function base64UrlBytes(value: string): ArrayBuffer {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=');
  const raw = atob(padded);
  return Uint8Array.from(raw, (character) => character.charCodeAt(0)).buffer;
}

export async function verifyConnectorPublisherSignature(
  manifest: Record<string, unknown>,
  signature: ConnectorPublisherSignature,
  trustedPublicKey?: string,
): Promise<void> {
  if (
    !signature ||
    signature.schemaVersion !== 1 ||
    signature.algorithm !== 'ed25519' ||
    !signature.keyId ||
    !signature.publicKey.includes('PUBLIC KEY') ||
    !signature.signature
  ) {
    throw new Error('connector publisher signature is malformed');
  }
  if (trustedPublicKey && signature.publicKey.trim() !== trustedPublicKey.trim()) {
    throw new Error(`connector signing key is not trusted: ${signature.keyId}`);
  }
  const { signature: _manifestSignature, ...descriptor } = manifest;
  const key = await crypto.subtle.importKey(
    'spki',
    pemBytes(signature.publicKey),
    { name: 'Ed25519' },
    false,
    ['verify'],
  );
  const valid = await crypto.subtle.verify(
    { name: 'Ed25519' },
    key,
    base64UrlBytes(signature.signature),
    new TextEncoder().encode(canonicalJson(descriptor)),
  );
  if (!valid) throw new Error('connector signature is invalid');
}

export async function fetchVerifiedPluginRevocations(baseUrl: string): Promise<PluginRevocation[]> {
  const base = baseUrl.trim().replace(/\/+$/, '');
  if (!base) throw new Error('revocation service URL is empty');
  const [metaResponse, revocationResponse] = await Promise.all([
    fetch(`${base}/v1/meta/keys`),
    fetch(`${base}/v1/marketplace/revocations`),
  ]);
  if (!metaResponse.ok || !revocationResponse.ok) {
    throw new Error(`revocation service returned ${revocationResponse.status}`);
  }
  const meta = (await metaResponse.json()) as { contentPublicKey?: string };
  if (!meta.contentPublicKey) throw new Error('revocation service has no content public key');
  const signed = (await revocationResponse.json()) as SignedRevocations;
  if (!signed?.payload || !signed.signature) throw new Error('revocation payload is malformed');
  const key = await crypto.subtle.importKey(
    'spki',
    pemBytes(meta.contentPublicKey),
    { name: 'Ed25519' },
    false,
    ['verify'],
  );
  const valid = await crypto.subtle.verify(
    { name: 'Ed25519' },
    key,
    base64UrlBytes(signed.signature),
    new TextEncoder().encode(canonicalJson(signed.payload)),
  );
  if (!valid) throw new Error('revocation signature is invalid');
  return Array.isArray(signed.payload.plugins) ? signed.payload.plugins : [];
}
