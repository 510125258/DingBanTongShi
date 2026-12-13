import { Client } from 'ldapts';

import type { CloudUser, LdapConfig, TenantRole } from '@dingbantongshi/cloud-domain';

import { openWebhookSecret } from './sloSecrets.js';
import type { CloudStore } from './store.js';

export interface LdapAuthSettings {
  url: string;
  startTls: boolean;
  baseDn: string;
  bindDn: string;
  bindPassword: string;
  userFilter: string;
  emailAttribute: string;
  nameAttribute: string;
  groupAttribute: string;
}

export interface LdapIdentity {
  email: string;
  name: string;
  groups: string[];
}

/** Directory lookup is injectable so login tests do not need a live LDAP server. */
export interface LdapAuthenticator {
  authenticate(
    settings: LdapAuthSettings,
    email: string,
    password: string,
  ): Promise<LdapIdentity | null>;
}

/** RFC 4515 escaping for values inserted into an LDAP filter. */
export function escapeLdapFilter(value: string): string {
  // eslint-disable-next-line no-control-regex -- NUL must be escaped per RFC 4515
  return value.replace(/[\\*()\u0000]/g, (character) => {
    switch (character) {
      case '\\':
        return '\\5c';
      case '*':
        return '\\2a';
      case '(':
        return '\\28';
      case ')':
        return '\\29';
      case '\u0000':
        return '\\00';
      default:
        return character;
    }
  });
}

/** Renders {{email}} / {{username}} placeholders with escaped values. */
export function renderLdapFilter(filter: string, email: string): string {
  const username = email.includes('@') ? email.slice(0, email.indexOf('@')) : email;
  return filter.replace(/\{\{\s*(email|username)\s*\}\}/gi, (_match, key: string) =>
    key.toLowerCase() === 'email' ? escapeLdapFilter(email) : escapeLdapFilter(username),
  );
}

function firstAttribute(entry: Record<string, unknown>, name: string): string {
  const value = entry[name] ?? entry[name.toLowerCase()];
  if (Array.isArray(value)) {
    return String(value[0] ?? '').trim();
  }
  return value === undefined || value === null ? '' : String(value).trim();
}

function attributeList(entry: Record<string, unknown>, name: string): string[] {
  if (!name) return [];
  const value = entry[name] ?? entry[name.toLowerCase()];
  if (Array.isArray(value)) {
    return value
      .map((item) => String(item).trim())
      .filter(Boolean)
      .slice(0, 50);
  }
  return typeof value === 'string' && value.trim() ? [value.trim()] : [];
}

/** Production LDAP/AD authentication: service bind, search, then user bind. */
export const ldaptsAuthenticator: LdapAuthenticator = {
  async authenticate(settings, email, password) {
    if (!email.trim() || !password) return null;
    const client = new Client({
      url: settings.url,
      timeout: 10_000,
      connectTimeout: 10_000,
    });
    try {
      if (settings.startTls && settings.url.toLowerCase().startsWith('ldap://')) {
        await client.startTLS();
      }
      if (settings.bindDn) {
        await client.bind(settings.bindDn, settings.bindPassword);
      }
      const attributes = [
        settings.emailAttribute,
        settings.nameAttribute,
        ...(settings.groupAttribute ? [settings.groupAttribute] : []),
      ];
      const result = await client.search(settings.baseDn, {
        scope: 'sub',
        filter: renderLdapFilter(settings.userFilter, email),
        attributes: Array.from(new Set(attributes)),
        sizeLimit: 2,
      });
      if (result.searchEntries.length !== 1) {
        return null;
      }
      const entry = result.searchEntries[0] as unknown as Record<string, unknown>;
      const actualEmail = firstAttribute(entry, settings.emailAttribute).toLowerCase();
      if (!actualEmail) return null;
      await client.bind(String(entry.dn), password);
      return {
        email: actualEmail,
        name: firstAttribute(entry, settings.nameAttribute) || actualEmail,
        groups: attributeList(entry, settings.groupAttribute),
      };
    } catch {
      return null;
    } finally {
      await client.unbind().catch(() => undefined);
    }
  },
};

export interface LdapConnectionResult {
  ok: boolean;
  message: string;
  entries: number;
}

