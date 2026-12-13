import { describe, expect, it } from 'vitest';

import { mobilePreflight } from '../../bin/mobilePreflight.mjs';

const capable = {
  serial: 'SERIAL-1',
  model: 'Pixel',
  androidVersion: '14',
  sdk: 34,
  rooted: false,
  adbKeyboard: true,
  adbKeyboardActive: true,
  touchInjection: true,
  clipboardHelper: true,
  screenLocked: false,
  hints: [] as string[],
};

describe('mobile preflight', () => {
  it('allows pinch and Unicode input on a capable device', () => {
    const result = mobilePreflight(
      {
        nodes: [
          { type: 'mobile.pinch', params: {} },
          { type: 'mobile.input', params: { text: '矩阵' } },
        ],
      },
      capable,
    );

    expect(result.error).toBeUndefined();
    expect(result.warnings).toEqual([]);
  });

  it('blocks pinch without touch injection', () => {
    const result = mobilePreflight(
      { nodes: [{ type: 'mobile.pinch', params: {} }] },
      {
        ...capable,
        touchInjection: false,
        hints: ['Pinch requires write access to /dev/input.'],
      },
    );

    expect(result.error).toMatch(/\/dev\/input/);
    expect(result.warnings).toEqual(['Pinch requires write access to /dev/input.']);
  });

  it('blocks Unicode input without ADBKeyboard', () => {
    const result = mobilePreflight(
      { nodes: [{ type: 'mobile.input', params: { text: '矩阵' } }] },
      { ...capable, adbKeyboard: false },
    );

    expect(result.error).toMatch(/ADBKeyboard/);
  });

  it('allows ASCII input without ADBKeyboard', () => {
    const result = mobilePreflight(
      { nodes: [{ type: 'mobile.input', params: { text: 'matrix' } }] },
      { ...capable, adbKeyboard: false },
    );

    expect(result.error).toBeUndefined();
  });

  it('blocks every node while the device is locked', () => {
    const result = mobilePreflight(
      { nodes: [{ type: 'mobile.launch', params: { packageName: 'com.android.settings' } }] },
      { ...capable, screenLocked: true, hints: ['The Android device is locked.'] },
    );

    expect(result.error).toMatch(/locked/);
    expect(result.warnings).toContain('The Android device is locked.');
  });
});
