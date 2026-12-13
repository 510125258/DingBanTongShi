import { describe, expect, it } from 'vitest';

import plugin from './index';

describe('hello plugin', () => {
  it('greets the provided input and exposes variables', async () => {
    const logs: string[] = [];
    const result = await plugin.actions.greet!({
      input: { name: 'Ada' },
      variables: { orderId: 'A-1' },
      log: (...args: unknown[]) => logs.push(args.map(String).join(' ')),
    });

    expect(result).toEqual({ message: 'Hello, Ada!', orderId: 'A-1' });
    expect(logs).toEqual(['Greeting Ada']);
  });

  it('falls back to World', async () => {
    expect(
      await plugin.actions.greet!({
        input: {},
        variables: {},
        log: () => undefined,
      }),
    ).toEqual({ message: 'Hello, World!', orderId: null });
  });
});
