import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import type {
  HumanConfirmationRequest,
  HumanInputRequest,
  HumanPort,
  HumanWaitRequest,
} from '@dingbantongshi/workflow-engine';

export interface FileHumanPortOptions {
  directory: string;
  sessionId: string;
  pollMs?: number;
}

interface HumanResponse {
  id?: string;
  approved?: boolean;
  value?: string;
}

type HumanRequest = HumanConfirmationRequest & { defaultValue?: string };

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Bridges an engine human pause to the desktop UI through the filesystem. The
 * runner writes a request file, the UI answers with a response file, and the
 * runner cleans both up when the wait ends.
 */
export class FileHumanConfirmationPort implements HumanPort {
  private counter = 0;
  private readonly pollMs: number;

  constructor(private readonly options: FileHumanPortOptions) {
    this.pollMs = Math.max(100, options.pollMs ?? 500);
  }

  async confirm(request: HumanConfirmationRequest): Promise<boolean> {
    const response = await this.request('confirm', request);
    return response?.approved === true;
  }

  async wait(request: HumanWaitRequest): Promise<boolean> {
    const response = await this.request('wait', request);
    return response?.approved === true;
  }

  async input(request: HumanInputRequest): Promise<string | null> {
    const response = await this.request('input', request);
    if (response?.approved !== true || typeof response.value !== 'string') {
      return null;
    }
    return response.value;
  }

  private async request(
    kind: 'confirm' | 'wait' | 'input',
    request: HumanRequest,
  ): Promise<HumanResponse | null> {
    const id = `${this.options.sessionId}-${++this.counter}`.replace(/[^A-Za-z0-9_-]/g, '-');
    const requestPath = join(this.options.directory, `${id}.request.json`);
    const responsePath = join(this.options.directory, `${id}.response.json`);

    await mkdir(this.options.directory, { recursive: true });
    await writeFile(
      requestPath,
      JSON.stringify(
        {
          id,
          kind,
          prompt: request.prompt,
          nodeId: request.nodeId,
          createdAt: new Date().toISOString(),
          timeoutMs: request.timeoutMs ?? 300000,
          ...(request.title ? { title: request.title } : {}),
          ...(request.screenshotPath ? { screenshotPath: request.screenshotPath } : {}),
          ...(request.defaultValue !== undefined ? { defaultValue: request.defaultValue } : {}),
        },
        null,
        2,
      ),
      'utf8',
    );

    const deadline = Date.now() + (request.timeoutMs ?? 300000);
    try {
      while (Date.now() < deadline) {
        if (request.signal?.aborted) {
          return null;
        }
        try {
          const text = await readFile(responsePath, 'utf8');
          const response = JSON.parse(text) as HumanResponse;
          if (response.id === id) {
            return response;
          }
        } catch {
          // Response does not exist yet.
        }
        await sleep(this.pollMs);
      }
      return null;
    } finally {
      await rm(requestPath, { force: true }).catch(() => undefined);
      await rm(responsePath, { force: true }).catch(() => undefined);
    }
  }
}
