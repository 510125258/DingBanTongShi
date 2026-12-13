export const PLUGIN_MANIFEST_VERSION = 1;

export type PluginPermission =
  | 'workspace:read'
  | 'workspace:write'
  | 'network'
  | 'clipboard'
  | 'desktop'
  | 'mobile'
  | 'process'
  | 'secrets';

export type PluginPermissionProfile = 'standard' | 'trusted';

export const PLUGIN_PERMISSIONS: readonly PluginPermission[] = [
  'workspace:read',
  'workspace:write',
  'network',
  'clipboard',
  'desktop',
  'mobile',
  'process',
  'secrets',
];

export interface PluginActionContext {
  input: unknown;
  variables: Record<string, unknown>;
  log: (...args: unknown[]) => void;
}

export type PluginAction = (context: PluginActionContext) => unknown | Promise<unknown>;

/** The module loaded from manifest.entry must export this shape. */
export interface PluginModule {
  actions: Record<string, PluginAction>;
}

export type PluginNodeFieldKind =
  'text' | 'longText' | 'number' | 'select' | 'boolean' | 'json' | 'path';

export interface PluginNodeField {
  key: string;
  label: string;
  kind: PluginNodeFieldKind;
  required?: boolean;
  placeholder?: string;
  defaultValue?: string;
  options?: Array<{ value: string; label: string }>;
}

export interface PluginNodeOutput {
  name: string;
  type?: 'string' | 'table';
}

/** A designer node contributed by a plugin and backed by one plugin action. */
export interface PluginNodeDefinition {
  id: string;
  name: string;
  description?: string;
  icon?: string;
  actionId: string;
  fields?: PluginNodeField[];
  output?: PluginNodeOutput;
}

export interface PluginManifest {
  schemaVersion: typeof PLUGIN_MANIFEST_VERSION;
  id: string;
  name: string;
  version: string;
  entry: string;
  permissions: PluginPermission[];
  minClientVersion?: string;
  signature?: string;
  description?: string;
  nodes?: PluginNodeDefinition[];
}

export interface PluginManifestValidation {
  valid: boolean;
  errors: string[];
  manifest?: PluginManifest;
}

const ID_PATTERN = /^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/i;
const VERSION_PATTERN = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;
const HIGH_RISK = new Set<PluginPermission>(['network', 'desktop', 'mobile', 'process', 'secrets']);

/** Plugins with host or network access require an explicit trusted profile. */
export function pluginPermissionProfile(
  permissions: readonly PluginPermission[],
): PluginPermissionProfile {
  return permissions.some((permission) => HIGH_RISK.has(permission)) ? 'trusted' : 'standard';
}

function isSafeEntry(entry: string): boolean {
  if (!entry || entry.startsWith('/') || entry.startsWith('\\') || /^[A-Za-z]:/.test(entry)) {
    return false;
  }
  const parts = entry.replace(/\\/g, '/').split('/');
  return parts.every((part) => part !== '' && part !== '.' && part !== '..');
}

const NODE_ID_PATTERN = /^[a-z][a-zA-Z0-9_-]*$/;
const FIELD_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;
const VARIABLE_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;
const NODE_FIELD_KINDS = new Set<PluginNodeFieldKind>([
  'text',
  'longText',
  'number',
  'select',
  'boolean',
  'json',
  'path',
]);

