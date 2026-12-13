import { describe, expect, it } from 'vitest';

import {
  mergeGroupSerials,
  removeMobileDeviceGroup,
  upsertMobileDeviceGroup,
  type MobileDeviceGroup,
} from './mobileDeviceGroups';

const group: MobileDeviceGroup = {
  id: 'lab',
  name: '实验室设备',
  serials: ['emulator-5554', 'R58M123ABC'],
  updatedAt: '2026-12-10T00:00:00.000Z',
};

describe('mobile device groups', () => {
  it('adds and updates groups by id', () => {
    const added = upsertMobileDeviceGroup([], {
      id: 'lab',
      name: '实验室设备',
      serials: ['emulator-5554', 'emulator-5554', ' R58M123ABC '],
    });
    expect(added[0]?.serials).toEqual(['emulator-5554', 'R58M123ABC']);

    const updated = upsertMobileDeviceGroup(added, {
      id: 'lab',
      name: '实验室设备',
      serials: ['emulator-5556'],
    });
    expect(updated).toHaveLength(1);
    expect(updated[0]?.serials).toEqual(['emulator-5556']);
  });

  it('ignores groups without a name or devices', () => {
    expect(upsertMobileDeviceGroup([], { name: '', serials: ['a'] })).toEqual([]);
    expect(upsertMobileDeviceGroup([], { name: '空组', serials: [] })).toEqual([]);
  });

  it('removes groups and merges serials without duplicates', () => {
    expect(removeMobileDeviceGroup([group], 'lab')).toEqual([]);
    expect(mergeGroupSerials(['emulator-5554', 'other'], group)).toEqual([
      'emulator-5554',
      'other',
      'R58M123ABC',
    ]);
  });
});
