import { afterEach, describe, expect, it, vi } from 'vitest';

import { openDraftStream, type CloudDraft, type CloudSession } from './cloudClient';

const session: CloudSession = {
  baseUrl: 'https://cloud.example.com',
  token: 'token-123',
  tenantId: 'tenant-1',
  tenantName: '测试企业',
  deviceId: 'device-1',
  licenseState: 'active',
  plan: 'professional',
  expiresAt: '2027-01-01T00:00:00.000Z',
};

const draft: CloudDraft = {
  id: 'draft-1',
  tenantId: 'tenant-1',
  name: '订单流程',
  version: 3,
  updatedAt: '2026-12-08T10:00:00.000Z',
  updatedBy: 'owner@example.com',
  payload: { steps: [] },
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('cloud draft stream', () => {
  it('parses server-sent draft updates and sends the bearer token', async () => {
    const encoder = new TextEncoder();
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(encoder.encode('data: {"type":"connected"}\n\n'));
            controller.enqueue(
              encoder.encode(`data: ${JSON.stringify({ type: 'draft.updated', draft })}\n\n`),
            );
            controller.close();
          },
        }),
        { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);
    const received: CloudDraft[] = [];

    await openDraftStream(session, (item) => received.push(item), new AbortController().signal);

    expect(received).toEqual([draft]);
    expect(fetchMock).toHaveBeenCalledWith(
      'https://cloud.example.com/v1/client/drafts/stream',
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: 'Bearer token-123' }),
      }),
    );
  });
});