function validateNodes(input: unknown, errors: string[]): PluginNodeDefinition[] | undefined {
  if (input === undefined) return undefined;
  if (!Array.isArray(input)) {
    errors.push('nodes must be an array');
    return undefined;
  }
  if (input.length > 200) errors.push('nodes must contain at most 200 definitions');
  const nodes: PluginNodeDefinition[] = [];
  const nodeIds = new Set<string>();
  for (const [index, item] of input.entries()) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      errors.push(`nodes[${index}] must be an object`);
      continue;
    }
    const value = item as Record<string, unknown>;
    const id = typeof value.id === 'string' ? value.id.trim() : '';
    if (!NODE_ID_PATTERN.test(id)) {
      errors.push(`nodes[${index}].id must use letters, digits, dash or underscore`);
    } else if (nodeIds.has(id)) {
      errors.push(`duplicate node id: ${id}`);
    } else {
      nodeIds.add(id);
    }
    const name = typeof value.name === 'string' ? value.name.trim() : '';
    if (!name || name.length > 120) errors.push(`nodes[${index}].name is required`);
    const actionId = typeof value.actionId === 'string' ? value.actionId.trim() : '';
    if (!actionId) errors.push(`nodes[${index}].actionId is required`);
    if (value.description !== undefined && typeof value.description !== 'string') {
      errors.push(`nodes[${index}].description must be a string`);
    }
    if (value.icon !== undefined && typeof value.icon !== 'string') {
      errors.push(`nodes[${index}].icon must be a string`);
    }
    const fields: PluginNodeField[] = [];
    if (value.fields !== undefined) {
      if (!Array.isArray(value.fields)) {
        errors.push(`nodes[${index}].fields must be an array`);
      } else {
        if (value.fields.length > 50) errors.push(`nodes[${index}].fields is too large`);
        const fieldKeys = new Set<string>();
        for (const [fieldIndex, field] of value.fields.entries()) {
          if (!field || typeof field !== 'object' || Array.isArray(field)) {
            errors.push(`nodes[${index}].fields[${fieldIndex}] must be an object`);
            continue;
          }
          const fieldValue = field as Record<string, unknown>;
          const key = typeof fieldValue.key === 'string' ? fieldValue.key.trim() : '';
          if (!FIELD_KEY_PATTERN.test(key)) {
            errors.push(`nodes[${index}].fields[${fieldIndex}].key is invalid`);
          } else if (fieldKeys.has(key)) {
            errors.push(`nodes[${index}] has duplicate field: ${key}`);
          } else {
            fieldKeys.add(key);
          }
          const label = typeof fieldValue.label === 'string' ? fieldValue.label.trim() : '';
          if (!label) errors.push(`nodes[${index}].fields[${fieldIndex}].label is required`);
          const kind = String(fieldValue.kind ?? '') as PluginNodeFieldKind;
          if (!NODE_FIELD_KINDS.has(kind)) {
            errors.push(`nodes[${index}].fields[${fieldIndex}].kind is invalid`);
            continue;
          }
          const options: Array<{ value: string; label: string }> = [];
          if (fieldValue.options !== undefined) {
            if (!Array.isArray(fieldValue.options)) {
              errors.push(`nodes[${index}].fields[${fieldIndex}].options must be an array`);
            } else {
              for (const option of fieldValue.options) {
                if (!option || typeof option !== 'object' || Array.isArray(option)) continue;
                const optionValue =
                  typeof (option as Record<string, unknown>).value === 'string'
                    ? String((option as Record<string, unknown>).value)
                    : '';
                if (!optionValue) continue;
                const optionLabel =
                  typeof (option as Record<string, unknown>).label === 'string'
                    ? String((option as Record<string, unknown>).label)
                    : optionValue;
                if (!options.some((item) => item.value === optionValue)) {
                  options.push({ value: optionValue, label: optionLabel });
                }
              }
            }
          }
          if (kind === 'select' && options.length === 0) {
            errors.push(`nodes[${index}].fields[${fieldIndex}] select options are empty`);
          }
          fields.push({
            key,
            label,
            kind,
            ...(fieldValue.required === true ? { required: true } : {}),
            ...(typeof fieldValue.placeholder === 'string'
              ? { placeholder: fieldValue.placeholder }
              : {}),
            ...(typeof fieldValue.defaultValue === 'string'
              ? { defaultValue: fieldValue.defaultValue }
              : {}),
            ...(options.length > 0 ? { options } : {}),
          });
        }
      }
    }
    let output: PluginNodeOutput | undefined;
    if (value.output !== undefined) {
      if (!value.output || typeof value.output !== 'object' || Array.isArray(value.output)) {
        errors.push(`nodes[${index}].output must be an object`);
      } else {
        const outputValue = value.output as Record<string, unknown>;
        const outputName = typeof outputValue.name === 'string' ? outputValue.name.trim() : '';
        if (!VARIABLE_PATTERN.test(outputName)) {
          errors.push(`nodes[${index}].output.name is invalid`);
        }
        const outputType =
          outputValue.type === 'table' || outputValue.type === 'string'
            ? outputValue.type
            : 'string';
        output = { name: outputName, type: outputType };
      }
    }
    nodes.push({
      id,
      name,
      actionId,
      ...(typeof value.description === 'string' ? { description: value.description } : {}),
      ...(typeof value.icon === 'string' ? { icon: value.icon } : {}),
      ...(fields.length > 0 ? { fields } : {}),
      ...(output ? { output } : {}),
    });
  }
  return nodes.length > 0 ? nodes : undefined;
}

