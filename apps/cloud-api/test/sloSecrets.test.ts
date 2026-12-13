import { describe, expect, it } from 'vitest';

import { openWebhookSecret, sealWebhookSecret } from '../src/sloSecrets';

describe('SLO webhook secret storage', () => {
  it('round-trips a secret with AES-GCM', () => {
    const sealed = sealWebhookSecret('signing-secret', 'auth-secret');
    expect(sealed).not.toContain('signing-secret');
    expect(openWebhookSecret(sealed, 'auth-secret')).toBe('signing-secret');
  });

  it('rejects a tampered ciphertext or a different auth secret', () => {
    const sealed = sealWebhookSecret('signing-secret', 'auth-secret');
    expect(openWebhookSecret(`${sealed}x`, 'auth-secret')).toBeNull();
    expect(openWebhookSecret(sealed, 'other-auth-secret')).toBeNull();
    expect(openWebhookSecret('not-a-secret', 'auth-secret')).toBeNull();
  });
});
