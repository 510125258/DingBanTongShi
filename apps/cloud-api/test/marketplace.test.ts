import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  canonicalJson,
  generateSigningKeyPair,
  verifyContent,
  type KeyPairPem,
} from '@dingbantongshi/cloud-domain';

import { signConnectorManifest, type ConnectorManifest } from '@dingbantongshi/connector-contract';

import { createApp } from '../src/app';
import { CloudStore } from '../src/store';

const keys: KeyPairPem = generateSigningKeyPair();
const authSecret = 'marketplace-test-secret';
let server: Server;
let base = '';
let store: CloudStore;
let adminToken = '';
let ownerToken = '';

interface ApiResult {
  status: number;
  body: Record<string, unknown>;
}

async function request(
  path: string,
  options: { method?: string; token?: string; body?: unknown } = {},
): Promise<ApiResult> {
  const response = await fetch(`${base}${path}`, {
    method: options.method ?? 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  return {
    status: response.status,
    body: (await response.json().catch(() => ({}))) as Record<string, unknown>,
  };
}

async function login(email: string, password: string): Promise<string> {
  const result = await request('/v1/auth/login', {
    method: 'POST',
    body: { email, password },
  });
  expect(result.status).toBe(200);
  return String((result.body as { token: string }).token);
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function pluginSubmission(id = 'acme.market-plugin') {
  const publisher = generateKeyPairSync('ed25519');
  const manifest = {
    schemaVersion: 1,
    id,
    name: 'Marketplace Test Plugin',
    version: '1.0.0',
    entry: 'index.mjs',
    permissions: ['workspace:read'],
    description: '测试用插件',
  };
  const files = { 'index.mjs': sha256('export const actions = {};') };
  const signature = sign(
    null,
    Buffer.from(canonicalJson({ manifest, files })),
    publisher.privateKey,
  ).toString('base64url');
  return {
    manifest,
    files,
    package: {
      downloadUrl: `https://packages.example.com/${id}-1.0.0.zip`,
      sha256: sha256('package-bytes'),
      signature: {
        schemaVersion: 1,
        algorithm: 'ed25519',
        keyId: 'acme-publisher',
        publicKey: publisher.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
        signature,
      },
    },
  };
}

function signedConnector(id = 'acme.market-connector') {
  const manifest = connectorManifest(id);
  const { privateKey } = generateKeyPairSync('ed25519');
  return {
    manifest,
    publisher: signConnectorManifest(manifest as unknown as ConnectorManifest, {
      privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
      keyId: 'acme-connector-release',
    }),
  };
}

function connectorManifest(id = 'acme.market-connector') {
  return {
    schemaVersion: 1,
    id,
    name: 'Marketplace Test Connector',
    version: '1.0.0',
    description: '测试用连接器',
    baseUrl: 'https://api.example.com',
    auth: { type: 'none' },
    permissions: ['network'],
    operations: [
      {
        id: 'listItems',
        method: 'GET',
        path: '/items',
        body: 'none',
        pagination: { mode: 'page', pageParam: 'page', maxPages: 5 },
      },
    ],
  };
}

beforeAll(async () => {
  store = new CloudStore(keys);
  store.seed();
  const handler = createApp({ store, keys, authSecret });
  server = createServer((incoming, outgoing) => {
    void handler(incoming, outgoing);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  adminToken = await login('admin@dingbantongshi.dev', 'DingBanTongShi!2026');
  ownerToken = await login('owner@yunfan.example', 'Yunfan!2026');
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
});

describe('plugin marketplace review and revocation', () => {
  it('reviews, publishes and revokes a submitted plugin release', async () => {
    const submission = await request('/v1/org/marketplace/plugins', {
      method: 'POST',
      token: ownerToken,
      body: pluginSubmission(),
    });
    expect(submission.status).toBe(201);
    const listingId = String(submission.body.id);
    expect(submission.body.status).toBe('pending');

    const pending = await request('/v1/admin/marketplace/plugins', { token: adminToken });
    expect(pending.status).toBe(200);
    expect((pending.body as unknown as unknown[]).length).toBeGreaterThan(0);

    const review = await request(`/v1/admin/marketplace/plugins/${listingId}/review`, {
      method: 'POST',
      token: adminToken,
      body: { decision: 'approve', note: '签名与权限符合要求' },
    });
    expect(review.status).toBe(200);
    expect((review.body as { status: string }).status).toBe('approved');

    const publicList = await request('/v1/marketplace/plugins');
    expect(publicList.status).toBe(200);
    const published = (publicList.body as unknown as Array<Record<string, unknown>>).find(
      (item) => item.pluginId === 'acme.market-plugin',
    );
    expect(published?.publisher).toBe('云帆贸易');
    expect(published?.files).toEqual(pluginSubmission().files);

    const revoke = await request(`/v1/admin/marketplace/plugins/${listingId}/revoke`, {
      method: 'POST',
      token: adminToken,
      body: { reason: '发现权限越界' },
    });
    expect(revoke.status).toBe(200);

    const afterRevoke = await request('/v1/marketplace/plugins');
    const remaining = (afterRevoke.body as unknown as Array<Record<string, unknown>>).filter(
      (item) => item.pluginId === 'acme.market-plugin',
    );
    expect(remaining).toHaveLength(0);

    const revocations = await request('/v1/marketplace/revocations');
    expect(revocations.status).toBe(200);
    const meta = await request('/v1/meta/keys');
    expect(
      verifyContent(
        revocations.body as unknown as Parameters<typeof verifyContent>[0],
        String(meta.body.contentPublicKey),
      ),
    ).toBe(true);
    const payload = revocations.body.payload as {
      plugins: Array<{ pluginId: string; version: string | null; reason: string }>;
    };
    expect(payload.plugins).toContainEqual(
      expect.objectContaining({
        pluginId: 'acme.market-plugin',
        version: '1.0.0',
        reason: '发现权限越界',
      }),
    );
  });

  it('tracks publisher downloads and settlement', async () => {
    const publisher = await request('/v1/admin/publishers', {
      method: 'POST',
      token: adminToken,
      body: { name: 'Acme Publisher', email: 'publisher@acme.example', revenueSharePercent: 70 },
    });
    expect(publisher.status).toBe(201);
    const publisherId = String(publisher.body.id);

    const submission = await request('/v1/org/marketplace/plugins', {
      method: 'POST',
      token: ownerToken,
      body: {
        ...pluginSubmission('acme.paid-plugin'),
        publisherId,
        priceCents: 1000,
      },
    });
    expect(submission.status).toBe(201);
    const listingId = String(submission.body.id);

    const review = await request(`/v1/admin/marketplace/plugins/${listingId}/review`, {
      method: 'POST',
      token: adminToken,
      body: { decision: 'approve', note: 'ok' },
    });
    expect(review.status).toBe(200);

    const download = await fetch(`${base}/v1/marketplace/plugins/${listingId}/download`, {
      redirect: 'manual',
    });
    expect(download.status).toBe(302);
    expect(download.headers.get('location')).toBe(
      'https://packages.example.com/acme.paid-plugin-1.0.0.zip',
    );

    const publishers = await request('/v1/admin/publishers', { token: adminToken });
    const publisherRow = (publishers.body as unknown as Array<Record<string, unknown>>).find(
      (item) => item.id === publisherId,
    );
    expect(publisherRow?.downloads).toBe(1);
    expect(publisherRow?.unsettledCents).toBe(700);

    const settle = await request(`/v1/admin/publishers/${publisherId}/settle`, {
      method: 'POST',
      token: adminToken,
      body: {},
    });
    expect(settle.status).toBe(200);
    expect((settle.body as { settledCount: number }).settledCount).toBe(1);
    expect((settle.body as { settledCents: number }).settledCents).toBe(700);

    const downloads = await request(`/v1/admin/publishers/${publisherId}/downloads`, {
      token: adminToken,
    });
    const row = (downloads.body as unknown as Array<Record<string, unknown>>)[0];
    expect(row?.settledAt).toBeTruthy();
  });

  it('rejects an unsigned or mismatched plugin descriptor', async () => {
    const submission = pluginSubmission('acme.bad-plugin');
    submission.files = { 'index.mjs': sha256('tampered') };
    const result = await request('/v1/org/marketplace/plugins', {
      method: 'POST',
      token: ownerToken,
      body: submission,
    });
    expect(result.status).toBe(400);
    expect(String((result.body as { error: { message: string } }).error.message)).toContain(
      'signature verification failed',
    );
  });
});

describe('connector registry and template library', () => {
  it('publishes connector templates and reviews tenant submissions', async () => {
    const templates = await request('/v1/marketplace/connector-templates');
    expect(templates.status).toBe(200);
    const templateIds = (templates.body as unknown as Array<Record<string, unknown>>).map(
      (item) => item.connectorId,
    );
    expect(templateIds).toEqual(
      expect.arrayContaining(['github.issues', 'slack.messages', 'webhook.generic']),
    );

    const invalid = await request('/v1/org/marketplace/connectors', {
      method: 'POST',
      token: ownerToken,
      body: {
        kind: 'connector',
        manifest: { ...connectorManifest('acme.bad-connector'), baseUrl: 'file:///etc/passwd' },
      },
    });
    expect(invalid.status).toBe(400);

    const unsigned = await request('/v1/org/marketplace/connectors', {
      method: 'POST',
      token: ownerToken,
      body: { kind: 'connector', manifest: connectorManifest('acme.unsigned') },
    });
    expect(unsigned.status).toBe(400);

    const signed = signedConnector();
    const submission = await request('/v1/org/marketplace/connectors', {
      method: 'POST',
      token: ownerToken,
      body: { kind: 'connector', ...signed, tags: ['测试'] },
    });
    expect(submission.status).toBe(201);
    expect(submission.body.status).toBe('pending');
    const listingId = String(submission.body.id);

    const approve = await request(`/v1/admin/marketplace/connectors/${listingId}/review`, {
      method: 'POST',
      token: adminToken,
      body: { decision: 'approve', note: '通过' },
    });
    expect(approve.status).toBe(200);

    const registry = await request('/v1/marketplace/connectors');
    const connectorIds = (registry.body as unknown as Array<Record<string, unknown>>).map(
      (item) => item.connectorId,
    );
    expect(connectorIds).toContain('acme.market-connector');

    const revoke = await request(`/v1/admin/marketplace/connectors/${listingId}/revoke`, {
      method: 'POST',
      token: adminToken,
      body: { reason: 'API 已下线', version: '*' },
    });
    expect(revoke.status).toBe(200);

    const afterRevoke = await request('/v1/marketplace/connectors');
    const remaining = (afterRevoke.body as unknown as Array<Record<string, unknown>>).filter(
      (item) => item.connectorId === 'acme.market-connector',
    );
    expect(remaining).toHaveLength(0);

    const revocations = await request('/v1/marketplace/revocations');
    const payload = revocations.body.payload as {
      connectors: Array<{ connectorId: string; version: string | null }>;
    };
    expect(payload.connectors).toContainEqual(
      expect.objectContaining({ connectorId: 'acme.market-connector', version: null }),
    );
  });

  it('lets platform admins publish official connector templates', async () => {
    const result = await request('/v1/admin/marketplace/connectors', {
      method: 'POST',
      token: adminToken,
      body: {
        kind: 'template',
        tags: ['官方模板', '测试'],
        manifest: connectorManifest('acme.official-template'),
      },
    });
    expect(result.status).toBe(201);
    expect(result.body.status).toBe('approved');

    const templates = await request('/v1/marketplace/connector-templates');
    const ids = (templates.body as unknown as Array<Record<string, unknown>>).map(
      (item) => item.connectorId,
    );
    expect(ids).toContain('acme.official-template');
  });
});
