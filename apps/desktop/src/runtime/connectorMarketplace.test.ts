import { describe, expect, it } from 'vitest';

import { installedConnectorState } from './connectorMarketplace';

const installed = [
  {
    id: 'orders',
    name: '订单连接器',
    version: '1.2.0',
    operations: [],
  },
];

describe('connector marketplace state', () => {
  it('detects missing, installed and updatable connectors', () => {
    expect(installedConnectorState('orders', '1.2.0', installed)).toEqual({
      state: 'installed',
      installedVersion: '1.2.0',
    });
    expect(installedConnectorState('orders', '1.3.0', installed)).toEqual({
      state: 'update',
      installedVersion: '1.2.0',
    });
    expect(installedConnectorState('mail', '1.0.0', installed)).toEqual({
      state: 'not-installed',
      installedVersion: '',
    });
  });
});
