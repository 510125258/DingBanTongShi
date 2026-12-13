import { describe, expect, it } from 'vitest';

import {
  apiKeyAuth,
  basicAuth,
  bearerAuth,
  defineConnector,
  defineOperation,
  defineOperationInput,
  noAuth,
  oauth2Auth,
  validateConnectorManifest,
} from '../src/index';

describe('connector sdk', () => {
  it('defines a valid connector manifest', () => {
    const connector = defineConnector({
      schemaVersion: 1,
      id: 'acme.example',
      name: 'Example',
      version: '1.0.0',
      baseUrl: 'https://api.example.com',
      auth: noAuth(),
      permissions: ['network'],
      operations: [
        defineOperation({
          id: 'listItems',
          method: 'GET',
          path: '/items',
          input: [defineOperationInput({ name: 'limit', type: 'number' })],
        }),
      ],
    });

    expect(validateConnectorManifest(connector).valid).toBe(true);
  });

  it('builds auth configurations', () => {
    expect(bearerAuth('token')).toEqual({ type: 'bearer', tokenSecret: 'token' });
    expect(basicAuth('user', 'pass')).toEqual({
      type: 'basic',
      usernameSecret: 'user',
      passwordSecret: 'pass',
    });
    expect(apiKeyAuth('header', 'X-Key', 'key')).toEqual({
      type: 'apiKey',
      in: 'header',
      name: 'X-Key',
      secret: 'key',
    });
    expect(
      oauth2Auth({
        tokenUrl: 'https://api.example.com/oauth/token',
        clientIdSecret: 'client',
        clientSecretSecret: 'secret',
      }),
    ).toMatchObject({ type: 'oauth2', clientIdSecret: 'client' });
  });
});
