import { describe, expect, it } from 'vitest';

import { generateSigningKeyPair } from '@dingbantongshi/cloud-domain';
import { validateConnectorManifest } from '@dingbantongshi/connector-contract';

import { CloudStore } from '../src/store';

describe('official connector templates', () => {
  it('ships valid templates and syncs them into an existing store once', () => {
    const store = new CloudStore(generateSigningKeyPair());
    const added = store.seedConnectorTemplates();
    expect(added).toBeGreaterThanOrEqual(6);
    expect(store.seedConnectorTemplates()).toBe(0);

    const templates = store.connectorListings.filter(
      (listing) => listing.kind === 'template' && listing.tenantId === null,
    );
    for (const template of templates) {
      const result = validateConnectorManifest(template.manifest);
      expect(result.valid, `${template.connectorId}: ${result.errors.join('; ')}`).toBe(true);
    }
    const ids = templates.map((template) => template.connectorId);
    expect(ids).toEqual(
      expect.arrayContaining([
        'github.issues',
        'slack.messages',
        'webhook.generic',
        'crm.contacts',
        'shop.orders',
        'finance.invoices',
      ]),
    );
  });
});
