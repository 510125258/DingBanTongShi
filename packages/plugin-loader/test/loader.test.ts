import { generateKeyPairSync } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { loadPlugin, signPluginDirectory } from '../src/index';

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true })));
});

async function pluginDirectory(overrides: Record<string, unknown> = {}): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'dingbantongshi-plugin-'));
  directories.push(directory);
  await mkdir(join(directory, 'dist'), { recursive: true });
  await writeFile(
    join(directory, 'plugin.manifest.json'),
    JSON.stringify({
      schemaVersion: 1,
      id: 'acme.test-plugin',
      name: 'Test Plugin',
      version: '1.0.0',
      entry: 'dist/index.mjs',
      permissions: ['workspace:read'],
      ...overrides,
    }),
    'utf8',
  );
  await writeFile(join(directory, 'dist', 'index.mjs'), 'export default {};\n', 'utf8');
  return directory;
}

function keyPair(): { privateKey: string; publicKey: string; trusted: Record<string, string> } {
  const pair = generateKeyPairSync('ed25519');
  const privateKey = pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const publicKey = pair.publicKey.export({ type: 'spki', format: 'pem' }).toString();
  return { privateKey, publicKey, trusted: { 'test-key': publicKey } };
}

describe('plugin loader', () => {
  it('verifies a signed package and returns the trusted profile', async () => {
    const directory = await pluginDirectory();
    const keys = keyPair();
    await signPluginDirectory(directory, { privateKeyPem: keys.privateKey, keyId: 'test-key' });

    const loaded = await loadPlugin(directory, { trustedKeys: keys.trusted });

    expect(loaded.verified).toBe(true);
    expect(loaded.keyId).toBe('test-key');
    expect(loaded.manifest.id).toBe('acme.test-plugin');
    expect(loaded.profile).toBe('standard');
    expect(loaded.files['dist/index.mjs']).toMatch(/^[a-f0-9]{64}$/);
    expect(loaded.entryPath.endsWith('index.mjs')).toBe(true);
  });

  it('rejects entry tampering after signing', async () => {
    const directory = await pluginDirectory();
    const keys = keyPair();
    await signPluginDirectory(directory, { privateKeyPem: keys.privateKey, keyId: 'test-key' });
    await writeFile(
      join(directory, 'dist', 'index.mjs'),
      'export default { compromised: true };\n',
    );

    await expect(loadPlugin(directory, { trustedKeys: keys.trusted })).rejects.toThrow(
      'signature is invalid',
    );
  });

  it('rejects an untrusted signing key', async () => {
    const directory = await pluginDirectory();
    const keys = keyPair();
    const other = keyPair();
    await signPluginDirectory(directory, { privateKeyPem: keys.privateKey, keyId: 'test-key' });

    await expect(loadPlugin(directory, { trustedKeys: other.trusted })).rejects.toThrow(
      'not trusted',
    );
  });

  it('rejects unsigned packages by default and allows them only for local development', async () => {
    const directory = await pluginDirectory();
    await expect(loadPlugin(directory)).rejects.toThrow('signature verification failed');

    const loaded = await loadPlugin(directory, { allowUnsigned: true });
    expect(loaded.verified).toBe(false);
    expect(loaded.keyId).toBe('');
  });

  it('does not let allowUnsigned bypass an invalid existing signature', async () => {
    const directory = await pluginDirectory();
    const keys = keyPair();
    await signPluginDirectory(directory, { privateKeyPem: keys.privateKey, keyId: 'test-key' });
    await writeFile(join(directory, 'dist', 'index.mjs'), 'export default { tampered: true };\n');

    await expect(
      loadPlugin(directory, { trustedKeys: keys.trusted, allowUnsigned: true }),
    ).rejects.toThrow('signature is invalid');
  });

  it('rejects unsafe manifests before reading the entry', async () => {
    const directory = await pluginDirectory({ entry: '../outside.mjs' });
    await expect(loadPlugin(directory)).rejects.toThrow('invalid plugin manifest');
  });

  it('requires host permissions to use the trusted profile', async () => {
    const directory = await pluginDirectory({ permissions: ['workspace:read', 'secrets'] });
    const keys = keyPair();
    await signPluginDirectory(directory, { privateKeyPem: keys.privateKey, keyId: 'test-key' });

    const loaded = await loadPlugin(directory, { trustedKeys: keys.trusted });
    expect(loaded.profile).toBe('trusted');
  });
});
