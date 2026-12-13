import { describe, expect, it } from 'vitest';

import { parseSubflowIo, serializeSubflowIo } from './SubflowIoEditor';

describe('subflow io editor', () => {
  it('parses inputs and returned variables', () => {
    expect(parseSubflowIo('orderId={{orderId}}&note=加急|result,total')).toEqual({
      inputs: [
        { key: 'orderId', value: '{{orderId}}' },
        { key: 'note', value: '加急' },
      ],
      outputs: ['result', 'total'],
    });
  });

  it('serializes and round-trips', () => {
    const parsed = parseSubflowIo('orderId={{orderId}}|result,total');
    expect(serializeSubflowIo(parsed.inputs, parsed.outputs)).toBe(
      'orderId={{orderId}}|result,total',
    );
    expect(serializeSubflowIo([], ['result'])).toBe('result');
    expect(serializeSubflowIo([{ key: 'a', value: '1' }], [])).toBe('a=1');
  });
});
