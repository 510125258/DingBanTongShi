import { createHmac, timingSafeEqual } from 'node:crypto';

import { canonicalJson, CloudError, CLOUD_ERRORS, type Role } from '@dingbantongshi/cloud-domain';

export interface AuthClaims {
  sub: string;
  tenantId: string | null;
  role: Role;
  deviceId?: string;
  typ?: 'access' | 'refresh' | 'password_setup';
  exp: number;
}

export function createAuthToken(claims: AuthClaims, secret: string): string {
  const payload = Buffer.from(canonicalJson(claims)).toString('base64url');
  const signature = createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${signature}`;
}

export function verifyAuthToken(token: string, secret: string): AuthClaims {
  const [payload, signature] = token.split('.');
  if (!payload || !signature) {
    throw new CloudError(CLOUD_ERRORS.UNAUTHORIZED, 'missing or malformed token', 401);
  }
  const expected = createHmac('sha256', secret).update(payload).digest('base64url');
  const provided = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expected);
  if (provided.length !== expectedBuffer.length || !timingSafeEqual(provided, expectedBuffer)) {
    throw new CloudError(CLOUD_ERRORS.UNAUTHORIZED, 'invalid token signature', 401);
  }

  let claims: AuthClaims;
  try {
    claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as AuthClaims;
  } catch {
    throw new CloudError(CLOUD_ERRORS.UNAUTHORIZED, 'malformed token payload', 401);
  }
  if (!claims.exp || claims.exp < Math.floor(Date.now() / 1000)) {
    throw new CloudError(CLOUD_ERRORS.UNAUTHORIZED, 'token expired', 401);
  }
  return claims;
}
