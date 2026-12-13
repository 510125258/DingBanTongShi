import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { generateSigningKeyPair } from '@dingbantongshi/cloud-domain';

import { createApp } from '../src/app';
import {
  authenticateLdapUser,
  escapeLdapFilter,
  ldapConfigMatchesEmail,
  renderLdapFilter,
  resolveLdapRole,
  type LdapAuthenticator,
} from '../src/ldap';
import { CloudStore } from '../src/store';

const keys = generateSigningKeyPair();

describe('LDAP filter helpers', () => {
  it('escapes filter metacharacters', () => {
    expect(escapeLdapFilter('a*b(c)\\d\u0000')).toBe('a\\2ab\\28c\\29\\5cd\\00');
    expect(renderLdapFilter('(mail={{email}})', 'a*b@example.com')).toBe(
      '(mail=a\\2ab@example.com)',
    );
    expect(renderLdapFilter('(uid={{username}})', 'alice@example.com')).toBe('(uid=alice)');
  });

  it('maps directory groups to the highest matching role', () => {
    const map = {
      'cn=dingbantongshi-admins,ou=groups,dc=example,dc=com': 'admin' as const,
      'cn=dingbantongshi-viewers,ou=groups,dc=example,dc=com': 'viewer' as const,
    };
    expect(
      resolveLdapRole(
        [
          'cn=dingbantongshi-viewers,ou=groups,dc=example,dc=com',
          'CN=DingBanTongShi-Admins,OU=Groups,DC=Example,DC=Com',
        ],
        map,
      ),
    ).toBe('admin');
    expect(resolveLdapRole(['cn=unmapped,dc=example,dc=com'], map)).toBeUndefined();
    expect(
      resolveLdapRole(['cn=owners,dc=example,dc=com'], {
        'cn=owners,dc=example,dc=com': 'owner',
      }),
    ).toBeUndefined();
  });

  it('matches allowed email domains only', () => {
    const config = {
      tenantId: 'tenant-a',
      enabled: true,
      url: 'ldaps://dc.example.com',
      startTls: false,
      baseDn: 'dc=example,dc=com',
      bindDn: 'cn=svc,dc=example,dc=com',
      bindPasswordCiphertext: '',
      userFilter: '(mail={{email}})',
      emailAttribute: 'mail',
      nameAttribute: 'displayName',
      groupAttribute: 'memberOf',
      groupRoleMap: {},
      allowedDomains: ['example.com'],
      defaultRole: 'member' as const,
      autoCreateUsers: true,
      updatedAt: new Date().toISOString(),
      updatedBy: 'owner@example.com',
    };
    expect(ldapConfigMatchesEmail(config, 'alice@example.com')).toBe(true);
    expect(ldapConfigMatchesEmail(config, 'alice@other.com')).toBe(false);
  });
});

