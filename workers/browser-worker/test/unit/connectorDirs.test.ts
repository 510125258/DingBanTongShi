import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { discoverConnectorDirectories } from '../../bin/connectorDirs.mjs';

describe('connector directory discovery', () => {
  it('expands a parent connectors folder and ignores folders without manifests', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dingbantongshi-connectors-'));
    try {
      await mkdir(join(root, 'installed', 'alpha'), { recursive: true });
      await writeFile(join(root, 'installed', 'alpha', 'connector.manifest.json'), '{}');
      await mkdir(join(root, 'installed', 'empty'), { recursive: true });
      await writeFile(join(root, 'installed', 'notes.txt'), 'x');
      await mkdir(join(root, 'direct'), { recursive: true });
      await writeFile(join(root, 'direct', 'connector.manifest.json'), '{}');

      expect(discoverConnectorDirectories([join(root, 'installed'), join(root, 'direct')])).toEqual(
        [join(root, 'installed', 'alpha'), join(root, 'direct')],
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('skips missing entries', () => {
    expect(
      discoverConnectorDirectories([join(tmpdir(), 'dingbantongshi-missing-connector-dir')]),
    ).toEqual([]);
  });
});
