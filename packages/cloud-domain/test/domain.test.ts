import { describe, expect, it } from 'vitest';

import {
  can,
  canonicalJson,
  generateSigningKeyPair,
  licenseState,
  publicKeyRawBase64,
  sha256Hex,
  signContent,
  signLicense,
  verifyContent,
  verifyLicense,
  signDeploymentLicense,
  verifyDeploymentLicense,
  deploymentLicenseState,
  type LicenseClaims,
  type DeploymentLicenseClaims,
} from '../src/index';

const keys = generateSigningKeyPair();

function claims(overrides: Partial<LicenseClaims> = {}): LicenseClaims {
  return {
    licenseId: 'lic-1',
    tenantId: 'tenant-1',
    plan: 'professional',
    seats: 5,
    deviceId: 'device-1',
    issuedAt: '2026-01-01T00:00:00.000Z',
    expiresAt: '2026-12-31T23:59:59.000Z',
    graceDays: 7,
    scopes: ['run', 'sync'],
    features: ['cloud.queue'],
    ...overrides,
  };
}

describe('deployment license', () => {
  const deploymentClaims: DeploymentLicenseClaims = {
    licenseId: 'deploy-1',
    deploymentId: 'customer-site-a',
    customer: 'Acme',
    issuedAt: '2026-01-01T00:00:00.000Z',
    expiresAt: '2027-01-01T00:00:00.000Z',
    graceDays: 30,
    maxTenants: 1,
    maxDevices: 50,
    features: ['cloud.queue', 'sso'],
  };

  it('signs, verifies and expires deployment licenses', () => {
    const token = signDeploymentLicense(deploymentClaims, keys.privateKeyPem);
    const verified = verifyDeploymentLicense(token, keys.publicKeyPem);
    expect(verified.deploymentId).toBe('customer-site-a');
    expect(verified.features).toEqual(['cloud.queue', 'sso']);
    expect(deploymentLicenseState(verified)).toBe('active');
    expect(
      deploymentLicenseState(
        { ...verified, expiresAt: '2026-02-01T00:00:00.000Z', graceDays: 0 },
        new Date('2026-03-01T00:00:00.000Z'),
      ),
    ).toBe('expired');
    const [payload, signature] = token.split('.');
    const first = signature?.[0] === 'a' ? 'b' : 'a';
    const tampered = `${payload}.${first}${signature?.slice(1)}`;
    expect(() => verifyDeploymentLicense(tampered, keys.publicKeyPem)).toThrow();
  });
});

describe('cloud domain', () => {
  it('generates deterministic canonical JSON', () => {
    expect(canonicalJson({ b: 1, a: [2, { d: 4, c: 3 }] })).toBe('{"a":[2,{"c":3,"d":4}],"b":1}');
    expect(sha256Hex({ a: 1 })).toHaveLength(64);
  });

  it('exposes a raw Ed25519 public key for native clients', () => {
    const raw = Buffer.from(publicKeyRawBase64(keys.publicKeyPem), 'base64');
    expect(raw).toHaveLength(32);
  });

  it('signs and verifies license tokens', () => {
    const token = signLicense(claims(), keys.privateKeyPem);
    const decoded = verifyLicense(token, keys.publicKeyPem);

    expect(decoded.licenseId).toBe('lic-1');
    expect(decoded.scopes).toEqual(['run', 'sync']);
  });

  it('rejects tampered license tokens', () => {
    const token = signLicense(claims(), keys.privateKeyPem);
    const [payload, signature] = token.split('.');
    const tampered = `${payload}.${signature?.slice(0, -2)}xx`;

    expect(() => verifyLicense(tampered, keys.publicKeyPem)).toThrow();
  });

  it('rejects malformed license tokens', () => {
    expect(() => verifyLicense('not-a-token', keys.publicKeyPem)).toThrow(
      'LICENSE_TOKEN_MALFORMED',
    );
  });

  it('computes active, grace and expired license states', () => {
    expect(licenseState(claims(), new Date('2026-06-01T00:00:00.000Z'))).toBe('active');
    expect(licenseState(claims(), new Date('2027-01-03T00:00:00.000Z'))).toBe('grace');
    expect(licenseState(claims(), new Date('2027-02-01T00:00:00.000Z'))).toBe('expired');
  });

  it('signs and verifies content payloads', () => {
    const content = signContent({ package: 'finance', version: 3 }, keys.privateKeyPem);

    expect(verifyContent(content, keys.publicKeyPem)).toBe(true);
    expect(content.sha256).toHaveLength(64);
  });

  it('rejects modified content', () => {
    const content = signContent({ package: 'finance', version: 3 }, keys.privateKeyPem);
    expect(verifyContent({ ...content, payload: { package: 'evil' } }, keys.publicKeyPem)).toBe(
      false,
    );
  });

  it('maps role permissions', () => {
    expect(can('owner', 'member:invite')).toBe(true);
    expect(can('admin', 'device:approve')).toBe(true);
    expect(can('member', 'member:invite')).toBe(false);
    expect(can('viewer', 'summary:read')).toBe(true);
    expect(can('viewer', 'summary:upload')).toBe(false);
    expect(can('member', 'draft:write')).toBe(true);
    expect(can('viewer', 'draft:read')).toBe(true);
    expect(can('viewer', 'draft:write')).toBe(false);
    expect(can('platform_admin', 'admin:manage')).toBe(true);
    expect(can('platform_admin', 'org:read')).toBe(false);
  });
});
