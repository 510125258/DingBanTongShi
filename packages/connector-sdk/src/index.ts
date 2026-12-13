import type {
  ConnectorAuth,
  ConnectorManifest,
  ConnectorOperation,
  ConnectorOperationInput,
} from '@dingbantongshi/connector-contract';

export * from '@dingbantongshi/connector-contract';

export const CONNECTOR_SDK_VERSION = '0.1.0';

/** Type helper for connector.manifest.json. */
export function defineConnector<T extends ConnectorManifest>(manifest: T): T {
  return manifest;
}

export function defineOperation(operation: ConnectorOperation): ConnectorOperation {
  return operation;
}

export function defineOperationInput(input: ConnectorOperationInput): ConnectorOperationInput {
  return input;
}

export function noAuth(): ConnectorAuth {
  return { type: 'none' };
}

export function bearerAuth(tokenSecret: string): ConnectorAuth {
  return { type: 'bearer', tokenSecret };
}

export function basicAuth(usernameSecret: string, passwordSecret: string): ConnectorAuth {
  return { type: 'basic', usernameSecret, passwordSecret };
}

export function apiKeyAuth(
  location: 'header' | 'query',
  name: string,
  secret: string,
): ConnectorAuth {
  return { type: 'apiKey', in: location, name, secret };
}

export function oauth2Auth(options: {
  tokenUrl: string;
  clientIdSecret: string;
  clientSecretSecret: string;
  scopes?: string[];
  refreshTokenSecret?: string;
}): ConnectorAuth {
  return {
    type: 'oauth2',
    tokenUrl: options.tokenUrl,
    clientIdSecret: options.clientIdSecret,
    clientSecretSecret: options.clientSecretSecret,
    ...(options.scopes ? { scopes: options.scopes } : {}),
    ...(options.refreshTokenSecret ? { refreshTokenSecret: options.refreshTokenSecret } : {}),
  };
}
