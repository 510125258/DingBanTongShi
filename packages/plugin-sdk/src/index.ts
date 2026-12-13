import type {
  PluginAction,
  PluginActionContext as ContractActionContext,
  PluginManifest,
  PluginModule,
  PluginNodeDefinition,
  PluginNodeField,
} from '@dingbantongshi/plugin-contract';

export * from '@dingbantongshi/plugin-contract';

export const PLUGIN_SDK_VERSION = '0.1.0';

/** Plugin action context with a typed input payload. */
export type PluginActionContext<Input = unknown> = Omit<ContractActionContext, 'input'> & {
  input: Input;
};

/** Declare a plugin action while keeping the host action signature. */
export function defineAction<Input = unknown>(
  handler: (context: PluginActionContext<Input>) => unknown | Promise<unknown>,
): PluginAction {
  return handler as PluginAction;
}

/** Build the module shape expected by the plugin host. */
export function definePlugin(actions: Record<string, PluginAction>): PluginModule {
  for (const [actionId, action] of Object.entries(actions)) {
    if (typeof action !== 'function') {
      throw new Error(`plugin action must be a function: ${actionId}`);
    }
  }
  return { actions };
}

/** Type helper for the plugin.manifest.json file. */
export function defineManifest<T extends PluginManifest>(manifest: T): T {
  return manifest;
}

export function defineNodeField(field: PluginNodeField): PluginNodeField {
  return field;
}

/** Type helper for a designer node contributed by a plugin. */
export function defineNode<T extends PluginNodeDefinition>(node: T): T {
  return node;
}

function inputObject(input: unknown): Record<string, unknown> | undefined {
  return input && typeof input === 'object' && !Array.isArray(input)
    ? (input as Record<string, unknown>)
    : undefined;
}

export function inputString(input: unknown, key: string, fallback?: string): string | undefined {
  const value = inputObject(input)?.[key];
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return fallback;
}

export function requireString(input: unknown, key: string): string {
  const value = inputString(input, key);
  if (!value?.trim()) throw new Error(`missing plugin input: ${key}`);
  return value;
}

export function inputNumber(input: unknown, key: string, fallback?: number): number | undefined {
  const value = inputObject(input)?.[key];
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

export function inputBoolean(input: unknown, key: string, fallback?: boolean): boolean | undefined {
  const value = inputObject(input)?.[key];
  if (typeof value === 'boolean') return value;
  if (value === 'true' || value === '1') return true;
  if (value === 'false' || value === '0') return false;
  return fallback;
}
