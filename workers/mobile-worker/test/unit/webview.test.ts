import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocketServer } from 'ws';

import { MobileWorker, webviewCssSelector } from '../../src/mobile';

let server: Server;
let sockets: WebSocketServer;
let url = '';
const expressions: string[] = [];

beforeAll(async () => {
  server = createServer((request, response) => {
    if (request.url === '/json') {
      const address = server.address() as AddressInfo;
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(
        JSON.stringify([
          {
            type: 'page',
            url: 'https://shop.example.com/orders',
            title: 'Orders',
            webSocketDebuggerUrl: `ws://127.0.0.1:${address.port}/devtools/page/1`,
          },
        ]),
      );
      return;
    }
    response.writeHead(404);
    response.end();
  });
  sockets = new WebSocketServer({ server });
  sockets.on('connection', (socket) => {
    socket.on('message', (raw) => {
      const message = JSON.parse(raw.toString()) as {
        id: number;
        params: { expression: string };
      };
      expressions.push(message.params.expression);
      socket.send(
        JSON.stringify({
          id: message.id,
          result: {
            result: {
              value: message.params.expression.includes('document.title') ? 'Orders' : 'ok',
            },
          },
        }),
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as AddressInfo;
  url = `http://127.0.0.1:${address.port}/json`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => sockets.close(() => resolve()));
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

function worker(): MobileWorker {
  const instance = Object.create(MobileWorker.prototype) as MobileWorker;
  Object.defineProperty(instance, 'webviewDebug', {
    value: async () => ({ socket: 'webview', port: 9222, url }),
  });
  return instance;
}

describe('Android WebView CDP automation', () => {
  it('clicks selectors and reads page values', async () => {
    const clicked = await worker().webviewEval(9222, undefined, 'click', '#submit');
    expect(clicked).toMatchObject({ action: 'click', value: 'ok', pageTitle: 'Orders' });
    expect(expressions[0]).toContain('querySelector("#submit")');

    const title = await worker().webviewEval(9222, undefined, 'title');
    expect(title.value).toBe('Orders');
  });

  it('extracts CSS selectors from multi-strategy targets', () => {
    expect(webviewCssSelector('css=#submit || text=提交订单')).toBe('#submit');
    expect(webviewCssSelector('text=提交订单 || css=button.primary')).toBe('button.primary');
    expect(webviewCssSelector('#result')).toBe('#result');
  });

  it('rejects unknown actions', async () => {
    await expect(worker().webviewEval(9222, undefined, 'unknown')).rejects.toThrow(
      /unsupported WebView action/i,
    );
  });
});
