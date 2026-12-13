import { generateKeyPairSync } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import {
  activeConnectorOperations,
  connectorDescriptorSha256,
  connectorOperation,
  connectorVersionMeets,
  signConnectorManifest,
  validateConnectorManifest,
  verifyConnectorManifestSignature,
} from '../src/index';

function manifest(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: 1,
    id: 'acme.crm',
    name: 'Acme CRM',
    version: '1.2.0',
    baseUrl: 'https://api.example.com',
    auth: { type: 'bearer', tokenSecret: 'crm-token' },
    permissions: ['network', 'secrets'],
    operations: [
      {
        id: 'listContacts',
        method: 'GET',
        path: '/v1/contacts',
        body: 'none',
        input: [{ name: 'limit', type: 'number' }],
        pagination: { mode: 'page', pageParam: 'page', limitParam: 'limit', maxPages: 10 },
        retry: { attempts: 3, backoffMs: 500 },
      },
    ],
    ...overrides,
  };
}

describe('connector contract', () => {
  it('accepts a valid connector manifest', () => {
    const result = validateConnectorManifest(manifest());
    expect(result.valid).toBe(true);
    expect(result.manifest?.operations).toHaveLength(1);
  });

  it('requires network and secrets permissions for authenticated connectors', () => {
    expect(validateConnectorManifest(manifest({ permissions: ['network'] })).valid).toBe(false);
    expect(validateConnectorManifest(manifest({ permissions: ['secrets'] })).valid).toBe(false);
  });

  it('rejects unsafe or incomplete operations', () => {
    expect(
      validateConnectorManifest(
        manifest({
          operations: [{ id: 'bad', method: 'GET', path: 'https://evil.example.com' }],
        }),
      ).valid,
    ).toBe(false);
    expect(
      validateConnectorManifest(
        manifest({
          operations: [
            { id: 'dup', method: 'GET', path: '/a' },
            { id: 'dup', method: 'GET', path: '/b' },
          ],
        }),
      ).valid,
    ).toBe(false);
    expect(
      validateConnectorManifest(
        manifest({
          operations: [{ id: 'cursor', method: 'GET', path: '/a', pagination: { mode: 'cursor' } }],
        }),
      ).valid,
    ).toBe(false);
  });

  it('compares connector and client versions', () => {
    expect(connectorVersionMeets('1.3.0', '1.2.0')).toBe(true);
    expect(connectorVersionMeets('1.2.0', '1.2.0')).toBe(true);
    expect(connectorVersionMeets('1.1.9', '1.2.0')).toBe(false);
    expect(connectorVersionMeets('2.0.0-rc.1', '2.0.0')).toBe(true);
  });

  it('signs and verifies connector manifests', () => {
    const parsed = validateConnectorManifest(manifest()).manifest!;
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
    const signature = signConnectorManifest(parsed, {
      privateKeyPem,
      keyId: 'acme-release',
    });

    expect(connectorDescriptorSha256(parsed)).toMatch(/^[a-f0-9]{64}$/);
    expect(verifyConnectorManifestSignature(parsed, signature).keyId).toBe('acme-release');
    expect(
      verifyConnectorManifestSignature(parsed, signature, { 'acme-release': publicKeyPem }).keyId,
    ).toBe('acme-release');
    expect(() =>
      verifyConnectorManifestSignature(parsed, signature, { 'acme-release': 'other' }),
    ).toThrow('not trusted');
    expect(() =>
      verifyConnectorManifestSignature({ ...parsed, name: 'Tampered' }, signature),
    ).toThrow('invalid');
  });

  it('filters deprecated operations and finds operations by id', () => {
    const result = validateConnectorManifest(
      manifest({
        operations: [
          {
            id: 'old',
            method: 'GET',
            path: '/old',
            deprecated: { since: '1.2.0', message: 'use new' },
          },
          { id: 'new', method: 'GET', path: '/new' },
        ],
      }),
    );
    expect(result.valid).toBe(true);
    const parsed = result.manifest!;
    expect(activeConnectorOperations(parsed).map((operation) => operation.id)).toEqual(['new']);
    expect(connectorOperation(parsed, 'old')?.deprecated?.message).toBe('use new');
  });
});
