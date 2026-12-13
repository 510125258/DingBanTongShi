import { generateKeyPairSync } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { signConnectorManifest, type ConnectorManifest } from '@dingbantongshi/connector-contract';

import { ConnectorRuntime } from '../src/index';

const directories: string[] = [];
const servers: Server[] = [];

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true })));
  await Promise.all(
    servers
      .splice(0)
      .map((server) => new Promise<void>((resolve) => server.close(() => resolve()))),
  );
});

async function connector(
  baseUrl: string,
  operations: unknown[],
  auth: unknown = { type: 'bearer', tokenSecret: 'token' },
): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'dingbantongshi-connector-'));
  directories.push(directory);
  await writeFile(
    join(directory, 'connector.manifest.json'),
    JSON.stringify({
      schemaVersion: 1,
      id: 'acme.test',
      name: 'Test Connector',
      version: '1.0.0',
      baseUrl,
      auth,
      permissions:
        auth && (auth as { type?: string }).type !== 'none' ? ['network', 'secrets'] : ['network'],
      operations,
    }),
    'utf8',
  );
  return directory;
}

async function listen(handler: Parameters<typeof createServer>[1]): Promise<string> {
  const server = createServer(handler);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

function secrets(values: Record<string, string>) {
  return { get: (name: string) => values[name] ?? '' };
}

describe('connector runtime', () => {
  it('executes an authenticated GET with path and query inputs', async () => {
    let authorization = '';
    let requestUrl = '';
    const baseUrl = await listen((incoming, outgoing) => {
      authorization = String(incoming.headers.authorization);
      requestUrl = incoming.url ?? '';
      outgoing.writeHead(200, { 'Content-Type': 'application/json' });
      outgoing.end(JSON.stringify({ id: '42', q: 'hello' }));
    });
    const directory = await connector(baseUrl, [
      {
        id: 'getContact',
        method: 'GET',
        path: '/v1/contacts/{id}',
        body: 'none',
        input: [
          { name: 'id', type: 'string', required: true },
          { name: 'q', type: 'string' },
        ],
      },
    ]);
    const runtime = new ConnectorRuntime({ secrets: secrets({ token: 'secret-token' }) });
    await runtime.install(directory);

    const result = await runtime.invoke({
      connectorId: 'acme.test',
      operationId: 'getContact',
      input: { id: '42', q: 'hello' },
    });

    expect(result.status).toBe(200);
    expect(result.body).toEqual({ id: '42', q: 'hello' });
    expect(authorization).toBe('Bearer secret-token');
    expect(requestUrl).toBe('/v1/contacts/42?q=hello');
  });

  it('retries transient failures and sends JSON bodies', async () => {
    let calls = 0;
    let body = '';
    const baseUrl = await listen((incoming, outgoing) => {
      calls += 1;
      body = '';
      incoming.on('data', (chunk: Buffer) => {
        body += chunk.toString('utf8');
      });
      incoming.on('end', () => {
        if (calls === 1) {
          outgoing.writeHead(503);
          outgoing.end('busy');
          return;
        }
        outgoing.writeHead(200, { 'Content-Type': 'application/json' });
        outgoing.end(JSON.stringify({ ok: true }));
      });
    });
    const directory = await connector(baseUrl, [
      {
        id: 'create',
        method: 'POST',
        path: '/v1/items',
        body: 'json',
        input: [{ name: 'name', type: 'string' }],
        retry: { attempts: 2, backoffMs: 1 },
      },
    ]);
    const runtime = new ConnectorRuntime({
      secrets: secrets({ token: 'secret-token' }),
      sleep: async () => undefined,
    });
    await runtime.install(directory);

    const result = await runtime.invoke({
      connectorId: 'acme.test',
      operationId: 'create',
      input: { name: 'DingBanTongShi' },
    });

    expect(calls).toBe(2);
    expect(body).toBe(JSON.stringify({ name: 'DingBanTongShi' }));
    expect(result.body).toEqual({ ok: true });
  });

  it('aggregates page pagination results', async () => {
    const baseUrl = await listen((incoming, outgoing) => {
      const url = new URL(incoming.url ?? '/', baseUrl);
      const page = Number(url.searchParams.get('page') ?? 1);
      outgoing.writeHead(200, { 'Content-Type': 'application/json' });
      outgoing.end(JSON.stringify(page === 1 ? [1, 2] : page === 2 ? [3] : []));
    });
    const directory = await connector(baseUrl, [
      {
        id: 'list',
        method: 'GET',
        path: '/items',
        body: 'none',
        input: [{ name: 'limit', type: 'number' }],
        pagination: { mode: 'page', pageParam: 'page', limitParam: 'limit', maxPages: 3 },
      },
    ]);
    const runtime = new ConnectorRuntime({ secrets: secrets({ token: 'secret-token' }) });
    await runtime.install(directory);

    const result = await runtime.invoke({
      connectorId: 'acme.test',
      operationId: 'list',
      input: { limit: 2 },
    });

    expect(result.body).toEqual([1, 2, 3]);
    expect(result.pages).toBe(2);
  });

  it('caches OAuth client-credentials tokens', async () => {
    let tokenCalls = 0;
    let authorization = '';
    const baseUrl = await listen((incoming, outgoing) => {
      if (incoming.url === '/token') {
        tokenCalls += 1;
        outgoing.writeHead(200, { 'Content-Type': 'application/json' });
        outgoing.end(JSON.stringify({ access_token: 'oauth-token', expires_in: 3600 }));
        return;
      }
      authorization = String(incoming.headers.authorization);
      outgoing.writeHead(200, { 'Content-Type': 'application/json' });
      outgoing.end(JSON.stringify({ ok: true }));
    });
    const directory = await connector(
      baseUrl,
      [{ id: 'check', method: 'GET', path: '/check', body: 'none' }],
      {
        type: 'oauth2',
        tokenUrl: `${baseUrl}/token`,
        clientIdSecret: 'client-id',
        clientSecretSecret: 'client-secret',
      },
    );
    const runtime = new ConnectorRuntime({
      secrets: secrets({ 'client-id': 'id', 'client-secret': 'secret' }),
    });
    await runtime.install(directory);

    await runtime.invoke({ connectorId: 'acme.test', operationId: 'check' });
    await runtime.invoke({ connectorId: 'acme.test', operationId: 'check' });

    expect(tokenCalls).toBe(1);
    expect(authorization).toBe('Bearer oauth-token');
  });

  it('refreshes and rotates OAuth refresh tokens', async () => {
    let tokenCalls = 0;
    const tokenBodies: string[] = [];
    let nowMs = Date.now();
    const baseUrl = await listen((incoming, outgoing) => {
      if (incoming.url === '/token') {
        tokenCalls += 1;
        let body = '';
        incoming.on('data', (chunk: Buffer) => {
          body += chunk.toString('utf8');
        });
        incoming.on('end', () => {
          tokenBodies.push(body);
          outgoing.writeHead(200, { 'Content-Type': 'application/json' });
          outgoing.end(
            JSON.stringify({
              access_token: `access-${tokenCalls}`,
              refresh_token: `refresh-${tokenCalls + 1}`,
              expires_in: 3600,
            }),
          );
        });
        return;
      }
      outgoing.writeHead(200, { 'Content-Type': 'application/json' });
      outgoing.end(JSON.stringify({ ok: true }));
    });
    const directory = await connector(
      baseUrl,
      [{ id: 'check', method: 'GET', path: '/check', body: 'none' }],
      {
        type: 'oauth2',
        tokenUrl: `${baseUrl}/token`,
        clientIdSecret: 'client-id',
        clientSecretSecret: 'client-secret',
        refreshTokenSecret: 'refresh-token',
        scopes: ['read'],
      },
    );
    const persisted: Record<string, string> = {};
    const runtime = new ConnectorRuntime({
      now: () => nowMs,
      secrets: {
        get: (name: string) =>
          ({
            'client-id': 'id',
            'client-secret': 'secret',
            'refresh-token': 'refresh-1',
          })[name] ?? '',
        set: (name: string, value: string) => {
          persisted[name] = value;
        },
      },
    });
    await runtime.install(directory);

    await runtime.invoke({ connectorId: 'acme.test', operationId: 'check' });
    nowMs += 2 * 60 * 60 * 1000;
    await runtime.invoke({ connectorId: 'acme.test', operationId: 'check' });

    expect(tokenCalls).toBe(2);
    expect(tokenBodies[0]).toContain('grant_type=refresh_token');
    expect(tokenBodies[0]).toContain('refresh_token=refresh-1');
    expect(tokenBodies[0]).toContain('scope=read');
    expect(tokenBodies[1]).toContain('refresh_token=refresh-2');
    expect(persisted['refresh-token']).toBe('refresh-3');
  });

  it('installs a manifest fetched from a registry', () => {
    const runtime = new ConnectorRuntime();
    const info = runtime.installManifest({
      schemaVersion: 1,
      id: 'registry.connector',
      name: 'Registry Connector',
      version: '1.0.0',
      baseUrl: 'https://api.example.com',
      auth: { type: 'none' },
      permissions: ['network'],
      operations: [{ id: 'ping', method: 'GET', path: '/ping', body: 'none' }],
    });
    expect(info.id).toBe('registry.connector');
    expect(runtime.list()).toEqual([info]);
    expect(() =>
      runtime.installManifest({
        schemaVersion: 1,
        id: 'registry.connector',
        name: 'Duplicate',
        version: '1.0.0',
        baseUrl: 'https://api.example.com',
        auth: { type: 'none' },
        permissions: ['network'],
        operations: [{ id: 'ping', method: 'GET', path: '/ping' }],
      }),
    ).toThrow('already installed');
  });

  it('verifies a signed registry manifest', () => {
    const manifest = {
      schemaVersion: 1 as const,
      id: 'registry.signed',
      name: 'Signed Registry Connector',
      version: '1.0.0',
      baseUrl: 'https://api.example.com',
      auth: { type: 'none' as const },
      permissions: ['network'] as Array<'network'>,
      operations: [{ id: 'ping', method: 'GET' as const, path: '/ping', body: 'none' as const }],
    };
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
    const publisher = signConnectorManifest(manifest as unknown as ConnectorManifest, {
      privateKeyPem,
      keyId: 'registry-release',
    });
    const runtime = new ConnectorRuntime();
    expect(
      runtime.installManifest(manifest, {
        publisher,
        trustedKeys: { 'registry-release': publicKeyPem },
      }).id,
    ).toBe('registry.signed');
    expect(() =>
      runtime.installManifest(manifest, {
        publisher,
        trustedKeys: { 'registry-release': 'other' },
      }),
    ).toThrow('not trusted');
  });

  it('rejects deprecated operations and missing secrets', async () => {
    const baseUrl = await listen((_incoming, outgoing) => {
      outgoing.writeHead(200);
      outgoing.end('{}');
    });
    const directory = await connector(baseUrl, [
      {
        id: 'old',
        method: 'GET',
        path: '/old',
        deprecated: { since: '1.0.0', message: 'use new' },
      },
    ]);
    const runtime = new ConnectorRuntime({ secrets: secrets({}) });
    await runtime.install(directory);

    await expect(runtime.invoke({ connectorId: 'acme.test', operationId: 'old' })).rejects.toThrow(
      'deprecated',
    );
    await expect(
      runtime.invoke({ connectorId: 'acme.test', operationId: 'missing' }),
    ).rejects.toThrow('not found');
  });
});