describe('LDAP authentication and configuration', () => {
  let store: CloudStore;
  let server: Server;
  let base = '';
  let ownerToken = '';
  let ownerEmail = '';

  const authenticator: LdapAuthenticator = {
    async authenticate(_settings, email, password) {
      if (password !== 'Directory!2026') return null;
      return {
        email,
        name: 'Directory User',
        groups: ['cn=dingbantongshi-users,ou=groups,dc=partner,dc=example'],
      };
    },
  };

  async function request(
    path: string,
    options: { method?: string; token?: string; body?: unknown } = {},
  ): Promise<{ status: number; body: Record<string, unknown> }> {
    const response = await fetch(`${base}${path}`, {
      method: options.method ?? 'GET',
      headers: {
        'content-type': 'application/json',
        ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
      },
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    });
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  }

  beforeAll(async () => {
    store = new CloudStore(keys);
    store.seed();
    ownerEmail = 'owner@yunfan.example';
    const app = createApp({
      store,
      keys,
      authSecret: 'ldap-test-auth-secret',
      internalToken: 'ldap-test-internal',
      ldapAuthenticator: authenticator,
      ldapConnectionTester: async () => ({
        ok: true,
        message: 'connected to dc=partner,dc=example',
        entries: 1,
      }),
    });
    server = createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const login = await request('/v1/auth/login', {
      method: 'POST',
      body: { email: ownerEmail, password: 'Yunfan!2026' },
    });
    ownerToken = String(login.body.token ?? '');
    expect(ownerToken).toBeTruthy();
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('saves an encrypted directory config without returning the password', async () => {
    const saved = await request('/v1/org/ldap', {
      method: 'PUT',
      token: ownerToken,
      body: {
        enabled: true,
        url: 'ldaps://dc.partner.example:636',
        startTls: false,
        baseDn: 'dc=partner,dc=example',
        bindDn: 'cn=svc-dingbantongshi,ou=service,dc=partner,dc=example',
        bindPassword: 'service-secret',
        userFilter: '(&(objectClass=user)(mail={{email}}))',
        emailAttribute: 'mail',
        nameAttribute: 'displayName',
        groupAttribute: 'memberOf',
        groupRoleMap: {
          'cn=dingbantongshi-users,ou=groups,dc=partner,dc=example': 'admin',
        },
        allowedDomains: ['partner.example'],
        defaultRole: 'member',
        autoCreateUsers: true,
      },
    });
    expect(saved.status).toBe(200);
    expect(saved.body.hasBindPassword).toBe(true);
    expect('bindPasswordCiphertext' in saved.body).toBe(false);
    expect('bindPassword' in saved.body).toBe(false);

    const loaded = await request('/v1/org/ldap', { token: ownerToken });
    expect(loaded.status).toBe(200);
    expect(loaded.body.url).toBe('ldaps://dc.partner.example:636');
    expect('bindPasswordCiphertext' in loaded.body).toBe(false);
    expect(loaded.body.hasBindPassword).toBe(true);
  });

  it('validates enabled directory settings', async () => {
    const invalid = await request('/v1/org/ldap', {
      method: 'PUT',
      token: ownerToken,
      body: {
        enabled: true,
        url: 'http://not-ldap.example',
        baseDn: '',
        bindDn: '',
        allowedDomains: [],
      },
    });
    expect(invalid.status).toBe(400);
  });

  it('tests the saved directory connection', async () => {
    const result = await request('/v1/org/ldap/test', {
      method: 'POST',
      token: ownerToken,
    });
    expect(result.status).toBe(200);
    expect(result.body.ok).toBe(true);
    expect(result.body.entries).toBe(1);
  });

  it('signs a directory user in and provisions the account once', async () => {
    const login = await request('/v1/auth/login', {
      method: 'POST',
      body: { email: 'alice@partner.example', password: 'Directory!2026' },
    });
    expect(login.status).toBe(200);
    expect((login.body.user as { email: string }).email).toBe('alice@partner.example');
    expect((login.body.user as { role: string }).role).toBe('admin');

    expect(store.findUserByEmail('alice@partner.example')?.passwordHash).toBe('ldap:external');
    const created = store.audit.filter((event) => event.action === 'ldap.user_created');
    expect(created).toHaveLength(1);

    const wrong = await request('/v1/auth/login', {
      method: 'POST',
      body: { email: 'alice@partner.example', password: 'wrong-password' },
    });
    expect(wrong.status).toBe(401);
  });

  it('rejects directory logins outside the allowed domains', async () => {
    const login = await request('/v1/auth/login', {
      method: 'POST',
      body: { email: 'bob@other.example', password: 'Directory!2026' },
    });
    expect(login.status).toBe(401);
  });

  it('provisions users through the helper and audits their groups', async () => {
    const config = store.ldapConfigs.find((item) => item.tenantId === 'tenant-yunfan');
    expect(config).toBeDefined();
    const user = await authenticateLdapUser(
      store,
      config!,
      authenticator,
      'carol@partner.example',
      'Directory!2026',
      'ldap-test-auth-secret',
    );
    expect(user?.email).toBe('carol@partner.example');
    expect(user?.role).toBe('admin');
    const audit = store.audit.find(
      (event) => event.action === 'auth.ldap_login' && event.actor === 'carol@partner.example',
    );
    expect(audit?.details.groups).toEqual([
      'cn=dingbantongshi-users,ou=groups,dc=partner,dc=example',
    ]);
  });
});
