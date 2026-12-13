import { generateKeyPairSync } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { signPluginDirectory } from '@dingbantongshi/plugin-loader';

import { PluginRuntime } from '../src/index';

const directories: string[] = [];
const runtimes: PluginRuntime[] = [];

afterEach(async () => {
  await Promise.all(runtimes.splice(0).map((runtime) => runtime.close()));
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true })));
});

async function pluginPackage(
  permissions: string[] = ['workspace:read'],
): Promise<{ directory: string; trustedKeys: Record<string, string> }> {
  const directory = await mkdtemp(join(tmpdir(), 'dingbantongshi-runtime-'));
  directories.push(directory);
  await mkdir(join(directory, 'dist'), { recursive: true });
  await writeFile(
    join(directory, 'plugin.manifest.json'),
    JSON.stringify({
      schemaVersion: 1,
      id: 'acme.runtime-test',
      name: 'Runtime Test',
      version: '1.0.0',
      entry: 'dist/index.mjs',
      permissions,
    }),
    'utf8',
  );
  await writeFile(
    join(directory, 'dist', 'index.mjs'),
    `export const actions = {
      echo: ({ input, variables, log }) => {
        log('echo called');
        return { ...input, secret: variables.apiKey ?? null, visible: variables.visible ?? null };
      },
      sleep: async ({ input }) => {
        await new Promise((resolve) => setTimeout(resolve, Number(input.ms) || 5000));
        return true;
      },
    };
`,
    'utf8',
  );
  const pair = generateKeyPairSync('ed25519');
  const privateKey = pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const publicKey = pair.publicKey.export({ type: 'spki', format: 'pem' }).toString();
  await signPluginDirectory(directory, { privateKeyPem: privateKey, keyId: 'runtime-test' });
  return { directory, trustedKeys: { 'runtime-test': publicKey } };
}

describe('plugin runtime', () => {
  it('loads a signed plugin and invokes actions in a child process', async () => {
    const { directory, trustedKeys } = await pluginPackage();
    const runtime = new PluginRuntime({ trustedKeys });
    runtimes.push(runtime);
    const info = await runtime.install(directory);
    expect(info.profile).toBe('standard');

    const result = await runtime.invoke({
      pluginId: 'acme.runtime-test',
      actionId: 'echo',
      input: { value: 7 },
      variables: { apiKey: 'super-secret', visible: 'ok' },
      secretNames: ['apiKey'],
    });

    expect(result).toMatchObject({
      value: 7,
      secret: null,
      visible: 'ok',
    });
    expect(runtime.list()[0]?.actions).toEqual(expect.arrayContaining(['echo', 'sleep']));
  });

  it('passes secret variables only to trusted plugins', async () => {
    const { directory, trustedKeys } = await pluginPackage(['workspace:read', 'secrets']);
    const runtime = new PluginRuntime({ trustedKeys });
    runtimes.push(runtime);
    await runtime.install(directory);

    const result = await runtime.invoke({
      pluginId: 'acme.runtime-test',
      actionId: 'echo',
      variables: { apiKey: 'super-secret' },
      secretNames: ['apiKey'],
    });
    expect(result).toMatchObject({ secret: 'super-secret' });
  });

  it('times out and stops the plugin host', async () => {
    const { directory, trustedKeys } = await pluginPackage();
    const runtime = new PluginRuntime({ trustedKeys });
    runtimes.push(runtime);
    await runtime.install(directory);

    await expect(
      runtime.invoke({
        pluginId: 'acme.runtime-test',
        actionId: 'sleep',
        input: { ms: 5000 },
        timeoutMs: 1000,
      }),
    ).rejects.toThrow('timed out');
  });

  it('rejects unknown actions, disabled plugins and duplicate installs', async () => {
    const { directory, trustedKeys } = await pluginPackage();
    const runtime = new PluginRuntime({ trustedKeys });
    runtimes.push(runtime);
    await runtime.install(directory);

    await expect(
      runtime.invoke({ pluginId: 'acme.runtime-test', actionId: 'missing' }),
    ).rejects.toThrow('not available');
    await expect(runtime.install(directory)).rejects.toThrow('already installed');

    runtime.setEnabled('acme.runtime-test', false);
    await expect(
      runtime.invoke({ pluginId: 'acme.runtime-test', actionId: 'echo' }),
    ).rejects.toThrow('disabled');

    await runtime.uninstall('acme.runtime-test');
    expect(runtime.list()).toEqual([]);
  });
});
