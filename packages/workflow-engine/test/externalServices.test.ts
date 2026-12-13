import { describe, expect, it } from 'vitest';

import type { Workflow } from '@dingbantongshi/workflow-schema';

import { runWorkflow } from '../src/index';

const rabbitUrl = process.env.DINGBANTONGSHI_RABBITMQ_URL?.trim() ?? '';

function amqpWorkflow(action: 'publish' | 'consume', queue: string, message = ''): Workflow {
  return {
    schemaVersion: '0.1',
    workflowId: `rabbit-${action}`,
    name: `rabbit ${action}`,
    nodes: [
      {
        id: 'n1',
        type: 'integration.mq',
        params: {
          protocol: 'amqp',
          action,
          url: rabbitUrl,
          topic: queue,
          queue,
          ...(message ? { message } : {}),
          timeoutMs: 5000,
          output: 'mqResult',
        },
      },
    ],
  };
}

describe.skipIf(!rabbitUrl)('RabbitMQ external broker', () => {
  it('publishes and consumes a message through a real broker', async () => {
    const queue = `dingbantongshi-external-${Date.now()}`;
    const published = await runWorkflow(amqpWorkflow('publish', queue, 'order-created'));
    expect(published.status).toBe('success');

    const consumed = await runWorkflow(amqpWorkflow('consume', queue));
    expect(consumed.status).toBe('success');
    expect(consumed.variables.mqResult).toMatchObject({
      protocol: 'amqp',
      action: 'consume',
      queue,
      message: 'order-created',
    });
  });
});
