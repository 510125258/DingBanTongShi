#!/usr/bin/env node
import { cp, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import { loadPlugin } from '@dingbantongshi/plugin-loader';

const args = process.argv.slice(2);
const registryIndex = args.indexOf('--registry');
const rootIndex = args.indexOf('--root');
const registryPath = registryIndex >= 0 ? args[registryIndex + 1] : undefined;
const pluginsRoot = rootIndex >= 0 ? args[rootIndex + 1] : undefined;
const command = args[0];

if (!registryPath || !pluginsRoot || !command) {
  console.error(
    'usage: plugin-manager <list|trust|install|upgrade|enable|uninstall|apply-revocations> --registry <file> --root <dir>',
  );
  process.exit(2);
}

function safeId(id) {
  return /^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/i.test(id) && id.length <= 80;
}

async function readRegistry() {
  try {
    const parsed = JSON.parse(await readFile(registryPath, 'utf8'));
    return {
      schemaVersion: 1,
      trustedKeys:
        parsed.trustedKeys && typeof parsed.trustedKeys === 'object' ? parsed.trustedKeys : {},
      plugins: Array.isArray(parsed.plugins) ? parsed.plugins : [],
      revocations: Array.isArray(parsed.revocations) ? parsed.revocations : [],
    };
  } catch {
    return { schemaVersion: 1, trustedKeys: {}, plugins: [], revocations: [] };
  }
}

async function writeRegistry(registry) {
  await mkdir(dirname(registryPath), { recursive: true });
  const temporary = `${registryPath}.tmp-${process.pid}`;
  await writeFile(temporary, `${JSON.stringify(registry, null, 2)}\n`, 'utf8');
  await rm(registryPath, { force: true }).catch(() => undefined);
  await rename(temporary, registryPath);
}

async function verifyEntry(entry, trustedKeys) {
  try {
    const plugin = await loadPlugin(entry.directory, { trustedKeys });
    return {
      ...entry,
      verified: plugin.verified,
      profile: plugin.profile,
      permissions: plugin.manifest.permissions,
      name: plugin.manifest.name,
      version: plugin.manifest.version,
      revoked: entry.revoked === true,
      revokedReason: entry.revokedReason ?? null,
      revokedAt: entry.revokedAt ?? null,
      error: null,
    };
  } catch (error) {
    return {
      ...entry,
      verified: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

async function list() {
  const registry = await readRegistry();
  const plugins = [];
  for (const entry of registry.plugins) {
    plugins.push(await verifyEntry(entry, registry.trustedKeys));
  }
  return { ...registry, plugins };
}

async function actions() {
  const { PluginRuntime } = await import('@dingbantongshi/plugin-runtime');
  const registry = await readRegistry();
  const runtime = new PluginRuntime({
    trustedKeys: registry.trustedKeys,
    allowUnsigned: process.env.DINGBANTONGSHI_PLUGIN_ALLOW_UNSIGNED === '1',
  });
  const plugins = [];
  for (const entry of registry.plugins) {
    if (!entry.enabled || typeof entry.directory !== 'string') continue;
    try {
      const info = await runtime.install(entry.directory);
      const available = await runtime.actionsFor(info.id);
      plugins.push({
        id: info.id,
        name: info.name,
        version: info.version,
        actions: available,
        nodes: info.nodes.filter((node) => available.includes(node.actionId)),
      });
    } catch (error) {
      plugins.push({
        id: String(entry.id ?? ''),
        name: typeof entry.name === 'string' ? entry.name : String(entry.id ?? ''),
        actions: [],
        nodes: [],
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  await runtime.close();
  return { plugins };
}

async function trust(keyId, publicKey) {
  if (!keyId || !publicKey || !publicKey.includes('PUBLIC KEY')) {
    throw new Error('key id and PEM public key are required');
  }
  const registry = await readRegistry();
  registry.trustedKeys[keyId.trim()] = publicKey.trim();
  await writeRegistry(registry);
  return { trustedKeys: Object.keys(registry.trustedKeys) };
}

async function install(sourceDirectory) {
  const registry = await readRegistry();
  const source = resolve(sourceDirectory);
  if (!existsSync(source)) throw new Error(`plugin directory not found: ${source}`);
  const plugin = await loadPlugin(source, {
    trustedKeys: registry.trustedKeys,
    allowUnsigned: process.env.DINGBANTONGSHI_PLUGIN_ALLOW_UNSIGNED === '1',
  });
  if (!plugin.verified && process.env.DINGBANTONGSHI_PLUGIN_ALLOW_UNSIGNED !== '1') {
    throw new Error('plugin must have a valid signature before installation');
  }
  if (!safeId(plugin.manifest.id)) throw new Error('invalid plugin id');
  const blocked = registry.revocations.some(
    (item) =>
      item.pluginId === plugin.manifest.id &&
      (item.version == null || item.version === plugin.manifest.version),
  );
  if (blocked) throw new Error('plugin version has been revoked');
  if (registry.plugins.some((entry) => entry.id === plugin.manifest.id)) {
    throw new Error('plugin is already installed; uninstall it before installing another version');
  }
  const destination = join(pluginsRoot, plugin.manifest.id, plugin.manifest.version);
  await rm(destination, { recursive: true, force: true });
  await mkdir(dirname(destination), { recursive: true });
  await cp(source, destination, { recursive: true });
  const copied = await loadPlugin(destination, { trustedKeys: registry.trustedKeys });
  const entry = {
    id: copied.manifest.id,
    name: copied.manifest.name,
    version: copied.manifest.version,
    profile: copied.profile,
    permissions: copied.manifest.permissions,
    verified: copied.verified,
    enabled: true,
    directory: destination,
    installedAt: new Date().toISOString(),
  };
  registry.plugins.push(entry);
  await writeRegistry(registry);
  return entry;
}

function compareVersions(left, right) {
  const parse = (value) =>
    String(value)
      .replace(/^v/i, '')
      .split(/[.+-]/)
      .slice(0, 3)
      .map((part) => Number.parseInt(part, 10) || 0);
  const a = parse(left);
  const b = parse(right);
  for (let index = 0; index < 3; index += 1) {
    if ((a[index] ?? 0) !== (b[index] ?? 0)) return (a[index] ?? 0) > (b[index] ?? 0) ? 1 : -1;
  }
  return 0;
}

async function upgrade(sourceDirectory, allowPermissions) {
  const registry = await readRegistry();
  const source = resolve(sourceDirectory);
  if (!existsSync(source)) throw new Error(`plugin directory not found: ${source}`);
  const plugin = await loadPlugin(source, {
    trustedKeys: registry.trustedKeys,
    allowUnsigned: process.env.DINGBANTONGSHI_PLUGIN_ALLOW_UNSIGNED === '1',
  });
  if (!plugin.verified && process.env.DINGBANTONGSHI_PLUGIN_ALLOW_UNSIGNED !== '1') {
    throw new Error('plugin must have a valid signature before upgrade');
  }
  const existing = registry.plugins.find((entry) => entry.id === plugin.manifest.id);
  if (!existing) throw new Error(`plugin is not installed: ${plugin.manifest.id}`);
  if (compareVersions(plugin.manifest.version, existing.version) <= 0) {
    throw new Error(
      `new version must be greater than ${existing.version}: ${plugin.manifest.version}`,
    );
  }
  const blocked = registry.revocations.some(
    (item) =>
      item.pluginId === plugin.manifest.id &&
      (item.version == null || item.version === plugin.manifest.version),
  );
  if (blocked) throw new Error('plugin version has been revoked');
  const addedPermissions = plugin.manifest.permissions.filter(
    (permission) => !(existing.permissions ?? []).includes(permission),
  );
  if (addedPermissions.length > 0 && !allowPermissions) {
    return {
      requiresConfirmation: true,
      pluginId: plugin.manifest.id,
      fromVersion: existing.version,
      toVersion: plugin.manifest.version,
      addedPermissions,
    };
  }
  const destination = join(pluginsRoot, plugin.manifest.id, plugin.manifest.version);
  await rm(destination, { recursive: true, force: true });
  await mkdir(dirname(destination), { recursive: true });
  await cp(source, destination, { recursive: true });
  const copied = await loadPlugin(destination, { trustedKeys: registry.trustedKeys });
  const previousDirectory = existing.directory;
  const entry = {
    ...existing,
    name: copied.manifest.name,
    version: copied.manifest.version,
    profile: copied.profile,
    permissions: copied.manifest.permissions,
    verified: copied.verified,
    enabled: existing.enabled,
    directory: destination,
    upgradedAt: new Date().toISOString(),
    revoked: false,
    revokedReason: null,
    revokedAt: null,
    error: null,
  };
  registry.plugins = registry.plugins.map((item) => (item.id === entry.id ? entry : item));
  await writeRegistry(registry);
  if (previousDirectory && previousDirectory !== destination) {
    await rm(previousDirectory, { recursive: true, force: true }).catch(() => undefined);
  }
  return { upgraded: true, plugin: entry, addedPermissions };
}

async function setEnabled(pluginId, enabled) {
  const registry = await readRegistry();
  const entry = registry.plugins.find((item) => item.id === pluginId);
  if (!entry) throw new Error(`plugin not found: ${pluginId}`);
  if (entry.revoked) {
    throw new Error(`plugin has been revoked: ${entry.revokedReason || 'no reason'}`);
  }
  if (enabled) {
    const verified = await verifyEntry(entry, registry.trustedKeys);
    if (!verified.verified) throw new Error(verified.error || 'plugin verification failed');
  }
  entry.enabled = enabled;
  await writeRegistry(registry);
  return entry;
}

async function uninstall(pluginId) {
  const registry = await readRegistry();
  const entry = registry.plugins.find((item) => item.id === pluginId);
  if (!entry) throw new Error(`plugin not found: ${pluginId}`);
  await rm(entry.directory, { recursive: true, force: true });
  registry.plugins = registry.plugins.filter((item) => item.id !== pluginId);
  await writeRegistry(registry);
  return { removed: pluginId };
}

async function applyRevocations(payloadJson) {
  const parsed = JSON.parse(payloadJson);
  const revocations = Array.isArray(parsed) ? parsed : parsed?.plugins;
  if (!Array.isArray(revocations)) {
    throw new Error('revocation payload must be an array or contain plugins');
  }
  const registry = await readRegistry();
  const revoked = [];
  for (const item of revocations) {
    if (!item || typeof item.pluginId !== 'string') continue;
    const pluginId = item.pluginId;
    const version = typeof item.version === 'string' ? item.version : null;
    const reason = typeof item.reason === 'string' ? item.reason : 'revoked online';
    const revokedAt =
      typeof item.revokedAt === 'string' ? item.revokedAt : new Date().toISOString();
    registry.revocations = registry.revocations.filter(
      (entry) => !(entry.pluginId === pluginId && (entry.version ?? null) === version),
    );
    registry.revocations.push({ pluginId, version, reason, revokedAt });
    for (const entry of registry.plugins) {
      if (entry.id !== pluginId) continue;
      if (version !== null && entry.version !== version) continue;
      entry.revoked = true;
      entry.revokedReason = reason;
      entry.revokedAt = revokedAt;
      entry.enabled = false;
      revoked.push(`${entry.id}@${entry.version}`);
    }
  }
  await writeRegistry(registry);
  return { revoked };
}

try {
  let result;
  if (command === 'list') result = await list();
  else if (command === 'actions') result = await actions();
  else if (command === 'trust') result = await trust(args[1], args[2]);
  else if (command === 'install') result = await install(args[1]);
  else if (command === 'upgrade') result = await upgrade(args[1], args[2] === 'true');
  else if (command === 'enable') result = await setEnabled(args[1], args[2] === 'true');
  else if (command === 'uninstall') result = await uninstall(args[1]);
  else if (command === 'apply-revocations') result = await applyRevocations(args[1]);
  else throw new Error(`unknown plugin manager command: ${command}`);
  console.log(JSON.stringify(result));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
