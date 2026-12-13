import { createHmac } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  generateSigningKeyPair,
  verifyContentRecord,
  verifyLicense,
  type KeyPairPem,
} from '@dingbantongshi/cloud-domain';

import { createApp } from '../src/app';
import { CloudStore, hashPassword } from '../src/store';
import { generateTotp } from '../src/totp';

const keys: KeyPairPem = generateSigningKeyPair();
const authSecret = 'test-auth-secret';
let server: Server;
let base = '';
let store: CloudStore;
let adminToken = '';
let counter = 0;

interface ApiResult {
  status: number;
  body: Record<string, unknown>;
}

async function request(
  path: string,
  options: {
    method?: string;
    token?: string;
    body?: unknown;
    headers?: Record<string, string>;
  } = {},
): Promise<ApiResult> {
  const response = await fetch(`${base}${path}`, {
    method: options.method ?? 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
      ...(options.headers ?? {}),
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

async function createTenant(
  seats = 5,
  plan = 'professional',
): Promise<{
  tenantId: string;
  activationCode: string;
  ownerEmail: string;
  passwordSetupToken: string;
}> {
  counter += 1;
  const ownerEmail = `owner${counter}@example.com`;
  const result = await request('/v1/admin/tenants', {
    method: 'POST',
    token: adminToken,
    body: {
      name: `测试企业 ${counter}`,
      ownerName: `负责人 ${counter}`,
      ownerEmail,
      plan,
      seats,
    },
  });
  expect(result.status).toBe(201);
  return {
    tenantId: String((result.body as { tenant: { id: string } }).tenant.id),
    activationCode: String(
      (result.body as { license: { activationCode: string } }).license.activationCode,
    ),
    ownerEmail,
    passwordSetupToken: String((result.body as { passwordSetupToken: string }).passwordSetupToken),
  };
}

async function activate(
  code: string,
  deviceName = '测试设备',
): Promise<{
  token: string;
  deviceId: string;
  licenseToken: string;
}> {
  const result = await request('/v1/auth/activate', {
    method: 'POST',
    body: { activationCode: code, deviceName },
  });
  expect(result.status).toBe(200);
  const body = result.body as {
    token: string;
    device: { id: string };
    licenseToken: string;
  };
  return { token: body.token, deviceId: body.device.id, licenseToken: body.licenseToken };
}

async function approve(deviceId: string, _token?: string): Promise<ApiResult> {
  return request(`/v1/admin/devices/${deviceId}/approve`, {
    method: 'POST',
    token: adminToken,
    body: {},
  });
}

beforeAll(async () => {
  store = new CloudStore(keys);
  store.seed();
  const handler = createApp({
    store,
    keys,
    authSecret,
    internalToken: 'test-internal-token',
  });
  server = createServer((requestIn, responseOut) => {
    void handler(requestIn, responseOut);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  adminToken = await login('admin@dingbantongshi.dev', 'DingBanTongShi!2026');
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
});

describe('DingBanTongShi Cloud API', () => {
  it('snapshots and restores store state', () => {
    const snapshot = JSON.parse(JSON.stringify(store.snapshot())) as ReturnType<
      CloudStore['snapshot']
    >;
    const restored = new CloudStore(keys);
    restored.restore(snapshot);

    expect(restored.tenants).toHaveLength(store.tenants.length);
    expect(restored.findUserByEmail('owner@yunfan.example')?.role).toBe('owner');
    expect(restored.snapshot().nextEventId).toBeGreaterThanOrEqual(store.snapshot().nextEventId);
  });

  it('exposes health and signing public keys', async () => {
    const health = await request('/health');
    const meta = await request('/v1/meta/keys');

    expect(health.status).toBe(200);
    expect(health.body.ok).toBe(true);
    expect(meta.status).toBe(200);
    expect(meta.body.algorithm).toBe('ed25519');
    expect(String(meta.body.licensePublicKey)).toContain('BEGIN PUBLIC KEY');
  });

  it('logs in the platform admin', async () => {
    const me = await request('/v1/me', { token: adminToken });

    expect(me.status).toBe(200);
    expect((me.body as { user: { role: string } }).user.role).toBe('platform_admin');
  });

  it('rejects bad passwords and malformed tokens', async () => {
    const badLogin = await request('/v1/auth/login', {
      method: 'POST',
      body: { email: 'admin@dingbantongshi.dev', password: 'wrong' },
    });
    const badToken = await request('/v1/me', { token: 'not-a-token' });

    expect(badLogin.status).toBe(401);
    expect(badToken.status).toBe(401);
  });

  it('issues refresh tokens that cannot be used as access tokens', async () => {
    const loginResult = await request('/v1/auth/login', {
      method: 'POST',
      body: { email: 'member@yunfan.example', password: 'Member!2026' },
    });
    const refreshToken = String((loginResult.body as { refreshToken: string }).refreshToken);

    const asAccess = await request('/v1/me', { token: refreshToken });
    const refreshed = await request('/v1/auth/refresh', {
      method: 'POST',
      body: { refreshToken },
    });
    const refreshedBody = refreshed.body as { token: string; refreshToken: string };
    const me = await request('/v1/me', { token: refreshedBody.token });

    expect(asAccess.status).toBe(401);
    expect(refreshed.status).toBe(200);
    expect(refreshedBody.refreshToken).toBeTruthy();
    expect(me.status).toBe(200);
  });

  it('requires a TOTP code when the account has a secret', async () => {
    const secret = 'JBSWY3DPEHPK3PXP';
    store.users.push({
      id: 'user-totp-admin',
      tenantId: null,
      email: 'totp-admin@example.com',
      name: 'TOTP Admin',
      role: 'platform_admin',
      passwordHash: hashPassword('Totp!2026'),
      totpSecret: secret,
      status: 'active',
    });

    const noCode = await request('/v1/auth/login', {
      method: 'POST',
      body: { email: 'totp-admin@example.com', password: 'Totp!2026' },
    });
    const wrongCode = await request('/v1/auth/login', {
      method: 'POST',
      body: { email: 'totp-admin@example.com', password: 'Totp!2026', totpCode: '12345' },
    });
    const withCode = await request('/v1/auth/login', {
      method: 'POST',
      body: {
        email: 'totp-admin@example.com',
        password: 'Totp!2026',
        totpCode: generateTotp(secret),
      },
    });
    const token = String((withCode.body as { token: string }).token);
    const me = await request('/v1/me', { token });

    expect(noCode.status).toBe(200);
    expect((noCode.body as { mfaRequired: boolean }).mfaRequired).toBe(true);
    expect((noCode.body as { token?: string }).token).toBeUndefined();
    expect(wrongCode.status).toBe(401);
    expect(withCode.status).toBe(200);
    expect(me.status).toBe(200);
  });

  it('rate limits repeated login failures per account and address', async () => {
    const email = `rate-limit-${Date.now()}@example.com`;
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const result = await request('/v1/auth/login', {
        method: 'POST',
        body: { email, password: 'wrong' },
      });
      statuses.push(result.status);
    }

    expect(statuses.slice(0, 5)).toEqual([401, 401, 401, 401, 401]);
    expect(statuses[5]).toBe(429);
  });

  it('sets an invited owner password exactly once', async () => {
    const { ownerEmail, passwordSetupToken, tenantId } = await createTenant();

    const before = await request('/v1/auth/login', {
      method: 'POST',
      body: { email: ownerEmail, password: 'Owner!2026' },
    });
    const weak = await request('/v1/auth/set-password', {
      method: 'POST',
      body: { token: passwordSetupToken, password: 'short' },
    });
    const set = await request('/v1/auth/set-password', {
      method: 'POST',
      body: { token: passwordSetupToken, password: 'Owner!2026' },
    });
    const replay = await request('/v1/auth/set-password', {
      method: 'POST',
      body: { token: passwordSetupToken, password: 'Another!2026' },
    });
    const login = await request('/v1/auth/login', {
      method: 'POST',
      body: { email: ownerEmail, password: 'Owner!2026' },
    });
    const me = await request('/v1/me', {
      token: String((login.body as { token: string }).token),
    });

    expect(before.status).toBe(401);
    expect(weak.status).toBe(400);
    expect(set.status).toBe(200);
    expect(replay.status).toBe(401);
    expect(login.status).toBe(200);
    expect((me.body as { user: { role: string } }).user.role).toBe('owner');
    expect((me.body as { tenant: { id: string } }).tenant.id).toBe(tenantId);
  });

  it('sets an invited member password from the invite response', async () => {
    const { tenantId, ownerEmail, passwordSetupToken } = await createTenant();
    await request('/v1/auth/set-password', {
      method: 'POST',
      body: { token: passwordSetupToken, password: 'Owner!2026' },
    });
    const ownerLogin = await request('/v1/auth/login', {
      method: 'POST',
      body: { email: ownerEmail, password: 'Owner!2026' },
    });
    const ownerToken = String((ownerLogin.body as { token: string }).token);
    const memberEmail = `member-invite-${Date.now()}@example.com`;
    const invited = await request('/v1/org/members/invite', {
      method: 'POST',
      token: ownerToken,
      body: { email: memberEmail, name: '新成员', role: 'member' },
    });
    const memberSetupToken = String(
      (invited.body as { passwordSetupToken: string }).passwordSetupToken,
    );
    const set = await request('/v1/auth/set-password', {
      method: 'POST',
      body: { token: memberSetupToken, password: 'Member!2026' },
    });
    const login = await request('/v1/auth/login', {
      method: 'POST',
      body: { email: memberEmail, password: 'Member!2026' },
    });
    const me = await request('/v1/me', {
      token: String((login.body as { token: string }).token),
    });

    expect(invited.status).toBe(201);
    expect(set.status).toBe(200);
    expect(login.status).toBe(200);
    expect((me.body as { tenant: { id: string } }).tenant.id).toBe(tenantId);
    expect((me.body as { user: { role: string } }).user.role).toBe('member');
  });

  it('provisions and deprovisions users through SCIM', async () => {
    const { ownerEmail, passwordSetupToken } = await createTenant();
    await request('/v1/auth/set-password', {
      method: 'POST',
      body: { token: passwordSetupToken, password: 'Owner!2026' },
    });
    const ownerLogin = await request('/v1/auth/login', {
      method: 'POST',
      body: { email: ownerEmail, password: 'Owner!2026' },
    });
    const ownerToken = String((ownerLogin.body as { token: string }).token);

    const issued = await request('/v1/org/scim/token', {
      method: 'POST',
      token: ownerToken,
    });
    expect(issued.status).toBe(200);
    const scimToken = String((issued.body as { token: string }).token);
    expect(scimToken).toMatch(/^fpscim_/);

    const status = await request('/v1/org/scim', { token: ownerToken });
    expect(status.body).toMatchObject({ enabled: true, endpoint: '/scim/v2' });

    const filtered = await request(
      `/scim/v2/Users?filter=${encodeURIComponent(`userName eq "${ownerEmail}"`)}`,
      { token: scimToken },
    );
    expect(filtered.status).toBe(200);
    expect(filtered.body).toMatchObject({ totalResults: 1 });

    const email = `scim-${Date.now()}@example.com`;
    const created = await request('/scim/v2/Users', {
      method: 'POST',
      token: scimToken,
      body: {
        schemas: ['urn:ietf:params:scim:schemas:core:2.0:User'],
        userName: email,
        name: { formatted: 'SCIM 用户' },
        active: true,
        roles: [{ value: 'admin' }],
      },
    });
    expect(created.status).toBe(201);
    const scimId = String((created.body as { id: string }).id);
    expect(created.body).toMatchObject({ userName: email, active: true });
    expect((created.body as { roles: Array<{ value: string }> }).roles[0]?.value).toBe('admin');

    const updated = await request(`/scim/v2/Users/${scimId}`, {
      method: 'PATCH',
      token: scimToken,
      body: {
        schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'],
        Operations: [{ op: 'Replace', path: 'active', value: false }],
      },
    });
    expect(updated.status).toBe(200);
    expect(updated.body).toMatchObject({ active: false });

    const removed = await fetch(`${base}/scim/v2/Users/${scimId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${scimToken}` },
    });
    expect(removed.status).toBe(204);
    const disabled = await request(`/scim/v2/Users/${scimId}`, { token: scimToken });
    expect(disabled.body).toMatchObject({ active: false });

    const invalid = await request('/scim/v2/Users', { token: 'invalid-scim-token' });
    expect(invalid.status).toBe(401);

    const revoked = await request('/v1/org/scim/token', {
      method: 'DELETE',
      token: ownerToken,
    });
    expect(revoked.status).toBe(200);
    const afterRevoke = await request('/scim/v2/Users', { token: scimToken });
    expect(afterRevoke.status).toBe(401);
  });

  it('exports tenant audit events as CSV', async () => {
    const { ownerEmail, passwordSetupToken } = await createTenant();
    await request('/v1/auth/set-password', {
      method: 'POST',
      body: { token: passwordSetupToken, password: 'Owner!2026' },
    });
    const login = await request('/v1/auth/login', {
      method: 'POST',
      body: { email: ownerEmail, password: 'Owner!2026' },
    });
    const token = String((login.body as { token: string }).token);

    const response = await fetch(`${base}/v1/org/audit/export`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const buffer = new Uint8Array(await response.arrayBuffer());
    const text = new TextDecoder().decode(buffer);

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/csv');
    expect([...buffer.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(text).toContain('"动作"');
    expect(text).toContain('"auth.login"');
  });

  it('changes the signed-in account password', async () => {
    const { ownerEmail, passwordSetupToken } = await createTenant();
    await request('/v1/auth/set-password', {
      method: 'POST',
      body: { token: passwordSetupToken, password: 'Owner!2026' },
    });
    const firstLogin = await request('/v1/auth/login', {
      method: 'POST',
      body: { email: ownerEmail, password: 'Owner!2026' },
    });
    const token = String((firstLogin.body as { token: string }).token);

    const wrongCurrent = await request('/v1/auth/password', {
      method: 'POST',
      token,
      body: { currentPassword: 'Wrong!2026', newPassword: 'Owner!2027' },
    });
    expect(wrongCurrent.status).toBe(401);

    const changed = await request('/v1/auth/password', {
      method: 'POST',
      token,
      body: { currentPassword: 'Owner!2026', newPassword: 'Owner!2027' },
    });
    expect(changed.status).toBe(200);

    const oldPassword = await request('/v1/auth/login', {
      method: 'POST',
      body: { email: ownerEmail, password: 'Owner!2026' },
    });
    expect(oldPassword.status).toBe(401);
    const newPassword = await request('/v1/auth/login', {
      method: 'POST',
      body: { email: ownerEmail, password: 'Owner!2027' },
    });
    expect(newPassword.status).toBe(200);
  });

  it('updates member roles, disables access and resets passwords', async () => {
    const { ownerEmail, passwordSetupToken } = await createTenant();
    await request('/v1/auth/set-password', {
      method: 'POST',
      body: { token: passwordSetupToken, password: 'Owner!2026' },
    });
    const ownerLogin = await request('/v1/auth/login', {
      method: 'POST',
      body: { email: ownerEmail, password: 'Owner!2026' },
    });
    const ownerToken = String((ownerLogin.body as { token: string }).token);
    const email = `managed-member-${Date.now()}@example.com`;
    const invited = await request('/v1/org/members/invite', {
      method: 'POST',
      token: ownerToken,
      body: { email, name: '被管理成员', role: 'member', department: '财务部' },
    });
    const invitedId = String((invited.body as { id: string }).id);
    const setupToken = String((invited.body as { passwordSetupToken: string }).passwordSetupToken);
    await request('/v1/auth/set-password', {
      method: 'POST',
      body: { token: setupToken, password: 'Member!2026' },
    });
    const memberLogin = await request('/v1/auth/login', {
      method: 'POST',
      body: { email, password: 'Member!2026' },
    });
    const memberToken = String((memberLogin.body as { token: string }).token);

    const demoted = await request(`/v1/org/members/${invitedId}`, {
      method: 'PATCH',
      token: ownerToken,
      body: { role: 'viewer', status: 'disabled', department: '运营部' },
    });
    expect(demoted.status).toBe(200);
    expect(demoted.body).toMatchObject({
      role: 'viewer',
      status: 'disabled',
      department: '运营部',
    });
    const blocked = await request('/v1/me', { token: memberToken });
    expect(blocked.status).toBe(401);

    const enabled = await request(`/v1/org/members/${invitedId}`, {
      method: 'PATCH',
      token: ownerToken,
      body: { role: 'member', status: 'active' },
    });
    expect(enabled.status).toBe(200);
    const stillOldPassword = await request('/v1/auth/login', {
      method: 'POST',
      body: { email, password: 'Member!2026' },
    });
    expect(stillOldPassword.status).toBe(200);

    const reset = await request(`/v1/org/members/${invitedId}/reset-password`, {
      method: 'POST',
      token: ownerToken,
    });
    expect(reset.status).toBe(200);
    expect(reset.body).toMatchObject({ totpCleared: true });
    const oldPassword = await request('/v1/auth/login', {
      method: 'POST',
      body: { email, password: 'Member!2026' },
    });
    expect(oldPassword.status).toBe(401);

    await request('/v1/auth/set-password', {
      method: 'POST',
      body: {
        token: String((reset.body as { passwordSetupToken: string }).passwordSetupToken),
        password: 'Member!2027',
      },
    });
    const newPassword = await request('/v1/auth/login', {
      method: 'POST',
      body: { email, password: 'Member!2027' },
    });
    expect(newPassword.status).toBe(200);
  });

  it('manages custom roles and applies them to members', async () => {
    const { ownerEmail, passwordSetupToken } = await createTenant();
    await request('/v1/auth/set-password', {
      method: 'POST',
      body: { token: passwordSetupToken, password: 'Owner!2026' },
    });
    const ownerLogin = await request('/v1/auth/login', {
      method: 'POST',
      body: { email: ownerEmail, password: 'Owner!2026' },
    });
    const ownerToken = String((ownerLogin.body as { token: string }).token);

    const created = await request('/v1/org/custom-roles', {
      method: 'POST',
      token: ownerToken,
      body: {
        name: '财务审核',
        description: '只能查看组织和摘要',
        permissions: ['org:read', 'summary:read'],
      },
    });
    expect(created.status).toBe(201);
    const roleId = String((created.body as { id: string }).id);

    const email = `custom-role-${Date.now()}@example.com`;
    const invited = await request('/v1/org/members/invite', {
      method: 'POST',
      token: ownerToken,
      body: {
        email,
        name: '财务成员',
        role: 'member',
        department: '财务部',
        customRoleId: roleId,
      },
    });
    expect(invited.body).toMatchObject({ customRoleId: roleId });
    const memberId = String((invited.body as { id: string }).id);
    const setup = String((invited.body as { passwordSetupToken: string }).passwordSetupToken);
    await request('/v1/auth/set-password', {
      method: 'POST',
      body: { token: setup, password: 'Member!2026' },
    });
    const memberLogin = await request('/v1/auth/login', {
      method: 'POST',
      body: { email, password: 'Member!2026' },
    });
    const memberToken = String((memberLogin.body as { token: string }).token);
    const me = await request('/v1/me', { token: memberToken });
    expect((me.body as { permissions: string[] }).permissions.sort()).toEqual([
      'org:read',
      'summary:read',
    ]);

    const updated = await request(`/v1/org/custom-roles/${roleId}`, {
      method: 'PUT',
      token: ownerToken,
      body: { permissions: ['org:read'] },
    });
    expect(updated.status).toBe(200);
    const afterUpdate = await request('/v1/me', { token: memberToken });
    expect((afterUpdate.body as { permissions: string[] }).permissions).toEqual(['org:read']);

    const invalid = await request(`/v1/org/members/${memberId}`, {
      method: 'PATCH',
      token: ownerToken,
      body: { customRoleId: 'missing-role' },
    });
    expect(invalid.status).toBe(400);

    const removed = await request(`/v1/org/custom-roles/${roleId}`, {
      method: 'DELETE',
      token: ownerToken,
    });
    expect(removed.status).toBe(200);
    const afterDelete = await request('/v1/me', { token: memberToken });
    expect((afterDelete.body as { permissions: string[] }).permissions).toContain('summary:upload');
  });

  it('enrolls TOTP and accepts each recovery code once', async () => {
    const { ownerEmail, passwordSetupToken } = await createTenant();
    await request('/v1/auth/set-password', {
      method: 'POST',
      body: { token: passwordSetupToken, password: 'Owner!2026' },
    });
    const initialLogin = await request('/v1/auth/login', {
      method: 'POST',
      body: { email: ownerEmail, password: 'Owner!2026' },
    });
    const token = String((initialLogin.body as { token: string }).token);

    const setup = await request('/v1/auth/totp/setup', { method: 'POST', token });
    expect(setup.status).toBe(200);
    const secret = String((setup.body as { secret: string }).secret);
    expect(setup.body).toMatchObject({ secret: expect.stringMatching(/^[A-Z2-7]{32}$/) });

    const pending = await request('/v1/auth/totp', { token });
    expect(pending.body).toMatchObject({ enabled: false, pending: true });

    const enable = await request('/v1/auth/totp/enable', {
      method: 'POST',
      token,
      body: { code: generateTotp(secret) },
    });
    expect(enable.status).toBe(200);
    const recoveryCodes = (enable.body as { recoveryCodes: string[] }).recoveryCodes;
    expect(recoveryCodes).toHaveLength(8);

    const challenge = await request('/v1/auth/login', {
      method: 'POST',
      body: { email: ownerEmail, password: 'Owner!2026' },
    });
    expect(challenge.body).toMatchObject({ mfaRequired: true });

    const withTotp = await request('/v1/auth/login', {
      method: 'POST',
      body: { email: ownerEmail, password: 'Owner!2026', totpCode: generateTotp(secret) },
    });
    expect(withTotp.status).toBe(200);

    const withRecovery = await request('/v1/auth/login', {
      method: 'POST',
      body: { email: ownerEmail, password: 'Owner!2026', totpCode: recoveryCodes[0] },
    });
    expect(withRecovery.status).toBe(200);

    const reused = await request('/v1/auth/login', {
      method: 'POST',
      body: { email: ownerEmail, password: 'Owner!2026', totpCode: recoveryCodes[0] },
    });
    expect(reused.status).toBe(401);

    const recoveryToken = String((withRecovery.body as { token: string }).token);
    const status = await request('/v1/auth/totp', { token: recoveryToken });
    expect(status.body).toMatchObject({ enabled: true, recoveryCodesRemaining: 7 });

    const disable = await request('/v1/auth/totp/disable', {
      method: 'POST',
      token: recoveryToken,
      body: { code: generateTotp(secret) },
    });
    expect(disable.status).toBe(200);
    const disabled = await request('/v1/auth/totp', { token: recoveryToken });
    expect(disabled.body).toMatchObject({ enabled: false, recoveryCodesRemaining: 0 });
  });

  it('creates tenant, activates license and approves device', async () => {
    const { tenantId, activationCode } = await createTenant();
    const activated = await activate(activationCode, '财务测试机');
    const claims = verifyLicense(activated.licenseToken, keys.publicKeyPem);

    expect(claims.tenantId).toBe(tenantId);
    expect(claims.deviceId).toBe(activated.deviceId);
    expect(claims.features).toContain('cloud.queue');

    const pendingStatus = await request('/v1/license/status', {
      token: activated.token,
    });
    expect(pendingStatus.status).toBe(200);
    expect((pendingStatus.body as { executionAllowed: boolean }).executionAllowed).toBe(false);

    const approved = await approve(activated.deviceId, activated.token);
    expect(approved.status).toBe(200);

    const activeStatus = await request('/v1/license/status', {
      token: activated.token,
    });
    expect((activeStatus.body as { executionAllowed: boolean }).executionAllowed).toBe(true);
  });

  it('rejects invalid activation codes', async () => {
    const result = await request('/v1/auth/activate', {
      method: 'POST',
      body: { activationCode: 'FP-NOT-REAL', deviceName: 'x' },
    });

    expect(result.status).toBe(404);
    expect((result.body as { error: { code: string } }).error.code).toBe('LICENSE_INVALID');
  });

  it('requires device approval before summary upload', async () => {
    const { activationCode } = await createTenant();
    const activated = await activate(activationCode);

    const before = await request('/v1/summaries', {
      method: 'POST',
      token: activated.token,
      body: { summaries: [{ id: 'summary-approval-1', status: 'success' }] },
    });
    expect(before.status).toBe(403);

    await approve(activated.deviceId, activated.token);
    const after = await request('/v1/summaries', {
      method: 'POST',
      token: activated.token,
      body: {
        summaries: [
          {
            id: 'summary-approval-1',
            taskId: 't1',
            taskName: '测试任务',
            status: 'success',
            startedAt: new Date().toISOString(),
            durationMs: 1200,
            trigger: 'manual',
            errorCode: null,
            payload: { should: 'not be stored' },
          },
        ],
      },
    });

    expect(after.status).toBe(202);
    expect((after.body as { accepted: number }).accepted).toBe(1);
    const saved = store.summaries.find((summary) => summary.id === 'summary-approval-1');
    expect(saved).toBeDefined();
    expect((saved as unknown as Record<string, unknown>).payload).toBeUndefined();
  });

  it('deduplicates summary retries', async () => {
    const { activationCode } = await createTenant();
    const activated = await activate(activationCode);
    await approve(activated.deviceId, activated.token);
    const summary = {
      id: 'summary-retry-1',
      taskId: 't1',
      taskName: '重复任务',
      status: 'failed',
      startedAt: new Date().toISOString(),
      durationMs: 2000,
      trigger: 'schedule',
      errorCode: 'TIMEOUT',
    };

    const first = await request('/v1/summaries', {
      method: 'POST',
      token: activated.token,
      body: { summaries: [summary] },
    });
    const second = await request('/v1/summaries', {
      method: 'POST',
      token: activated.token,
      body: { summaries: [summary] },
    });

    expect((first.body as { accepted: number }).accepted).toBe(1);
    expect((second.body as { accepted: number; duplicates: number }).duplicates).toBe(1);
    expect(store.summaries.filter((item) => item.id === 'summary-retry-1')).toHaveLength(1);
  });

  it('records client sessions and crash metadata for metrics', async () => {
    const { activationCode } = await createTenant();
    const activated = await activate(activationCode);
    await approve(activated.deviceId, activated.token);

    const session = await request('/v1/client/session', {
      method: 'POST',
      token: activated.token,
      body: { sessionId: 'session-health-1', version: '1.0.0-rc.1' },
    });
    const crash = await request('/v1/client/crashes', {
      method: 'POST',
      token: activated.token,
      body: {
        crashes: [
          {
            id: 'crash-health-1',
            source: 'frontend',
            version: '1.0.0-rc.1',
            occurredAt: new Date().toISOString(),
            errorCode: 'WEBVIEW_ERROR',
            message: 'must not be stored',
            stack: 'must not be stored',
          },
        ],
      },
    });
    const metrics = await request('/v1/admin/metrics', { token: adminToken });
    const body = metrics.body as Record<string, number>;

    expect(session.status).toBe(202);
    expect(crash.status).toBe(202);
    expect(body.clientSessions7d).toBeGreaterThanOrEqual(1);
    expect(body.crashReports7d).toBeGreaterThanOrEqual(1);
    expect(body.crashRate).toBeGreaterThan(0);
    const saved = store.crashReports.find((report) => report.id === 'crash-health-1');
    expect(saved).toBeDefined();
    expect((saved as unknown as Record<string, unknown>).message).toBeUndefined();
    expect((saved as unknown as Record<string, unknown>).stack).toBeUndefined();
  });

  it('enforces role permissions', async () => {
    const memberToken = await login('member@yunfan.example', 'Member!2026');
    const ownerToken = await login('owner@yunfan.example', 'Yunfan!2026');

    const denied = await request('/v1/org/members/invite', {
      method: 'POST',
      token: memberToken,
      body: { email: 'blocked@example.com', name: 'Blocked' },
    });
    const allowed = await request('/v1/org/members/invite', {
      method: 'POST',
      token: ownerToken,
      body: { email: `invited${Date.now()}@example.com`, name: 'Invited' },
    });

    expect(denied.status).toBe(403);
    expect(allowed.status).toBe(201);
  });

  it('scopes organization audit to tenant admins', async () => {
    const ownerToken = await login('owner@yunfan.example', 'Yunfan!2026');
    const memberToken = await login('member@yunfan.example', 'Member!2026');
    const ownerView = await request('/v1/org/audit', { token: ownerToken });
    const memberView = await request('/v1/org/audit', { token: memberToken });

    expect(ownerView.status).toBe(200);
    expect((ownerView.body as unknown as unknown[]).length).toBeGreaterThan(0);
    expect(memberView.status).toBe(403);
  });

  it('lists signed tenant templates from org content', async () => {
    const { ownerEmail, passwordSetupToken } = await createTenant();
    await request('/v1/auth/set-password', {
      method: 'POST',
      body: { token: passwordSetupToken, password: 'Owner!2026' },
    });
    const login = await request('/v1/auth/login', {
      method: 'POST',
      body: { email: ownerEmail, password: 'Owner!2026' },
    });
    const token = String((login.body as { token: string }).token);
    const workflow = {
      schemaVersion: '0.1',
      workflowId: 'wf-org-template',
      name: '企业模板',
      startNodeId: 'wait',
      nodes: [{ id: 'wait', type: 'logic.wait', params: { ms: 1 } }],
      edges: [],
    };
    const published = await request('/v1/org/content', {
      method: 'POST',
      token,
      body: {
        name: '企业模板',
        type: 'template',
        version: '1.0.0',
        payload: {
          kind: 'dingbantongshi.template.v1',
          name: '企业模板',
          summary: '模板摘要',
          workflow,
        },
      },
    });
    expect(published.status).toBe(201);
    const list = await request('/v1/org/content', { token });
    expect(list.status).toBe(200);
    expect(
      (
        list.body as unknown as Array<{
          name: string;
          payload: { workflow: { workflowId: string } };
        }>
      ).some(
        (item) =>
          item.name === '企业模板' && item.payload.workflow.workflowId === 'wf-org-template',
      ),
    ).toBe(true);
  });

  it('keeps tenant content isolated', async () => {
    const tenantA = await createTenant();
    const tenantB = await createTenant();
    const tokenA = await activate(tenantA.activationCode);
    const tokenB = await activate(tenantB.activationCode);

    const published = await request('/v1/admin/content', {
      method: 'POST',
      token: adminToken,
      body: {
        tenantId: tenantB.tenantId,
        name: 'B 企业私有模板',
        type: 'workflow',
        version: '1',
        payload: { secret: 'B only' },
      },
    });
    expect(published.status).toBe(201);
    const contentId = String((published.body as { id: string }).id);

    const fromA = await request(`/v1/content/${contentId}`, { token: tokenA.token });
    const fromB = await request(`/v1/content/${contentId}`, { token: tokenB.token });

    expect(fromA.status).toBe(404);
    expect(fromB.status).toBe(200);
  });

  it('signs content manifests and verifies signatures', async () => {
    const memberToken = await login('member@yunfan.example', 'Member!2026');
    const manifest = await request('/v1/content/manifest', { token: memberToken });

    expect(manifest.status).toBe(200);
    const items = (manifest.body as { items: Array<Record<string, unknown>> }).items;
    expect(items.length).toBeGreaterThan(0);
    for (const item of items) {
      expect(
        verifyContentRecord(
          item as Record<string, unknown> & { signature: string; sha256: string },
          keys.publicKeyPem,
        ),
      ).toBe(true);
    }
  });

  it('revokes licenses and blocks activation', async () => {
    const { activationCode } = await createTenant();
    const activated = await activate(activationCode);
    const license = store.findLicenseByCode(activationCode)!;

    const revoked = await request(`/v1/admin/licenses/${license.id}/revoke`, {
      method: 'POST',
      token: adminToken,
      body: {},
    });
    expect(revoked.status).toBe(200);

    const retry = await request('/v1/auth/activate', {
      method: 'POST',
      body: { activationCode, deviceName: 'another' },
    });
    expect(retry.status).toBe(403);
    expect((retry.body as { error: { code: string } }).error.code).toBe('LICENSE_REVOKED');

    const status = await request('/v1/license/status', { token: activated.token });
    expect((status.body as { executionAllowed: boolean }).executionAllowed).toBe(false);
  });

  it('suspends tenants and blocks org APIs while exposing status', async () => {
    const { tenantId, activationCode } = await createTenant();
    const activated = await activate(activationCode);
    await approve(activated.deviceId, activated.token);

    const suspended = await request(`/v1/admin/tenants/${tenantId}/suspend`, {
      method: 'POST',
      token: adminToken,
      body: {},
    });
    expect(suspended.status).toBe(200);

    const org = await request('/v1/org/summary', { token: activated.token });
    expect(org.status).toBe(403);
    expect((org.body as { error: { code: string } }).error.code).toBe('TENANT_SUSPENDED');

    const status = await request('/v1/license/status', { token: activated.token });
    expect(status.status).toBe(200);
    expect((status.body as { executionAllowed: boolean }).executionAllowed).toBe(false);
  });

  it('enforces license seat limits', async () => {
    const { activationCode } = await createTenant(1);
    await activate(activationCode, 'first');

    const second = await request('/v1/auth/activate', {
      method: 'POST',
      body: { activationCode, deviceName: 'second' },
    });

    expect(second.status).toBe(403);
    expect((second.body as { error: { code: string } }).error.code).toBe('SEAT_LIMIT');
  });

  it('syncs drafts with optimistic conflict detection and tenant isolation', async () => {
    const { activationCode } = await createTenant();
    const activated = await activate(activationCode, '协作设备');

    const created = await request('/v1/client/drafts/draft-orders', {
      method: 'PUT',
      token: activated.token,
      body: {
        name: '订单流程',
        baseVersion: 0,
        payload: { id: 'draft-orders', steps: [{ id: 'step-1' }] },
      },
    });
    expect(created.status).toBe(200);
    expect((created.body as { version: number }).version).toBe(1);

    const listed = await request('/v1/client/drafts', { token: activated.token });
    expect(listed.status).toBe(200);
    expect((listed.body as { items: Array<{ id: string }> }).items[0]?.id).toBe('draft-orders');

    const conflict = await request('/v1/client/drafts/draft-orders', {
      method: 'PUT',
      token: activated.token,
      body: { name: '旧版本', baseVersion: 0, payload: { steps: [] } },
    });
    expect(conflict.status).toBe(409);
    expect((conflict.body as { error: { code: string } }).error.code).toBe('DRAFT_CONFLICT');
    expect((conflict.body as { draft: { version: number } }).draft.version).toBe(1);

    const updated = await request('/v1/client/drafts/draft-orders', {
      method: 'PUT',
      token: activated.token,
      body: {
        name: '订单流程',
        baseVersion: 1,
        payload: { id: 'draft-orders', steps: [{ id: 'step-1' }, { id: 'step-2' }] },
      },
    });
    expect(updated.status).toBe(200);
    expect((updated.body as { version: number }).version).toBe(2);

    const other = await createTenant();
    const otherActivated = await activate(other.activationCode, '其他企业设备');
    const isolated = await request('/v1/client/drafts', { token: otherActivated.token });
    expect((isolated.body as { items: unknown[] }).items).toHaveLength(0);
  });

  it('pushes draft updates over a server-sent event stream', async () => {
    const { activationCode } = await createTenant();
    const activated = await activate(activationCode, '实时协作设备');
    const controller = new AbortController();
    const stream = await fetch(`${base}/v1/client/drafts/stream`, {
      headers: { Authorization: `Bearer ${activated.token}` },
      signal: controller.signal,
    });
    expect(stream.status).toBe(200);
    const reader = stream.body?.getReader();
    expect(reader).toBeDefined();

    let buffered = '';
    const readUntil = async (predicate: (text: string) => boolean): Promise<string> => {
      const decoder = new TextDecoder();
      for (let attempt = 0; attempt < 20; attempt += 1) {
        const result = await Promise.race([
          reader!.read(),
          new Promise<never>((_resolve, reject) =>
            setTimeout(() => reject(new Error('stream timeout')), 1500),
          ),
        ]);
        if (result.done) {
          break;
        }
        buffered += decoder.decode(result.value);
        if (predicate(buffered)) {
          return buffered;
        }
      }
      throw new Error(`stream data missing: ${buffered}`);
    };

    try {
      await readUntil((text) => text.includes('"connected"'));
      const updated = await request('/v1/client/drafts/draft-stream', {
        method: 'PUT',
        token: activated.token,
        body: { name: '实时草稿', baseVersion: 0, payload: { steps: [] } },
      });
      expect(updated.status).toBe(200);
      const text = await readUntil(
        (value) => value.includes('draft.updated') && value.includes('"version":1'),
      );
      expect(text).toContain('draft-stream');
    } finally {
      controller.abort();
      await reader?.cancel().catch(() => undefined);
    }
  });

  it('keeps platform admin out of tenant APIs', async () => {
    const result = await request('/v1/org/summary', { token: adminToken });
    expect(result.status).toBe(403);
  });

  it('keeps tenant admins out of platform APIs', async () => {
    const ownerToken = await login('owner@yunfan.example', 'Yunfan!2026');
    const result = await request('/v1/admin/tenants', { token: ownerToken });
    expect(result.status).toBe(403);
  });

  it('records platform audit events', async () => {
    const before = store.audit.length;
    const tenant = await createTenant();
    const after = await request('/v1/admin/audit', { token: adminToken });

    expect(store.audit.length).toBeGreaterThan(before);
    expect(after.status).toBe(200);
    const events = after.body as unknown as Array<{ action: string; target: string }>;
    expect(
      events.some((event) => event.action === 'tenant.created' && event.target === tenant.tenantId),
    ).toBe(true);
  });

  it('accepts website leads with validation', async () => {
    const valid = await request('/v1/public/leads', {
      method: 'POST',
      body: {
        name: '测试客户',
        email: `lead${Date.now()}@example.com`,
        company: '测试公司',
        message: '想了解财务对账',
        sourcePage: '/scenarios/finance-reconciliation',
        utmSource: 'baidu',
      },
    });
    const invalid = await request('/v1/public/leads', {
      method: 'POST',
      body: { name: '没有邮箱', email: 'not-an-email' },
    });

    expect(valid.status).toBe(202);
    expect(invalid.status).toBe(400);
    expect(store.leads.length).toBeGreaterThan(0);
  });

  it('records download events and exposes admin analytics', async () => {
    const created = await request('/v1/public/download-events', {
      method: 'POST',
      body: {
        version: '0.0.0',
        sourcePage: '/download',
        source: 'download-page',
        utmSource: 'google',
      },
    });
    const leads = await request('/v1/admin/leads', { token: adminToken });
    const downloads = await request('/v1/admin/downloads', { token: adminToken });

    expect(created.status).toBe(202);
    expect(leads.status).toBe(200);
    expect(downloads.status).toBe(200);
    expect((downloads.body as unknown as unknown[]).length).toBeGreaterThan(0);
  });

  it('exposes platform metrics for monitoring', async () => {
    const metrics = await request('/v1/admin/metrics', { token: adminToken });
    const body = metrics.body as Record<string, number>;

    expect(metrics.status).toBe(200);
    expect(body.tenants).toBeGreaterThan(0);
    expect(body.devices).toBeGreaterThan(0);
    expect(body.failureRate).toBeGreaterThanOrEqual(0);
    expect(body.failureRate).toBeLessThanOrEqual(1);
    expect(body.successRate7d).toBeGreaterThanOrEqual(0);
    expect(body.successRate7d).toBeLessThanOrEqual(1);
    expect(body.runs7d).toBeGreaterThanOrEqual(1);
    expect(body.uptimeSeconds).toBeGreaterThanOrEqual(0);
  });

  it('keeps website lead data away from tenant users', async () => {
    const ownerToken = await login('owner@yunfan.example', 'Yunfan!2026');
    const result = await request('/v1/admin/leads', { token: ownerToken });
    expect(result.status).toBe(403);
  });

  it('manages work queues, items and robot heartbeats', async () => {
    const ownerToken = await login('owner@yunfan.example', 'Yunfan!2026');
    const queues = await request('/v1/org/queues', { token: ownerToken });
    expect(queues.status).toBe(200);
    expect(
      (queues.body as unknown as Array<{ id: string }>).some(
        (queue) => queue.id === 'queue-yunfan-orders',
      ),
    ).toBe(true);

    const createdQueue = await request('/v1/org/queues', {
      method: 'POST',
      token: ownerToken,
      body: { name: '测试队列', description: 'API 测试队列' },
    });
    expect(createdQueue.status).toBe(201);
    const queueId = String((createdQueue.body as { id: string }).id);

    const added = await request(`/v1/org/queues/${queueId}/items`, {
      method: 'POST',
      token: ownerToken,
      body: {
        payload: { orderNo: 'SO-TEST-1' },
        reference: 'SO-TEST-1',
        priority: 99,
        maxAttempts: 2,
        traceId: 'trace-test-1',
      },
    });
    expect(added.status).toBe(201);
    expect((added.body as { traceId: string }).traceId).toBe('trace-test-1');
    const itemId = String((added.body as { id: string }).id);

    const claimed = await request(`/v1/org/queues/${queueId}/claim`, {
      method: 'POST',
      token: ownerToken,
      body: { robotId: 'robot-yunfan-finance-1' },
    });
    expect(claimed.status).toBe(200);
    expect((claimed.body as { id: string }).id).toBe(itemId);
    expect((claimed.body as { status: string }).status).toBe('processing');

    const completed = await request(`/v1/org/queue-items/${itemId}/complete`, {
      method: 'POST',
      token: ownerToken,
      body: { status: 'success', result: { ok: true } },
    });
    expect(completed.status).toBe(200);
    expect((completed.body as { status: string }).status).toBe('success');

    const cancelledItem = await request(`/v1/org/queues/${queueId}/items`, {
      method: 'POST',
      token: ownerToken,
      body: { payload: { orderNo: 'SO-TEST-CANCELLED' }, maxAttempts: 3 },
    });
    const cancelledId = String((cancelledItem.body as { id: string }).id);
    await request(`/v1/org/queues/${queueId}/claim`, {
      method: 'POST',
      token: ownerToken,
      body: { robotId: 'robot-yunfan-finance-1' },
    });
    const cancelled = await request(`/v1/org/queue-items/${cancelledId}/complete`, {
      method: 'POST',
      token: ownerToken,
      body: { status: 'cancelled', error: 'stopped by user' },
    });
    expect(cancelled.status).toBe(200);
    expect((cancelled.body as { status: string }).status).toBe('cancelled');
    expect((cancelled.body as { finishedAt: string | null }).finishedAt).toBeTruthy();

    const releaseItem = await request(`/v1/org/queues/${queueId}/items`, {
      method: 'POST',
      token: ownerToken,
      body: { payload: { orderNo: 'SO-TEST-RELEASE' }, maxAttempts: 2 },
    });
    const releaseId = String((releaseItem.body as { id: string }).id);
    await request(`/v1/org/queues/${queueId}/claim`, {
      method: 'POST',
      token: ownerToken,
      body: { robotId: 'robot-yunfan-finance-1' },
    });
    const released = await request(`/v1/org/queue-items/${releaseId}/release`, {
      method: 'POST',
      token: ownerToken,
      body: {},
    });
    expect(released.status).toBe(200);
    expect(released.body).toMatchObject({ status: 'pending', robotId: null, attempts: 0 });
    const reclaimed = await request(`/v1/org/queues/${queueId}/claim`, {
      method: 'POST',
      token: ownerToken,
      body: { robotId: 'robot-yunfan-finance-1' },
    });
    expect((reclaimed.body as { id: string }).id).toBe(releaseId);
    await request(`/v1/org/queue-items/${releaseId}/complete`, {
      method: 'POST',
      token: ownerToken,
      body: { status: 'success' },
    });

    const heartbeat = await request('/v1/org/robots/robot-yunfan-finance-1/heartbeat', {
      method: 'POST',
      token: ownerToken,
      body: { status: 'busy', version: '0.0.1', capabilities: ['browser', 'excel'] },
    });
    expect(heartbeat.status).toBe(200);
    expect((heartbeat.body as { status: string }).status).toBe('busy');

    const robots = await request('/v1/org/robots', { token: ownerToken });
    expect(robots.status).toBe(200);
    expect(
      (robots.body as unknown as Array<{ id: string; status: string; version: string }>).find(
        (robot) => robot.id === 'robot-yunfan-finance-1',
      ),
    ).toMatchObject({ status: 'busy', version: '0.0.1' });
  });

  it('enforces queue robot groups', async () => {
    const ownerToken = await login('owner@yunfan.example', 'Yunfan!2026');
    const createdQueue = await request('/v1/org/queues', {
      method: 'POST',
      token: ownerToken,
      body: {
        name: '分组队列',
        description: '只允许财务机器人组领取',
        robotGroupId: 'robot-group-yunfan-finance',
      },
    });
    expect(createdQueue.status).toBe(201);
    const queueId = String((createdQueue.body as { id: string }).id);
    expect((createdQueue.body as { robotGroupId: string }).robotGroupId).toBe(
      'robot-group-yunfan-finance',
    );

    const added = await request(`/v1/org/queues/${queueId}/items`, {
      method: 'POST',
      token: ownerToken,
      body: { payload: { orderNo: 'GROUP-1' } },
    });
    const itemId = String((added.body as { id: string }).id);

    const allowed = await request(`/v1/org/queues/${queueId}/claim`, {
      method: 'POST',
      token: ownerToken,
      body: { robotId: 'robot-yunfan-finance-1' },
    });
    expect(allowed.status).toBe(200);
    expect((allowed.body as { id: string }).id).toBe(itemId);

    const createdRobot = await request('/v1/org/robots', {
      method: 'POST',
      token: ownerToken,
      body: { name: '无组机器人', groupId: null },
    });
    const robotId = String((createdRobot.body as { id: string }).id);
    await request(`/v1/org/queues/${queueId}/items`, {
      method: 'POST',
      token: ownerToken,
      body: { payload: { orderNo: 'GROUP-2' } },
    });
    const denied = await request(`/v1/org/queues/${queueId}/claim`, {
      method: 'POST',
      token: ownerToken,
      body: { robotId },
    });
    expect(denied.status).toBe(403);
  });

  it('coordinates scheduler locks across owners', async () => {
    const ownerToken = await login('owner@yunfan.example', 'Yunfan!2026');
    const key = `schedule-${Date.now()}`;
    const acquired = await request(`/v1/org/scheduler/locks/${key}/acquire`, {
      method: 'POST',
      token: ownerToken,
      body: { ownerId: 'scheduler-a', ttlMs: 30_000 },
    });
    expect(acquired.status).toBe(201);

    const conflict = await request(`/v1/org/scheduler/locks/${key}/acquire`, {
      method: 'POST',
      token: ownerToken,
      body: { ownerId: 'scheduler-b', ttlMs: 30_000 },
    });
    expect(conflict.status).toBe(409);

    const renewed = await request(`/v1/org/scheduler/locks/${key}/renew`, {
      method: 'POST',
      token: ownerToken,
      body: { ownerId: 'scheduler-a', ttlMs: 30_000 },
    });
    expect(renewed.status).toBe(200);

    const released = await request(`/v1/org/scheduler/locks/${key}/release`, {
      method: 'POST',
      token: ownerToken,
      body: { ownerId: 'scheduler-a' },
    });
    expect(released.status).toBe(200);

    const acquiredByB = await request(`/v1/org/scheduler/locks/${key}/acquire`, {
      method: 'POST',
      token: ownerToken,
      body: { ownerId: 'scheduler-b', ttlMs: 30_000 },
    });
    expect(acquiredByB.status).toBe(201);
  });

  it('creates a compensation item after terminal failure', async () => {
    const ownerToken = await login('owner@yunfan.example', 'Yunfan!2026');
    const createdQueue = await request('/v1/org/queues', {
      method: 'POST',
      token: ownerToken,
      body: { name: '补偿队列', description: '补偿测试' },
    });
    expect(createdQueue.status).toBe(201);
    const queueId = String((createdQueue.body as { id: string }).id);
    const robot = await request('/v1/org/robots', {
      method: 'POST',
      token: ownerToken,
      body: { name: '补偿机器人', capabilities: ['browser'], version: '1.0.0' },
    });
    const robotId = String((robot.body as { id: string }).id);
    await request(`/v1/org/robots/${robotId}/heartbeat`, {
      method: 'POST',
      token: ownerToken,
      body: { status: 'online' },
    });

    const added = await request(`/v1/org/queues/${queueId}/items`, {
      method: 'POST',
      token: ownerToken,
      body: {
        payload: { orderNo: 'SO-COMP-1' },
        reference: 'SO-COMP-1',
        maxAttempts: 1,
        compensation: { action: 'refund', orderNo: 'SO-COMP-1' },
      },
    });
    expect(added.status).toBe(201);
    const itemId = String((added.body as { id: string }).id);

    const claimed = await request(`/v1/org/queues/${queueId}/claim`, {
      method: 'POST',
      token: ownerToken,
      body: { robotId },
    });
    expect((claimed.body as { id: string }).id).toBe(itemId);

    const completed = await request(`/v1/org/queue-items/${itemId}/complete`, {
      method: 'POST',
      token: ownerToken,
      body: { status: 'failed', error: 'payment failed' },
    });
    expect(completed.status).toBe(200);
    expect((completed.body as { status: string }).status).toBe('dead_letter');
    const compensationItemId = String(
      (completed.body as { compensationItemId: string }).compensationItemId,
    );
    expect(compensationItemId).toMatch(/^queue-item-/);

    const items = await request(`/v1/org/queues/${queueId}/items`, { token: ownerToken });
    const compensation = (items.body as unknown as Array<Record<string, unknown>>).find(
      (item) => item.id === compensationItemId,
    );
    expect(compensation?.payload).toEqual({ action: 'refund', orderNo: 'SO-COMP-1' });
    expect(compensation?.reference).toBe('compensation:SO-COMP-1');
  });

  it('requires and audits remote-control sessions', async () => {
    const ownerToken = await login('owner@yunfan.example', 'Yunfan!2026');
    const robot = await request('/v1/org/robots', {
      method: 'POST',
      token: ownerToken,
      body: { name: '远程运维机器人', capabilities: ['desktop'], version: '1.0.0' },
    });
    const robotId = String((robot.body as { id: string }).id);

    const created = await request(`/v1/org/robots/${robotId}/remote-sessions`, {
      method: 'POST',
      token: ownerToken,
      body: { reason: '排查桌面自动化失败', ttlMinutes: 30 },
    });
    expect(created.status).toBe(201);
    expect((created.body as { status: string }).status).toBe('pending');
    const sessionId = String((created.body as { id: string }).id);

    const approved = await request(`/v1/org/remote-sessions/${sessionId}/approve`, {
      method: 'POST',
      token: ownerToken,
      body: {},
    });
    expect(approved.status).toBe(200);
    expect((approved.body as { status: string }).status).toBe('approved');
    expect((approved.body as { expiresAt: string }).expiresAt).toBeTruthy();

    const ended = await request(`/v1/org/remote-sessions/${sessionId}/end`, {
      method: 'POST',
      token: ownerToken,
      body: {},
    });
    expect((ended.body as { status: string }).status).toBe('ended');

    const list = await request('/v1/org/remote-sessions', { token: ownerToken });
    const session = (list.body as unknown as Array<Record<string, unknown>>).find(
      (item) => item.id === sessionId,
    );
    expect(session?.approvedBy).toBe('owner@yunfan.example');
    expect(session?.status).toBe('ended');
  });

  it('enforces robot version locks and concurrency limits', async () => {
    const ownerToken = await login('owner@yunfan.example', 'Yunfan!2026');
    const robot = await request('/v1/org/robots', {
      method: 'POST',
      token: ownerToken,
      body: { name: '并发机器人', capabilities: ['browser'], version: '1.0.0' },
    });
    const robotId = String((robot.body as { id: string }).id);
    await request(`/v1/org/robots/${robotId}/heartbeat`, {
      method: 'POST',
      token: ownerToken,
      body: { status: 'online' },
    });
    const policy = await request(`/v1/org/robots/${robotId}/policy`, {
      method: 'POST',
      token: ownerToken,
      body: { targetVersion: '9.9.9', maxConcurrency: 1 },
    });
    expect(policy.status).toBe(200);
    expect((policy.body as { updateRequired: boolean }).updateRequired).toBe(true);
    expect((policy.body as { maxConcurrency: number }).maxConcurrency).toBe(1);

    const queue = await request('/v1/org/queues', {
      method: 'POST',
      token: ownerToken,
      body: { name: '并发队列', description: '机器人并发测试' },
    });
    const queueId = String((queue.body as { id: string }).id);
    const first = await request(`/v1/org/queues/${queueId}/items`, {
      method: 'POST',
      token: ownerToken,
      body: { payload: { n: 1 }, reference: 'CONC-1' },
    });
    const second = await request(`/v1/org/queues/${queueId}/items`, {
      method: 'POST',
      token: ownerToken,
      body: { payload: { n: 2 }, reference: 'CONC-2' },
    });
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);

    const claimOne = await request(`/v1/org/queues/${queueId}/claim`, {
      method: 'POST',
      token: ownerToken,
      body: { robotId },
    });
    expect(claimOne.status).toBe(200);
    const claimBlocked = await request(`/v1/org/queues/${queueId}/claim`, {
      method: 'POST',
      token: ownerToken,
      body: { robotId },
    });
    expect(claimBlocked.status).toBe(204);

    const unlocked = await request(`/v1/org/robots/${robotId}/policy`, {
      method: 'POST',
      token: ownerToken,
      body: { targetVersion: '', maxConcurrency: 2 },
    });
    expect((unlocked.body as { updateRequired: boolean }).updateRequired).toBe(false);
    const claimTwo = await request(`/v1/org/queues/${queueId}/claim`, {
      method: 'POST',
      token: ownerToken,
      body: { robotId },
    });
    expect(claimTwo.status).toBe(200);

    for (const item of [claimOne.body, claimTwo.body]) {
      await request(`/v1/org/queue-items/${(item as { id: string }).id}/complete`, {
        method: 'POST',
        token: ownerToken,
        body: { status: 'success' },
      });
    }
  });

  it('enforces queue capabilities and retries terminal items', async () => {
    const ownerToken = await login('owner@yunfan.example', 'Yunfan!2026');
    const createdQueue = await request('/v1/org/queues', {
      method: 'POST',
      token: ownerToken,
      body: {
        name: '能力队列',
        requiredCapabilities: ['browser', 'ocr'],
      },
    });
    const queueId = String((createdQueue.body as { id: string }).id);
    const added = await request(`/v1/org/queues/${queueId}/items`, {
      method: 'POST',
      token: ownerToken,
      body: { payload: { orderNo: 'CAP-1' }, maxAttempts: 1 },
    });
    const itemId = String((added.body as { id: string }).id);

    const lowRobot = await request('/v1/org/robots', {
      method: 'POST',
      token: ownerToken,
      body: { name: '低能力机器人', capabilities: ['browser'] },
    });
    const denied = await request(`/v1/org/queues/${queueId}/claim`, {
      method: 'POST',
      token: ownerToken,
      body: { robotId: String((lowRobot.body as { id: string }).id) },
    });
    expect(denied.status).toBe(403);

    const capableRobot = await request('/v1/org/robots', {
      method: 'POST',
      token: ownerToken,
      body: { name: '全能力机器人', capabilities: ['browser', 'ocr'] },
    });
    const capableRobotId = String((capableRobot.body as { id: string }).id);
    await request(`/v1/org/robots/${capableRobotId}/heartbeat`, {
      method: 'POST',
      token: ownerToken,
      body: { status: 'online', version: '1.0.0', capabilities: ['browser', 'ocr'] },
    });
    const claimed = await request(`/v1/org/queues/${queueId}/claim`, {
      method: 'POST',
      token: ownerToken,
      body: { robotId: capableRobotId },
    });
    expect(claimed.status).toBe(200);

    const failed = await request(`/v1/org/queue-items/${itemId}/complete`, {
      method: 'POST',
      token: ownerToken,
      body: { status: 'failed', error: 'boom' },
    });
    expect((failed.body as { status: string }).status).toBe('dead_letter');

    const retried = await request(`/v1/org/queue-items/${itemId}/retry`, {
      method: 'POST',
      token: ownerToken,
      body: {},
    });
    expect(retried.status).toBe(200);
    expect(retried.body as { status: string; attempts: number }).toMatchObject({
      status: 'pending',
      attempts: 0,
    });

    const reclaimed = await request(`/v1/org/queues/${queueId}/claim`, {
      method: 'POST',
      token: ownerToken,
      body: { robotId: capableRobotId },
    });
    expect(reclaimed.status).toBe(200);
    expect((reclaimed.body as { id: string }).id).toBe(itemId);
  });

  it('gates claims by heartbeat, version and draining state', async () => {
    const ownerToken = await login('owner@yunfan.example', 'Yunfan!2026');
    const createdQueue = await request('/v1/org/queues', {
      method: 'POST',
      token: ownerToken,
      body: {
        name: '生命周期队列',
        requiredCapabilities: ['browser'],
        requiredMinVersion: '1.2.0',
      },
    });
    expect(createdQueue.status).toBe(201);
    const queueId = String((createdQueue.body as { id: string }).id);
    const added = await request(`/v1/org/queues/${queueId}/items`, {
      method: 'POST',
      token: ownerToken,
      body: { payload: { orderNo: 'LIFECYCLE-1' }, maxAttempts: 2 },
    });
    const itemId = String((added.body as { id: string }).id);

    const createdRobot = await request('/v1/org/robots', {
      method: 'POST',
      token: ownerToken,
      body: { name: '生命周期机器人', capabilities: ['browser'] },
    });
    const robotId = String((createdRobot.body as { id: string }).id);

    const noHeartbeat = await request(`/v1/org/queues/${queueId}/claim`, {
      method: 'POST',
      token: ownerToken,
      body: { robotId },
    });
    expect(noHeartbeat.status).toBe(403);
    expect(String((noHeartbeat.body as { error?: { message?: string } }).error?.message)).toContain(
      'heartbeat',
    );

    await request(`/v1/org/robots/${robotId}/heartbeat`, {
      method: 'POST',
      token: ownerToken,
      body: { status: 'online', version: '1.0.0', capabilities: ['browser'] },
    });
    const oldVersion = await request(`/v1/org/queues/${queueId}/claim`, {
      method: 'POST',
      token: ownerToken,
      body: { robotId },
    });
    expect(oldVersion.status).toBe(403);
    expect(String((oldVersion.body as { error?: { message?: string } }).error?.message)).toContain(
      'below required',
    );

    await request(`/v1/org/robots/${robotId}/heartbeat`, {
      method: 'POST',
      token: ownerToken,
      body: { status: 'online', version: '1.3.0', capabilities: ['browser'] },
    });
    const claimed = await request(`/v1/org/queues/${queueId}/claim`, {
      method: 'POST',
      token: ownerToken,
      body: { robotId },
    });
    expect(claimed.status).toBe(200);
    expect((claimed.body as { id: string }).id).toBe(itemId);

    await request(`/v1/org/queue-items/${itemId}/complete`, {
      method: 'POST',
      token: ownerToken,
      body: { status: 'success' },
    });
    const drained = await request(`/v1/org/robots/${robotId}/drain`, {
      method: 'POST',
      token: ownerToken,
      body: { draining: true },
    });
    expect((drained.body as { draining: boolean }).draining).toBe(true);
    expect((drained.body as { status: string }).status).toBe('draining');

    const nextItem = await request(`/v1/org/queues/${queueId}/items`, {
      method: 'POST',
      token: ownerToken,
      body: { payload: { orderNo: 'LIFECYCLE-2' } },
    });
    const nextItemId = String((nextItem.body as { id: string }).id);
    const whileDraining = await request(`/v1/org/queues/${queueId}/claim`, {
      method: 'POST',
      token: ownerToken,
      body: { robotId },
    });
    expect(whileDraining.status).toBe(204);

    await request(`/v1/org/robots/${robotId}/drain`, {
      method: 'POST',
      token: ownerToken,
      body: { draining: false },
    });
    const reclaimed = await request(`/v1/org/queues/${queueId}/claim`, {
      method: 'POST',
      token: ownerToken,
      body: { robotId },
    });
    expect(reclaimed.status).toBe(200);
    expect((reclaimed.body as { id: string }).id).toBe(nextItemId);
  });

  it('governs workflow releases through approval, deployment and rollback', async () => {
    const ownerToken = await login('owner@yunfan.example', 'Yunfan!2026');
    const memberToken = await login('member@yunfan.example', 'Member!2026');

    const submitted = await request('/v1/org/releases', {
      method: 'POST',
      token: memberToken,
      body: {
        workflowId: 'wf-release-test',
        workflowName: '发布测试流程',
        environment: 'dev',
        payload: { schemaVersion: '0.1', workflowId: 'wf-release-test', nodes: [] },
        notes: 'first release',
      },
    });
    expect(submitted.status).toBe(201);
    const first = submitted.body as {
      id: string;
      version: number;
      status: string;
      checksum: string;
      requestedBy: string;
    };
    expect(first.version).toBe(1);
    expect(first.status).toBe('pending');
    expect(first.checksum).toHaveLength(64);
    expect(first.requestedBy).toBe('member@yunfan.example');

    const selfApprove = await request(`/v1/org/releases/${first.id}/approve`, {
      method: 'POST',
      token: memberToken,
      body: {},
    });
    expect(selfApprove.status).toBe(403);

    const approved = await request(`/v1/org/releases/${first.id}/approve`, {
      method: 'POST',
      token: ownerToken,
      body: { notes: 'looks good' },
    });
    expect(approved.status).toBe(200);
    expect((approved.body as { status: string }).status).toBe('approved');
    expect((approved.body as { approvedBy: string }).approvedBy).toBe('owner@yunfan.example');

    const deployed = await request(`/v1/org/releases/${first.id}/deploy`, {
      method: 'POST',
      token: ownerToken,
      body: {},
    });
    expect(deployed.status).toBe(200);
    expect((deployed.body as { status: string }).status).toBe('deployed');

    const second = await request('/v1/org/releases', {
      method: 'POST',
      token: memberToken,
      body: {
        workflowId: 'wf-release-test',
        workflowName: '发布测试流程',
        environment: 'dev',
        payload: { schemaVersion: '0.1', workflowId: 'wf-release-test', nodes: [], v: 2 },
      },
    });
    const secondId = String((second.body as { id: string }).id);
    expect((second.body as { version: number }).version).toBe(2);
    await request(`/v1/org/releases/${secondId}/approve`, {
      method: 'POST',
      token: ownerToken,
      body: {},
    });
    await request(`/v1/org/releases/${secondId}/deploy`, {
      method: 'POST',
      token: ownerToken,
      body: {},
    });

    const devReleases = await request(
      '/v1/org/releases?environment=dev&workflowId=wf-release-test',
      {
        token: ownerToken,
      },
    );
    expect(devReleases.status).toBe(200);
    const list = devReleases.body as unknown as Array<{
      id: string;
      version: number;
      status: string;
    }>;
    expect(list.find((item) => item.id === first.id)?.status).toBe('superseded');
    expect(list.find((item) => item.id === secondId)?.status).toBe('deployed');

    const rolledBack = await request(`/v1/org/releases/${first.id}/rollback`, {
      method: 'POST',
      token: ownerToken,
      body: {},
    });
    expect(rolledBack.status).toBe(200);
    expect((rolledBack.body as { status: string; rollbackOf: string }).status).toBe('deployed');
    expect((rolledBack.body as { rollbackOf: string }).rollbackOf).toBe(secondId);

    const third = await request('/v1/org/releases', {
      method: 'POST',
      token: memberToken,
      body: {
        workflowId: 'wf-release-test',
        workflowName: '发布测试流程',
        environment: 'dev',
        payload: { schemaVersion: '0.1', workflowId: 'wf-release-test', nodes: [], v: 3 },
      },
    });
    const thirdId = String((third.body as { id: string }).id);
    const rejected = await request(`/v1/org/releases/${thirdId}/reject`, {
      method: 'POST',
      token: ownerToken,
      body: { notes: 'not ready' },
    });
    expect(rejected.status).toBe(200);
    expect((rejected.body as { status: string }).status).toBe('rejected');
    const deployRejected = await request(`/v1/org/releases/${thirdId}/deploy`, {
      method: 'POST',
      token: ownerToken,
      body: {},
    });
    expect(deployRejected.status).toBe(409);
  });

  it('reports SLO metrics and delivers breach alerts to a webhook', async () => {
    const ownerToken = await login('owner@yunfan.example', 'Yunfan!2026');
    const memberToken = await login('member@yunfan.example', 'Member!2026');
    const received: unknown[] = [];
    const webhookBodies: string[] = [];
    const webhookHeaders: Array<Record<string, string>> = [];
    const webhook = createServer((incoming, outgoing) => {
      let body = '';
      incoming.on('data', (chunk: Buffer) => {
        body += chunk.toString('utf8');
      });
      incoming.on('end', () => {
        webhookBodies.push(body);
        webhookHeaders.push(incoming.headers as Record<string, string>);
        try {
          received.push(JSON.parse(body));
        } catch {
          received.push(body);
        }
        outgoing.writeHead(200, { 'Content-Type': 'text/plain' });
        outgoing.end('ok');
      });
    });
    await new Promise<void>((resolve) => webhook.listen(0, '127.0.0.1', resolve));
    const webhookPort = (webhook.address() as AddressInfo).port;
    try {
      const metrics = await request('/v1/org/metrics', { token: ownerToken });
      expect(metrics.status).toBe(200);
      expect((metrics.body as { runs: { total: number } }).runs.total).toBeGreaterThanOrEqual(0);
      expect((metrics.body as { slo: unknown[] }).slo.length).toBeGreaterThan(0);

      const forbidden = await request('/v1/org/slo', {
        method: 'PUT',
        token: memberToken,
        body: { successRateTarget: 0.9, p95DurationMs: 5000, maxQueueWaitMs: 1000 },
      });
      expect(forbidden.status).toBe(403);

      const updated = await request('/v1/org/slo', {
        method: 'PUT',
        token: ownerToken,
        body: {
          successRateTarget: 1,
          p95DurationMs: 1000,
          maxQueueWaitMs: 1000,
          webhookUrl: `http://127.0.0.1:${webhookPort}/alerts`,
          webhookSecret: 'test-webhook-secret',
          enabled: true,
          alertCooldownMs: 60_000,
        },
      });
      expect(updated.status).toBe(200);
      expect((updated.body as { successRateTarget: number }).successRateTarget).toBe(1);
      expect((updated.body as { webhookSecretConfigured: boolean }).webhookSecretConfigured).toBe(
        true,
      );
      expect('webhookSecretCiphertext' in (updated.body as Record<string, unknown>)).toBe(false);

      const evaluated = await request('/v1/org/slo/evaluate', {
        method: 'POST',
        token: ownerToken,
        body: {},
      });
      expect(evaluated.status).toBe(200);
      const delivery = evaluated.body as {
        alertDelivery: { sent: boolean; attempts?: number; status?: number };
        config: { lastAlertStatus: string | null };
      };
      expect(delivery.alertDelivery.sent).toBe(true);
      expect(delivery.alertDelivery.attempts).toBe(1);
      expect(delivery.alertDelivery.status).toBe(200);
      expect(delivery.config.lastAlertStatus).toBe('sent');
      expect(received.length).toBe(1);
      expect((received[0] as { tenantId: string }).tenantId).toBe('tenant-yunfan');
      expect((received[0] as { alerts: Array<{ code: string }> }).alerts.length).toBeGreaterThan(0);
      const timestamp = webhookHeaders[0]?.['x-dingbantongshi-timestamp'] ?? '';
      const expectedSignature = createHmac('sha256', 'test-webhook-secret')
        .update(`${timestamp}.${webhookBodies[0]}`)
        .digest('hex');
      expect(webhookHeaders[0]?.['x-dingbantongshi-signature']).toBe(`sha256=${expectedSignature}`);
    } finally {
      await new Promise<void>((resolve) => webhook.close(() => resolve()));
    }
  });

  it('starts a canary while keeping the stable release active', async () => {
    const ownerToken = await login('owner@yunfan.example', 'Yunfan!2026');
    const submit = async (version: number) => {
      const created = await request('/v1/org/releases', {
        method: 'POST',
        token: ownerToken,
        body: {
          workflowId: 'wf-canary-test',
          workflowName: '灰度测试',
          environment: 'prod',
          payload: { schemaVersion: '0.1', workflowId: 'wf-canary-test', nodes: [], version },
        },
      });
      const id = String((created.body as { id: string }).id);
      await request(`/v1/org/releases/${id}/approve`, {
        method: 'POST',
        token: ownerToken,
        body: {},
      });
      return id;
    };

    const stableId = await submit(1);
    await request(`/v1/org/releases/${stableId}/deploy`, {
      method: 'POST',
      token: ownerToken,
      body: {},
    });
    const canaryId = await submit(2);
    const canary = await request(`/v1/org/releases/${canaryId}/deploy`, {
      method: 'POST',
      token: ownerToken,
      body: { canaryPercent: 25 },
    });
    expect(canary.status).toBe(200);
    expect((canary.body as { status: string; rolloutPercent: number }).status).toBe('canary');
    expect((canary.body as { rolloutPercent: number }).rolloutPercent).toBe(25);

    const active = await request(
      '/v1/org/releases/active?workflowId=wf-canary-test&environment=prod',
      { token: ownerToken },
    );
    expect(active.status).toBe(200);
    expect((active.body as { stable: { id: string } }).stable.id).toBe(stableId);
    expect((active.body as { canary: { id: string } }).canary.id).toBe(canaryId);
    expect((active.body as { rolloutPercent: number }).rolloutPercent).toBe(25);

    const promoted = await request(`/v1/org/releases/${canaryId}/deploy`, {
      method: 'POST',
      token: ownerToken,
      body: { canaryPercent: 100 },
    });
    expect((promoted.body as { status: string }).status).toBe('deployed');
    const after = await request(
      '/v1/org/releases/active?workflowId=wf-canary-test&environment=prod',
      { token: ownerToken },
    );
    expect((after.body as { canary: unknown }).canary).toBeNull();
  });

  it('deduplicates queue items with idempotency keys', async () => {
    const ownerToken = await login('owner@yunfan.example', 'Yunfan!2026');
    const createdQueue = await request('/v1/org/queues', {
      method: 'POST',
      token: ownerToken,
      body: { name: '幂等队列' },
    });
    const queueId = String((createdQueue.body as { id: string }).id);
    const first = await request(`/v1/org/queues/${queueId}/items`, {
      method: 'POST',
      token: ownerToken,
      body: { payload: { orderNo: 'IDEMP-1' }, idempotencyKey: 'order-IDEMP-1' },
    });
    expect(first.status).toBe(201);
    const second = await request(`/v1/org/queues/${queueId}/items`, {
      method: 'POST',
      token: ownerToken,
      body: { payload: { orderNo: 'IDEMP-1' }, idempotencyKey: 'order-IDEMP-1' },
    });
    expect(second.status).toBe(200);
    expect((second.body as { id: string }).id).toBe((first.body as { id: string }).id);
  });

  it('exports and restores a checksummed platform backup', async () => {
    const backup = await request('/v1/admin/backup', { token: adminToken });
    expect(backup.status).toBe(200);
    const payload = backup.body as {
      checksum: string;
      snapshot: Record<string, unknown>;
    };
    expect(payload.checksum).toHaveLength(64);
    expect(payload.snapshot.tenants).toBeTruthy();

    const ownerToken = await login('owner@yunfan.example', 'Yunfan!2026');
    const forbidden = await request('/v1/admin/restore', {
      method: 'POST',
      token: ownerToken,
      body: { confirm: 'RESTORE', checksum: payload.checksum, snapshot: payload.snapshot },
    });
    expect(forbidden.status).toBe(403);

    const bad = await request('/v1/admin/restore', {
      method: 'POST',
      token: adminToken,
      body: { confirm: 'RESTORE', checksum: 'bad', snapshot: payload.snapshot },
    });
    expect(bad.status).toBe(409);

    const restored = await request('/v1/admin/restore', {
      method: 'POST',
      token: adminToken,
      body: { confirm: 'RESTORE', checksum: payload.checksum, snapshot: payload.snapshot },
    });
    expect(restored.status).toBe(200);
    expect((restored.body as { users: number }).users).toBeGreaterThan(0);
  });

  it('shares element records across the tenant', async () => {
    const ownerToken = await login('owner@yunfan.example', 'Yunfan!2026');
    const created = await request('/v1/org/elements/shared-login', {
      method: 'PUT',
      token: ownerToken,
      body: {
        name: '登录按钮',
        kind: 'web',
        description: '共享元素',
        strategies: ['css=#login', 'text=登录'],
        screenshot: 'data:image/png;base64,AAAA',
      },
    });
    expect(created.status).toBe(201);
    expect((created.body as { name: string }).name).toBe('登录按钮');

    const memberToken = await login('member@yunfan.example', 'Member!2026');
    const list = await request('/v1/org/elements', { token: memberToken });
    expect(list.status).toBe(200);
    expect(
      (list.body as unknown as Array<{ id: string }>).some(
        (element) => element.id === 'shared-login',
      ),
    ).toBe(true);

    const updated = await request('/v1/org/elements/shared-login', {
      method: 'PUT',
      token: memberToken,
      body: {
        name: '登录按钮 2',
        kind: 'web',
        strategies: ['css=#login-new'],
        screenshot: '',
      },
    });
    expect(updated.status).toBe(200);
    expect((updated.body as { name: string }).name).toBe('登录按钮 2');

    const invalid = await request('/v1/org/elements/bad-element', {
      method: 'PUT',
      token: ownerToken,
      body: { name: 'Bad', kind: 'web', strategies: [] },
    });
    expect(invalid.status).toBe(400);

    const deleted = await request('/v1/org/elements/shared-login', {
      method: 'DELETE',
      token: ownerToken,
    });
    expect(deleted.status).toBe(200);
  });

  it('supports tenant role policies and per-user permission overrides', async () => {
    const ownerToken = await login('owner@yunfan.example', 'Yunfan!2026');
    const roles = await request('/v1/org/roles', { token: ownerToken });
    expect(roles.status).toBe(200);
    const roleList = roles.body as unknown as Array<{
      role: string;
      permissions: string[];
    }>;
    const memberRole = roleList.find((item) => item.role === 'member');
    expect(memberRole).toBeTruthy();

    const updated = await request('/v1/org/roles/member', {
      method: 'PUT',
      token: ownerToken,
      body: {
        permissions: memberRole!.permissions.filter((item) => item !== 'queue:write'),
      },
    });
    expect(updated.status).toBe(200);

    const memberToken = await login('member@yunfan.example', 'Member!2026');
    const memberMe = await request('/v1/me', { token: memberToken });
    expect(memberMe.status).toBe(200);
    expect((memberMe.body as { permissions: string[] }).permissions).not.toContain('queue:write');

    const members = await request('/v1/org/members', { token: ownerToken });
    const member = (members.body as unknown as Array<{ id: string; email: string }>).find(
      (item) => item.email === 'member@yunfan.example',
    );
    expect(member).toBeTruthy();
    const override = await request(`/v1/org/members/${member!.id}/permissions`, {
      method: 'PUT',
      token: ownerToken,
      body: { allow: ['sso:read'], deny: ['summary:upload'] },
    });
    expect(override.status).toBe(200);
    const memberMeAfter = await request('/v1/me', { token: memberToken });
    const permissions = (memberMeAfter.body as { permissions: string[] }).permissions;
    expect(permissions).toContain('sso:read');
    expect(permissions).not.toContain('summary:upload');
  });

  it('stores SSO config and starts an OIDC authorize flow', async () => {
    const ownerToken = await login('owner@yunfan.example', 'Yunfan!2026');
    const saved = await request('/v1/org/sso', {
      method: 'PUT',
      token: ownerToken,
      body: {
        enabled: true,
        issuer: 'https://idp.example.com',
        clientId: 'dingbantongshi-client',
        clientSecret: 'test-secret',
        authorizationEndpoint: 'https://idp.example.com/oauth/authorize',
        tokenEndpoint: 'https://idp.example.com/oauth/token',
        userinfoEndpoint: 'https://idp.example.com/oauth/userinfo',
        scopes: 'openid email profile',
        allowedDomains: ['yunfan.example'],
        defaultRole: 'member',
        autoCreateUsers: true,
      },
    });
    expect(saved.status).toBe(200);
    expect((saved.body as { hasClientSecret: boolean }).hasClientSecret).toBe(true);
    expect((saved.body as { clientSecret?: string }).clientSecret).toBeUndefined();

    const started = await request('/v1/auth/sso/start', {
      method: 'POST',
      body: { email: 'member@yunfan.example', returnTo: '/console/' },
    });
    expect(started.status).toBe(200);
    const authorizeUrl = String((started.body as { authorizeUrl: string }).authorizeUrl);
    expect(authorizeUrl).toContain('https://idp.example.com/oauth/authorize');
    expect(authorizeUrl).toContain('client_id=dingbantongshi-client');
    expect(authorizeUrl).toContain('state=');
  });

  it('gates commercial features by license entitlements', async () => {
    const { tenantId, ownerEmail, passwordSetupToken } = await createTenant(5, 'community');
    await request('/v1/auth/set-password', {
      method: 'POST',
      body: { token: passwordSetupToken, password: 'Owner!2026' },
    });
    const ownerToken = await login(ownerEmail, 'Owner!2026');

    const denied = await request('/v1/org/sso', {
      method: 'PUT',
      token: ownerToken,
      body: { enabled: false },
    });
    expect(denied.status).toBe(403);

    const licenses = await request('/v1/admin/licenses', { token: adminToken });
    const license = (licenses.body as unknown as Array<{ id: string; tenantId: string }>).find(
      (item) => item.tenantId === tenantId,
    );
    expect(license).toBeTruthy();
    const updated = await request(`/v1/admin/licenses/${license!.id}/features`, {
      method: 'POST',
      token: adminToken,
      body: { features: ['sso', 'scim', 'slo'] },
    });
    expect(updated.status).toBe(200);

    const allowed = await request('/v1/org/sso', {
      method: 'PUT',
      token: ownerToken,
      body: { enabled: false },
    });
    expect(allowed.status).toBe(200);
  });

  it('enforces quota limits and reports tenant usage', async () => {
    const { tenantId, activationCode, ownerEmail, passwordSetupToken } = await createTenant();
    const setPassword = await request('/v1/auth/set-password', {
      method: 'POST',
      body: { token: passwordSetupToken, password: 'Owner!2026' },
    });
    expect(setPassword.status).toBe(200);
    const ownerToken = await login(ownerEmail, 'Owner!2026');

    const quota = await request(`/v1/admin/tenants/${tenantId}/quotas`, {
      method: 'POST',
      token: adminToken,
      body: { monthlyRunQuota: 1, apiRateLimitPerMinute: 600, storageQuotaMb: 1 },
    });
    expect(quota.status).toBe(200);
    expect((quota.body as { monthlyRunQuota: number }).monthlyRunQuota).toBe(1);

    const { token: deviceToken, deviceId } = await activate(activationCode, '配额测试设备');
    await approve(deviceId);

    const summary = (id: string) => ({
      id,
      taskId: 'quota-task',
      taskName: '配额任务',
      status: 'success',
      startedAt: new Date().toISOString(),
      durationMs: 100,
      trigger: 'manual',
      errorCode: null,
    });
    const first = await request('/v1/summaries', {
      method: 'POST',
      token: deviceToken,
      body: { summaries: [summary(`quota-${Date.now()}-1`)] },
    });
    expect(first.status).toBe(202);

    const second = await request('/v1/summaries', {
      method: 'POST',
      token: deviceToken,
      body: { summaries: [summary(`quota-${Date.now()}-2`)] },
    });
    expect(second.status).toBe(429);
    expect((second.body as { error: { code: string } }).error.code).toBe('QUOTA_EXCEEDED');

    const usage = await request('/v1/org/usage', { token: ownerToken });
    expect(usage.status).toBe(200);
    expect((usage.body as { runsThisMonth: number }).runsThisMonth).toBe(1);
    expect((usage.body as { monthlyRunQuota: number }).monthlyRunQuota).toBe(1);
    expect((usage.body as { currency: string }).currency).toBe('CNY');

    const adminUsage = await request('/v1/admin/usage', { token: adminToken });
    expect(adminUsage.status).toBe(200);
    expect((adminUsage.body as { tenants: unknown[] }).tenants.length).toBeGreaterThan(0);
  });

  it('exports billing usage as CSV', async () => {
    const response = await fetch(`${base}/v1/admin/billing/export`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const text = await response.text();
    expect(response.status).toBe(200);
    expect(String(response.headers.get('content-type'))).toContain('text/csv');
    expect(text).toContain('企业 ID');
    expect(text).toContain('云帆贸易');
    expect(text).toContain('CNY');
  });

  it('runs a backup restore drill without touching live data', async () => {
    const before = store.tenants.length;
    const drill = await request('/v1/admin/backup/drill', {
      method: 'POST',
      token: adminToken,
      body: {},
    });
    expect(drill.status).toBe(200);
    const report = drill.body as {
      ok: boolean;
      mismatches: string[];
      counts: Record<string, number>;
    };
    expect(report.ok).toBe(true);
    expect(report.mismatches).toEqual([]);
    expect(report.counts.tenants).toBe(before);
    expect(store.tenants.length).toBe(before);
  });

  it('returns 404 for unknown routes', async () => {
    const result = await request('/v1/unknown', { token: adminToken });
    expect(result.status).toBe(404);
  });

  it('serves the customer console page', async () => {
    const response = await fetch(`${base}/console/`);
    const text = await response.text();

    expect(response.status).toBe(200);
    expect(text).toContain('顶班同事 · 企业控制台');
    expect(text).toContain('id="root"');
    expect(text).toContain('/console/assets/');
  });

  it('reports native backup as disabled for file storage', async () => {
    const result = await request('/v1/admin/backup/native', { token: adminToken });
    expect(result.status).toBe(200);
    expect(result.body.configured).toBe(false);
  });

  it('serves the platform admin page', async () => {
    const response = await fetch(`${base}/admin/`);
    const text = await response.text();

    expect(response.status).toBe(200);
    expect(text).toContain('顶班同事 · 平台运营后台');
    expect(text).toContain('id="root"');
    expect(text).toContain('/admin/assets/');
  });
});

describe('instance telemetry', () => {
  const heartbeat = {
    instanceId: 'api-east-1',
    version: '1.0.0-rc.1',
    role: 'cloud-api',
    region: 'cn-east',
    startedAt: new Date().toISOString(),
    metrics: {
      cpuPercent: 42.5,
      memoryMb: 512,
      diskFreeMb: 10_000,
      queueDepth: 3,
      activeRuns: 2,
      requestsPerMinute: 120,
    },
    logs: [
      { level: 'warn', message: 'queue depth high', fields: { queue: 'default' } },
      { level: 'error', message: 'worker lost' },
    ],
  };

  it('rejects heartbeats without the internal token', async () => {
    const result = await request('/v1/internal/instances/heartbeat', {
      method: 'POST',
      body: heartbeat,
    });
    expect(result.status).toBe(401);
  });

  it('accepts heartbeats and aggregates instances, logs and capacity', async () => {
    const accepted = await request('/v1/internal/instances/heartbeat', {
      method: 'POST',
      headers: { 'x-internal-token': 'test-internal-token' },
      body: heartbeat,
    });
    expect(accepted.status).toBe(202);
    expect((accepted.body as { receivedLogs: number }).receivedLogs).toBe(2);

    const instances = await request('/v1/admin/instances', { token: adminToken });
    expect(instances.status).toBe(200);
    const instanceList = (instances.body as { instances: Array<Record<string, unknown>> })
      .instances;
    const record = instanceList.find((item) => item.id === 'api-east-1');
    expect(record?.status).toBe('online');
    expect((record?.metrics as { cpuPercent: number }).cpuPercent).toBe(42.5);

    const logs = await request('/v1/admin/instances/logs?level=warn&instanceId=api-east-1', {
      token: adminToken,
    });
    expect(logs.status).toBe(200);
    const logRows = (logs.body as { logs: Array<{ message: string }> }).logs;
    expect(logRows.map((log) => log.message)).toContain('queue depth high');
    expect(logRows.some((log) => log.message === 'worker lost')).toBe(false);

    const capacity = await request('/v1/admin/capacity?hours=24', { token: adminToken });
    expect(capacity.status).toBe(200);
    const summary = capacity.body as {
      summary: { samples: number; instances: number; maxCpuPercent: number };
      series: unknown[];
    };
    expect(summary.summary.samples).toBeGreaterThan(0);
    expect(summary.summary.instances).toBe(1);
    expect(summary.summary.maxCpuPercent).toBe(42.5);
    expect(summary.series.length).toBeGreaterThan(0);
  });

  it('validates heartbeat payloads and log filters', async () => {
    const invalid = await request('/v1/internal/instances/heartbeat', {
      method: 'POST',
      headers: { 'x-internal-token': 'test-internal-token' },
      body: { ...heartbeat, instanceId: '', logs: [] },
    });
    expect(invalid.status).toBe(400);

    const badLevel = await request('/v1/admin/instances/logs?level=trace', {
      token: adminToken,
    });
    expect(badLevel.status).toBe(400);
  });
});
