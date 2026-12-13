import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface, type Interface } from 'node:readline';
import { fileURLToPath } from 'node:url';

import type { BrowserPort } from '@dingbantongshi/workflow-engine';

interface PendingCommand {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface WorkerResponse {
  id?: number | null;
  ok?: boolean;
  result?: unknown;
  error?: { message?: string };
  type?: 'ready' | 'error';
}

export interface BrowserWorkerClientOptions {
  timeoutMs?: number;
}

export class BrowserWorkerClient implements BrowserPort {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly reader: Interface;
  private readonly pending = new Map<number, PendingCommand>();
  private readonly timeoutMs: number;
  private nextId = 1;
  private closed = false;
  private readyResolve!: () => void;
  private readyReject!: (error: Error) => void;
  private readonly ready: Promise<void>;

  private constructor(options: BrowserWorkerClientOptions = {}) {
    this.timeoutMs = options.timeoutMs ?? 30000;
    const serverPath = fileURLToPath(new URL('../bin/server.mjs', import.meta.url));

    this.ready = new Promise<void>((resolve, reject) => {
      this.readyResolve = resolve;
      this.readyReject = reject;
    });

    this.child = spawn(process.execPath, [serverPath], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });

    this.reader = createInterface({ input: this.child.stdout, crlfDelay: Infinity });
    this.reader.on('line', (line) => this.handleLine(line));

    this.child.stderr.on('data', (chunk: Buffer) => {
      const text = chunk.toString();
      if (!this.closed) {
        this.readyReject(new Error(`browser worker stderr: ${text}`));
      }
    });

    this.child.on('exit', () => {
      const error = new Error('browser worker exited');
      for (const command of this.pending.values()) {
        clearTimeout(command.timer);
        command.reject(error);
      }
      this.pending.clear();
      if (!this.closed) {
        this.readyReject(error);
      }
    });
  }

  static async launch(options: BrowserWorkerClientOptions = {}): Promise<BrowserWorkerClient> {
    const client = new BrowserWorkerClient(options);
    await Promise.race([
      client.ready,
      new Promise<never>((_resolve, reject) => {
        setTimeout(() => reject(new Error('browser worker did not become ready')), 30000);
      }),
    ]);
    return client;
  }

  private handleLine(line: string): void {
    let response: WorkerResponse;
    try {
      response = JSON.parse(line) as WorkerResponse;
    } catch {
      return;
    }

    if (response.type === 'ready') {
      this.readyResolve();
      return;
    }

    if (response.type === 'error') {
      this.readyReject(new Error(response.error?.message ?? 'browser worker failed to start'));
      return;
    }

    if (typeof response.id !== 'number') {
      return;
    }

    const command = this.pending.get(response.id);
    if (!command) {
      return;
    }

    this.pending.delete(response.id);
    clearTimeout(command.timer);

    if (response.ok) {
      command.resolve(response.result);
    } else {
      command.reject(new Error(response.error?.message ?? 'browser worker command failed'));
    }
  }

  private async send(action: string, params: Record<string, unknown> = {}): Promise<unknown> {
    if (this.closed) {
      throw new Error('browser worker client is closed');
    }

    const id = this.nextId;
    this.nextId += 1;

    return new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`browser worker command timed out: ${action}`));
      }, this.timeoutMs);

      this.pending.set(id, { resolve, reject, timer });
      this.child.stdin.write(`${JSON.stringify({ id, action, params })}\n`);
    });
  }

  async open(url: string): Promise<void> {
    await this.send('open', { url });
  }

  async click(target: string): Promise<void> {
    await this.send('click', { target });
  }

  async type(target: string, value: string): Promise<void> {
    await this.send('type', { target, value });
  }

  async select(target: string, value: string): Promise<void> {
    await this.send('select', { target, value });
  }

  async download(target: string, saveTo: string): Promise<string> {
    return (await this.send('download', { target, saveTo })) as string;
  }

  async upload(target: string, files: string[]): Promise<void> {
    await this.send('upload', { target, files });
  }

  async readTable(target: string): Promise<string[][]> {
    return (await this.send('readTable', { target })) as string[][];
  }

  async waitFor(target: string, timeoutMs?: number): Promise<void> {
    await this.send('waitFor', { target, timeoutMs });
  }

  async screenshot(
    path: string,
    options: { fullPage?: boolean; target?: string } = {},
  ): Promise<void> {
    await this.send('screenshot', { path, ...options });
  }

  async rightClick(target: string, timeoutMs?: number): Promise<void> {
    await this.send('rightClick', { target, timeoutMs });
  }

  async drag(source: string, target: string, timeoutMs?: number): Promise<void> {
    await this.send('drag', { source, target, timeoutMs });
  }

  async fillDate(target: string, value: string): Promise<void> {
    await this.send('fillDate', { target, value });
  }

  async getCookies(): Promise<
    Array<{ name: string; value: string; domain?: string; path?: string }>
  > {
    return (await this.send('getCookies')) as Array<{
      name: string;
      value: string;
      domain?: string;
      path?: string;
    }>;
  }

  async setCookie(cookie: {
    name: string;
    value: string;
    url?: string;
    domain?: string;
    path?: string;
  }): Promise<void> {
    await this.send('setCookie', cookie);
  }

  async clearCookies(): Promise<void> {
    await this.send('clearCookies');
  }

  async getStorage(
    type: 'local' | 'session',
    key?: string,
  ): Promise<Record<string, string> | string | null> {
    return (await this.send('getStorage', { type, key })) as Record<string, string> | string | null;
  }

  async setStorage(type: 'local' | 'session', key: string, value: unknown): Promise<void> {
    await this.send('setStorage', { type, key, value });
  }

  async removeStorage(type: 'local' | 'session', key: string): Promise<void> {
    await this.send('removeStorage', { type, key });
  }

  async clearStorage(type: 'local' | 'session'): Promise<void> {
    await this.send('clearStorage', { type });
  }

  async close(): Promise<void> {
    if (this.closed) {
      return;
    }

    try {
      await this.send('close');
    } catch {
      // The worker may exit before acknowledging close.
    } finally {
      this.closed = true;
      this.reader.close();
      this.child.kill();
    }
  }
}
