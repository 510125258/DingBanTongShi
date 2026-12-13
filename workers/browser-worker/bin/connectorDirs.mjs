import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export const CONNECTOR_MANIFEST_FILE = 'connector.manifest.json';

/**
 * Resolve DINGBANTONGSHI_CONNECTOR_DIRS entries into connector directories.
 *
 * Entries may point at a connector directory itself or at a parent folder such
 * as the desktop app's `connectors` directory, whose subdirectories hold the
 * installed connectors. Folders without a manifest are ignored instead of
 * failing the workflow.
 */
export function discoverConnectorDirectories(entries) {
  const result = [];
  const seen = new Set();
  for (const raw of entries ?? []) {
    const entry = String(raw ?? '').trim();
    if (!entry || seen.has(entry)) continue;
    seen.add(entry);
    if (existsSync(join(entry, CONNECTOR_MANIFEST_FILE))) {
      result.push(entry);
      continue;
    }
    if (!existsSync(entry)) continue;
    let children;
    try {
      children = readdirSync(entry, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const child of children) {
      if (!child.isDirectory()) continue;
      const directory = join(entry, child.name);
      if (seen.has(directory)) continue;
      if (existsSync(join(directory, CONNECTOR_MANIFEST_FILE))) {
        seen.add(directory);
        result.push(directory);
      }
    }
  }
  return result;
}
