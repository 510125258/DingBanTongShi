import { compareVersions } from './pluginMarketplace';

export interface InstalledConnector {
  id: string;
  name: string;
  version: string;
  operations: Array<{ id: string; method: string; path: string }>;
}

export type ConnectorState = 'not-installed' | 'installed' | 'update';

export function installedConnectorState(
  connectorId: string,
  version: string,
  installed: InstalledConnector[],
): { state: ConnectorState; installedVersion: string } {
  const local = installed.find((item) => item.id === connectorId);
  if (!local) return { state: 'not-installed', installedVersion: '' };
  return {
    state: compareVersions(version, local.version) > 0 ? 'update' : 'installed',
    installedVersion: local.version,
  };
}
