import { describe, expect, it } from 'vitest';

import { serializeStorage } from './BrowserStorageInput';

describe('browser storage input', () => {
  it('serializes scope, key and value', () => {
    expect(
      serializeStorage({ scope: 'session', key: ' token ', value: 'abc', path: '' }, 'set'),
    ).toBe('session|token|abc');
  });

  it('serializes the export path only', () => {
    expect(
      serializeStorage(
        { scope: 'local', key: 'ignored', value: '', path: ' C:/storage.json ' },
        'export',
      ),
    ).toBe('C:/storage.json');
  });
});
