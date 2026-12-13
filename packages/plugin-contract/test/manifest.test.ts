import { describe, expect, it } from 'vitest';

import { pluginPermissionProfile, validatePluginManifest } from '../src/index';

const base = {
  schemaVersion: 1,
  id: 'acme.invoice-helper',
  name: 'Invoice Helper',
  version: '1.2.0',
  entry: 'dist/index.mjs',
  permissions: ['workspace:read'],
};

describe('plugin manifest contract', () => {
  it('accepts a minimal manifest', () => {
    const result = validatePluginManifest(base);
    expect(result.valid).toBe(true);
    expect(result.manifest).toMatchObject(base);
  });

  it('rejects unknown permissions and unsafe entry paths', () => {
    expect(
      validatePluginManifest({ ...base, permissions: ['workspace:read', 'root:everything'] }).valid,
    ).toBe(false);
    expect(validatePluginManifest({ ...base, entry: '../outside.mjs' }).valid).toBe(false);
    expect(validatePluginManifest({ ...base, entry: 'C:\\plugin\\index.mjs' }).valid).toBe(false);
  });

  it('requires semver and safe identifiers', () => {
    expect(validatePluginManifest({ ...base, version: 'latest' }).valid).toBe(false);
    expect(validatePluginManifest({ ...base, id: '../evil' }).valid).toBe(false);
    expect(validatePluginManifest({ ...base, schemaVersion: 2 }).valid).toBe(false);
  });

  it('validates custom node definitions', () => {
    const node = {
      id: 'greet',
      name: 'Greet',
      actionId: 'greet',
      fields: [
        { key: 'name', label: 'Name', kind: 'text' },
        {
          key: 'mode',
          label: 'Mode',
          kind: 'select',
          options: [{ value: 'short', label: 'Short' }],
        },
      ],
      output: { name: 'greeting', type: 'string' },
    };
    const valid = validatePluginManifest({ ...base, nodes: [node] });
    expect(valid.valid).toBe(true);
    expect(valid.manifest?.nodes?.[0]?.id).toBe('greet');
    expect(validatePluginManifest({ ...base, nodes: [{ ...node, id: 'bad id' }] }).valid).toBe(
      false,
    );
    expect(validatePluginManifest({ ...base, nodes: [{ ...node, actionId: '' }] }).valid).toBe(
      false,
    );
    expect(
      validatePluginManifest({
        ...base,
        nodes: [{ ...node, fields: [{ key: 'x', label: 'X', kind: 'select' }] }],
      }).valid,
    ).toBe(false);
  });

  it('maps host permissions to the trusted profile', () => {
    expect(pluginPermissionProfile(['workspace:read', 'workspace:write'])).toBe('standard');
    expect(pluginPermissionProfile(['workspace:read', 'network'])).toBe('trusted');
    expect(pluginPermissionProfile(['process'])).toBe('trusted');
    expect(pluginPermissionProfile(['secrets'])).toBe('trusted');
  });
});