/** Validate a plugin manifest before reviewing, signing or loading it. */
export function validatePluginManifest(input: unknown): PluginManifestValidation {
  const errors: string[] = [];
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { valid: false, errors: ['manifest must be an object'] };
  }
  const value = input as Record<string, unknown>;
  if (value.schemaVersion !== PLUGIN_MANIFEST_VERSION) {
    errors.push(`schemaVersion must be ${PLUGIN_MANIFEST_VERSION}`);
  }
  const id = typeof value.id === 'string' ? value.id.trim() : '';
  if (!ID_PATTERN.test(id) || id.length > 80) {
    errors.push('id must be 1-80 characters using letters, digits, dot, dash or underscore');
  }
  const name = typeof value.name === 'string' ? value.name.trim() : '';
  if (!name || name.length > 120) errors.push('name is required (max 120 characters)');
  const version = typeof value.version === 'string' ? value.version.trim() : '';
  if (!VERSION_PATTERN.test(version)) errors.push('version must be semver, for example 1.2.0');
  const entry = typeof value.entry === 'string' ? value.entry.trim() : '';
  if (!isSafeEntry(entry)) {
    errors.push('entry must be a relative path inside the plugin package');
  }
  const rawPermissions = value.permissions;
  const permissions: PluginPermission[] = [];
  if (!Array.isArray(rawPermissions)) {
    errors.push('permissions must be an array');
  } else {
    for (const item of rawPermissions) {
      if (typeof item !== 'string' || !PLUGIN_PERMISSIONS.includes(item as PluginPermission)) {
        errors.push(`unknown permission: ${String(item)}`);
        continue;
      }
      if (!permissions.includes(item as PluginPermission)) {
        permissions.push(item as PluginPermission);
      }
    }
  }
  if (value.minClientVersion !== undefined) {
    if (
      typeof value.minClientVersion !== 'string' ||
      !VERSION_PATTERN.test(value.minClientVersion.trim())
    ) {
      errors.push('minClientVersion must be semver when provided');
    }
  }
  if (value.description !== undefined && typeof value.description !== 'string') {
    errors.push('description must be a string');
  }
  if (value.signature !== undefined && typeof value.signature !== 'string') {
    errors.push('signature must be a string');
  }
  const nodes = validateNodes(value.nodes, errors);
  if (errors.length > 0) {
    return { valid: false, errors };
  }
  return {
    valid: true,
    errors: [],
    manifest: {
      schemaVersion: PLUGIN_MANIFEST_VERSION,
      id,
      name,
      version,
      entry,
      permissions,
      ...(typeof value.minClientVersion === 'string'
        ? { minClientVersion: value.minClientVersion.trim() }
        : {}),
      ...(typeof value.signature === 'string' ? { signature: value.signature } : {}),
      ...(typeof value.description === 'string' ? { description: value.description } : {}),
      ...(nodes ? { nodes } : {}),
    },
  };
}
