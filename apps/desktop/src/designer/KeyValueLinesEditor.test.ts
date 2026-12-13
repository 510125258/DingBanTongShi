import { describe, expect, it } from 'vitest';

import { parseKeyValueLines, serializeKeyValueLines } from './KeyValueLinesEditor';

describe('key-value lines editor', () => {
  it('parses key=value lines and keeps values with equals signs', () => {
    expect(parseKeyValueLines('orderId=A-1\nnote=a=b\n\ninvalid')).toEqual([
      { key: 'orderId', value: 'A-1' },
      { key: 'note', value: 'a=b' },
    ]);
  });

  it('serializes rows and skips empty keys', () => {
    expect(
      serializeKeyValueLines([
        { key: 'orderId', value: '{{orderId}}' },
        { key: '', value: 'ignored' },
        { key: 'note', value: '加急' },
      ]),
    ).toBe('orderId={{orderId}}\nnote=加急');
  });

  it('always leaves one editable row when the value is empty', () => {
    expect(parseKeyValueLines('')).toEqual([{ key: '', value: '' }]);
  });
});
