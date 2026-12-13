import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import sharp from 'sharp';

import { generateSigningKeyPair } from '@dingbantongshi/cloud-domain';

import { createApp } from '../src/app';
import { openLocalArtifactStorage } from '../src/artifactStorage';
import { createAuthToken } from '../src/auth';
import { CloudStore } from '../src/store';

const keys = generateSigningKeyPair();
const authSecret = 'artifact-test-secret';
const now = new Date().toISOString();
let server: Server;
let base = '';
let directory = '';
let store: CloudStore;
let tokenA = '';
let tokenB = '';

async function request(
  path: string,
  init: { method?: string; token?: string; body?: unknown } = {},
): Promise<{ status: number; json: unknown; bytes: Buffer }> {
  const response = await fetch(`${base}${path}`, {
    method: init.method ?? 'GET',
    headers: {
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}),
    },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  const buffer = Buffer.from(await response.arrayBuffer());
  let json: unknown;
  try {
    json = JSON.parse(buffer.toString('utf8'));
  } catch {
    json = null;
  }
  return { status: response.status, json, bytes: buffer };
}

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'dingbantongshi-artifacts-'));
  store = new CloudStore(keys);
  store.seed();
  store.tenants.push({
    id: 'tenant-other',
    name: 'Other',
    status: 'active',
    plan: 'professional',
    seats: 5,
    artifactRetentionDays: 30,
    createdAt: now,
  });
  store.users.push({
    id: 'user-other-owner',
    tenantId: 'tenant-other',
    email: 'owner@other.example',
    name: 'Other Owner',
    role: 'owner',
    passwordHash: 'hash',
    status: 'active',
  });
  store.devices.push({
    id: 'device-other',
    tenantId: 'tenant-other',
    userId: 'user-other-owner',
    name: 'Other PC',
    version: '1.0.0',
    status: 'approved',
    lastSeenAt: now,
    createdAt: now,
  });
  const exp = Math.floor(Date.now() / 1000) + 3600;
  tokenA = createAuthToken(
    {
      sub: 'user-yunfan-owner',
      tenantId: 'tenant-yunfan',
      role: 'owner',
      deviceId: 'device-yunfan-finance',
      typ: 'access',
      exp,
    },
    authSecret,
  );
  tokenB = createAuthToken(
    {
      sub: 'user-other-owner',
      tenantId: 'tenant-other',
      role: 'owner',
      deviceId: 'device-other',
      typ: 'access',
      exp,
    },
    authSecret,
  );
  const handler = createApp({
    store,
    keys,
    authSecret,
    artifacts: openLocalArtifactStorage(directory),
    ocrRecognition: async () => [
      {
        text: 'alice@example.com',
        box: [
          [10, 10],
          [110, 10],
          [110, 40],
          [10, 40],
        ],
      },
    ],
  });
  server = createServer((incoming, response) => {
    void handler(incoming, response);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await rm(directory, { recursive: true, force: true });
});

