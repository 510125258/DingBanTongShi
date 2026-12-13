import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';

import { AiClient, createAiClientFromEnv } from '../../src/ai';

let server: ReturnType<typeof createServer> | undefined;

afterEach(async () => {
  if (server) {
    await new Promise<void>((done) => server?.close(() => done()));
    server = undefined;
  }
});

async function startServer(
  handler: (request: IncomingMessage, response: ServerResponse) => void,
): Promise<string> {
  server = createServer(handler);
  await new Promise<void>((done) => server?.listen(0, '127.0.0.1', () => done()));
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('failed to start test server');
  }
  return `http://127.0.0.1:${address.port}/v1`;
}

describe('AiClient', () => {
  it('posts an OpenAI-compatible chat completion request', async () => {
    let authorization = '';
    let body: Record<string, unknown> = {};
    const baseUrl = await startServer((request, response) => {
      authorization = String(request.headers.authorization ?? '');
      let raw = '';
      request.on('data', (chunk) => {
        raw += chunk.toString('utf8');
      });
      request.on('end', () => {
        body = JSON.parse(raw) as Record<string, unknown>;
        response.writeHead(200, { 'Content-Type': 'application/json' });
        response.end(
          JSON.stringify({
            model: 'mock-model',
            choices: [{ message: { content: 'pong' } }],
            usage: { total_tokens: 3 },
          }),
        );
      });
    });

    const client = new AiClient({ baseUrl, model: 'mock-model', apiKey: 'secret-key' });
    const result = await client.chat({ prompt: 'ping', system: 'be brief' });

    expect(result.text).toBe('pong');
    expect(result.model).toBe('mock-model');
    expect(authorization).toBe('Bearer secret-key');
    expect(body.model).toBe('mock-model');
    expect(body.messages).toEqual([
      { role: 'system', content: 'be brief' },
      { role: 'user', content: 'ping' },
    ]);
  });

  it('reports provider errors', async () => {
    const baseUrl = await startServer((_request, response) => {
      response.writeHead(401, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ error: { message: 'invalid api key' } }));
    });
    const client = new AiClient({ baseUrl, model: 'mock-model' });

    await expect(client.chat({ prompt: 'ping' })).rejects.toThrow('invalid api key');
  });

  it('redacts credentials and routes JSON requests to the configured model', async () => {
    let body: Record<string, unknown> = {};
    const baseUrl = await startServer((request, response) => {
      let raw = '';
      request.on('data', (chunk) => {
        raw += chunk.toString('utf8');
      });
      request.on('end', () => {
        body = JSON.parse(raw) as Record<string, unknown>;
        response.writeHead(200, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ choices: [{ message: { content: '{}' } }] }));
      });
    });
    const client = new AiClient({
      baseUrl,
      model: 'text-model',
      models: { json: 'json-model' },
    });
    await client.chat({
      prompt: 'token=supersecretvalue Bearer abcdefghijkl',
      json: true,
    });

    expect(body.model).toBe('json-model');
    const messages = body.messages as Array<{ content: string }>;
    expect(messages[0]?.content).toContain('token=***');
    expect(messages[0]?.content).toContain('Bearer ***');
    expect(messages[0]?.content).not.toContain('supersecretvalue');
  });

  it('falls back to the secondary endpoint', async () => {
    const baseUrl = await startServer((request, response) => {
      if (request.url?.includes('/primary/')) {
        response.writeHead(500, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ error: { message: 'primary down' } }));
        return;
      }
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(
        JSON.stringify({
          model: 'fallback-model',
          choices: [{ message: { content: 'fallback-ok' } }],
        }),
      );
    });
    const client = new AiClient({
      baseUrl: `${baseUrl}/primary/v1`,
      model: 'primary-model',
      fallback: { baseUrl: `${baseUrl}/fallback/v1`, model: 'fallback-model' },
    });
    const result = await client.chat({ prompt: 'ping' });
    expect(result.text).toBe('fallback-ok');
    expect(result.provider).toBe('fallback');
  });

  it('creates a client from environment JSON', () => {
    const client = createAiClientFromEnv({
      DINGBANTONGSHI_AI_CONFIG: JSON.stringify({
        enabled: true,
        baseUrl: 'https://api.example.com/v1',
        model: 'model-a',
      }),
    });
    expect(client).toBeInstanceOf(AiClient);
    expect(
      createAiClientFromEnv({
        DINGBANTONGSHI_AI_CONFIG: JSON.stringify({ enabled: false, baseUrl: '', model: '' }),
      }),
    ).toBeUndefined();
  });
});
