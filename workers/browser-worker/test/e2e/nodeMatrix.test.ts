import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createServer as createHttpsServer } from 'node:https';
import { createServer } from 'node:http';
import type { Duplex } from 'node:stream';
import type { TLSSocket } from 'node:tls';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { BrowserWorker } from '../../src/index';
import { startFixtureServer, type FixtureServer } from '../fixture-server';

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

function hasOpenSsl(): boolean {
  const probeDirectory = mkdtempSync(join(tmpdir(), 'dingbantongshi-openssl-'));
  try {
    execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-keyout',
        'probe.key',
        '-out',
        'probe.crt',
        '-subj',
        '/CN=DingBanTongShiProbe',
        '-days',
        '1',
      ],
      { cwd: probeDirectory, stdio: 'ignore' },
    );
    return true;
  } catch {
    return false;
  } finally {
    rmSync(probeDirectory, { recursive: true, force: true });
  }
}

let fixture: FixtureServer;
let worker: BrowserWorker;
let directory = '';
let wsServer: ReturnType<typeof createServer>;
let wsBase = '';
const wsSockets = new Set<Duplex>();

beforeAll(async () => {
  directory = mkdtempSync(join(tmpdir(), 'dingbantongshi-node-matrix-'));
  fixture = await startFixtureServer();
  worker = await BrowserWorker.launch({ headless: true });
  wsServer = createServer();
  wsServer.on('upgrade', (request, socket) => {
    wsSockets.add(socket);
    socket.on('close', () => wsSockets.delete(socket));
    const key = request.headers['sec-websocket-key'];
    if (typeof key !== 'string') {
      socket.destroy();
      return;
    }
    const accept = createHash('sha1').update(`${key}${WS_GUID}`).digest('base64');
    socket.write(
      [
        'HTTP/1.1 101 Switching Protocols',
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Accept: ${accept}`,
        '',
        '',
      ].join('\r\n'),
    );
    setTimeout(() => {
      const payload = Buffer.from('matrix-frame');
      socket.write(Buffer.concat([Buffer.from([0x81, payload.length]), payload]));
    }, 80);
  });
  await new Promise<void>((resolve) => wsServer.listen(0, '127.0.0.1', resolve));
  const address = wsServer.address();
  wsBase = address && typeof address !== 'string' ? `ws://127.0.0.1:${address.port}` : '';
}, 60000);

beforeEach(async () => {
  await worker.clearRoutes();
  await worker.open(`${fixture.url}/`);
});

afterAll(async () => {
  await worker?.close();
  await fixture?.close();
  for (const socket of wsSockets) socket.destroy();
  wsServer.closeAllConnections();
  await new Promise<void>((resolve, reject) =>
    wsServer.close((error) => (error ? reject(error) : resolve())),
  );
  rmSync(directory, { recursive: true, force: true });
});

describe('browser node execution matrix', () => {
  it('routes and restores mocked responses', async () => {
    await worker.route({
      url: '**/api/orders',
      action: 'mock',
      status: 200,
      contentType: 'application/json',
      body: '{"orders":[{"id":"MOCK"}]}',
    });
    const mocked = await worker.evaluate(
      `fetch('/api/orders').then((response) => response.json())`,
    );
    expect(mocked).toEqual({ orders: [{ id: 'MOCK' }] });

    await worker.clearRoutes();
    const real = await worker.evaluate(`fetch('/api/orders').then((response) => response.json())`);
    expect(real).toEqual({ orders: [{ id: 'A-1', amount: 100 }] });
  });

  it('modifies request headers through route', async () => {
    await worker.route({
      url: '**/api/echo-headers',
      action: 'modify',
      requestHeaders: { 'x-node-matrix': 'yes' },
    });
    const echoed = await worker.evaluate(
      `fetch('/api/echo-headers').then((response) => response.json())`,
    );
    expect((echoed as { headers: Record<string, string> }).headers['x-node-matrix']).toBe('yes');
  });

  it('refreshes, waits and navigates history', async () => {
    await worker.type('#name', '刷新前');
    await worker.refresh();
    expect(await worker.readValue('#name')).toBe('');

    await worker.waitForLoad();
    await worker.waitForUrl('127.0.0.1');
    await worker.waitGone('#never-existed', 500);

    await worker.open(`${fixture.url}/new-tab.html`);
    await worker.history('back');
    expect(worker.getPage().url()).toBe(`${fixture.url}/`);
    await worker.history('forward');
    expect(worker.getPage().url()).toContain('/new-tab.html');
  });

  it('hovers, scrolls and presses keys', async () => {
    await worker.hover('#submit');
    await worker.scroll('#orders', 200);
    await worker.pressKey('Enter', '#name');
  });

  it('saves traces, permissions and geolocation', async () => {
    const trace = join(directory, 'trace.zip');
    await worker.startTrace();
    await worker.click('#submit');
    await worker.stopTrace(trace);
    expect(statSync(trace).size).toBeGreaterThan(0);

    await worker.setPermissions('grant', ['geolocation'], fixture.url);
    await worker.setGeolocation(31.2304, 121.4737, 5);
    const position = await worker.evaluate(
      `new Promise((resolve) => navigator.geolocation.getCurrentPosition(
        (value) => resolve({ latitude: value.coords.latitude, longitude: value.coords.longitude }),
        () => resolve(null),
        { timeout: 5000 }
      ))`,
    );
    expect(position).toMatchObject({ latitude: 31.2304, longitude: 121.4737 });
  });

  it('waits for a WebSocket frame', async () => {
    const waiting = worker.waitWebSocketFrame({
      url: wsBase,
      text: 'matrix-frame',
      timeoutMs: 5000,
    });
    await worker.evaluate(`new WebSocket(${JSON.stringify(wsBase)})`);
    const frame = await waiting;
    expect(frame.payload).toContain('matrix-frame');
  });

  it.skipIf(!hasOpenSsl())('presents a client certificate', async () => {
    const certDirectory = join(directory, 'certs');
    mkdirSync(certDirectory, { recursive: true });
    const openssl = (args: string[]): void => {
      execFileSync('openssl', args, { cwd: certDirectory, stdio: 'ignore' });
    };
    openssl([
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-keyout',
      'ca.key',
      '-out',
      'ca.crt',
      '-subj',
      '/CN=DingBanTongShiTestCA',
      '-days',
      '1',
    ]);
    openssl([
      'req',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-keyout',
      'server.key',
      '-out',
      'server.csr',
      '-subj',
      '/CN=127.0.0.1',
    ]);
    openssl([
      'x509',
      '-req',
      '-in',
      'server.csr',
      '-CA',
      'ca.crt',
      '-CAkey',
      'ca.key',
      '-CAcreateserial',
      '-out',
      'server.crt',
      '-days',
      '1',
    ]);
    openssl([
      'req',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-keyout',
      'client.key',
      '-out',
      'client.csr',
      '-subj',
      '/CN=matrix-client',
    ]);
    openssl([
      'x509',
      '-req',
      '-in',
      'client.csr',
      '-CA',
      'ca.crt',
      '-CAkey',
      'ca.key',
      '-CAcreateserial',
      '-out',
      'client.crt',
      '-days',
      '1',
    ]);

    const secure = createHttpsServer(
      {
        key: readFileSync(join(certDirectory, 'server.key')),
        cert: readFileSync(join(certDirectory, 'server.crt')),
        requestCert: true,
        rejectUnauthorized: false,
      },
      (request, response) => {
        const certificate = (request.socket as TLSSocket).getPeerCertificate();
        response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
        response.end(JSON.stringify({ commonName: certificate.subject?.CN ?? '' }));
      },
    );
    await new Promise<void>((resolve) => secure.listen(0, '127.0.0.1', resolve));
    const secureAddress = secure.address();
    const origin =
      secureAddress && typeof secureAddress !== 'string'
        ? `https://127.0.0.1:${secureAddress.port}`
        : '';
    const certified = await BrowserWorker.launch({
      headless: true,
      ignoreHTTPSErrors: true,
      clientCertificates: [
        {
          origin,
          certPath: join(certDirectory, 'client.crt'),
          keyPath: join(certDirectory, 'client.key'),
        },
      ],
    });
    try {
      await certified.open(`${origin}/`);
      const body = await certified.evaluate(`document.body.innerText`);
      expect(JSON.parse(String(body))).toEqual({ commonName: 'matrix-client' });
    } finally {
      await certified.close();
      secure.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        secure.close((error) => (error ? reject(error) : resolve())),
      );
    }
  });

  it('waits for downloads and writes them', async () => {
    const target = join(directory, 'report.csv');
    const path = await worker.waitDownload(target, '#download', 15000);
    expect(path).toBe(target);
    expect(statSync(path).size).toBeGreaterThan(0);
  });
});
