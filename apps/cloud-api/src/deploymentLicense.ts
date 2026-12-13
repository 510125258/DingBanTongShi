import { readFileSync } from 'node:fs';

import {
  deploymentLicenseState,
  verifyDeploymentLicense,
  type DeploymentLicenseClaims,
} from '@dingbantongshi/cloud-domain';

function readValue(value: string | undefined, file: string | undefined): string | undefined {
  if (value?.trim()) return value.trim();
  if (file?.trim()) return readFileSync(file.trim(), 'utf8').trim();
  return undefined;
}

/**
 * Private deployments can be pinned to a vendor-signed offline license. SaaS
 * deployments leave both env vars unset and continue to use tenant licenses.
 */
export function loadDeploymentLicense(
  env: NodeJS.ProcessEnv = process.env,
): DeploymentLicenseClaims | null {
  const token = readValue(
    env.DINGBANTONGSHI_DEPLOYMENT_LICENSE,
    env.DINGBANTONGSHI_DEPLOYMENT_LICENSE_FILE,
  );
  const publicKey = readValue(
    env.DINGBANTONGSHI_DEPLOYMENT_PUBLIC_KEY,
    env.DINGBANTONGSHI_DEPLOYMENT_PUBLIC_KEY_FILE,
  );
  if (!token && !publicKey) {
    if (env.DINGBANTONGSHI_PRIVATE_DEPLOYMENT === '1') {
      throw new Error('private deployment requires DINGBANTONGSHI_DEPLOYMENT_LICENSE');
    }
    return null;
  }
  if (!token || !publicKey) {
    throw new Error('both DINGBANTONGSHI_DEPLOYMENT_LICENSE and PUBLIC_KEY are required');
  }
  const claims = verifyDeploymentLicense(token, publicKey);
  const state = deploymentLicenseState(claims);
  if (state === 'expired') {
    throw new Error(`deployment license expired at ${claims.expiresAt}`);
  }
  if (!Number.isFinite(claims.maxTenants) || claims.maxTenants < 1) {
    throw new Error('deployment license maxTenants is invalid');
  }
  if (!Number.isFinite(claims.maxDevices) || claims.maxDevices < 1) {
    throw new Error('deployment license maxDevices is invalid');
  }
  return claims;
}