describe('run artifacts', () => {
  it('uploads, lists and downloads a tenant-scoped failure screenshot', async () => {
    const summaryId = store.summaries[0]?.id ?? '';
    const payload = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
    const upload = await request('/v1/client/artifacts', {
      method: 'POST',
      token: tokenA,
      body: {
        kind: 'screenshot',
        filename: 'failure.png',
        contentType: 'image/png',
        summaryId,
        data: payload.toString('base64'),
      },
    });
    expect(upload.status).toBe(201);
    const artifact = upload.json as { id: string; storageKey?: string; sha256: string };
    expect(artifact.id).toMatch(/^artifact-/);
    expect(artifact.storageKey).toBeUndefined();

    const list = await request(`/v1/org/summaries/${encodeURIComponent(summaryId)}/artifacts`, {
      token: tokenA,
    });
    expect(list.status).toBe(200);
    expect((list.json as Array<{ id: string }>).map((item) => item.id)).toContain(artifact.id);

    const all = await request('/v1/org/artifacts', { token: tokenA });
    expect(all.status).toBe(200);
    expect((all.json as Array<{ id: string }>).map((item) => item.id)).toContain(artifact.id);

    const download = await request(`/v1/org/artifacts/${artifact.id}`, { token: tokenA });
    expect(download.status).toBe(200);
    expect(download.bytes).toEqual(payload);

    const audit = await request(`/v1/org/artifacts/${artifact.id}/audit`, { token: tokenA });
    expect(audit.status).toBe(200);
    expect(
      (audit.json as Array<{ action: string }>).some(
        (event) => event.action === 'artifact.downloaded',
      ),
    ).toBe(true);
  });

  it('automatically redacts secrets from text evidence', async () => {
    const payload = {
      email: 'alice@example.com',
      phone: '13800138000',
      token: 'super-secret-token-value',
      note: 'Bearer abcdefghijklmnop',
    };
    const upload = await request('/v1/client/artifacts', {
      method: 'POST',
      token: tokenA,
      body: {
        kind: 'diagnostic',
        filename: 'diagnostic.json',
        contentType: 'application/json',
        data: Buffer.from(JSON.stringify(payload)).toString('base64'),
      },
    });
    expect(upload.status).toBe(201);
    const artifact = upload.json as { id: string; redaction: string; redactedBy: string };
    expect(artifact.redaction).toBe('redacted');
    expect(artifact.redactedBy).toBe('auto');

    const download = await request(`/v1/org/artifacts/${artifact.id}`, { token: tokenA });
    expect(download.status).toBe(200);
    const stored = JSON.parse(download.bytes.toString('utf8')) as Record<string, string>;
    expect(stored.email).toBe('***@***');
    expect(stored.phone).toBe('***');
    expect(stored.token).toBe('***');
    expect(stored.note).toBe('Bearer ***');
  });

  it('redacts sensitive image regions detected by OCR', async () => {
    const png = await sharp({
      create: { width: 200, height: 100, channels: 4, background: '#ffffff' },
    })
      .png()
      .toBuffer();
    const upload = await request('/v1/client/artifacts', {
      method: 'POST',
      token: tokenA,
      body: {
        kind: 'screenshot',
        filename: 'ocr.png',
        contentType: 'image/png',
        data: png.toString('base64'),
      },
    });
    expect(upload.status).toBe(201);
    const artifact = upload.json as { id: string; redaction: string; redactedBy: string };
    expect(artifact.redaction).toBe('redacted');
    expect(artifact.redactedBy).toBe('auto');

    const download = await request(`/v1/org/artifacts/${artifact.id}`, { token: tokenA });
    expect(download.status).toBe(200);
    const { data, info } = await sharp(download.bytes).raw().toBuffer({ resolveWithObject: true });
    const pixel = (x: number, y: number) => {
      const offset = (y * info.width + x) * info.channels;
      return [data[offset], data[offset + 1], data[offset + 2]];
    };
    expect(pixel(20, 20)).toEqual([0, 0, 0]);
    expect(pixel(150, 80)).toEqual([255, 255, 255]);
  });

  it('deduplicates artifact uploads with idempotency keys', async () => {
    const body = {
      kind: 'diagnostic',
      filename: 'retry.zip',
      contentType: 'application/zip',
      idempotencyKey: 'retry-key-1',
      data: Buffer.from('zip-retry').toString('base64'),
    };
    const first = await request('/v1/client/artifacts', {
      method: 'POST',
      token: tokenA,
      body,
    });
    expect(first.status).toBe(201);
    const second = await request('/v1/client/artifacts', {
      method: 'POST',
      token: tokenA,
      body,
    });
    expect(second.status).toBe(200);
    expect((second.json as { id: string }).id).toBe((first.json as { id: string }).id);
  });

  it('indexes evidence, tracks redaction and retention, and deletes files', async () => {
    const upload = await request('/v1/client/artifacts', {
      method: 'POST',
      token: tokenA,
      body: {
        kind: 'screenshot',
        filename: 'evidence-order-42.png',
        contentType: 'image/png',
        data: Buffer.from('evidence-order').toString('base64'),
      },
    });
    expect(upload.status).toBe(201);
    const artifact = upload.json as { id: string; redaction: string };
    expect(artifact.redaction).toBe('none');

    const filtered = await request('/v1/org/artifacts?kind=screenshot&redaction=none&q=order-42', {
      token: tokenA,
    });
    expect(filtered.status).toBe(200);
    expect((filtered.json as Array<{ id: string }>).map((item) => item.id)).toContain(artifact.id);

    const redacted = await request(`/v1/org/artifacts/${artifact.id}/redaction`, {
      method: 'POST',
      token: tokenA,
      body: { status: 'redacted' },
    });
    expect(redacted.status).toBe(200);
    expect((redacted.json as { redaction: string; redactedBy: string }).redaction).toBe('redacted');
    expect((redacted.json as { redactedBy: string }).redactedBy).toBe('owner@yunfan.example');

    const audit = await request(`/v1/org/artifacts/${artifact.id}/audit`, { token: tokenA });
    expect(
      (audit.json as Array<{ action: string }>).some(
        (event) => event.action === 'artifact.redaction_changed',
      ),
    ).toBe(true);

    const retention = await request('/v1/org/evidence/retention', { token: tokenA });
    expect(retention.status).toBe(200);
    expect((retention.json as { retentionDays: number }).retentionDays).toBe(30);
    const updated = await request('/v1/org/evidence/retention', {
      method: 'PUT',
      token: tokenA,
      body: { retentionDays: 7 },
    });
    expect(updated.status).toBe(200);
    expect((updated.json as { retentionDays: number }).retentionDays).toBe(7);

    const crossTenant = await request(`/v1/org/artifacts/${artifact.id}/redaction`, {
      method: 'POST',
      token: tokenB,
      body: { status: 'none' },
    });
    expect(crossTenant.status).toBe(404);

    const deleted = await request(`/v1/org/artifacts/${artifact.id}`, {
      method: 'DELETE',
      token: tokenA,
    });
    expect(deleted.status).toBe(200);
    const gone = await request(`/v1/org/artifacts/${artifact.id}`, { token: tokenA });
    expect(gone.status).toBe(404);
    const deletionAudit = await request(`/v1/org/artifacts/${artifact.id}/audit`, {
      token: tokenA,
    });
    expect(
      (deletionAudit.json as Array<{ action: string }>).some(
        (event) => event.action === 'artifact.deleted',
      ),
    ).toBe(true);
  });

  it('rejects cross-tenant access and invalid uploads', async () => {
    const upload = await request('/v1/client/artifacts', {
      method: 'POST',
      token: tokenB,
      body: {
        kind: 'diagnostic',
        filename: 'diag.zip',
        contentType: 'application/zip',
        data: Buffer.from('zip').toString('base64'),
      },
    });
    expect(upload.status).toBe(201);
    const artifact = upload.json as { id: string };

    const listA = await request('/v1/org/artifacts', { token: tokenA });
    expect((listA.json as Array<{ id: string }>).map((item) => item.id)).not.toContain(artifact.id);

    const forbidden = await request(`/v1/org/artifacts/${artifact.id}`, { token: tokenA });
    expect(forbidden.status).toBe(404);

    const badType = await request('/v1/client/artifacts', {
      method: 'POST',
      token: tokenA,
      body: {
        kind: 'screenshot',
        filename: 'x.exe',
        contentType: 'application/octet-stream',
        data: Buffer.from('x').toString('base64'),
      },
    });
    expect(badType.status).toBe(400);

    const empty = await request('/v1/client/artifacts', {
      method: 'POST',
      token: tokenA,
      body: { kind: 'screenshot', filename: 'x.png', contentType: 'image/png', data: '' },
    });
    expect(empty.status).toBe(413);
  });
});
