import { describe, expect, it } from 'vitest';

import {
  generateRecoveryCodes,
  generateTotp,
  generateTotpSecret,
  hashRecoveryCode,
  matchRecoveryCode,
  normalizeRecoveryCode,
  verifyTotp,
} from '../src/totp';

// RFC 6238 SHA-1 test vectors, truncated to the 6 digits used by authenticator apps.
const RFC_SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
const VECTORS: Array<[number, string]> = [
  [59, '287082'],
  [1_111_111_109, '081804'],
  [1_111_111_111, '050471'],
  [1_234_567_890, '005924'],
  [2_000_000_000, '279037'],
  [20_000_000_000, '353130'],
];

describe('TOTP', () => {
  it('matches RFC 6238 SHA-1 vectors', () => {
    for (const [seconds, expected] of VECTORS) {
      expect(generateTotp(RFC_SECRET, seconds * 1000)).toBe(expected);
    }
  });

  it('accepts the previous and next 30-second step', () => {
    const at = 1_700_000_000_000;
    const current = generateTotp(RFC_SECRET, at);
    expect(verifyTotp(RFC_SECRET, current, at)).toBe(true);
    expect(verifyTotp(RFC_SECRET, generateTotp(RFC_SECRET, at - 30_000), at)).toBe(true);
    expect(verifyTotp(RFC_SECRET, generateTotp(RFC_SECRET, at + 30_000), at)).toBe(true);
    expect(verifyTotp(RFC_SECRET, generateTotp(RFC_SECRET, at - 120_000), at)).toBe(false);
  });

  it('rejects malformed codes and secrets', () => {
    expect(verifyTotp(RFC_SECRET, '12345')).toBe(false);
    expect(verifyTotp(RFC_SECRET, 'abcdef')).toBe(false);
    expect(() => generateTotp('not-base32!')).toThrow('TOTP secret is not valid base32');
  });

  it('generates base32 secrets with enough entropy', () => {
    const secret = generateTotpSecret();
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(generateTotp(secret)).toMatch(/^\d{6}$/);
  });

  it('normalizes and matches one-time recovery codes', () => {
    const codes = generateRecoveryCodes(4);
    expect(codes).toHaveLength(4);
    expect(new Set(codes).size).toBe(4);
    expect(codes[0]).toMatch(/^[A-Z2-7]{4}-[A-Z2-7]{4}$/);
    expect(normalizeRecoveryCode(' abcd-efgh ')).toBe('ABCDEFGH');

    const hashes = codes.map(hashRecoveryCode);
    expect(matchRecoveryCode(codes[0]!.toLowerCase(), hashes)).toBe(0);
    expect(matchRecoveryCode('AAAA-AAAA', hashes)).toBe(-1);
    expect(matchRecoveryCode('short', hashes)).toBe(-1);
  });
});
