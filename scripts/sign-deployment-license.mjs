#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';

import {
  signDeploymentLicense,
  verifyDeploymentLicense,
} from '../packages/cloud-domain/dist/index.js';

const args = process.argv.slice(2);
function value(name, fallback) {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : fallback;
}

const claimsPath = value('--claims');
const keyPath = value('--key');
const publicKeyPath = value('--public-key');
const outPath = value('--out');
if (!claimsPath || (!keyPath && !publicKeyPath)) {
  console.error(
    'usage: node scripts/sign-deployment-license.mjs --claims claims.json --key private.pem [--out token.txt] | --public-key public.pem --verify token.txt',
  );
  process.exit(2);
}

if (publicKeyPath) {
  const token = readFileSync(claimsPath, 'utf8').trim();
  const claims = verifyDeploymentLicense(token, readFileSync(publicKeyPath, 'utf8'));
  console.log(JSON.stringify({ ok: true, claims }, null, 2));
  process.exit(0);
}

const claims = JSON.parse(readFileSync(claimsPath, 'utf8'));
const token = signDeploymentLicense(claims, readFileSync(keyPath, 'utf8'));
if (outPath) {
  writeFileSync(outPath, `${token}\n`, 'utf8');
  console.log(`deployment license written: ${outPath}`);
} else {
  process.stdout.write(`${token}\n`);
}
