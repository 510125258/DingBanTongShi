import { invoke } from '@tauri-apps/api/core';

import type { BusinessAction, BusinessQuestion } from '@dingbantongshi/business-actions';
import type { PluginNodeDefinition, PluginNodeField } from '@dingbantongshi/plugin-contract';

export interface CustomNodeDefinition extends PluginNodeDefinition {
  pluginId: string;
  pluginName: string;
  pluginVersion: string;
}

interface PluginCatalogEntry {
  id: string;
  name: string;
  version: string;
  nodes?: PluginNodeDefinition[];
}

interface PluginCatalogResponse {
  plugins?: PluginCatalogEntry[];
}

export const CUSTOM_NODES_CHANGED_EVENT = 'dingbantongshi-custom-nodes-changed';
const CUSTOM_NODES_CACHE_KEY = 'dingbantongshi.custom-nodes.v1';

const actions = new Map<string, BusinessAction>();
const definitions: CustomNodeDefinition[] = [];
const listeners = new Set<() => void>();

export function customNodeActionId(pluginId: string, nodeId: string): string {
  return `plugin-node:${pluginId}:${nodeId}`;
}

function fieldQuestion(field: PluginNodeField): BusinessQuestion {
  const kind =
    field.kind === 'boolean' ? 'select' : field.kind === 'json' ? 'jsonObject' : field.kind;
  return {
    key: field.key,
    labelKey: field.label,
    kind,
    required: field.required === true,
    ...(field.placeholder ? { placeholder: field.placeholder } : {}),
    ...(field.defaultValue !== undefined ? { defaultValue: field.defaultValue } : {}),
    ...(kind === 'select'
      ? {
          options:
            field.kind === 'boolean'
              ? [
                  { value: 'true', label: 'true' },
                  { value: 'false', label: 'false' },
                ]
              : (field.options ?? []),
        }
      : {}),
  } as BusinessQuestion;
}

function inputValue(field: PluginNodeField, raw: string): unknown {
  const value = raw.trim();
  if (!value) return undefined;
  if (field.kind === 'number') {
    if (/^\{\{[^}]+\}\}$/.test(value)) return value;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : value;
  }
  if (field.kind === 'boolean') return value === 'true';
  if (field.kind === 'json') {
    try {
      return JSON.parse(value);
    } catch {
      return value;
    }
  }
  return raw;
}

function buildInput(
  fields: PluginNodeField[],
  answers: Record<string, string>,
): Record<string, unknown> {
  const input: Record<string, unknown> = {};
  for (const field of fields) {
    const parsed = inputValue(field, answers[field.key] ?? '');
    if (parsed !== undefined) input[field.key] = parsed;
  }
  return input;
}

function createAction(plugin: PluginCatalogEntry, node: PluginNodeDefinition): BusinessAction {
  const fields = node.fields ?? [];
  const title = node.name;
  return {
    id: customNodeActionId(plugin.id, node.id),
    nodeType: 'code.pluginAction',
    category: 'code',
    titleKey: title,
    icon: node.icon || '🧩',
    summaryKey: node.description || title,
    helpKey: node.description || title,
    risk: 'medium',
    questions: fields.map(fieldQuestion),
    ...(node.output
      ? {
          output: {
            variableType: node.output.type ?? 'string',
            defaultName: node.output.name,
          },
        }
      : {}),
    buildParams(answers: Record<string, string>) {
      return {
        pluginId: plugin.id,
        actionId: node.actionId,
        input: JSON.stringify(buildInput(fields, answers)),
      };
    },
    describe() {
      return title;
    },
  };
}

function notify(): void {
  for (const listener of listeners) listener();
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(CUSTOM_NODES_CHANGED_EVENT));
  }
}

export function installCustomNodes(plugins: PluginCatalogEntry[]): void {
  actions.clear();
  definitions.splice(0);
  for (const plugin of plugins) {
    for (const node of plugin.nodes ?? []) {
      definitions.push({
        ...node,
        pluginId: plugin.id,
        pluginName: plugin.name,
        pluginVersion: plugin.version,
      });
      actions.set(customNodeActionId(plugin.id, node.id), createAction(plugin, node));
    }
  }
  try {
    localStorage.setItem(
      CUSTOM_NODES_CACHE_KEY,
      JSON.stringify(plugins.filter((plugin) => (plugin.nodes ?? []).length > 0)),
    );
  } catch {
    // The cache is an offline convenience; loading still works without it.
  }
  notify();
}

function restoreCachedCustomNodes(): void {
  try {
    const raw = localStorage.getItem(CUSTOM_NODES_CACHE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as PluginCatalogEntry[];
    if (Array.isArray(parsed)) installCustomNodes(parsed);
  } catch {
    // Ignore a corrupt cache and wait for the plugin catalog.
  }
}

restoreCachedCustomNodes();

export async function loadCustomNodes(): Promise<CustomNodeDefinition[]> {
  try {
    const result = await invoke<PluginCatalogResponse>('plugin_actions');
    installCustomNodes(Array.isArray(result?.plugins) ? result.plugins : []);
  } catch {
    // Keep any previously loaded nodes; a failed refresh should not remove them.
  }
  return [...definitions];
}

export function getCustomNodeAction(actionId: string): BusinessAction | undefined {
  return actions.get(actionId);
}

export function customNodeActions(): BusinessAction[] {
  return [...actions.values()];
}

export function customNodeDefinitions(): CustomNodeDefinition[] {
  return [...definitions];
}

export function subscribeCustomNodes(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
