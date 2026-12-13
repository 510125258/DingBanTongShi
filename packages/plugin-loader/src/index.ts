import { createHash, createPublicKey, sign, verify } from 'node:crypto';
import { lstat, readdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';

import {
  pluginPermissionProfile,
  validatePluginManifest,
  type PluginManifest,
  type PluginPermissionProfile,
} from '@dingbantongshi/plugin-contract';

const MANIFEST_FILE = 'plugin.manifest.json';
const SIGNATURE_FILE = 'plugin.signature.json';
const MAX_FILES = 1_000;
const MAX_TOTAL_BYTES = 50 * 1024 * 1024;

export interface PluginTrustedKey {
  keyId: string;
  publicKey: string;
}

export interface PluginSignature {
  schemaVersion: 1;
  algorithm: 'ed25519';
  keyId: string;
  publicKey: string;
  signature: string;
}

export interface LoadedPlugin {
  manifest: PluginManifest;
  profile: PluginPermissionProfile;
  directory: string;
  entryPath: string;
  files: Record<string, string>;
  descriptorSha256: string;
  keyId: string;
  verified: boolean;
}

export interface LoadPluginOptions {
  trustedKeys?: Record<string, string>;
  /** Local development only: load an unsigned plugin after manifest validation. */
  allowUnsigned?: boolean;
}

function canonicalJson(value: unknown): string {
  if (value === undefined) return 'null';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`;
}

function sha256Hex(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex');
}

function normalizeRelative(path: string): string {
  return path.split(sep).join('/');
}

function isInside(root: string, candidate: string): boolean {
  const normalizedRoot = resolve(root);
  const normalizedCandidate = resolve(candidate);
  return (
    normalizedCandidate === normalizedRoot ||
    normalizedCandidate.startsWith(`${normalizedRoot}${sep}`)
  );
}

async function collectFiles(
  root: string,
  directory = root,
  files: Record<string, string> = {},
  total = { bytes: 0 },
): Promise<Record<string, string>> {
  const entries = await readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    const absolute = join(directory, entry.name);
    const relative = normalizeRelative(absolute.slice(root.length).replace(/^[/\\]+/, ''));
    if (relative === SIGNATURE_FILE) continue;
    if (entry.isSymbolicLink()) {
      throw new Error(`plugin packages must not contain symbolic links: ${relative}`);
    }
    if (entry.isDirectory()) {
      if (relative.split('/').includes('node_modules')) {
        throw new Error('plugin packages must not contain node_modules; bundle dependencies');
      }
      await collectFiles(root, absolute, files, total);
      continue;
    }
    if (!entry.isFile()) continue;
    if (Object.keys(files).length >= MAX_FILES) {
      throw new Error(`plugin package exceeds ${MAX_FILES} files`);
    }
    const data = await readFile(absolute);
    total.bytes += data.length;
    if (total.bytes > MAX_TOTAL_BYTES) {
      throw new Error(`plugin package exceeds ${MAX_TOTAL_BYTES} bytes`);
    }
    files[relative] = sha256Hex(data);
  }
  return files;
}

function validateSignature(value: unknown): PluginSignature {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('plugin signature must be an object');
  }
  const record = value as Record<string, unknown>;
  if (record.schemaVersion !== 1) throw new Error('plugin signature schemaVersion must be 1');
  if (record.algorithm !== 'ed25519') throw new Error('plugin signature algorithm must be ed25519');
  if (typeof record.keyId !== 'string' || !record.keyId.trim()) {
    throw new Error('plugin signature keyId is required');
  }
  if (typeof record.publicKey !== 'string' || !record.publicKey.includes('PUBLIC KEY')) {
    throw new Error('plugin signature publicKey must be a PEM public key');
  }
  if (typeof record.signature !== 'string' || !record.signature.trim()) {
    throw new Error('plugin signature is required');
  }
  return {
    schemaVersion: 1,
    algorithm: 'ed25519',
    keyId: record.keyId.trim().slice(0, 200),
    publicKey: record.publicKey.trim(),
    signature: record.signature.trim(),
  };
}

export function pluginDescriptorSha256(
  manifest: PluginManifest,
  files: Record<string, string>,
): string {
  return sha256Hex(canonicalJson({ manifest, files }));
}

/** Verify that the publisher signed this manifest and file hash map. */
export function verifyPluginDescriptorSignature(
  manifest: PluginManifest,
  files: Record<string, string>,
  signatureInput: unknown,
): PluginSignature {
  const signature = validateSignature(signatureInput);
  const valid = verify(
    null,
    Buffer.from(canonicalJson({ manifest, files })),
    signature.publicKey,
    Buffer.from(signature.signature, 'base64url'),
  );
  if (!valid) throw new Error('plugin signature is invalid');
  return signature;
}

export function verifyPluginSignature(
  manifest: PluginManifest,
  files: Record<string, string>,
  signature: PluginSignature,
  trustedKeys: Record<string, string>,
): true {
  const verified = verifyPluginDescriptorSignature(manifest, files, signature);
  const trusted = trustedKeys[verified.keyId];
  if (!trusted || trusted.trim() !== verified.publicKey) {
    throw new Error(`plugin signing key is not trusted: ${verified.keyId}`);
  }
  return true;
}

export async function loadPlugin(
  directory: string,
  options: LoadPluginOptions = {},
): Promise<LoadedPlugin> {
  const root = resolve(directory);
  const rootInfo = await lstat(root);
  if (!rootInfo.isDirectory()) throw new Error(`plugin path is not a directory: ${directory}`);

  const manifestPath = join(root, MANIFEST_FILE);
  if (!isInside(root, manifestPath)) throw new Error('plugin manifest escapes the package root');
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readFile(manifestPath, 'utf8'));
  } catch (error) {
    throw new Error(
      `failed to read ${MANIFEST_FILE}: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
  const validation = validatePluginManifest(parsed);
  if (!validation.valid || !validation.manifest) {
    throw new Error(`invalid plugin manifest: ${validation.errors.join('; ')}`);
  }
  const manifest = validation.manifest;
  const files = await collectFiles(root);
  delete files[MANIFEST_FILE];
  if (!files[manifest.entry]) {
    throw new Error(`plugin entry is missing from the package: ${manifest.entry}`);
  }

  const entryPath = resolve(root, manifest.entry);
  if (!isInside(root, entryPath)) {
    throw new Error('plugin entry escapes the package root');
  }

  const signaturePath = join(root, SIGNATURE_FILE);
  let signatureText: string | undefined;
  try {
    signatureText = await readFile(signaturePath, 'utf8');
  } catch {
    signatureText = undefined;
  }
  let verified = false;
  let keyId = '';
  if (signatureText === undefined) {
    if (!options.allowUnsigned) {
      throw new Error('plugin signature verification failed: plugin.signature.json is missing');
    }
  } else {
    try {
      const signature = validateSignature(JSON.parse(signatureText));
      const trustedKeys = options.trustedKeys ?? {};
      verifyPluginSignature(manifest, files, signature, trustedKeys);
      verified = true;
      keyId = signature.keyId;
    } catch (error) {
      throw new Error(
        `plugin signature verification failed: ${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      );
    }
  }

  return {
    manifest,
    profile: pluginPermissionProfile(manifest.permissions),
    directory: root,
    entryPath,
    files,
    descriptorSha256: pluginDescriptorSha256(manifest, files),
    keyId,
    verified,
  };
}

export interface SignPluginOptions {
  privateKeyPem: string;
  keyId: string;
}

/** Create and write plugin.signature.json for a prepared plugin directory. */
export async function signPluginDirectory(
  directory: string,
  options: SignPluginOptions,
): Promise<PluginSignature> {
  const root = resolve(directory);
  const manifest = validatePluginManifest(
    JSON.parse(await readFile(join(root, MANIFEST_FILE), 'utf8')),
  );
  if (!manifest.valid || !manifest.manifest) {
    throw new Error(`invalid plugin manifest: ${manifest.errors.join('; ')}`);
  }
  const files = await collectFiles(root);
  delete files[MANIFEST_FILE];
  const publicKey = createPublicKey(options.privateKeyPem)
    .export({ type: 'spki', format: 'pem' })
    .toString();
  const signature = sign(
    null,
    Buffer.from(canonicalJson({ manifest: manifest.manifest, files })),
    options.privateKeyPem,
  ).toString('base64url');
  const payload: PluginSignature = {
    schemaVersion: 1,
    algorithm: 'ed25519',
    keyId: options.keyId.trim().slice(0, 200),
    publicKey,
    signature,
  };
  await writeFile(join(root, SIGNATURE_FILE), `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  return payload;
}

export { MANIFEST_FILE, SIGNATURE_FILE };
export type { PluginManifest, PluginPermissionProfile };
