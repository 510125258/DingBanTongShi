import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function decodeBase32(value: string): Buffer {
  const normalized = value.toUpperCase().replace(/[\s=-]/g, '');
  let bits = 0;
  let buffer = 0;
  const output: number[] = [];

  for (const char of normalized) {
    const index = BASE32_ALPHABET.indexOf(char);
    if (index < 0) {
      throw new Error('TOTP secret is not valid base32');
    }
    buffer = (buffer << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      output.push((buffer >>> bits) & 0xff);
    }
  }
  return Buffer.from(output);
}

export function generateTotp(secret: string, at = Date.now(), stepSeconds = 30): string {
  const counter = Math.floor(at / 1000 / stepSeconds);
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter));
  const digest = createHmac('sha1', decodeBase32(secret)).update(message).digest();
  const offset = (digest[digest.length - 1] ?? 0) & 0x0f;
  const binary =
    (((digest[offset] ?? 0) & 0x7f) << 24) |
    (((digest[offset + 1] ?? 0) & 0xff) << 16) |
    (((digest[offset + 2] ?? 0) & 0xff) << 8) |
    ((digest[offset + 3] ?? 0) & 0xff);
  return String(binary % 1_000_000).padStart(6, '0');
}

export function verifyTotp(
  secret: string,
  code: string,
  at = Date.now(),
  stepSeconds = 30,
  window = 1,
): boolean {
  if (!/^\d{6}$/.test(code)) {
    return false;
  }
  const provided = Buffer.from(code);
  for (let offset = -window; offset <= window; offset += 1) {
    const candidate = Buffer.from(
      generateTotp(secret, at + offset * stepSeconds * 1000, stepSeconds),
    );
    if (candidate.length === provided.length && timingSafeEqual(candidate, provided)) {
      return true;
    }
  }
  return false;
}

export function generateTotpSecret(bytes = 20): string {
  let bits = 0;
  let buffer = 0;
  let output = '';
  for (const byte of randomBytes(bytes)) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      output += BASE32_ALPHABET[(buffer >>> bits) & 0x1f];
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(buffer << (5 - bits)) & 0x1f];
  }
  return output;
}

export function generateRecoveryCodes(count = 8): string[] {
  const safeCount = Math.min(20, Math.max(1, Math.floor(count)));
  return Array.from({ length: safeCount }, () => {
    const raw = generateTotpSecret(5);
    return `${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
  });
}

export function normalizeRecoveryCode(code: string): string {
  return code.toUpperCase().replace(/[^A-Z2-7]/g, '');
}

export function hashRecoveryCode(code: string): string {
  return createHash('sha256').update(normalizeRecoveryCode(code)).digest('hex');
}

/** Returns the index of the matching recovery code, or -1. */
export function matchRecoveryCode(code: string, hashes: string[]): number {
  const normalized = normalizeRecoveryCode(code);
  if (normalized.length < 8) {
    return -1;
  }
  const candidate = Buffer.from(hashRecoveryCode(normalized), 'hex');
  for (let index = 0; index < hashes.length; index += 1) {
    const hash = hashes[index];
    if (!hash) {
      continue;
    }
    const expected = Buffer.from(hash, 'hex');
    if (expected.length === candidate.length && timingSafeEqual(candidate, expected)) {
      return index;
    }
  }
  return -1;
}
