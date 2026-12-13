import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

function keyFromAuthSecret(authSecret: string): Buffer {
  return createHash('sha256').update(authSecret).digest();
}

/** Encrypt a tenant webhook signing secret with AES-256-GCM. */
export function sealWebhookSecret(secret: string, authSecret: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keyFromAuthSecret(authSecret), iv);
  const data = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64url')}:${tag.toString('base64url')}:${data.toString('base64url')}`;
}

/** Decrypt a webhook secret; malformed or tampered values return null. */
export function openWebhookSecret(ciphertext: string | null, authSecret: string): string | null {
  if (!ciphertext) return null;
  const parts = ciphertext.split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') return null;
  try {
    const iv = Buffer.from(parts[1]!, 'base64url');
    const tag = Buffer.from(parts[2]!, 'base64url');
    const data = Buffer.from(parts[3]!, 'base64url');
    const decipher = createDecipheriv('aes-256-gcm', keyFromAuthSecret(authSecret), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}
