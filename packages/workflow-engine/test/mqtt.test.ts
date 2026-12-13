import { createServer } from 'node:net';

import { Aedes } from 'aedes';
import mqtt from 'mqtt';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { runWorkflow } from '../src/index';
import type { Workflow } from '@dingbantongshi/workflow-schema';

let broker: Aedes;
let server: ReturnType<typeof createServer>;
let url = '';

function workflow(action: 'publish' | 'consume', topic: string, message = ''): Workflow {
  return {
    schemaVersion: '0.1',
    workflowId: `mqtt-${action}`,
    name: `mqtt ${action}`,
    nodes: [
      {
        id: 'n1',
        type: 'integration.mq',
        params: {
          protocol: 'mqtt',
          action,
          url,
          topic,
          ...(message ? { message } : {}),
          timeoutMs: 5000,
          output: 'mqResult',
        },
      },
    ],
  };
}

beforeAll(async () => {
  broker = await Aedes.createBroker();
  server = createServer(broker.handle);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('broker did not expose a TCP port');
  }
  url = `mqtt://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await broker.close();
});

describe('MQTT integration against a real broker', () => {
  it('publishes a message other clients receive', async () => {
    const subscriber = mqtt.connect(url);
    try {
      await new Promise<void>((resolve, reject) => {
        subscriber.once('connect', () => {
          subscriber.subscribe('orders/out', (error) => (error ? reject(error) : resolve()));
        });
        subscriber.once('error', reject);
      });
      const received = new Promise<string>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('message not received')), 5000);
        subscriber.once('message', (_topic, payload) => {
          clearTimeout(timer);
          resolve(payload.toString());
        });
      });

      const result = await runWorkflow(workflow('publish', 'orders/out', '{"orderId":"A-1"}'));

      expect(result.status).toBe('success');
      expect(result.variables.mqResult).toMatchObject({
        protocol: 'mqtt',
        action: 'publish',
        published: true,
      });
      await expect(received).resolves.toBe('{"orderId":"A-1"}');
    } finally {
      subscriber.end(true);
    }
  });

  it('consumes a message published by another client', async () => {
    const publisher = mqtt.connect(url);
    try {
      await new Promise<void>((resolve, reject) => {
        publisher.once('connect', () => resolve());
        publisher.once('error', reject);
      });
      const run = runWorkflow(workflow('consume', 'orders/in'));
      await new Promise((resolve) => setTimeout(resolve, 300));
      await new Promise<void>((resolve, reject) => {
        publisher.publish('orders/in', 'shipped', (error) => (error ? reject(error) : resolve()));
      });

      const result = await run;
      expect(result.status).toBe('success');
      expect(result.variables.mqResult).toMatchObject({
        protocol: 'mqtt',
        action: 'consume',
        topic: 'orders/in',
        message: 'shipped',
      });
    } finally {
      publisher.end(true);
    }
  });
});
