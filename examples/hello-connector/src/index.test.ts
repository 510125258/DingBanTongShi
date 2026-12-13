import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterEach, describe, expect, it } from 'vitest';

import { ConnectorRuntime } from '@dingbantongshi/connector-runtime';
import { validateConnectorManifest } from '@dingbantongshi/connector-sdk';

import { createHelloConnector } from './index';

const servers: Server[] = [];

afterEach(async () => {
  await Promise.all(
    servers
      .splice(0)
      .map((server) => new Promise<void>((resolve) => server.close(() => resolve()))),
  );
});

async function listen(handler: Parameters<typeof createServer>[1]): Promise<string> {
  const server = createServer(handler);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

describe('hello connector', () => {
  it('validates the manifest', () => {
    expect(validateConnectorManifest(createHelloConnector()).valid).toBe(true);
  });

  it('executes the list operation', async () => {
    let url = '';
    const baseUrl = await listen((incoming, outgoing) => {
      url = incoming.url ?? '';
      outgoing.writeHead(200, { 'Content-Type': 'application/json' });
      outgoing.end(JSON.stringify({ items: [{ id: 'A-1' }, { id: 'B-2' }] }));
    });
    const runtime = new ConnectorRuntime();
    runtime.installManifest(createHelloConnector(baseUrl));

    const result = await runtime.invoke({
      connectorId: 'dingbantongshi.example.hello',
      operationId: 'listItems',
      input: { limit: 2 },
    });

    expect(result.status).toBe(200);
    expect(result.body).toEqual({ items: [{ id: 'A-1' }, { id: 'B-2' }] });
    expect(url).toBe('/items?limit=2');
  });
});
