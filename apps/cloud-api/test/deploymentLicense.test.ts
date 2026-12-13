import { describe, expect, it } from 'vitest';

import {
  generateSigningKeyPair,
  signDeploymentLicense,
  type DeploymentLicenseClaims,
} from '@dingbantongshi/cloud-domain';

import { loadDeploymentLicense } from '../src/deploymentLicense';

const keys = generateSigningKeyPair();

function claims(overrides: Partial<DeploymentLicenseClaims> = {}): DeploymentLicenseClaims {
  return {
    licenseId: 'deploy-test',
    deploymentId: 'customer-a',
    customer: 'Acme',
    issuedAt: '2026-01-01T00:00:00.000Z',
    expiresAt: '2027-01-01T00:00:00.000Z',
    graceDays: 30,
    maxTenants: 2,
    maxDevices: 20,
    features: ['cloud.queue', 'sso'],
    ...overrides,
  };
}

describe('deployment license loader', () => {
  it('loads and verifies a vendor-signed offline license', () => {
    const token = signDeploymentLicense(claims(), keys.privateKeyPem);
    const loaded = loadDeploymentLicense({
      DINGBANTONGSHI_DEPLOYMENT_LICENSE: token,
      DINGBANTONGSHI_DEPLOYMENT_PUBLIC_KEY: keys.publicKeyPem,
    });
    expect(loaded?.deploymentId).toBe('customer-a');
    expect(loaded?.maxTenants).toBe(2);
  });

  it('allows SaaS mode without a deployment license', () => {
    expect(loadDeploymentLicense({})).toBeNull();
  });

  it('fails closed when private deployment has no license', () => {
    expect(() => loadDeploymentLicense({ DINGBANTONGSHI_PRIVATE_DEPLOYMENT: '1' })).toThrow(
      'DINGBANTONGSHI_DEPLOYMENT_LICENSE',
    );
  });

  it('rejects expired deployment licenses', () => {
    const token = signDeploymentLicense(
      claims({ expiresAt: '2020-01-01T00:00:00.000Z', graceDays: 0 }),
      keys.privateKeyPem,
    );
    expect(() =>
      loadDeploymentLicense({
        DINGBANTONGSHI_DEPLOYMENT_LICENSE: token,
        DINGBANTONGSHI_DEPLOYMENT_PUBLIC_KEY: keys.publicKeyPem,
      }),
    ).toThrow('expired');
  });
});
