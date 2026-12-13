# @dingbantongshi/connector-sdk

Typed authoring helpers for DingBanTongShi HTTP connectors. It re-exports the
connector contract and adds helpers for operations, inputs and authentication.

## Connector manifest

```ts
import {
  defineConnector,
  defineOperation,
  defineOperationInput,
  bearerAuth,
} from '@dingbantongshi/connector-sdk';

export default defineConnector({
  schemaVersion: 1,
  id: 'acme.crm',
  name: 'Acme CRM',
  version: '1.0.0',
  baseUrl: 'https://api.example.com',
  auth: bearerAuth('crm-token'),
  permissions: ['network', 'secrets'],
  operations: [
    defineOperation({
      id: 'listContacts',
      method: 'GET',
      path: '/v1/contacts',
      input: [defineOperationInput({ name: 'limit', type: 'number' })],
      pagination: { mode: 'page', pageParam: 'page', limitParam: 'limit', maxPages: 20 },
    }),
  ],
});
```

The runtime file is named `connector.manifest.json`. See
[examples/hello-connector](../../examples/hello-connector) for a complete
example and [docs/connector-contract.md](../../docs/connector-contract.md) for
the full contract.

## Auth helpers

- `noAuth()`
- `basicAuth(usernameSecret, passwordSecret)`
- `bearerAuth(tokenSecret)`
- `apiKeyAuth('header' | 'query', name, secret)`
- `oauth2Auth({ tokenUrl, clientIdSecret, clientSecretSecret, scopes?, refreshTokenSecret? })`

Manifests contain secret **names**, never secret values.