/** Verifies the service bind and base DN without authenticating an end user. */
export async function testLdapConnection(
  settings: LdapAuthSettings,
): Promise<LdapConnectionResult> {
  const client = new Client({
    url: settings.url,
    timeout: 10_000,
    connectTimeout: 10_000,
  });
  try {
    if (settings.startTls && settings.url.toLowerCase().startsWith('ldap://')) {
      await client.startTLS();
    }
    await client.bind(settings.bindDn, settings.bindPassword);
    const result = await client.search(settings.baseDn, {
      scope: 'base',
      filter: '(objectClass=*)',
      attributes: ['dn'],
      sizeLimit: 1,
    });
    return {
      ok: true,
      message: `Connected to ${settings.baseDn}`,
      entries: result.searchEntries.length,
    };
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : String(error),
      entries: 0,
    };
  } finally {
    await client.unbind().catch(() => undefined);
  }
}

const ROLE_RANK: Record<TenantRole, number> = {
  owner: 5,
  admin: 4,
  member: 3,
  consultant: 2,
  viewer: 1,
};

function groupMatches(candidate: string, group: string): boolean {
  const left = candidate.trim().toLowerCase();
  const right = group.trim().toLowerCase();
  if (!left || !right) return false;
  if (left === right) return true;
  const leftCn = /^cn=([^,]+)/i.exec(candidate)?.[1]?.trim().toLowerCase();
  const rightCn = /^cn=([^,]+)/i.exec(group)?.[1]?.trim().toLowerCase();
  return Boolean(leftCn && rightCn && leftCn === rightCn);
}

/** Picks the highest-privilege mapped role from the directory groups. */
export function resolveLdapRole(
  groups: string[],
  map: Record<string, TenantRole>,
): TenantRole | undefined {
  let best: TenantRole | undefined;
  for (const [group, role] of Object.entries(map)) {
    if (role === 'owner') continue;
    if (!groups.some((candidate) => groupMatches(candidate, group))) continue;
    if (!best || ROLE_RANK[role] > ROLE_RANK[best]) {
      best = role;
    }
  }
  return best;
}

export function ldapConfigMatchesEmail(config: LdapConfig, email: string): boolean {
  const domain = email.includes('@') ? email.slice(email.lastIndexOf('@') + 1).toLowerCase() : '';
  if (!domain) return false;
  return config.allowedDomains.some((allowed) => allowed.toLowerCase() === domain);
}

export function ldapSettingsFromConfig(config: LdapConfig, bindPassword: string): LdapAuthSettings {
  return {
    url: config.url,
    startTls: config.startTls,
    baseDn: config.baseDn,
    bindDn: config.bindDn,
    bindPassword,
    userFilter: config.userFilter,
    emailAttribute: config.emailAttribute,
    nameAttribute: config.nameAttribute,
    groupAttribute: config.groupAttribute,
  };
}

/**
 * Resolves an LDAP bind into a cloud user, provisioning on first login when
 * the directory configuration allows it. Returns null for unknown/disabled users.
 */
export async function authenticateLdapUser(
  store: CloudStore,
  config: LdapConfig,
  authenticator: LdapAuthenticator,
  email: string,
  password: string,
  authSecret: string,
): Promise<CloudUser | null> {
  if (!config.enabled || !ldapConfigMatchesEmail(config, email)) return null;
  const bindPassword = openWebhookSecret(config.bindPasswordCiphertext, authSecret);
  if (bindPassword === null) return null;
  const identity = await authenticator
    .authenticate(ldapSettingsFromConfig(config, bindPassword), email, password)
    .catch(() => null);
  if (!identity) return null;

  const mappedRole = resolveLdapRole(identity.groups, config.groupRoleMap);
  const initialRole = mappedRole ?? config.defaultRole;
  let user = store.findUserByEmail(identity.email);
  if (!user && config.autoCreateUsers) {
    user = {
      id: store.id('user'),
      tenantId: config.tenantId,
      email: identity.email,
      name: (identity.name || identity.email).slice(0, 100),
      role: initialRole,
      passwordHash: 'ldap:external',
      status: 'active',
    };
    store.users.push(user);
    store.auditEvent(config.tenantId, identity.email, 'ldap.user_created', user.id, {
      groups: identity.groups.slice(0, 20),
      role: initialRole,
    });
  }
  if (!user || user.tenantId !== config.tenantId || user.status !== 'active') {
    return null;
  }
  if (mappedRole && user.role !== 'owner' && user.role !== mappedRole) {
    const previousRole = user.role;
    user.role = mappedRole;
    store.auditEvent(config.tenantId, user.email, 'ldap.role_updated', user.id, {
      from: previousRole,
      to: mappedRole,
      groups: identity.groups.slice(0, 20),
    });
  }
  store.auditEvent(config.tenantId, user.email, 'auth.ldap_login', user.id, {
    groups: identity.groups.slice(0, 20),
  });
  return user;
}
