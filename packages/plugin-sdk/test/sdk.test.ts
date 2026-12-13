import { describe, expect, it } from 'vitest';

import {
  defineAction,
  defineManifest,
  defineNode,
  defineNodeField,
  definePlugin,
  inputBoolean,
  inputNumber,
  inputString,
  requireString,
  validatePluginManifest,
} from '../src/index';

describe('plugin sdk', () => {
  it('defines actions and a plugin module', async () => {
    const plugin = definePlugin({
      greet: defineAction<{ name: string }>(({ input }) => `Hello, ${input.name}!`),
    });

    expect(Object.keys(plugin.actions)).toEqual(['greet']);
    const result = await plugin.actions.greet!({
      input: { name: 'Ada' },
      variables: {},
      log: () => undefined,
    });
    expect(result).toBe('Hello, Ada!');
  });

  it('rejects invalid action maps', () => {
    expect(() => definePlugin({ broken: 'not-a-function' as unknown as () => void })).toThrow(
      'plugin action must be a function',
    );
  });

  it('provides typed input helpers', () => {
    const input = { name: 'Ada', count: '3', enabled: 'true' };
    expect(inputString(input, 'name')).toBe('Ada');
    expect(requireString(input, 'name')).toBe('Ada');
    expect(inputNumber(input, 'count')).toBe(3);
    expect(inputBoolean(input, 'enabled')).toBe(true);
    expect(() => requireString(input, 'missing')).toThrow('missing plugin input');
  });

  it('type-checks a manifest with a custom node', () => {
    const manifest = defineManifest({
      schemaVersion: 1,
      id: 'acme.example',
      name: 'Example',
      version: '1.0.0',
      entry: 'dist/index.mjs',
      permissions: ['workspace:read'],
      nodes: [
        defineNode({
          id: 'greet',
          name: 'Greet',
          actionId: 'greet',
          fields: [defineNodeField({ key: 'name', label: 'Name', kind: 'text' })],
          output: { name: 'greeting', type: 'string' },
        }),
      ],
    });
    expect(validatePluginManifest(manifest).valid).toBe(true);
  });
});
