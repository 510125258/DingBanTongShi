/* eslint-disable @typescript-eslint/no-explicit-any -- ldapjs server handlers are untyped */
import ldap from 'ldapjs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ldaptsAuthenticator, testLdapConnection, type LdapAuthSettings } from '../src/ldap';

const ROOT_DN = 'dc=example,dc=com';
const ADMIN_DN = 'cn=admin,dc=example,dc=com';
const USER_DN = 'uid=alice,ou=people,dc=example,dc=com';

describe('LDAP client against a real LDAP server', () => {
  const server = ldap.createServer();
  let port = 0;
  let searchFilter = '';
  const settings: LdapAuthSettings = {
    url: '',
    startTls: false,
    baseDn: ROOT_DN,
    bindDn: ADMIN_DN,
    bindPassword: 'admin-secret',
    userFilter: '(mail={{email}})',
    emailAttribute: 'mail',
    nameAttribute: 'cn',
    groupAttribute: 'description',
  };

  beforeAll(async () => {
    server.bind(ADMIN_DN, (request: any, response: any, next: any) => {
      if (request.credentials !== 'admin-secret') {
        return next(new ldap.InvalidCredentialsError());
      }
      response.end();
      return next();
    });
    server.bind(USER_DN, (request: any, response: any, next: any) => {
      if (request.credentials !== 'User!2026') {
        return next(new ldap.InvalidCredentialsError());
      }
      response.end();
      return next();
    });
    server.search(ROOT_DN, (request: any, response: any, next: any) => {
      searchFilter = String(request.filter);
      if (request.scope === 'base') {
        response.send({
          dn: ROOT_DN,
          attributes: { objectClass: ['domain'] },
        });
      } else {
        response.send({
          dn: USER_DN,
          attributes: {
            mail: 'alice@example.com',
            cn: 'Alice Example',
            description: 'cn=dingbantongshi-users,ou=groups,dc=example,dc=com',
            objectClass: ['inetOrgPerson'],
          },
        });
      }
      response.end();
      return next();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = (server as unknown as { port: number }).port;
    settings.url = `ldap://127.0.0.1:${port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('binds, searches and verifies the user password over LDAP', async () => {
    const identity = await ldaptsAuthenticator.authenticate(
      settings,
      'alice@example.com',
      'User!2026',
    );

    expect(identity).toEqual({
      email: 'alice@example.com',
      name: 'Alice Example',
      groups: ['cn=dingbantongshi-users,ou=groups,dc=example,dc=com'],
    });
    expect(searchFilter).toContain('alice@example.com');
  });

  it('rejects a wrong directory password', async () => {
    const identity = await ldaptsAuthenticator.authenticate(
      settings,
      'alice@example.com',
      'wrong-password',
    );
    expect(identity).toBeNull();
  });

  it('tests the service bind and base DN', async () => {
    const result = await testLdapConnection(settings);
    expect(result.ok).toBe(true);
    expect(result.entries).toBe(1);
  });
});
