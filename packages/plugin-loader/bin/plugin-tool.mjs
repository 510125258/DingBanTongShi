#!/usr/bin/env node
import { readFileSync } from 'node:fs';

import { loadPlugin, signPluginDirectory } from '../dist/index.js';

function usage() {
  console.error(
    'usage: dingbantongshi-plugin sign <dir> --key <private-key.pem> --key-id <id>\n' +
      '       dingbantongshi-plugin verify <dir> --trusted <trusted-keys.json>',
  );
  process.exit(2);
}

function option(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

const command = process.argv[2];
const directory = process.argv[3];
if (!command || !directory) usage();

try {
  if (command === 'sign') {
    const keyFile = option('--key');
    const keyId = option('--key-id');
    if (!keyFile || !keyId) usage();
    const signature = await signPluginDirectory(directory, {
      privateKeyPem: readFileSync(keyFile, 'utf8'),
      keyId,
    });
    console.log(
      JSON.stringify({ signed: true, keyId: signature.keyId, algorithm: signature.algorithm }),
    );
  } else if (command === 'verify') {
    const trustedFile = option('--trusted');
    const trustedKeys = trustedFile ? JSON.parse(readFileSync(trustedFile, 'utf8')) : {};
    const plugin = await loadPlugin(directory, { trustedKeys });
    console.log(
      JSON.stringify({
        verified: plugin.verified,
        id: plugin.manifest.id,
        version: plugin.manifest.version,
        profile: plugin.profile,
        permissions: plugin.manifest.permissions,
        descriptorSha256: plugin.descriptorSha256,
      }),
    );
  } else {
    usage();
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
