import {
  defineConnector,
  defineOperation,
  defineOperationInput,
  noAuth,
} from '@dingbantongshi/connector-sdk';

export function createHelloConnector(baseUrl = 'https://api.example.com') {
  return defineConnector({
    schemaVersion: 1,
    id: 'dingbantongshi.example.hello',
    name: 'Hello Connector',
    version: '1.0.0',
    description: 'Minimal DingBanTongShi connector example.',
    baseUrl,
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
}

export default createHelloConnector();
