import { describe, expect, it } from 'vitest';

import { resolveDefaultMobileDevice, resolveMobileSerial } from '../../bin/mobileDevice.mjs';

describe('default mobile device selection', () => {
  it('uses the only attached device', () => {
    expect(resolveDefaultMobileDevice(['emulator-5554'])).toEqual({
      serial: 'emulator-5554',
    });
  });

  it('prefers a physical device when an emulator is also attached', () => {
    expect(resolveDefaultMobileDevice(['emulator-5554', 'rkauww9hp76x8h55'])).toEqual({
      serial: 'rkauww9hp76x8h55',
      warning:
        'multiple Android devices attached; using rkauww9hp76x8h55. Set a device on the task to override.',
    });
  });

  it('reports an error when no device is attached', () => {
    expect(resolveDefaultMobileDevice([]).error).toMatch(/no Android device/);
  });

  it('reports an error when several devices are equally ambiguous', () => {
    const result = resolveDefaultMobileDevice(['emulator-5554', 'emulator-5556']);

    expect(result.serial).toBeUndefined();
    expect(result.error).toContain('emulator-5554, emulator-5556');
  });

  it('normalizes and deduplicates serials', () => {
    expect(resolveDefaultMobileDevice([' emulator-5554 ', 'emulator-5554', ''])).toEqual({
      serial: 'emulator-5554',
    });
  });
});

describe('pinned mobile device resolution', () => {
  it('uses an explicit node device when the run is not pinned', () => {
    expect(resolveMobileSerial('device-a', '', false)).toBe('device-a');
    expect(resolveMobileSerial('device-a', 'device-b', false)).toBe('device-a');
  });

  it('overrides explicit devices when the run is pinned', () => {
    expect(resolveMobileSerial('device-a', 'device-b', true)).toBe('device-b');
    expect(resolveMobileSerial('', 'device-b', true)).toBe('device-b');
  });

  it('falls back to the node device when a pinned run has no serial', () => {
    expect(resolveMobileSerial('device-a', '', true)).toBe('device-a');
    expect(resolveMobileSerial(undefined, undefined, true)).toBe('');
  });
});
