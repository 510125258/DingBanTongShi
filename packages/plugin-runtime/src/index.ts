import { spawn, type ChildProcess } from 'node:child_process';
import { createInterface } from 'node:readline';
import type { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import type {
  PluginNodeDefinition,
  PluginPermissionProfile,
} from '@dingbantongshi/plugin-contract';
import { loadPlugin, type LoadedPlugin } from '@dingbantongshi/plugin-loader';

const MAX_TIMEOUT_MS = 600_000;
const MIN_TIMEOUT_MS = 1_000;
const READY_TIMEOUT_MS = 15_000;
const SAFE_ENV_KEYS = [
  'SystemRoot',
  'WINDIR',
  'COMSPEC',
  'PATH',
  'PATHEXT',
  'TEMP',
  'TMP',
  'USERPROFILE',
  'HOMEDRIVE',
  'HOMEPATH',
  'NUMBER_OF_PROCESSORS',
  'PROCESSOR_ARCHITECTURE',
];

export interface PluginRuntimeOptions {
  trustedKeys?: Record<string, string>;
  allowUnsigned?: boolean;
  nodePath?: string;
  hostPath?: string;
  env?: NodeJS.ProcessEnv;
}

export interface PluginInvokeRequest {
  pluginId: string;
  actionId: string;
  input?: unknown;
  variables?: Record<string, unknown>;
  secretNames?: string[];
  timeoutMs?: number;
}

export interface PluginInfo {
  id: string;
  name: string;
  version: string;
  profile: PluginPermissionProfile;
  permissions: string[];
  actions: string[];
  nodes: PluginNodeDefinition[];
  verified: boolean;
  enabled: boolean;
}

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
  timer: NodeJS.Timeout;
}

interface PluginHost {
  child: ChildProcess;
  actions: string[];
  pending: Map<number, PendingRequest>;
  stderr: string;
  stdout: string;
}

interface InstalledPlugin {
  plugin: LoadedPlugin;
  enabled: boolean;
  host?: PluginHost;
  nextRequestId: number;
}

function sanitizedEnvironment(extra: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const key of SAFE_ENV_KEYS) {
    if (process.env[key] !== undefined) env[key] = process.env[key];
  }
  return { ...env, ...extra };
}

function writeRequest(child: ChildProcess, payload: unknown): void {
  child.stdin?.write(`${JSON.stringify(payload)}\n`);
}

export class PluginRuntime {
  private readonly plugins = new Map<string, InstalledPlugin>();
  private readonly exiting = new Set<Promise<void>>();
  private readonly nodePath: string;
  private readonly hostPath: string;
  private readonly trustedKeys: Record<string, string>;
  private readonly allowUnsigned: boolean;
  private readonly extraEnv: NodeJS.ProcessEnv;

  constructor(options: PluginRuntimeOptions = {}) {
    this.nodePath = options.nodePath ?? process.execPath;
    this.hostPath =
      options.hostPath ??
      join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'plugin-host.mjs');
    this.trustedKeys = options.trustedKeys ?? {};
    this.allowUnsigned = options.allowUnsigned ?? false;
    this.extraEnv = options.env ?? {};
  }

  async install(directory: string): Promise<PluginInfo> {
    const plugin = await loadPlugin(directory, {
      trustedKeys: this.trustedKeys,
      allowUnsigned: this.allowUnsigned,
    });
    if (this.plugins.has(plugin.manifest.id)) {
      throw new Error(`plugin is already installed: ${plugin.manifest.id}`);
    }
    const installed: InstalledPlugin = {
      plugin,
      enabled: true,
      nextRequestId: 1,
    };
    this.plugins.set(plugin.manifest.id, installed);
    return this.info(installed);
  }

  list(): PluginInfo[] {
    return [...this.plugins.values()].map((installed) => this.info(installed));
  }

  /** Starts a plugin host on demand and returns the action ids it exports. */
  async actionsFor(pluginId: string): Promise<string[]> {
    const installed = this.requirePlugin(pluginId);
    if (!installed.enabled) return [];
    const host = await this.ensureHost(installed);
    return [...host.actions];
  }

  setEnabled(pluginId: string, enabled: boolean): void {
    const installed = this.requirePlugin(pluginId);
    installed.enabled = enabled;
    if (!enabled) this.stopHost(installed);
  }

  async uninstall(pluginId: string): Promise<void> {
    const installed = this.requirePlugin(pluginId);
    this.stopHost(installed);
    this.plugins.delete(pluginId);
  }

  async invoke(request: PluginInvokeRequest): Promise<unknown> {
    const installed = this.requirePlugin(request.pluginId);
    if (!installed.enabled) {
      throw new Error(`plugin is disabled: ${request.pluginId}`);
    }
    const host = await this.ensureHost(installed);
    if (!host.actions.includes(request.actionId)) {
      throw new Error(`plugin action is not available: ${request.actionId}`);
    }
    const secretNames = new Set(request.secretNames ?? []);
    const variables =
      installed.plugin.profile === 'trusted'
        ? (request.variables ?? {})
        : Object.fromEntries(
            Object.entries(request.variables ?? {}).filter(([name]) => !secretNames.has(name)),
          );
    const timeoutMs = Math.max(
      MIN_TIMEOUT_MS,
      Math.min(MAX_TIMEOUT_MS, Number(request.timeoutMs) || 60_000),
    );
    const id = installed.nextRequestId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        host.pending.delete(id);
        this.stopHost(installed);
        reject(new Error(`plugin action timed out: ${request.actionId}`));
      }, timeoutMs);
      host.pending.set(id, { resolve, reject, timer });
      try {
        writeRequest(host.child, {
          id,
          actionId: request.actionId,
          input: request.input ?? {},
          variables,
        });
      } catch (error) {
        clearTimeout(timer);
        host.pending.delete(id);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  async close(): Promise<void> {
    for (const installed of this.plugins.values()) this.stopHost(installed);
    this.plugins.clear();
    await Promise.all([...this.exiting]);
    this.exiting.clear();
  }

  private info(installed: InstalledPlugin): PluginInfo {
    return {
      id: installed.plugin.manifest.id,
      name: installed.plugin.manifest.name,
      version: installed.plugin.manifest.version,
      profile: installed.plugin.profile,
      permissions: [...installed.plugin.manifest.permissions],
      actions: installed.host ? [...installed.host.actions] : [],
      nodes: [...(installed.plugin.manifest.nodes ?? [])],
      verified: installed.plugin.verified,
      enabled: installed.enabled,
    };
  }

  private requirePlugin(pluginId: string): InstalledPlugin {
    const installed = this.plugins.get(pluginId);
    if (!installed) throw new Error(`plugin is not installed: ${pluginId}`);
    return installed;
  }

  private async ensureHost(installed: InstalledPlugin): Promise<PluginHost> {
    if (installed.host && installed.host.child.exitCode === null) {
      return installed.host;
    }
    const env =
      installed.plugin.profile === 'trusted'
        ? {
            ...process.env,
            ...this.extraEnv,
            DINGBANTONGSHI_PLUGIN_ENTRY: installed.plugin.entryPath,
            DINGBANTONGSHI_PLUGIN_PROFILE: 'trusted',
          }
        : sanitizedEnvironment({
            ...this.extraEnv,
            DINGBANTONGSHI_PLUGIN_ENTRY: installed.plugin.entryPath,
            DINGBANTONGSHI_PLUGIN_PROFILE: 'standard',
          });
    const child = spawn(this.nodePath, [this.hostPath], {
      cwd: installed.plugin.directory,
      env,
      stdio: ['pipe', 'pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    const host: PluginHost = {
      child,
      actions: [],
      pending: new Map(),
      stderr: '',
      stdout: '',
    };
    installed.host = host;
    const protocol = child.stdio[3];
    if (!protocol) {
      this.stopHost(installed);
      throw new Error('plugin host protocol pipe is unavailable');
    }
    child.stdout?.on('data', (chunk: Buffer) => {
      host.stdout = `${host.stdout}${chunk.toString('utf8')}`.slice(-20_000);
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      host.stderr = `${host.stderr}${chunk.toString('utf8')}`.slice(-20_000);
    });
    const ready = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error('plugin host did not become ready'));
        this.stopHost(installed);
      }, READY_TIMEOUT_MS);
      const reader = createInterface({ input: protocol as Readable, crlfDelay: Infinity });
      reader.on('line', (line) => {
        let message: {
          type?: string;
          id?: number;
          ok?: boolean;
          result?: unknown;
          actions?: string[];
          error?: { message?: string };
        };
        try {
          message = JSON.parse(line) as typeof message;
        } catch {
          return;
        }
        if (message.type === 'ready') {
          clearTimeout(timer);
          host.actions = Array.isArray(message.actions) ? message.actions : [];
          resolve();
          return;
        }
        if (message.type === 'error') {
          clearTimeout(timer);
          reject(new Error(message.error?.message ?? 'plugin host failed to load'));
          this.stopHost(installed);
          return;
        }
        if (message.type !== 'response' || typeof message.id !== 'number') return;
        const pending = host.pending.get(message.id);
        if (!pending) return;
        host.pending.delete(message.id);
        clearTimeout(pending.timer);
        if (message.ok) {
          pending.resolve(message.result ?? null);
        } else {
          pending.reject(new Error(message.error?.message ?? 'plugin action failed'));
        }
      });
    });
    const failPending = (message: string) => {
      for (const pending of host.pending.values()) {
        clearTimeout(pending.timer);
        pending.reject(new Error(message));
      }
      host.pending.clear();
    };
    child.on('error', (error) => {
      failPending(`plugin host error: ${error.message}`);
    });
    child.on('exit', (code) => {
      failPending(
        `plugin host exited (${code ?? 'unknown'}): ${host.stderr || host.stdout || 'no output'}`,
      );
      if (installed.host === host) installed.host = undefined;
    });
    await ready;
    return host;
  }

  private stopHost(installed: InstalledPlugin): void {
    const host = installed.host;
    if (!host) return;
    installed.host = undefined;
    try {
      host.child.stdin?.end();
      host.child.kill();
    } catch {
      // Best-effort cleanup.
    }
    this.exiting.add(
      new Promise<void>((resolve) => {
        if (host.child.exitCode !== null) {
          resolve();
          return;
        }
        const timer = setTimeout(resolve, 2_000);
        host.child.once('exit', () => {
          clearTimeout(timer);
          resolve();
        });
      }),
    );
    for (const pending of host.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(new Error('plugin host stopped'));
    }
    host.pending.clear();
  }
}
