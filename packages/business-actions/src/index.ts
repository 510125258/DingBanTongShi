import type { RiskLevel } from '@dingbantongshi/workflow-schema';

export type BusinessActionTranslator = (key: string, values?: Record<string, unknown>) => string;

let actionTranslator: BusinessActionTranslator = (key) => key;

/** Injected by the desktop app so describe() follows the active language. */
export function setBusinessActionTranslator(translator: BusinessActionTranslator): void {
  actionTranslator = translator;
}

function translate(key: string, values?: Record<string, unknown>): string {
  return actionTranslator(key, values);
}

export type BusinessCategory =
  | 'browser'
  | 'browser-input'
  | 'browser-data'
  | 'desktop'
  | 'desktop-input'
  | 'mobile'
  | 'mobile-input'
  | 'data'
  | 'data-media'
  | 'file'
  | 'ocr'
  | 'logic'
  | 'logic-data'
  | 'integration'
  | 'integration-notify'
  | 'human'
  | 'ai'
  | 'code';

export type QuestionKind =
  | 'text'
  | 'path'
  | 'number'
  | 'select'
  | 'excelSheet'
  | 'excelSheets'
  | 'subflowIo'
  | 'httpRequestLine'
  | 'httpOptions'
  | 'jsonObject'
  | 'keyValueLines'
  | 'browserStorage'
  | 'tableVariable'
  | 'longText'
  | 'device'
  | 'app'
  | 'desktopApp'
  | 'desktopWindow';

export type PathPickerKind = 'file' | 'folder' | 'save' | 'any';

export interface BusinessQuestion {
  key: string;
  labelKey: string;
  kind: QuestionKind;
  /** Dialog to open for a path question; defaults to a file picker. */
  pathKind?: PathPickerKind;
  /** Allow choosing several files at once; answers are comma separated. */
  multiple?: boolean;
  placeholder?: string;
  placeholderKey?: string;
  help?: string;
  helpKey?: string;
  required?: boolean;
  options?: Array<{ value: string; label?: string; labelKey?: string }>;
  /** Common values offered by the text autocomplete without restricting input. */
  suggestions?: string[];
  defaultValue?: string;
}

export interface BusinessAction {
  id: string;
  nodeType: string;
  category: BusinessCategory;
  titleKey: string;
  icon: string;
  summaryKey: string;
  helpKey: string;
  risk: RiskLevel;
  questions: BusinessQuestion[];
  usesTable?: boolean;
  output?: {
    variableType: 'table' | 'string';
    defaultName: string;
  };
  buildParams(answers: Record<string, string>): Record<string, unknown>;
  describe(params: Record<string, unknown>): string;
}

export const CATEGORY_LABEL_KEYS: Record<BusinessCategory, string> = {
  browser: 'businessActions.categories.browser',
  'browser-input': 'businessActions.categories.browser-input',
  'browser-data': 'businessActions.categories.browser-data',
  desktop: 'businessActions.categories.desktop',
  'desktop-input': 'businessActions.categories.desktop-input',
  mobile: 'businessActions.categories.mobile',
  'mobile-input': 'businessActions.categories.mobile-input',
  data: 'businessActions.categories.data',
  'data-media': 'businessActions.categories.data-media',
  file: 'businessActions.categories.file',
  ocr: 'businessActions.categories.ocr',
  logic: 'businessActions.categories.logic',
  'logic-data': 'businessActions.categories.logic-data',
  integration: 'businessActions.categories.integration',
  'integration-notify': 'businessActions.categories.integration-notify',
  human: 'businessActions.categories.human',
  ai: 'businessActions.categories.ai',
  code: 'businessActions.categories.code',
};

export const CATEGORY_ORDER: BusinessCategory[] = [
  'browser',
  'browser-input',
  'browser-data',
  'desktop',
  'desktop-input',
  'mobile',
  'mobile-input',
  'data',
  'data-media',
  'file',
  'ocr',
  'logic',
  'logic-data',
  'code',
  'integration',
  'integration-notify',
  'human',
  'ai',
];

function value(answers: Record<string, string>, key: string): string {
  return (answers[key] ?? '').trim();
}

function optional(valueToAdd: string, key: string, result: Record<string, unknown>): void {
  if (valueToAdd) {
    result[key] = valueToAdd;
  }
}

const VARIABLE_REF = /^\{\{\s*[A-Za-z_][A-Za-z0-9_]*\s*\}\}$/;

/** Keep a {{variable}} reference intact; convert literal numeric answers. */
function numberOrVariable(
  answers: Record<string, string>,
  key: string,
  fallback: number,
  min = Number.NEGATIVE_INFINITY,
): number | string {
  const raw = value(answers, key);
  if (!raw) return fallback;
  if (VARIABLE_REF.test(raw)) return raw;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= min ? parsed : fallback;
}

/** Convert seconds to milliseconds, leaving variable references untouched. */
function numberOrVariableScaled(
  answers: Record<string, string>,
  key: string,
  fallback: number,
  multiplier: number,
  min = 0,
): number | string {
  const parsed = numberOrVariable(answers, key, fallback, min);
  return typeof parsed === 'string' ? parsed : parsed * multiplier;
}

/** Scale a number and apply a floor to the literal value only. */
function numberOrVariableScaledAtLeast(
  answers: Record<string, string>,
  key: string,
  fallback: number,
  multiplier: number,
  floor: number,
  min = 0,
): number | string {
  const parsed = numberOrVariable(answers, key, fallback, min);
  return typeof parsed === 'string' ? parsed : Math.max(floor, parsed * multiplier);
}

function selectValue(
  answers: Record<string, string>,
  key: string,
  fallback: string,
  allowed: string[],
): string {
  const selected = value(answers, key);
  if (VARIABLE_REF.test(selected)) return selected;
  return allowed.includes(selected) ? selected : fallback;
}

function deviceQuestion(): BusinessQuestion {
  return {
    key: 'device',
    labelKey: 'businessActions.common.device.label',
    kind: 'device',
    placeholderKey: 'businessActions.common.device.placeholder',
  };
}

function withDevice(
  params: Record<string, unknown>,
  answers: Record<string, string>,
): Record<string, unknown> {
  const device = value(answers, 'device');
  return device ? { ...params, device } : params;
}

function splitList(answers: Record<string, string>, key: string): string[] {
  return value(answers, key)
    .split(/[\n,，;；]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function mappingPair(answers: Record<string, string>, key: string): [string, string] {
  const text = value(answers, key);
  const separator = text.indexOf('=>');
  if (separator < 0) {
    return [text, ''];
  }
  return [text.slice(0, separator).trim(), text.slice(separator + 2).trim()];
}

function tableAnswer(text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed) return [];
  if (/^\{\{\s*[A-Za-z_][A-Za-z0-9_]*\s*\}\}$/.test(trimmed)) return trimmed;
  try {
    return JSON.parse(trimmed);
  } catch {
    return trimmed;
  }
}

function describeTarget(params: Record<string, unknown>): string {
  return typeof params.target === 'string'
    ? params.target
    : translate('businessActions.describeHelpers.describeTarget.1');
}

export const BUSINESS_ACTIONS: BusinessAction[] = [
  {
    id: 'browser-open',
    nodeType: 'browser.open',
    category: 'browser',
    titleKey: 'businessActions.browser-open.title',
    icon: '🌐',
    summaryKey: 'businessActions.browser-open.summary',
    helpKey: 'businessActions.browser-open.help',
    risk: 'low',
    questions: [
      {
        key: 'url',
        labelKey: 'businessActions.browser-open.questions.url.label',
        kind: 'text',
        placeholder: 'https://example.com',
        required: true,
      },
      {
        key: 'waitFor',
        labelKey: 'businessActions.browser-open.questions.waitfor.label',
        kind: 'text',
        placeholderKey: 'businessActions.browser-open.questions.waitfor.placeholder',
      },
    ],
    buildParams(answers) {
      const params: Record<string, unknown> = { url: value(answers, 'url') };
      optional(value(answers, 'waitFor'), 'waitFor', params);
      return params;
    },
    describe(params) {
      return translate('businessActions.browser-open.describe.1', {
        value: String(params.url ?? ''),
      });
    },
  },
  {
    id: 'browser-new-tab',
    nodeType: 'browser.newTab',
    category: 'browser',
    titleKey: 'businessActions.browser-new-tab.title',
    icon: '🆕',
    summaryKey: 'businessActions.browser-new-tab.summary',
    helpKey: 'businessActions.browser-new-tab.help',
    risk: 'low',
    questions: [
      {
        key: 'url',
        labelKey: 'businessActions.browser-new-tab.questions.url.label',
        kind: 'text',
        placeholderKey: 'businessActions.browser-new-tab.questions.url.placeholder',
      },
    ],
    buildParams(answers) {
      const params: Record<string, unknown> = {};
      optional(value(answers, 'url'), 'url', params);
      return params;
    },
    describe(params) {
      return params.url
        ? translate('businessActions.browser-new-tab.describe.1', { value: String(params.url) })
        : translate('businessActions.browser-new-tab.describe.2');
    },
  },
  {
    id: 'browser-switch-tab',
    nodeType: 'browser.switchTab',
    category: 'browser',
    titleKey: 'businessActions.browser-switch-tab.title',
    icon: '🗂️',
    summaryKey: 'businessActions.browser-switch-tab.summary',
    helpKey: 'businessActions.browser-switch-tab.help',
    risk: 'low',
    questions: [
      {
        key: 'target',
        labelKey: 'businessActions.browser-switch-tab.questions.target.label',
        kind: 'text',
        placeholderKey: 'businessActions.browser-switch-tab.questions.target.placeholder',
        required: true,
      },
      {
        key: 'timeoutMs',
        labelKey: 'businessActions.browser-switch-tab.questions.timeoutms.label',
        kind: 'number',
        defaultValue: '15',
      },
    ],
    buildParams(answers) {
      return {
        target: value(answers, 'target'),
        timeoutMs: numberOrVariableScaled(answers, 'timeoutMs', 15, 1000, 1),
      };
    },
    describe(params) {
      return translate('businessActions.browser-switch-tab.describe.1', {
        value: describeTarget(params),
      });
    },
  },
  {
    id: 'browser-close-tab',
    nodeType: 'browser.closeTab',
    category: 'browser',
    titleKey: 'businessActions.browser-close-tab.title',
    icon: '❌',
    summaryKey: 'businessActions.browser-close-tab.summary',
    helpKey: 'businessActions.browser-close-tab.help',
    risk: 'low',
    questions: [
      {
        key: 'target',
        labelKey: 'businessActions.browser-close-tab.questions.target.label',
        kind: 'text',
        placeholderKey: 'businessActions.browser-close-tab.questions.target.placeholder',
      },
    ],
    buildParams(answers) {
      const params: Record<string, unknown> = {};
      optional(value(answers, 'target'), 'target', params);
      return params;
    },
    describe(params) {
      return params.target
        ? translate('businessActions.browser-close-tab.describe.1', {
            value: String(params.target),
          })
        : translate('businessActions.browser-close-tab.describe.2');
    },
  },
  {
    id: 'browser-close',
    nodeType: 'browser.close',
    category: 'browser',
    titleKey: 'businessActions.browser-close.title',
    icon: '🚪',
    summaryKey: 'businessActions.browser-close.summary',
    helpKey: 'businessActions.browser-close.help',
    risk: 'low',
    questions: [],
    buildParams() {
      return {};
    },
    describe() {
      return translate('businessActions.browser-close.describe.1');
    },
  },
  {
    id: 'browser-click-popup',
    nodeType: 'browser.clickPopup',
    category: 'browser',
    titleKey: 'businessActions.browser-click-popup.title',
    icon: '🪟',
    summaryKey: 'businessActions.browser-click-popup.summary',
    helpKey: 'businessActions.browser-click-popup.help',
    risk: 'low',
    questions: [
      {
        key: 'target',
        labelKey: 'businessActions.browser-click-popup.questions.target.label',
        kind: 'text',
        placeholderKey: 'businessActions.browser-click-popup.questions.target.placeholder',
        required: true,
      },
      {
        key: 'timeoutMs',
        labelKey: 'businessActions.browser-click-popup.questions.timeoutms.label',
        kind: 'number',
        defaultValue: '10',
      },
    ],
    buildParams(answers) {
      return {
        target: value(answers, 'target'),
        timeoutMs: numberOrVariableScaled(answers, 'timeoutMs', 10, 1000, 1),
      };
    },
    describe(params) {
      return translate('businessActions.browser-click-popup.describe.1', {
        value: describeTarget(params),
      });
    },
  },
  {
    id: 'browser-switch-frame',
    nodeType: 'browser.switchFrame',
    category: 'browser',
    titleKey: 'businessActions.browser-switch-frame.title',
    icon: '🖼️',
    summaryKey: 'businessActions.browser-switch-frame.summary',
    helpKey: 'businessActions.browser-switch-frame.help',
    risk: 'low',
    questions: [
      {
        key: 'action',
        labelKey: 'businessActions.browser-switch-frame.questions.action.label',
        kind: 'select',
        defaultValue: 'enter',
        options: [
          {
            value: 'enter',
            labelKey: 'businessActions.browser-switch-frame.questions.action.options.enter',
          },
          {
            value: 'main',
            labelKey: 'businessActions.browser-switch-frame.questions.action.options.main',
          },
        ],
      },
      {
        key: 'frame',
        labelKey: 'businessActions.browser-switch-frame.questions.frame.label',
        kind: 'text',
        placeholderKey: 'businessActions.browser-switch-frame.questions.frame.placeholder',
      },
    ],
    buildParams(answers) {
      if (value(answers, 'action') === 'main') {
        return { reset: true };
      }
      return { frame: value(answers, 'frame') };
    },
    describe(params) {
      return params.reset
        ? translate('businessActions.browser-switch-frame.describe.1')
        : translate('businessActions.browser-switch-frame.describe.2', {
            value: String(params.frame ?? ''),
          });
    },
  },
  {
    id: 'browser-dialog',
    nodeType: 'browser.dialog',
    category: 'browser',
    titleKey: 'businessActions.browser-dialog.title',
    icon: '💬',
    summaryKey: 'businessActions.browser-dialog.summary',
    helpKey: 'businessActions.browser-dialog.help',
    risk: 'low',
    questions: [
      {
        key: 'action',
        labelKey: 'businessActions.browser-dialog.questions.action.label',
        kind: 'select',
        defaultValue: 'accept',
        options: [
          {
            value: 'accept',
            labelKey: 'businessActions.browser-dialog.questions.action.options.accept',
          },
          {
            value: 'dismiss',
            labelKey: 'businessActions.browser-dialog.questions.action.options.dismiss',
          },
        ],
      },
      {
        key: 'promptText',
        labelKey: 'businessActions.browser-dialog.questions.prompttext.label',
        kind: 'text',
        placeholderKey: 'businessActions.browser-dialog.questions.prompttext.placeholder',
      },
    ],
    buildParams(answers) {
      const params: Record<string, unknown> = { action: value(answers, 'action') || 'accept' };
      optional(value(answers, 'promptText'), 'promptText', params);
      return params;
    },
    describe(params) {
      return params.action === 'dismiss'
        ? translate('businessActions.browser-dialog.describe.1')
        : translate('businessActions.browser-dialog.describe.2');
    },
  },
  {
    id: 'browser-click',
    nodeType: 'browser.click',
    category: 'browser-input',
    titleKey: 'businessActions.browser-click.title',
    icon: '👆',
    summaryKey: 'businessActions.browser-click.summary',
    helpKey: 'businessActions.browser-click.help',
    risk: 'low',
    questions: [
      {
        key: 'target',
        labelKey: 'businessActions.browser-click.questions.target.label',
        kind: 'text',
        placeholderKey: 'businessActions.browser-click.questions.target.placeholder',
        required: true,
      },
      {
        key: 'button',
        labelKey: 'businessActions.browser-click.questions.button.label',
        kind: 'select',
        defaultValue: 'left',
        options: [
          {
            value: 'left',
            labelKey: 'businessActions.browser-click.questions.button.options.left',
          },
          {
            value: 'right',
            labelKey: 'businessActions.browser-click.questions.button.options.right',
          },
        ],
      },
    ],
    buildParams(answers) {
      return {
        target: value(answers, 'target'),
        button: selectValue(answers, 'button', 'left', ['left', 'right']),
      };
    },
    describe(params) {
      return translate('businessActions.browser-click.describe.1', {
        value: describeTarget(params),
      });
    },
  },
  {
    id: 'browser-type',
    nodeType: 'browser.type',
    category: 'browser-input',
    titleKey: 'businessActions.browser-type.title',
    icon: '⌨️',
    summaryKey: 'businessActions.browser-type.summary',
    helpKey: 'businessActions.browser-type.help',
    risk: 'low',
    questions: [
      {
        key: 'target',
        labelKey: 'businessActions.browser-type.questions.target.label',
        kind: 'text',
        placeholderKey: 'businessActions.browser-type.questions.target.placeholder',
        required: true,
      },
      {
        key: 'value',
        labelKey: 'businessActions.browser-type.questions.value.label',
        kind: 'text',
        placeholderKey: 'businessActions.browser-type.questions.value.placeholder',
        required: true,
      },
    ],
    buildParams(answers) {
      return { target: value(answers, 'target'), value: value(answers, 'value') };
    },
    describe(params) {
      return translate('businessActions.browser-type.describe.1', {
        value: describeTarget(params),
        value2: String(params.value ?? ''),
      });
    },
  },
  {
    id: 'browser-select',
    nodeType: 'browser.select',
    category: 'browser-input',
    titleKey: 'businessActions.browser-select.title',
    icon: '🔽',
    summaryKey: 'businessActions.browser-select.summary',
    helpKey: 'businessActions.browser-select.help',
    risk: 'low',
    questions: [
      {
        key: 'target',
        labelKey: 'businessActions.browser-select.questions.target.label',
        kind: 'text',
        placeholderKey: 'businessActions.browser-select.questions.target.placeholder',
        required: true,
      },
      {
        key: 'value',
        labelKey: 'businessActions.browser-select.questions.value.label',
        kind: 'text',
        placeholderKey: 'businessActions.browser-select.questions.value.placeholder',
        required: true,
      },
    ],
    buildParams(answers) {
      return { target: value(answers, 'target'), value: value(answers, 'value') };
    },
    describe(params) {
      return translate('businessActions.browser-select.describe.1', {
        value: describeTarget(params),
        value2: String(params.value ?? ''),
      });
    },
  },
  {
    id: 'browser-download',
    nodeType: 'browser.download',
    category: 'browser',
    titleKey: 'businessActions.browser-download.title',
    icon: '⬇️',
    summaryKey: 'businessActions.browser-download.summary',
    helpKey: 'businessActions.browser-download.help',
    risk: 'medium',
    questions: [
      {
        key: 'saveTo',
        labelKey: 'businessActions.browser-download.questions.saveto.label',
        kind: 'path',
        pathKind: 'save',
        placeholderKey: 'businessActions.browser-download.questions.saveto.placeholder',
        required: true,
      },
      {
        key: 'target',
        labelKey: 'businessActions.browser-download.questions.target.label',
        kind: 'text',
        placeholderKey: 'businessActions.browser-download.questions.target.placeholder',
      },
    ],
    buildParams(answers) {
      const params: Record<string, unknown> = { saveTo: value(answers, 'saveTo') };
      optional(value(answers, 'target'), 'target', params);
      return params;
    },
    describe(params) {
      return translate('businessActions.browser-download.describe.1', {
        value: String(params.saveTo ?? ''),
      });
    },
  },
  {
    id: 'browser-upload',
    nodeType: 'browser.upload',
    category: 'browser-input',
    titleKey: 'businessActions.browser-upload.title',
    icon: '⬆️',
    summaryKey: 'businessActions.browser-upload.summary',
    helpKey: 'businessActions.browser-upload.help',
    risk: 'medium',
    questions: [
      {
        key: 'target',
        labelKey: 'businessActions.browser-upload.questions.target.label',
        kind: 'text',
        placeholderKey: 'businessActions.browser-upload.questions.target.placeholder',
        required: true,
      },
      {
        key: 'files',
        labelKey: 'businessActions.browser-upload.questions.files.label',
        kind: 'path',
        pathKind: 'file',
        multiple: true,
        placeholderKey: 'businessActions.browser-upload.questions.files.placeholder',
        required: true,
      },
    ],
    buildParams(answers) {
      return { target: value(answers, 'target'), files: splitList(answers, 'files') };
    },
    describe(params) {
      const files = Array.isArray(params.files) ? params.files.join('、') : '';
      return translate('businessActions.browser-upload.describe.1', { files: files });
    },
  },
  {
    id: 'browser-read-table',
    nodeType: 'browser.readTable',
    category: 'browser-data',
    titleKey: 'businessActions.browser-read-table.title',
    icon: '📋',
    summaryKey: 'businessActions.browser-read-table.summary',
    helpKey: 'businessActions.browser-read-table.help',
    risk: 'low',
    questions: [
      {
        key: 'target',
        labelKey: 'businessActions.browser-read-table.questions.target.label',
        kind: 'text',
        placeholderKey: 'businessActions.browser-read-table.questions.target.placeholder',
        required: true,
      },
    ],
    output: { variableType: 'table', defaultName: 'table' },
    buildParams(answers) {
      return { target: value(answers, 'target'), output: 'table' };
    },
    describe() {
      return translate('businessActions.browser-read-table.describe.1');
    },
  },
  {
    id: 'browser-wait',
    nodeType: 'browser.wait',
    category: 'browser-data',
    titleKey: 'businessActions.browser-wait.title',
    icon: '⏳',
    summaryKey: 'businessActions.browser-wait.summary',
    helpKey: 'businessActions.browser-wait.help',
    risk: 'low',
    questions: [
      {
        key: 'target',
        labelKey: 'businessActions.browser-wait.questions.target.label',
        kind: 'text',
        placeholderKey: 'businessActions.browser-wait.questions.target.placeholder',
        required: true,
      },
      {
        key: 'timeoutMs',
        labelKey: 'businessActions.browser-wait.questions.timeoutms.label',
        kind: 'number',
        defaultValue: '15',
      },
    ],
    buildParams(answers) {
      return {
        for: 'text',
        text: value(answers, 'target'),
        timeoutMs: numberOrVariableScaled(answers, 'timeoutMs', 15, 1000, 1),
      };
    },
    describe(params) {
      return translate('businessActions.browser-wait.describe.1', {
        value: String(params.text ?? ''),
      });
    },
  },
  {
    id: 'desktop-window',
    nodeType: 'desktop.window',
    category: 'desktop',
    titleKey: 'businessActions.desktop-window.title',
    icon: '🪟',
    summaryKey: 'businessActions.desktop-window.summary',
    helpKey: 'businessActions.desktop-window.help',
    risk: 'low',
    questions: [
      {
        key: 'title',
        labelKey: 'businessActions.desktop-window.questions.title.label',
        kind: 'text',
        placeholderKey: 'businessActions.desktop-window.questions.title.placeholder',
        required: true,
      },
      {
        key: 'action',
        labelKey: 'businessActions.desktop-window.questions.action.label',
        kind: 'select',
        defaultValue: 'focus',
        options: [
          {
            value: 'focus',
            labelKey: 'businessActions.desktop-window.questions.action.options.focus',
          },
          {
            value: 'wait',
            labelKey: 'businessActions.desktop-window.questions.action.options.wait',
          },
          {
            value: 'maximize',
            labelKey: 'businessActions.desktop-window.questions.action.options.maximize',
          },
          {
            value: 'minimize',
            labelKey: 'businessActions.desktop-window.questions.action.options.minimize',
          },
          {
            value: 'restore',
            labelKey: 'businessActions.desktop-window.questions.action.options.restore',
          },
          {
            value: 'close',
            labelKey: 'businessActions.desktop-window.questions.action.options.close',
          },
          {
            value: 'move',
            labelKey: 'businessActions.desktop-window.questions.action.options.move',
          },
          {
            value: 'resize',
            labelKey: 'businessActions.desktop-window.questions.action.options.resize',
          },
        ],
      },
      {
        key: 'geometry',
        labelKey: 'businessActions.desktop-window.questions.geometry.label',
        kind: 'text',
        placeholderKey: 'businessActions.desktop-window.questions.geometry.placeholder',
      },
    ],
    buildParams(answers) {
      const action = selectValue(answers, 'action', 'focus', [
        'focus',
        'wait',
        'maximize',
        'minimize',
        'restore',
        'close',
        'move',
        'resize',
      ]);
      const params: Record<string, unknown> = { action, title: value(answers, 'title') };
      if (action === 'move' || action === 'resize') {
        const parts = value(answers, 'geometry')
          .split(/[,，]/)
          .map((part) => Number(part.trim()));
        if (action === 'move') {
          if (Number.isFinite(parts[0])) params.x = parts[0];
          if (Number.isFinite(parts[1])) params.y = parts[1];
        } else {
          if (Number.isFinite(parts[0])) params.width = parts[0];
          if (Number.isFinite(parts[1])) params.height = parts[1];
        }
      }
      return params;
    },
    describe(params) {
      const action = String(params.action ?? 'focus');
      if (action === 'close')
        return translate('businessActions.desktop-window.describe.1', {
          value: String(params.title ?? ''),
        });
      if (action === 'wait')
        return translate('businessActions.desktop-window.describe.2', {
          value: String(params.title ?? ''),
        });
      if (action === 'maximize')
        return translate('businessActions.desktop-window.describe.3', {
          value: String(params.title ?? ''),
        });
      if (action === 'minimize')
        return translate('businessActions.desktop-window.describe.4', {
          value: String(params.title ?? ''),
        });
      if (action === 'restore')
        return translate('businessActions.desktop-window.describe.5', {
          value: String(params.title ?? ''),
        });
      if (action === 'move')
        return translate('businessActions.desktop-window.describe.7', {
          value: String(params.title ?? ''),
          value2: `${String(params.x ?? '')},${String(params.y ?? '')}`,
        });
      if (action === 'resize')
        return translate('businessActions.desktop-window.describe.8', {
          value: String(params.title ?? ''),
          value2: `${String(params.width ?? '')}×${String(params.height ?? '')}`,
        });
      return translate('businessActions.desktop-window.describe.6', {
        value: String(params.title ?? ''),
      });
    },
  },
  {
    id: 'desktop-click',
    nodeType: 'desktop.click',
    category: 'desktop-input',
    titleKey: 'businessActions.desktop-click.title',
    icon: '🖱️',
    summaryKey: 'businessActions.desktop-click.summary',
    helpKey: 'businessActions.desktop-click.help',
    risk: 'low',
    questions: [
      {
        key: 'window',
        labelKey: 'businessActions.desktop-click.questions.window.label',
        kind: 'desktopWindow',
        placeholderKey: 'businessActions.desktop-click.questions.window.placeholder',
        required: true,
      },
      {
        key: 'target',
        labelKey: 'businessActions.desktop-click.questions.target.label',
        kind: 'text',
        placeholderKey: 'businessActions.desktop-click.questions.target.placeholder',
        required: true,
      },
    ],
    buildParams(answers) {
      return { target: value(answers, 'target'), window: value(answers, 'window') };
    },
    describe(params) {
      return translate('businessActions.desktop-click.describe.1', {
        value: String(params.window ?? ''),
        value2: describeTarget(params),
      });
    },
  },
  {
    id: 'desktop-double-click',
    nodeType: 'desktop.doubleClick',
    category: 'desktop-input',
    titleKey: 'businessActions.desktop-double-click.title',
    icon: '🖱️',
    summaryKey: 'businessActions.desktop-double-click.summary',
    helpKey: 'businessActions.desktop-double-click.help',
    risk: 'low',
    questions: [
      {
        key: 'window',
        labelKey: 'businessActions.desktop-double-click.questions.window.label',
        kind: 'desktopWindow',
        placeholderKey: 'businessActions.desktop-double-click.questions.window.placeholder',
        required: true,
      },
      {
        key: 'target',
        labelKey: 'businessActions.desktop-double-click.questions.target.label',
        kind: 'text',
        placeholderKey: 'businessActions.desktop-double-click.questions.target.placeholder',
        required: true,
      },
    ],
    buildParams(answers) {
      return { target: value(answers, 'target'), window: value(answers, 'window') };
    },
    describe(params) {
      return translate('businessActions.desktop-double-click.describe.1', {
        value: String(params.window ?? ''),
        value2: describeTarget(params),
      });
    },
  },
  {
    id: 'desktop-right-click',
    nodeType: 'desktop.rightClick',
    category: 'desktop-input',
    titleKey: 'businessActions.desktop-right-click.title',
    icon: '🖱️',
    summaryKey: 'businessActions.desktop-right-click.summary',
    helpKey: 'businessActions.desktop-right-click.help',
    risk: 'low',
    questions: [
      {
        key: 'window',
        labelKey: 'businessActions.desktop-right-click.questions.window.label',
        kind: 'desktopWindow',
        placeholderKey: 'businessActions.desktop-right-click.questions.window.placeholder',
        required: true,
      },
      {
        key: 'target',
        labelKey: 'businessActions.desktop-right-click.questions.target.label',
        kind: 'text',
        placeholderKey: 'businessActions.desktop-right-click.questions.target.placeholder',
        required: true,
      },
    ],
    buildParams(answers) {
      return { target: value(answers, 'target'), window: value(answers, 'window') };
    },
    describe(params) {
      return translate('businessActions.desktop-right-click.describe.1', {
        value: String(params.window ?? ''),
        value2: describeTarget(params),
      });
    },
  },
  {
    id: 'desktop-scroll',
    nodeType: 'desktop.scroll',
    category: 'desktop-input',
    titleKey: 'businessActions.desktop-scroll.title',
    icon: '🖲️',
    summaryKey: 'businessActions.desktop-scroll.summary',
    helpKey: 'businessActions.desktop-scroll.help',
    risk: 'low',
    questions: [
      {
        key: 'window',
        labelKey: 'businessActions.desktop-scroll.questions.window.label',
        kind: 'desktopWindow',
        placeholderKey: 'businessActions.desktop-scroll.questions.window.placeholder',
        required: true,
      },
      {
        key: 'delta',
        labelKey: 'businessActions.desktop-scroll.questions.delta.label',
        kind: 'text',
        defaultValue: '-3',
        placeholderKey: 'businessActions.desktop-scroll.questions.delta.placeholder',
      },
    ],
    buildParams(answers) {
      const params: Record<string, unknown> = {
        window: value(answers, 'window'),
        delta: numberOrVariable(answers, 'delta', -3),
      };
      optional(value(answers, 'target'), 'target', params);
      return params;
    },
    describe(params) {
      const delta = Number(params.delta ?? 0);
      return translate('businessActions.desktop-scroll.describe.1', {
        value: String(params.window ?? ''),
        value2:
          delta > 0
            ? translate('businessActions.desktop-scroll.describe.2')
            : translate('businessActions.desktop-scroll.describe.3'),
        value3: Math.abs(delta),
      });
    },
  },
  {
    id: 'desktop-drag',
    nodeType: 'desktop.drag',
    category: 'desktop-input',
    titleKey: 'businessActions.desktop-drag.title',
    icon: '✋',
    summaryKey: 'businessActions.desktop-drag.summary',
    helpKey: 'businessActions.desktop-drag.help',
    risk: 'low',
    questions: [
      {
        key: 'window',
        labelKey: 'businessActions.desktop-drag.questions.window.label',
        kind: 'desktopWindow',
        placeholderKey: 'businessActions.desktop-drag.questions.window.placeholder',
        required: true,
      },
      {
        key: 'target',
        labelKey: 'businessActions.desktop-drag.questions.target.label',
        kind: 'text',
        placeholderKey: 'businessActions.desktop-drag.questions.target.placeholder',
        required: true,
      },
    ],
    buildParams(answers) {
      return {
        window: value(answers, 'window'),
        target: value(answers, 'target'),
        dx: numberOrVariable(answers, 'dx', 100),
        dy: numberOrVariable(answers, 'dy', 0),
      };
    },
    describe(params) {
      return translate('businessActions.desktop-drag.describe.1', {
        value: String(params.window ?? ''),
        value2: describeTarget(params),
      });
    },
  },
  {
    id: 'desktop-type',
    nodeType: 'desktop.type',
    category: 'desktop-input',
    titleKey: 'businessActions.desktop-type.title',
    icon: '⌨️',
    summaryKey: 'businessActions.desktop-type.summary',
    helpKey: 'businessActions.desktop-type.help',
    risk: 'low',
    questions: [
      {
        key: 'window',
        labelKey: 'businessActions.desktop-type.questions.window.label',
        kind: 'desktopWindow',
        placeholderKey: 'businessActions.desktop-type.questions.window.placeholder',
        required: true,
      },
      {
        key: 'target',
        labelKey: 'businessActions.desktop-type.questions.target.label',
        kind: 'text',
        placeholderKey: 'businessActions.desktop-type.questions.target.placeholder',
        required: true,
      },
      {
        key: 'value',
        labelKey: 'businessActions.desktop-type.questions.value.label',
        kind: 'longText',
        placeholderKey: 'businessActions.desktop-type.questions.value.placeholder',
        required: true,
      },
    ],
    buildParams(answers) {
      return {
        target: value(answers, 'target'),
        value: value(answers, 'value'),
        window: value(answers, 'window'),
      };
    },
    describe(params) {
      return translate('businessActions.desktop-type.describe.1', {
        value: String(params.window ?? ''),
      });
    },
  },
  {
    id: 'desktop-launch-app',
    nodeType: 'desktop.launchApp',
    category: 'desktop',
    titleKey: 'businessActions.desktop-launch-app.title',
    icon: '🚀',
    summaryKey: 'businessActions.desktop-launch-app.summary',
    helpKey: 'businessActions.desktop-launch-app.help',
    risk: 'medium',
    questions: [
      {
        key: 'path',
        labelKey: 'businessActions.desktop-launch-app.questions.path.label',
        kind: 'desktopApp',
        placeholderKey: 'businessActions.desktop-launch-app.questions.path.placeholder',
        required: true,
      },
    ],
    buildParams(answers) {
      return { path: value(answers, 'path') };
    },
    describe(params) {
      return translate('businessActions.desktop-launch-app.describe.1', {
        value: String(params.path ?? ''),
      });
    },
  },
  {
    id: 'desktop-open',
    nodeType: 'desktop.open',
    category: 'desktop',
    titleKey: 'businessActions.desktop-open.title',
    icon: '📂',
    summaryKey: 'businessActions.desktop-open.summary',
    helpKey: 'businessActions.desktop-open.help',
    risk: 'low',
    questions: [
      {
        key: 'path',
        labelKey: 'businessActions.desktop-open.questions.path.label',
        kind: 'path',
        pathKind: 'any',
        placeholderKey: 'businessActions.desktop-open.questions.path.placeholder',
        required: true,
      },
    ],
    buildParams(answers) {
      return { path: value(answers, 'path') };
    },
    describe(params) {
      return translate('businessActions.desktop-open.describe.1', {
        value: String(params.path ?? ''),
      });
    },
  },
  {
    id: 'desktop-keys',
    nodeType: 'desktop.keys',
    category: 'desktop-input',
    titleKey: 'businessActions.desktop-keys.title',
    icon: '⌨',
    summaryKey: 'businessActions.desktop-keys.summary',
    helpKey: 'businessActions.desktop-keys.help',
    risk: 'low',
    questions: [
      {
        key: 'window',
        labelKey: 'businessActions.desktop-keys.questions.window.label',
        kind: 'desktopWindow',
        placeholderKey: 'businessActions.desktop-keys.questions.window.placeholder',
        required: true,
      },
      {
        key: 'keys',
        labelKey: 'businessActions.desktop-keys.questions.keys.label',
        kind: 'text',
        placeholderKey: 'businessActions.desktop-keys.questions.keys.placeholder',
        suggestions: ['Enter', 'Tab', 'Escape', 'Ctrl+A', 'Ctrl+C', 'Ctrl+V', 'Ctrl+S', 'Alt+F4'],
        required: true,
      },
    ],
    buildParams(answers) {
      return {
        keys: value(answers, 'keys'),
        window: value(answers, 'window'),
      };
    },
    describe(params) {
      return translate('businessActions.desktop-keys.describe.1', {
        value: String(params.window ?? ''),
        value2: String(params.keys ?? ''),
      });
    },
  },
  {
    id: 'excel-read',
    nodeType: 'data.excel.read',
    category: 'data',
    titleKey: 'businessActions.excel-read.title',
    icon: '📗',
    summaryKey: 'businessActions.excel-read.summary',
    helpKey: 'businessActions.excel-read.help',
    risk: 'low',
    questions: [
      {
        key: 'path',
        labelKey: 'businessActions.excel-read.questions.path.label',
        kind: 'path',
        pathKind: 'file',
        placeholderKey: 'businessActions.excel-read.questions.path.placeholder',
        required: true,
      },
      {
        key: 'sheet',
        labelKey: 'businessActions.excel-read.questions.sheet.label',
        kind: 'excelSheet',
        placeholderKey: 'businessActions.excel-read.questions.sheet.placeholder',
      },
    ],
    output: { variableType: 'table', defaultName: 'excel' },
    buildParams(answers) {
      const params: Record<string, unknown> = {
        path: value(answers, 'path'),
        output: 'excel',
      };
      optional(value(answers, 'sheet'), 'sheet', params);
      return params;
    },
    describe(params) {
      return translate('businessActions.excel-read.describe.1', {
        value: String(params.path ?? ''),
      });
    },
  },
  {
    id: 'excel-write',
    nodeType: 'data.excel.write',
    category: 'data',
    titleKey: 'businessActions.excel-write.title',
    icon: '📘',
    summaryKey: 'businessActions.excel-write.summary',
    helpKey: 'businessActions.excel-write.help',
    risk: 'high',
    questions: [
      {
        key: 'table',
        labelKey: 'businessActions.excel-write.questions.table.label',
        kind: 'tableVariable',
        placeholder: '{{tableResult_2}}',
        required: true,
      },
      {
        key: 'path',
        labelKey: 'businessActions.excel-write.questions.path.label',
        kind: 'path',
        pathKind: 'save',
        placeholderKey: 'businessActions.excel-write.questions.path.placeholder',
        required: true,
      },
      {
        key: 'sheet',
        labelKey: 'businessActions.excel-write.questions.sheet.label',
        kind: 'excelSheet',
        defaultValue: 'Sheet1',
        placeholder: 'Sheet1',
      },
    ],
    usesTable: true,
    buildParams(answers) {
      return {
        path: value(answers, 'path'),
        sheet: value(answers, 'sheet') || 'Sheet1',
        values: value(answers, 'table'),
      };
    },
    describe(params) {
      return translate('businessActions.excel-write.describe.1', {
        value: String(params.path ?? ''),
      });
    },
  },
  {
    id: 'excel-append',
    nodeType: 'data.excel.append',
    category: 'data',
    titleKey: 'businessActions.excel-append.title',
    icon: '➕',
    summaryKey: 'businessActions.excel-append.summary',
    helpKey: 'businessActions.excel-append.help',
    risk: 'high',
    questions: [
      {
        key: 'table',
        labelKey: 'businessActions.excel-append.questions.table.label',
        kind: 'tableVariable',
        placeholder: '{{tableResult_2}}',
        required: true,
      },
      {
        key: 'path',
        labelKey: 'businessActions.excel-append.questions.path.label',
        kind: 'path',
        pathKind: 'save',
        placeholderKey: 'businessActions.excel-append.questions.path.placeholder',
        required: true,
      },
      {
        key: 'sheet',
        labelKey: 'businessActions.excel-append.questions.sheet.label',
        kind: 'excelSheet',
        defaultValue: 'Sheet1',
        placeholder: 'Sheet1',
      },
    ],
    usesTable: true,
    buildParams(answers) {
      return {
        path: value(answers, 'path'),
        sheet: value(answers, 'sheet') || 'Sheet1',
        values: value(answers, 'table'),
      };
    },
    describe(params) {
      return translate('businessActions.excel-append.describe.1', {
        value: String(params.path ?? ''),
      });
    },
  },
  {
    id: 'csv-read',
    nodeType: 'data.csv.read',
    category: 'data',
    titleKey: 'businessActions.csv-read.title',
    icon: '📄',
    summaryKey: 'businessActions.csv-read.summary',
    helpKey: 'businessActions.csv-read.help',
    risk: 'low',
    questions: [
      {
        key: 'path',
        labelKey: 'businessActions.csv-read.questions.path.label',
        kind: 'path',
        pathKind: 'file',
        placeholderKey: 'businessActions.csv-read.questions.path.placeholder',
        required: true,
      },
    ],
    output: { variableType: 'table', defaultName: 'csv' },
    buildParams(answers) {
      return { path: value(answers, 'path'), output: 'csv' };
    },
    describe(params) {
      return translate('businessActions.csv-read.describe.1', { value: String(params.path ?? '') });
    },
  },
  {
    id: 'excel-create',
    nodeType: 'data.excel.create',
    category: 'data',
    titleKey: 'businessActions.excel-create.title',
    icon: '📚',
    summaryKey: 'businessActions.excel-create.summary',
    helpKey: 'businessActions.excel-create.help',
    risk: 'medium',
    questions: [
      {
        key: 'path',
        labelKey: 'businessActions.excel-create.questions.path.label',
        kind: 'path',
        pathKind: 'save',
        placeholderKey: 'businessActions.excel-create.questions.path.placeholder',
        required: true,
      },
      {
        key: 'sheets',
        labelKey: 'businessActions.excel-create.questions.sheets.label',
        kind: 'excelSheets',
        placeholder: 'Orders={{orders}};Summary={{summary}}',
        required: true,
      },
    ],
    buildParams(answers) {
      const sheets: Record<string, string> = {};
      for (const pair of value(answers, 'sheets').split(/[;；\n]/)) {
        const separator = pair.indexOf('=');
        if (separator > 0) {
          sheets[pair.slice(0, separator).trim()] = pair.slice(separator + 1).trim();
        }
      }
      return { path: value(answers, 'path'), sheets };
    },
    describe(params) {
      const count =
        params.sheets && typeof params.sheets === 'object' ? Object.keys(params.sheets).length : 0;
      return translate('businessActions.excel-create.describe.1', {
        count: count,
        value: String(params.path ?? ''),
      });
    },
  },
  {
    id: 'excel-format',
    nodeType: 'data.excel.format',
    category: 'data',
    titleKey: 'businessActions.excel-format.title',
    icon: '🎨',
    summaryKey: 'businessActions.excel-format.summary',
    helpKey: 'businessActions.excel-format.help',
    risk: 'medium',
    questions: [
      {
        key: 'path',
        labelKey: 'businessActions.excel-format.questions.path.label',
        kind: 'path',
        pathKind: 'file',
        placeholderKey: 'businessActions.excel-format.questions.path.placeholder',
        required: true,
      },
      {
        key: 'format',
        labelKey: 'businessActions.excel-format.questions.format.label',
        kind: 'longText',
        placeholder: 'A1:C1|@|FFF2CC|000000',
        required: true,
      },
    ],
    buildParams(answers) {
      const [range = 'A1', numberFormat = '', fillColor = '', fontColor = ''] = value(
        answers,
        'format',
      ).split('|');
      const params: Record<string, unknown> = { path: value(answers, 'path'), range };
      optional(numberFormat.trim(), 'numberFormat', params);
      optional(fillColor.trim(), 'fillColor', params);
      optional(fontColor.trim(), 'fontColor', params);
      return params;
    },
    describe(params) {
      return translate('businessActions.excel-format.describe.1', {
        value: String(params.range ?? ''),
      });
    },
  },
  {
    id: 'excel-template',
    nodeType: 'data.excel.template',
    category: 'data',
    titleKey: 'businessActions.excel-template.title',
    icon: '🧩',
    summaryKey: 'businessActions.excel-template.summary',
    helpKey: 'businessActions.excel-template.help',
    risk: 'medium',
    questions: [
      {
        key: 'template',
        labelKey: 'businessActions.excel-template.questions.template.label',
        kind: 'text',
        placeholderKey: 'businessActions.excel-template.questions.template.placeholder',
        required: true,
      },
      {
        key: 'target',
        labelKey: 'businessActions.excel-template.questions.target.label',
        kind: 'text',
        placeholderKey: 'businessActions.excel-template.questions.target.placeholder',
        required: true,
      },
    ],
    buildParams(answers) {
      const templateParts = value(answers, 'template').split('|');
      const targetParts = value(answers, 'target').split('|');
      return {
        templatePath: (templateParts[0] ?? '').trim(),
        templateSheet: (templateParts[1] ?? '').trim() || 'Sheet1',
        templateRange: (templateParts[2] ?? '').trim() || 'A1',
        path: (targetParts[0] ?? '').trim(),
        sheet: (targetParts[1] ?? '').trim() || 'Sheet1',
        range: (targetParts[2] ?? '').trim() || 'A1',
        includeValues: value(answers, 'includeValues') === 'true',
        copyLayout: value(answers, 'copyLayout') !== 'false',
        copyMerged: value(answers, 'copyMerged') !== 'false',
        copyConditional: value(answers, 'copyConditional') !== 'false',
      };
    },
    describe(params) {
      return translate('businessActions.excel-template.describe.1', {
        value: String(params.templateRange ?? ''),
        value2: String(params.range ?? ''),
      });
    },
  },
  {
    id: 'csv-append',
    nodeType: 'data.csv.append',
    category: 'data',
    titleKey: 'businessActions.csv-append.title',
    icon: '➕',
    summaryKey: 'businessActions.csv-append.summary',
    helpKey: 'businessActions.csv-append.help',
    risk: 'high',
    questions: [
      {
        key: 'table',
        labelKey: 'businessActions.csv-append.questions.table.label',
        kind: 'tableVariable',
        placeholder: '{{tableResult_2}}',
        required: true,
      },
      {
        key: 'path',
        labelKey: 'businessActions.csv-append.questions.path.label',
        kind: 'path',
        pathKind: 'save',
        placeholderKey: 'businessActions.csv-append.questions.path.placeholder',
        required: true,
      },
      {
        key: 'encoding',
        labelKey: 'businessActions.csv-append.questions.encoding.label',
        kind: 'select',
        defaultValue: 'utf-8',
        options: [
          { value: 'utf-8', label: 'UTF-8' },
          { value: 'gbk', label: 'GBK' },
        ],
      },
    ],
    usesTable: true,
    buildParams(answers) {
      return {
        path: value(answers, 'path'),
        values: value(answers, 'table'),
        encoding: selectValue(answers, 'encoding', 'utf-8', ['utf-8', 'gbk']),
      };
    },
    describe(params) {
      return translate('businessActions.csv-append.describe.1', {
        value: String(params.path ?? ''),
      });
    },
  },
  {
    id: 'csv-write',
    nodeType: 'data.csv.write',
    category: 'data',
    titleKey: 'businessActions.csv-write.title',
    icon: '📑',
    summaryKey: 'businessActions.csv-write.summary',
    helpKey: 'businessActions.csv-write.help',
    risk: 'high',
    questions: [
      {
        key: 'table',
        labelKey: 'businessActions.csv-write.questions.table.label',
        kind: 'tableVariable',
        placeholder: '{{tableResult_2}}',
        required: true,
      },
      {
        key: 'path',
        labelKey: 'businessActions.csv-write.questions.path.label',
        kind: 'path',
        pathKind: 'save',
        placeholderKey: 'businessActions.csv-write.questions.path.placeholder',
        required: true,
      },
      {
        key: 'encoding',
        labelKey: 'businessActions.csv-write.questions.encoding.label',
        kind: 'select',
        defaultValue: 'utf-8-sig',
        options: [
          {
            value: 'utf-8-sig',
            labelKey: 'businessActions.csv-write.questions.encoding.options.utf-8-sig',
          },
          { value: 'gbk', labelKey: 'businessActions.csv-write.questions.encoding.options.gbk' },
        ],
      },
    ],
    usesTable: true,
    buildParams(answers) {
      return {
        path: value(answers, 'path'),
        values: value(answers, 'table'),
        encoding: selectValue(answers, 'encoding', 'utf-8-sig', ['utf-8-sig', 'gbk']),
      };
    },
    describe(params) {
      return translate('businessActions.csv-write.describe.1', {
        value: String(params.path ?? ''),
      });
    },
  },
  {
    id: 'table-transform',
    nodeType: 'data.table',
    category: 'data',
    titleKey: 'businessActions.table-transform.title',
    icon: '🧮',
    summaryKey: 'businessActions.table-transform.summary',
    helpKey: 'businessActions.table-transform.help',
    risk: 'low',
    output: { variableType: 'table', defaultName: 'tableResult' },
    questions: [
      {
        key: 'operation',
        labelKey: 'businessActions.table-transform.questions.operation.label',
        kind: 'select',
        defaultValue: 'dedupe',
        options: [
          {
            value: 'dedupe',
            labelKey: 'businessActions.table-transform.questions.operation.options.dedupe',
          },
          {
            value: 'rename',
            labelKey: 'businessActions.table-transform.questions.operation.options.rename',
          },
          {
            value: 'validate',
            labelKey: 'businessActions.table-transform.questions.operation.options.validate',
          },
        ],
      },
      {
        key: 'input',
        labelKey: 'businessActions.table-transform.questions.input.label',
        kind: 'longText',
        placeholder: '{{orders}}|1|nonEmpty',
        required: true,
      },
    ],
    buildParams(answers) {
      const [rows = '', column = '1', extra = ''] = value(answers, 'input').split('|');
      const operation = selectValue(answers, 'operation', 'dedupe', [
        'dedupe',
        'rename',
        'validate',
      ]);
      const params: Record<string, unknown> = {
        rows,
        operation,
        output: 'tableResult',
      };
      if (operation === 'rename') {
        params.columns = extra
          .split(/[,，]/)
          .map((item) => item.trim())
          .filter(Boolean);
      } else {
        params.columnIndex = Math.max(0, (Number(column) || 1) - 1);
        if (operation === 'validate') params.rule = extra.trim() || 'nonEmpty';
      }
      return params;
    },
    describe(params) {
      return translate('businessActions.table-transform.describe.1', {
        value: String(params.operation ?? 'dedupe'),
      });
    },
  },
  {
    id: 'table-delete-rows',
    nodeType: 'data.deleteRows',
    category: 'data',
    titleKey: 'businessActions.table-delete-rows.title',
    icon: '✂️',
    summaryKey: 'businessActions.table-delete-rows.summary',
    helpKey: 'businessActions.table-delete-rows.help',
    risk: 'low',
    output: { variableType: 'table', defaultName: 'tableResult' },
    questions: [
      {
        key: 'table',
        labelKey: 'businessActions.table-delete-rows.questions.table.label',
        kind: 'tableVariable',
        placeholder: '{{excel_1}}',
        required: true,
      },
      {
        key: 'startRow',
        labelKey: 'businessActions.table-delete-rows.questions.startrow.label',
        kind: 'number',
        defaultValue: '2',
        required: true,
      },
      {
        key: 'count',
        labelKey: 'businessActions.table-delete-rows.questions.count.label',
        kind: 'number',
        defaultValue: '1',
        required: true,
      },
    ],
    buildParams(answers) {
      return {
        table: tableAnswer(value(answers, 'table')),
        startRow: numberOrVariable(answers, 'startRow', 2, 1),
        count: numberOrVariable(answers, 'count', 1, 1),
        output: 'tableResult',
      };
    },
    describe(params) {
      return translate('businessActions.table-delete-rows.describe.1', {
        value2: String(params.startRow ?? 2),
        value3: String(params.count ?? 1),
      });
    },
  },
  {
    id: 'table-update-cell',
    nodeType: 'data.updateCell',
    category: 'data',
    titleKey: 'businessActions.table-update-cell.title',
    icon: '✏️',
    summaryKey: 'businessActions.table-update-cell.summary',
    helpKey: 'businessActions.table-update-cell.help',
    risk: 'low',
    output: { variableType: 'table', defaultName: 'tableResult' },
    questions: [
      {
        key: 'table',
        labelKey: 'businessActions.table-update-cell.questions.table.label',
        kind: 'tableVariable',
        placeholder: '{{excel_1}}',
        required: true,
      },
      {
        key: 'row',
        labelKey: 'businessActions.table-update-cell.questions.row.label',
        kind: 'number',
        defaultValue: '2',
        required: true,
      },
      {
        key: 'columnIndex',
        labelKey: 'businessActions.table-update-cell.questions.columnindex.label',
        kind: 'number',
        defaultValue: '0',
        required: true,
      },
      {
        key: 'value',
        labelKey: 'businessActions.table-update-cell.questions.value.label',
        kind: 'text',
        placeholder: '已发货',
      },
    ],
    buildParams(answers) {
      return {
        table: tableAnswer(value(answers, 'table')),
        row: numberOrVariable(answers, 'row', 2, 1),
        columnIndex: numberOrVariable(answers, 'columnIndex', 0, 0),
        value: value(answers, 'value'),
        output: 'tableResult',
      };
    },
    describe(params) {
      return translate('businessActions.table-update-cell.describe.1', {
        value2: String(params.row ?? 2),
        value3: String(Number(params.columnIndex ?? 0) + 1),
      });
    },
  },
  {
    id: 'xml-get',
    nodeType: 'data.xmlGet',
    category: 'data',
    titleKey: 'businessActions.xml-get.title',
    icon: '🧩',
    summaryKey: 'businessActions.xml-get.summary',
    helpKey: 'businessActions.xml-get.help',
    risk: 'low',
    output: { variableType: 'string', defaultName: 'xmlValue' },
    questions: [
      {
        key: 'source',
        labelKey: 'businessActions.xml-get.questions.source.label',
        kind: 'longText',
        placeholderKey: 'businessActions.xml-get.questions.source.placeholder',
        required: true,
      },
      {
        key: 'path',
        labelKey: 'businessActions.xml-get.questions.path.label',
        kind: 'text',
        placeholderKey: 'businessActions.xml-get.questions.path.placeholder',
      },
    ],
    buildParams(answers) {
      return {
        source: value(answers, 'source'),
        path: value(answers, 'path'),
        output: 'xmlValue',
      };
    },
    describe(params) {
      return translate('businessActions.xml-get.describe.1', { value: String(params.path || '/') });
    },
  },
  {
    id: 'qr-generate',
    nodeType: 'data.qr.generate',
    category: 'data-media',
    titleKey: 'businessActions.qr-generate.title',
    icon: '🔳',
    summaryKey: 'businessActions.qr-generate.summary',
    helpKey: 'businessActions.qr-generate.help',
    risk: 'low',
    questions: [
      {
        key: 'text',
        labelKey: 'businessActions.qr-generate.questions.text.label',
        kind: 'longText',
        placeholderKey: 'businessActions.qr-generate.questions.text.placeholder',
        required: true,
      },
      {
        key: 'path',
        labelKey: 'businessActions.qr-generate.questions.path.label',
        kind: 'path',
        pathKind: 'save',
        placeholderKey: 'businessActions.qr-generate.questions.path.placeholder',
        required: true,
      },
    ],
    buildParams(answers) {
      return {
        text: value(answers, 'text'),
        path: value(answers, 'path'),
        size: 512,
        errorCorrection: 'M',
        overwrite: true,
      };
    },
    describe(params) {
      return translate('businessActions.qr-generate.describe.1', {
        value: String(params.path ?? ''),
      });
    },
  },
  {
    id: 'file-copy',
    nodeType: 'file.copy',
    category: 'file',
    titleKey: 'businessActions.file-copy.title',
    icon: '📁',
    summaryKey: 'businessActions.file-copy.summary',
    helpKey: 'businessActions.file-copy.help',
    risk: 'medium',
    questions: [
      {
        key: 'from',
        labelKey: 'businessActions.file-copy.questions.from.label',
        kind: 'path',
        pathKind: 'file',
        placeholderKey: 'businessActions.file-copy.questions.from.placeholder',
        required: true,
      },
      {
        key: 'to',
        labelKey: 'businessActions.file-copy.questions.to.label',
        kind: 'path',
        pathKind: 'save',
        placeholderKey: 'businessActions.file-copy.questions.to.placeholder',
        required: true,
      },
    ],
    buildParams(answers) {
      return { from: value(answers, 'from'), to: value(answers, 'to'), overwrite: true };
    },
    describe(params) {
      return translate('businessActions.file-copy.describe.1', { value: String(params.to ?? '') });
    },
  },
  {
    id: 'file-move',
    nodeType: 'file.move',
    category: 'file',
    titleKey: 'businessActions.file-move.title',
    icon: '📦',
    summaryKey: 'businessActions.file-move.summary',
    helpKey: 'businessActions.file-move.help',
    risk: 'high',
    questions: [
      {
        key: 'from',
        labelKey: 'businessActions.file-move.questions.from.label',
        kind: 'path',
        pathKind: 'file',
        placeholderKey: 'businessActions.file-move.questions.from.placeholder',
        required: true,
      },
      {
        key: 'to',
        labelKey: 'businessActions.file-move.questions.to.label',
        kind: 'path',
        pathKind: 'save',
        placeholderKey: 'businessActions.file-move.questions.to.placeholder',
        required: true,
      },
    ],
    buildParams(answers) {
      return { from: value(answers, 'from'), to: value(answers, 'to'), overwrite: true };
    },
    describe(params) {
      return translate('businessActions.file-move.describe.1', { value: String(params.to ?? '') });
    },
  },
  {
    id: 'file-archive',
    nodeType: 'file.archive',
    category: 'file',
    titleKey: 'businessActions.file-archive.title',
    icon: '🗂️',
    summaryKey: 'businessActions.file-archive.summary',
    helpKey: 'businessActions.file-archive.help',
    risk: 'high',
    questions: [
      {
        key: 'path',
        labelKey: 'businessActions.file-archive.questions.path.label',
        kind: 'path',
        pathKind: 'file',
        placeholderKey: 'businessActions.file-archive.questions.path.placeholder',
        required: true,
      },
      {
        key: 'archiveDir',
        labelKey: 'businessActions.file-archive.questions.archivedir.label',
        kind: 'path',
        pathKind: 'folder',
        placeholderKey: 'businessActions.file-archive.questions.archivedir.placeholder',
        required: true,
      },
    ],
    buildParams(answers) {
      return {
        path: value(answers, 'path'),
        archiveDir: value(answers, 'archiveDir'),
        rule: 'byDate',
      };
    },
    describe(params) {
      return translate('businessActions.file-archive.describe.1', {
        value: String(params.path ?? ''),
      });
    },
  },
  {
    id: 'file-delete',
    nodeType: 'file.delete',
    category: 'file',
    titleKey: 'businessActions.file-delete.title',
    icon: '🗑️',
    summaryKey: 'businessActions.file-delete.summary',
    helpKey: 'businessActions.file-delete.help',
    risk: 'high',
    questions: [
      {
        key: 'path',
        labelKey: 'businessActions.file-delete.questions.path.label',
        kind: 'path',
        pathKind: 'any',
        placeholderKey: 'businessActions.file-delete.questions.path.placeholder',
        required: true,
      },
      {
        key: 'mode',
        labelKey: 'businessActions.file-delete.questions.mode.label',
        kind: 'select',
        defaultValue: 'recycle',
        options: [
          {
            value: 'recycle',
            labelKey: 'businessActions.file-delete.questions.mode.options.recycle',
          },
          {
            value: 'permanent',
            labelKey: 'businessActions.file-delete.questions.mode.options.permanent',
          },
        ],
      },
    ],
    buildParams(answers) {
      return {
        path: value(answers, 'path'),
        recycle: value(answers, 'mode') !== 'permanent',
      };
    },
    describe(params) {
      return translate('businessActions.file-delete.describe.1', {
        value:
          params.recycle === false
            ? translate('businessActions.file-delete.describe.2')
            : translate('businessActions.file-delete.describe.3'),
        value2: String(params.path ?? ''),
      });
    },
  },
  {
    id: 'file-mkdir',
    nodeType: 'file.mkdir',
    category: 'file',
    titleKey: 'businessActions.file-mkdir.title',
    icon: '📁',
    summaryKey: 'businessActions.file-mkdir.summary',
    helpKey: 'businessActions.file-mkdir.help',
    risk: 'low',
    questions: [
      {
        key: 'path',
        labelKey: 'businessActions.file-mkdir.questions.path.label',
        kind: 'path',
        pathKind: 'folder',
        placeholderKey: 'businessActions.file-mkdir.questions.path.placeholder',
        required: true,
      },
    ],
    buildParams(answers) {
      return { path: value(answers, 'path') };
    },
    describe(params) {
      return translate('businessActions.file-mkdir.describe.1', {
        value: String(params.path ?? ''),
      });
    },
  },
  {
    id: 'file-list',
    nodeType: 'file.list',
    category: 'file',
    titleKey: 'businessActions.file-list.title',
    icon: '📋',
    summaryKey: 'businessActions.file-list.summary',
    helpKey: 'businessActions.file-list.help',
    risk: 'low',
    output: { variableType: 'table', defaultName: 'fileList' },
    questions: [
      {
        key: 'path',
        labelKey: 'businessActions.file-list.questions.path.label',
        kind: 'path',
        pathKind: 'folder',
        placeholderKey: 'businessActions.file-list.questions.path.placeholder',
        required: true,
      },
      {
        key: 'pattern',
        labelKey: 'businessActions.file-list.questions.pattern.label',
        kind: 'text',
        placeholderKey: 'businessActions.file-list.questions.pattern.placeholder',
      },
    ],
    buildParams(answers) {
      const params: Record<string, unknown> = {
        path: value(answers, 'path'),
        output: 'fileList',
      };
      optional(value(answers, 'pattern'), 'pattern', params);
      return params;
    },
    describe(params) {
      return translate('businessActions.file-list.describe.1', {
        value: String(params.path ?? ''),
      });
    },
  },
  {
    id: 'file-info',
    nodeType: 'file.info',
    category: 'file',
    titleKey: 'businessActions.file-info.title',
    icon: 'ℹ️',
    summaryKey: 'businessActions.file-info.summary',
    helpKey: 'businessActions.file-info.help',
    risk: 'low',
    output: { variableType: 'string', defaultName: 'fileInfo' },
    questions: [
      {
        key: 'path',
        labelKey: 'businessActions.file-info.questions.path.label',
        kind: 'path',
        pathKind: 'any',
        placeholderKey: 'businessActions.file-info.questions.path.placeholder',
        required: true,
      },
    ],
    buildParams(answers) {
      return { path: value(answers, 'path'), output: 'fileInfo' };
    },
    describe(params) {
      return translate('businessActions.file-info.describe.1', {
        value: String(params.path ?? ''),
      });
    },
  },
  {
    id: 'file-read-text',
    nodeType: 'file.readText',
    category: 'file',
    titleKey: 'businessActions.file-read-text.title',
    icon: '📄',
    summaryKey: 'businessActions.file-read-text.summary',
    helpKey: 'businessActions.file-read-text.help',
    risk: 'low',
    output: { variableType: 'string', defaultName: 'fileText' },
    questions: [
      {
        key: 'path',
        labelKey: 'businessActions.file-read-text.questions.path.label',
        kind: 'path',
        pathKind: 'file',
        placeholderKey: 'businessActions.file-read-text.questions.path.placeholder',
        required: true,
      },
      {
        key: 'encoding',
        labelKey: 'businessActions.file-read-text.questions.encoding.label',
        kind: 'select',
        defaultValue: 'auto',
        options: [
          {
            value: 'auto',
            labelKey: 'businessActions.file-read-text.questions.encoding.options.auto',
          },
          { value: 'utf-8', label: 'UTF-8' },
          { value: 'gbk', label: 'GBK' },
        ],
      },
    ],
    buildParams(answers) {
      return {
        path: value(answers, 'path'),
        encoding: value(answers, 'encoding') || 'auto',
        output: 'fileText',
      };
    },
    describe(params) {
      return translate('businessActions.file-read-text.describe.1', {
        value: String(params.path ?? ''),
      });
    },
  },
  {
    id: 'file-write-text',
    nodeType: 'file.writeText',
    category: 'file',
    titleKey: 'businessActions.file-write-text.title',
    icon: '✍️',
    summaryKey: 'businessActions.file-write-text.summary',
    helpKey: 'businessActions.file-write-text.help',
    risk: 'medium',
    questions: [
      {
        key: 'path',
        labelKey: 'businessActions.file-write-text.questions.path.label',
        kind: 'path',
        pathKind: 'save',
        placeholderKey: 'businessActions.file-write-text.questions.path.placeholder',
        required: true,
      },
      {
        key: 'text',
        labelKey: 'businessActions.file-write-text.questions.text.label',
        kind: 'longText',
        placeholderKey: 'businessActions.file-write-text.questions.text.placeholder',
        required: true,
      },
      {
        key: 'mode',
        labelKey: 'businessActions.file-write-text.questions.mode.label',
        kind: 'select',
        defaultValue: 'overwrite',
        options: [
          {
            value: 'overwrite',
            labelKey: 'businessActions.file-write-text.questions.mode.options.overwrite',
          },
          {
            value: 'append',
            labelKey: 'businessActions.file-write-text.questions.mode.options.append',
          },
        ],
      },
    ],
    buildParams(answers) {
      return {
        path: value(answers, 'path'),
        text: value(answers, 'text'),
        append: value(answers, 'mode') === 'append',
        encoding: 'utf-8',
      };
    },
    describe(params) {
      return translate('businessActions.file-write-text.describe.1', {
        value: String(params.path ?? ''),
      });
    },
  },
  {
    id: 'file-hash',
    nodeType: 'file.hash',
    category: 'file',
    titleKey: 'businessActions.file-hash.title',
    icon: '🔐',
    summaryKey: 'businessActions.file-hash.summary',
    helpKey: 'businessActions.file-hash.help',
    risk: 'low',
    output: { variableType: 'string', defaultName: 'fileHash' },
    questions: [
      {
        key: 'path',
        labelKey: 'businessActions.file-hash.questions.path.label',
        kind: 'path',
        pathKind: 'file',
        placeholderKey: 'businessActions.file-hash.questions.path.placeholder',
        required: true,
      },
      {
        key: 'algorithm',
        labelKey: 'businessActions.file-hash.questions.algorithm.label',
        kind: 'select',
        defaultValue: 'sha256',
        options: [
          {
            value: 'sha256',
            labelKey: 'businessActions.file-hash.questions.algorithm.options.sha256',
          },
          { value: 'sha1', label: 'SHA1' },
          { value: 'md5', label: 'MD5' },
        ],
      },
    ],
    buildParams(answers) {
      return {
        path: value(answers, 'path'),
        algorithm: value(answers, 'algorithm') || 'sha256',
        output: 'fileHash',
      };
    },
    describe(params) {
      return translate('businessActions.file-hash.describe.1', {
        value: String(params.path ?? ''),
      });
    },
  },
  {
    id: 'file-convert',
    nodeType: 'file.convert',
    category: 'file',
    titleKey: 'businessActions.file-convert.title',
    icon: '📄',
    summaryKey: 'businessActions.file-convert.summary',
    helpKey: 'businessActions.file-convert.help',
    risk: 'medium',
    output: { variableType: 'string', defaultName: 'convertedFile' },
    questions: [
      {
        key: 'tool',
        labelKey: 'businessActions.file-convert.questions.tool.label',
        kind: 'select',
        defaultValue: 'libreoffice',
        options: [
          {
            value: 'libreoffice',
            labelKey: 'businessActions.file-convert.questions.tool.options.libreoffice',
          },
          {
            value: 'custom',
            labelKey: 'businessActions.file-convert.questions.tool.options.custom',
          },
        ],
      },
      {
        key: 'input',
        labelKey: 'businessActions.file-convert.questions.input.label',
        kind: 'path',
        pathKind: 'file',
        placeholderKey: 'businessActions.file-convert.questions.input.placeholder',
        required: true,
      },
      {
        key: 'format',
        labelKey: 'businessActions.file-convert.questions.format.label',
        kind: 'select',
        defaultValue: 'pdf',
        options: [
          { value: 'pdf', label: 'PDF' },
          { value: 'docx', label: 'DOCX' },
          { value: 'xlsx', label: 'XLSX' },
          { value: 'pptx', label: 'PPTX' },
          { value: 'csv', label: 'CSV' },
          { value: 'html', label: 'HTML' },
        ],
      },
      {
        key: 'outputDir',
        labelKey: 'businessActions.file-convert.questions.outputDir.label',
        kind: 'path',
        pathKind: 'folder',
        placeholderKey: 'businessActions.file-convert.questions.outputDir.placeholder',
      },
      {
        key: 'executable',
        labelKey: 'businessActions.file-convert.questions.executable.label',
        kind: 'path',
        pathKind: 'file',
        placeholderKey: 'businessActions.file-convert.questions.executable.placeholder',
      },
    ],
    buildParams(answers) {
      const tool = value(answers, 'tool') || 'libreoffice';
      const outputDir = value(answers, 'outputDir');
      const executable = value(answers, 'executable');
      return {
        tool,
        input: value(answers, 'input'),
        format: value(answers, 'format') || 'pdf',
        output: 'convertedFile',
        ...(outputDir ? { outputDir } : {}),
        ...(executable ? { executable } : {}),
      };
    },
    describe(params) {
      return translate('businessActions.file-convert.describe.1', {
        tool: String(params.tool ?? 'libreoffice'),
        value: String(params.input ?? ''),
        format: String(params.format ?? 'pdf'),
      });
    },
  },
  {
    id: 'file-zip',
    nodeType: 'file.zip',
    category: 'file',
    titleKey: 'businessActions.file-zip.title',
    icon: '🗜️',
    summaryKey: 'businessActions.file-zip.summary',
    helpKey: 'businessActions.file-zip.help',
    risk: 'medium',
    questions: [
      {
        key: 'source',
        labelKey: 'businessActions.file-zip.questions.source.label',
        kind: 'path',
        pathKind: 'any',
        placeholderKey: 'businessActions.file-zip.questions.source.placeholder',
        required: true,
      },
      {
        key: 'destination',
        labelKey: 'businessActions.file-zip.questions.destination.label',
        kind: 'path',
        pathKind: 'save',
        placeholderKey: 'businessActions.file-zip.questions.destination.placeholder',
        required: true,
      },
    ],
    buildParams(answers) {
      return {
        source: value(answers, 'source'),
        destination: value(answers, 'destination'),
        overwrite: true,
      };
    },
    describe(params) {
      return translate('businessActions.file-zip.describe.1', {
        value: String(params.source ?? ''),
      });
    },
  },
  {
    id: 'file-unzip',
    nodeType: 'file.unzip',
    category: 'file',
    titleKey: 'businessActions.file-unzip.title',
    icon: '📦',
    summaryKey: 'businessActions.file-unzip.summary',
    helpKey: 'businessActions.file-unzip.help',
    risk: 'medium',
    questions: [
      {
        key: 'path',
        labelKey: 'businessActions.file-unzip.questions.path.label',
        kind: 'path',
        pathKind: 'file',
        placeholderKey: 'businessActions.file-unzip.questions.path.placeholder',
        required: true,
      },
      {
        key: 'destination',
        labelKey: 'businessActions.file-unzip.questions.destination.label',
        kind: 'path',
        pathKind: 'folder',
        placeholderKey: 'businessActions.file-unzip.questions.destination.placeholder',
        required: true,
      },
    ],
    buildParams(answers) {
      return {
        path: value(answers, 'path'),
        destination: value(answers, 'destination'),
        overwrite: true,
      };
    },
    describe(params) {
      return translate('businessActions.file-unzip.describe.1', {
        value: String(params.path ?? ''),
      });
    },
  },
  {
    id: 'file-reveal',
    nodeType: 'file.reveal',
    category: 'file',
    titleKey: 'businessActions.file-reveal.title',
    icon: '🧭',
    summaryKey: 'businessActions.file-reveal.summary',
    helpKey: 'businessActions.file-reveal.help',
    risk: 'low',
    questions: [
      {
        key: 'path',
        labelKey: 'businessActions.file-reveal.questions.path.label',
        kind: 'path',
        pathKind: 'any',
        placeholderKey: 'businessActions.file-reveal.questions.path.placeholder',
        required: true,
      },
    ],
    buildParams(answers) {
      return { path: value(answers, 'path') };
    },
    describe(params) {
      return translate('businessActions.file-reveal.describe.1', {
        value: String(params.path ?? ''),
      });
    },
  },
  {
    id: 'file-path',
    nodeType: 'file.path',
    category: 'file',
    titleKey: 'businessActions.file-path.title',
    icon: '🧩',
    summaryKey: 'businessActions.file-path.summary',
    helpKey: 'businessActions.file-path.help',
    risk: 'low',
    output: { variableType: 'string', defaultName: 'pathResult' },
    questions: [
      {
        key: 'path',
        labelKey: 'businessActions.file-path.questions.path.label',
        kind: 'path',
        pathKind: 'any',
        placeholderKey: 'businessActions.file-path.questions.path.placeholder',
        required: true,
      },
      {
        key: 'operation',
        labelKey: 'businessActions.file-path.questions.operation.label',
        kind: 'select',
        defaultValue: 'dirname',
        options: [
          { value: 'dirname', label: 'dirname' },
          { value: 'basename', label: 'basename' },
          { value: 'stem', label: 'stem' },
          { value: 'extname', label: 'extname' },
          { value: 'absolute', label: 'absolute' },
          { value: 'join', label: 'join' },
        ],
        required: true,
      },
      {
        key: 'other',
        labelKey: 'businessActions.file-path.questions.other.label',
        kind: 'text',
        placeholderKey: 'businessActions.file-path.questions.other.placeholder',
      },
    ],
    buildParams(answers) {
      const raw = value(answers, 'operation') || 'dirname';
      const join = /^join:(.+)$/i.exec(raw);
      const other = value(answers, 'other') || join?.[1];
      return raw === 'join' || join
        ? {
            path: value(answers, 'path'),
            operation: 'join',
            other: other ?? '',
            output: 'pathResult',
          }
        : {
            path: value(answers, 'path'),
            operation: raw,
            output: 'pathResult',
          };
    },
    describe(params) {
      return translate('businessActions.file-path.describe.1', {
        value: String(params.path ?? ''),
      });
    },
  },
  {
    id: 'browser-wait-url',
    nodeType: 'browser.waitUrl',
    category: 'browser-data',
    titleKey: 'businessActions.browser-wait-url.title',
    icon: '🌐',
    summaryKey: 'businessActions.browser-wait-url.summary',
    helpKey: 'businessActions.browser-wait-url.help',
    risk: 'low',
    questions: [
      {
        key: 'url',
        labelKey: 'businessActions.browser-wait-url.questions.url.label',
        kind: 'text',
        placeholderKey: 'businessActions.browser-wait-url.questions.url.placeholder',
        required: true,
      },
      {
        key: 'timeoutMs',
        labelKey: 'businessActions.browser-wait-url.questions.timeoutms.label',
        kind: 'number',
        defaultValue: '15',
      },
    ],
    buildParams(answers) {
      return {
        url: value(answers, 'url'),
        timeoutMs: numberOrVariableScaled(answers, 'timeoutMs', 15, 1000, 1),
      };
    },
    describe(params) {
      return translate('businessActions.browser-wait-url.describe.1', {
        value: String(params.url ?? ''),
      });
    },
  },
  {
    id: 'browser-history',
    nodeType: 'browser.history',
    category: 'browser',
    titleKey: 'businessActions.browser-history.title',
    icon: '↔️',
    summaryKey: 'businessActions.browser-history.summary',
    helpKey: 'businessActions.browser-history.help',
    risk: 'low',
    questions: [
      {
        key: 'action',
        labelKey: 'businessActions.browser-history.questions.action.label',
        kind: 'select',
        defaultValue: 'back',
        options: [
          {
            value: 'back',
            labelKey: 'businessActions.browser-history.questions.action.options.back',
          },
          {
            value: 'forward',
            labelKey: 'businessActions.browser-history.questions.action.options.forward',
          },
        ],
      },
      {
        key: 'steps',
        labelKey: 'businessActions.browser-history.questions.steps.label',
        kind: 'number',
        defaultValue: '1',
      },
    ],
    buildParams(answers) {
      return {
        action: value(answers, 'action') || 'back',
        steps: numberOrVariable(answers, 'steps', 1, 1),
      };
    },
    describe(params) {
      return params.action === 'forward'
        ? translate('businessActions.browser-history.describe.1', {
            value: Number(params.steps ?? 1),
          })
        : translate('businessActions.browser-history.describe.2', {
            value: Number(params.steps ?? 1),
          });
    },
  },
  {
    id: 'browser-wait-gone',
    nodeType: 'browser.waitGone',
    category: 'browser-data',
    titleKey: 'businessActions.browser-wait-gone.title',
    icon: '⏳',
    summaryKey: 'businessActions.browser-wait-gone.summary',
    helpKey: 'businessActions.browser-wait-gone.help',
    risk: 'low',
    questions: [
      {
        key: 'target',
        labelKey: 'businessActions.browser-wait-gone.questions.target.label',
        kind: 'text',
        placeholderKey: 'businessActions.browser-wait-gone.questions.target.placeholder',
        required: true,
      },
      {
        key: 'timeoutMs',
        labelKey: 'businessActions.browser-wait-gone.questions.timeoutms.label',
        kind: 'number',
        defaultValue: '15',
      },
    ],
    buildParams(answers) {
      return {
        target: value(answers, 'target'),
        timeoutMs: numberOrVariableScaled(answers, 'timeoutMs', 15, 1000, 1),
      };
    },
    describe(params) {
      return translate('businessActions.browser-wait-gone.describe.1', {
        value: describeTarget(params),
      });
    },
  },
  {
    id: 'browser-wait-load',
    nodeType: 'browser.waitLoad',
    category: 'browser-data',
    titleKey: 'businessActions.browser-wait-load.title',
    icon: '⏳',
    summaryKey: 'businessActions.browser-wait-load.summary',
    helpKey: 'businessActions.browser-wait-load.help',
    risk: 'low',
    questions: [
      {
        key: 'timeoutMs',
        labelKey: 'businessActions.browser-wait-load.questions.timeoutms.label',
        kind: 'number',
        defaultValue: '30',
        placeholderKey: 'businessActions.browser-wait-load.questions.timeoutms.placeholder',
      },
    ],
    buildParams(answers) {
      return { timeoutMs: numberOrVariableScaled(answers, 'timeoutMs', 30, 1000, 1) };
    },
    describe() {
      return translate('businessActions.browser-wait-load.describe.1');
    },
  },
  {
    id: 'browser-hover',
    nodeType: 'browser.hover',
    category: 'browser-input',
    titleKey: 'businessActions.browser-hover.title',
    icon: '🖱️',
    summaryKey: 'businessActions.browser-hover.summary',
    helpKey: 'businessActions.browser-hover.help',
    risk: 'low',
    questions: [
      {
        key: 'target',
        labelKey: 'businessActions.browser-hover.questions.target.label',
        kind: 'text',
        placeholderKey: 'businessActions.browser-hover.questions.target.placeholder',
        required: true,
      },
    ],
    buildParams(answers) {
      return { target: value(answers, 'target') };
    },
    describe(params) {
      return translate('businessActions.browser-hover.describe.1', {
        value: describeTarget(params),
      });
    },
  },
  {
    id: 'browser-press-key',
    nodeType: 'browser.pressKey',
    category: 'browser-input',
    titleKey: 'businessActions.browser-press-key.title',
    icon: '⌨️',
    summaryKey: 'businessActions.browser-press-key.summary',
    helpKey: 'businessActions.browser-press-key.help',
    risk: 'low',
    questions: [
      {
        key: 'key',
        labelKey: 'businessActions.browser-press-key.questions.key.label',
        kind: 'text',
        placeholderKey: 'businessActions.browser-press-key.questions.key.placeholder',
        suggestions: [
          'Enter',
          'Tab',
          'Escape',
          'Backspace',
          'Delete',
          'ArrowUp',
          'ArrowDown',
          'ArrowLeft',
          'ArrowRight',
          'PageUp',
          'PageDown',
          'Home',
          'End',
          'Control+A',
          'Control+C',
          'Control+V',
          'Control+Enter',
          'Shift+Enter',
          'F5',
        ],
        required: true,
      },
      {
        key: 'target',
        labelKey: 'businessActions.browser-press-key.questions.target.label',
        kind: 'text',
        placeholderKey: 'businessActions.browser-press-key.questions.target.placeholder',
      },
    ],
    buildParams(answers) {
      const params: Record<string, unknown> = { key: value(answers, 'key') };
      optional(value(answers, 'target'), 'target', params);
      return params;
    },
    describe(params) {
      return translate('businessActions.browser-press-key.describe.1', {
        value: String(params.key ?? ''),
      });
    },
  },
  {
    id: 'browser-scroll',
    nodeType: 'browser.scroll',
    category: 'browser-input',
    titleKey: 'businessActions.browser-scroll.title',
    icon: '🖲️',
    summaryKey: 'businessActions.browser-scroll.summary',
    helpKey: 'businessActions.browser-scroll.help',
    risk: 'low',
    questions: [
      {
        key: 'delta',
        labelKey: 'businessActions.browser-scroll.questions.delta.label',
        kind: 'text',
        defaultValue: '600',
        placeholderKey: 'businessActions.browser-scroll.questions.delta.placeholder',
      },
      {
        key: 'target',
        labelKey: 'businessActions.browser-scroll.questions.target.label',
        kind: 'text',
        placeholderKey: 'businessActions.browser-scroll.questions.target.placeholder',
      },
    ],
    buildParams(answers) {
      const params: Record<string, unknown> = {
        delta: numberOrVariable(answers, 'delta', 600),
      };
      optional(value(answers, 'target'), 'target', params);
      return params;
    },
    describe(params) {
      const delta = Number(params.delta ?? 0);
      return params.target
        ? translate('businessActions.browser-scroll.describe.1', { value: describeTarget(params) })
        : translate('businessActions.browser-scroll.describe.2', {
            value:
              delta > 0
                ? translate('businessActions.browser-scroll.describe.4')
                : translate('businessActions.browser-scroll.describe.3'),
            value2: Math.abs(delta),
          });
    },
  },
  {
    id: 'browser-extract-text',
    nodeType: 'browser.extractText',
    category: 'browser-data',
    titleKey: 'businessActions.browser-extract-text.title',
    icon: '📝',
    summaryKey: 'businessActions.browser-extract-text.summary',
    helpKey: 'businessActions.browser-extract-text.help',
    risk: 'low',
    output: { variableType: 'string', defaultName: 'webText' },
    questions: [
      {
        key: 'target',
        labelKey: 'businessActions.browser-extract-text.questions.target.label',
        kind: 'text',
        placeholderKey: 'businessActions.browser-extract-text.questions.target.placeholder',
        required: true,
      },
    ],
    buildParams(answers) {
      return { target: value(answers, 'target') };
    },
    describe(params) {
      return translate('businessActions.browser-extract-text.describe.1', {
        value: describeTarget(params),
      });
    },
  },
  {
    id: 'browser-attribute',
    nodeType: 'browser.attribute',
    category: 'browser-data',
    titleKey: 'businessActions.browser-attribute.title',
    icon: '🔗',
    summaryKey: 'businessActions.browser-attribute.summary',
    helpKey: 'businessActions.browser-attribute.help',
    risk: 'low',
    output: { variableType: 'string', defaultName: 'webAttribute' },
    questions: [
      {
        key: 'target',
        labelKey: 'businessActions.browser-attribute.questions.target.label',
        kind: 'text',
        placeholderKey: 'businessActions.browser-attribute.questions.target.placeholder',
        required: true,
      },
      {
        key: 'attribute',
        labelKey: 'businessActions.browser-attribute.questions.attribute.label',
        kind: 'select',
        defaultValue: 'href',
        options: [
          {
            value: 'href',
            labelKey: 'businessActions.browser-attribute.questions.attribute.options.href',
          },
          {
            value: 'src',
            labelKey: 'businessActions.browser-attribute.questions.attribute.options.src',
          },
          {
            value: 'value',
            labelKey: 'businessActions.browser-attribute.questions.attribute.options.value',
          },
          {
            value: 'text',
            labelKey: 'businessActions.browser-attribute.questions.attribute.options.text',
          },
          {
            value: 'html',
            labelKey: 'businessActions.browser-attribute.questions.attribute.options.html',
          },
          {
            value: 'title',
            labelKey: 'businessActions.browser-attribute.questions.attribute.options.title',
          },
          {
            value: 'class',
            labelKey: 'businessActions.browser-attribute.questions.attribute.options.class',
          },
        ],
      },
    ],
    buildParams(answers) {
      return {
        target: value(answers, 'target'),
        attribute: selectValue(answers, 'attribute', 'href', [
          'href',
          'src',
          'value',
          'text',
          'html',
          'title',
          'class',
        ]),
        output: 'webAttribute',
      };
    },
    describe(params) {
      return translate('businessActions.browser-attribute.describe.1', {
        value: describeTarget(params),
        value2: String(params.attribute ?? 'href'),
      });
    },
  },
  {
    id: 'mobile-launch',
    nodeType: 'mobile.launch',
    category: 'mobile',
    titleKey: 'businessActions.mobile-launch.title',
    icon: '📱',
    summaryKey: 'businessActions.mobile-launch.summary',
    helpKey: 'businessActions.mobile-launch.help',
    risk: 'low',
    questions: [
      {
        key: 'packageName',
        labelKey: 'businessActions.mobile-launch.questions.packageName.label',
        kind: 'app',
        placeholderKey: 'businessActions.mobile-launch.questions.packageName.placeholder',
        required: true,
      },
      deviceQuestion(),
    ],
    buildParams(answers) {
      return withDevice({ packageName: value(answers, 'packageName') }, answers);
    },
    describe(params) {
      return translate('businessActions.mobile-launch.describe.1', {
        value: String(params.packageName ?? ''),
      });
    },
  },
  {
    id: 'mobile-stop',
    nodeType: 'mobile.stop',
    category: 'mobile',
    titleKey: 'businessActions.mobile-stop.title',
    icon: '🛑',
    summaryKey: 'businessActions.mobile-stop.summary',
    helpKey: 'businessActions.mobile-stop.help',
    risk: 'low',
    questions: [
      {
        key: 'packageName',
        labelKey: 'businessActions.mobile-stop.questions.packageName.label',
        kind: 'app',
        placeholderKey: 'businessActions.mobile-stop.questions.packageName.placeholder',
        required: true,
      },
      deviceQuestion(),
    ],
    buildParams(answers) {
      return withDevice({ packageName: value(answers, 'packageName') }, answers);
    },
    describe(params) {
      return translate('businessActions.mobile-stop.describe.1', {
        value: String(params.packageName ?? ''),
      });
    },
  },
  {
    id: 'mobile-tap',
    nodeType: 'mobile.tap',
    category: 'mobile-input',
    titleKey: 'businessActions.mobile-tap.title',
    icon: '👆',
    summaryKey: 'businessActions.mobile-tap.summary',
    helpKey: 'businessActions.mobile-tap.help',
    risk: 'low',
    questions: [
      {
        key: 'target',
        labelKey: 'businessActions.mobile-tap.questions.target.label',
        kind: 'text',
        placeholderKey: 'businessActions.mobile-tap.questions.target.placeholder',
        required: true,
      },
      deviceQuestion(),
    ],
    buildParams(answers) {
      return withDevice({ target: value(answers, 'target') }, answers);
    },
    describe(params) {
      return translate('businessActions.mobile-tap.describe.1', {
        value: String(params.target ?? ''),
      });
    },
  },
  {
    id: 'mobile-tap-at',
    nodeType: 'mobile.tapAt',
    category: 'mobile-input',
    titleKey: 'businessActions.mobile-tap-at.title',
    icon: '🎯',
    summaryKey: 'businessActions.mobile-tap-at.summary',
    helpKey: 'businessActions.mobile-tap-at.help',
    risk: 'low',
    questions: [
      {
        key: 'x',
        labelKey: 'businessActions.mobile-tap-at.questions.x.label',
        kind: 'number',
        placeholderKey: 'businessActions.mobile-tap-at.questions.x.placeholder',
        required: true,
      },
      {
        key: 'y',
        labelKey: 'businessActions.mobile-tap-at.questions.y.label',
        kind: 'number',
        placeholderKey: 'businessActions.mobile-tap-at.questions.y.placeholder',
        required: true,
      },
      deviceQuestion(),
    ],
    buildParams(answers) {
      return withDevice(
        {
          x: numberOrVariable(answers, 'x', 0),
          y: numberOrVariable(answers, 'y', 0),
        },
        answers,
      );
    },
    describe(params) {
      return translate('businessActions.mobile-tap-at.describe.1', {
        value: String(params.x ?? 0) + ',' + String(params.y ?? 0),
      });
    },
  },
  {
    id: 'mobile-swipe',
    nodeType: 'mobile.swipe',
    category: 'mobile-input',
    titleKey: 'businessActions.mobile-swipe.title',
    icon: '↔️',
    summaryKey: 'businessActions.mobile-swipe.summary',
    helpKey: 'businessActions.mobile-swipe.help',
    risk: 'low',
    questions: [
      {
        key: 'start',
        labelKey: 'businessActions.mobile-swipe.questions.start.label',
        kind: 'text',
        placeholderKey: 'businessActions.mobile-swipe.questions.start.placeholder',
        required: true,
      },
      {
        key: 'end',
        labelKey: 'businessActions.mobile-swipe.questions.end.label',
        kind: 'text',
        placeholderKey: 'businessActions.mobile-swipe.questions.end.placeholder',
        required: true,
      },
      {
        key: 'durationMs',
        labelKey: 'businessActions.mobile-swipe.questions.durationMs.label',
        kind: 'number',
        placeholderKey: 'businessActions.mobile-swipe.questions.durationMs.placeholder',
      },
      deviceQuestion(),
    ],
    buildParams(answers) {
      const parse = (input: string) => {
        const parts = input
          .replace('，', ',')
          .split(',')
          .map((part) => Number(part.trim()));
        return {
          x: Number.isFinite(parts[0]) ? Number(parts[0]) : 0,
          y: Number.isFinite(parts[1]) ? Number(parts[1]) : 0,
        };
      };
      const start = parse(value(answers, 'start'));
      const end = parse(value(answers, 'end'));
      return withDevice(
        {
          fromX: start.x,
          fromY: start.y,
          toX: end.x,
          toY: end.y,
          durationMs: numberOrVariable(answers, 'durationMs', 300, 0),
        },
        answers,
      );
    },
    describe() {
      return translate('businessActions.mobile-swipe.describe.1');
    },
  },
  {
    id: 'mobile-input',
    nodeType: 'mobile.input',
    category: 'mobile-input',
    titleKey: 'businessActions.mobile-input.title',
    icon: '⌨️',
    summaryKey: 'businessActions.mobile-input.summary',
    helpKey: 'businessActions.mobile-input.help',
    risk: 'low',
    questions: [
      {
        key: 'target',
        labelKey: 'businessActions.mobile-input.questions.target.label',
        kind: 'text',
        placeholderKey: 'businessActions.mobile-input.questions.target.placeholder',
      },
      {
        key: 'text',
        labelKey: 'businessActions.mobile-input.questions.text.label',
        kind: 'longText',
        placeholderKey: 'businessActions.mobile-input.questions.text.placeholder',
        required: true,
      },
      deviceQuestion(),
    ],
    buildParams(answers) {
      const params: Record<string, unknown> = { text: value(answers, 'text') };
      optional(value(answers, 'target'), 'target', params);
      return withDevice(params, answers);
    },
    describe() {
      return translate('businessActions.mobile-input.describe.1');
    },
  },
  {
    id: 'mobile-key',
    nodeType: 'mobile.key',
    category: 'mobile-input',
    titleKey: 'businessActions.mobile-key.title',
    icon: '🔘',
    summaryKey: 'businessActions.mobile-key.summary',
    helpKey: 'businessActions.mobile-key.help',
    risk: 'low',
    questions: [
      {
        key: 'key',
        labelKey: 'businessActions.mobile-key.questions.key.label',
        kind: 'select',
        options: [
          { value: 'back', labelKey: 'businessActions.mobile-key.questions.key.options.back' },
          { value: 'home', labelKey: 'businessActions.mobile-key.questions.key.options.home' },
          { value: 'enter', labelKey: 'businessActions.mobile-key.questions.key.options.enter' },
          {
            value: 'recents',
            labelKey: 'businessActions.mobile-key.questions.key.options.recents',
          },
        ],
      },
      deviceQuestion(),
    ],
    buildParams(answers) {
      return withDevice(
        { key: selectValue(answers, 'key', 'back', ['back', 'home', 'enter', 'recents']) },
        answers,
      );
    },
    describe(params) {
      return translate('businessActions.mobile-key.describe.1', {
        value: String(params.key ?? ''),
      });
    },
  },
  {
    id: 'mobile-wait-text',
    nodeType: 'mobile.waitText',
    category: 'mobile-input',
    titleKey: 'businessActions.mobile-wait-text.title',
    icon: '⏳',
    summaryKey: 'businessActions.mobile-wait-text.summary',
    helpKey: 'businessActions.mobile-wait-text.help',
    risk: 'low',
    questions: [
      {
        key: 'text',
        labelKey: 'businessActions.mobile-wait-text.questions.text.label',
        kind: 'text',
        placeholderKey: 'businessActions.mobile-wait-text.questions.text.placeholder',
        required: true,
      },
      {
        key: 'timeoutMs',
        labelKey: 'businessActions.mobile-wait-text.questions.timeoutMs.label',
        kind: 'number',
        placeholderKey: 'businessActions.mobile-wait-text.questions.timeoutMs.placeholder',
      },
      deviceQuestion(),
    ],
    buildParams(answers) {
      return withDevice(
        {
          text: value(answers, 'text'),
          timeoutMs: numberOrVariable(answers, 'timeoutMs', 15000, 0),
        },
        answers,
      );
    },
    describe(params) {
      return translate('businessActions.mobile-wait-text.describe.1', {
        value: String(params.text ?? ''),
      });
    },
  },
  {
    id: 'mobile-screenshot',
    nodeType: 'mobile.screenshot',
    category: 'mobile-input',
    titleKey: 'businessActions.mobile-screenshot.title',
    icon: '📸',
    summaryKey: 'businessActions.mobile-screenshot.summary',
    helpKey: 'businessActions.mobile-screenshot.help',
    risk: 'low',
    questions: [
      {
        key: 'path',
        labelKey: 'businessActions.mobile-screenshot.questions.path.label',
        kind: 'path',
        pathKind: 'save',
        placeholderKey: 'businessActions.mobile-screenshot.questions.path.placeholder',
        required: true,
      },
      deviceQuestion(),
    ],
    buildParams(answers) {
      return withDevice({ path: value(answers, 'path') }, answers);
    },
    describe(params) {
      return translate('businessActions.mobile-screenshot.describe.1', {
        value: String(params.path ?? ''),
      });
    },
  },
  {
    id: 'mobile-install',
    nodeType: 'mobile.install',
    category: 'mobile',
    titleKey: 'businessActions.mobile-install.title',
    icon: '📦',
    summaryKey: 'businessActions.mobile-install.summary',
    helpKey: 'businessActions.mobile-install.help',
    risk: 'medium',
    questions: [
      {
        key: 'apkPath',
        labelKey: 'businessActions.mobile-install.questions.apkPath.label',
        kind: 'path',
        pathKind: 'file',
        placeholderKey: 'businessActions.mobile-install.questions.apkPath.placeholder',
        required: true,
      },
      {
        key: 'reinstall',
        labelKey: 'businessActions.mobile-install.questions.reinstall.label',
        kind: 'select',
        options: [
          {
            value: 'yes',
            labelKey: 'businessActions.mobile-install.questions.reinstall.options.yes',
          },
          {
            value: 'no',
            labelKey: 'businessActions.mobile-install.questions.reinstall.options.no',
          },
        ],
        defaultValue: 'yes',
      },
      deviceQuestion(),
    ],
    buildParams(answers) {
      return withDevice(
        {
          apkPath: value(answers, 'apkPath'),
          reinstall: selectValue(answers, 'reinstall', 'yes', ['yes', 'no']) === 'yes',
        },
        answers,
      );
    },
    describe(params) {
      return translate('businessActions.mobile-install.describe.1', {
        value: String(params.apkPath ?? ''),
      });
    },
  },
  {
    id: 'mobile-uninstall',
    nodeType: 'mobile.uninstall',
    category: 'mobile',
    titleKey: 'businessActions.mobile-uninstall.title',
    icon: '🗑️',
    summaryKey: 'businessActions.mobile-uninstall.summary',
    helpKey: 'businessActions.mobile-uninstall.help',
    risk: 'medium',
    questions: [
      {
        key: 'packageName',
        labelKey: 'businessActions.mobile-uninstall.questions.packageName.label',
        kind: 'app',
        placeholderKey: 'businessActions.mobile-uninstall.questions.packageName.placeholder',
        required: true,
      },
      deviceQuestion(),
    ],
    buildParams(answers) {
      return withDevice({ packageName: value(answers, 'packageName') }, answers);
    },
    describe(params) {
      return translate('businessActions.mobile-uninstall.describe.1', {
        value: String(params.packageName ?? ''),
      });
    },
  },
  {
    id: 'mobile-clear-app',
    nodeType: 'mobile.clearApp',
    category: 'mobile',
    titleKey: 'businessActions.mobile-clear-app.title',
    icon: '🧹',
    summaryKey: 'businessActions.mobile-clear-app.summary',
    helpKey: 'businessActions.mobile-clear-app.help',
    risk: 'medium',
    questions: [
      {
        key: 'packageName',
        labelKey: 'businessActions.mobile-clear-app.questions.packageName.label',
        kind: 'app',
        placeholderKey: 'businessActions.mobile-clear-app.questions.packageName.placeholder',
        required: true,
      },
      deviceQuestion(),
    ],
    buildParams(answers) {
      return withDevice({ packageName: value(answers, 'packageName') }, answers);
    },
    describe(params) {
      return translate('businessActions.mobile-clear-app.describe.1', {
        value: String(params.packageName ?? ''),
      });
    },
  },
  {
    id: 'mobile-push-file',
    nodeType: 'mobile.pushFile',
    category: 'mobile',
    titleKey: 'businessActions.mobile-push-file.title',
    icon: '📤',
    summaryKey: 'businessActions.mobile-push-file.summary',
    helpKey: 'businessActions.mobile-push-file.help',
    risk: 'low',
    questions: [
      {
        key: 'localPath',
        labelKey: 'businessActions.mobile-push-file.questions.localPath.label',
        kind: 'path',
        pathKind: 'file',
        placeholderKey: 'businessActions.mobile-push-file.questions.localPath.placeholder',
        required: true,
      },
      {
        key: 'remotePath',
        labelKey: 'businessActions.mobile-push-file.questions.remotePath.label',
        kind: 'text',
        placeholderKey: 'businessActions.mobile-push-file.questions.remotePath.placeholder',
        required: true,
      },
      deviceQuestion(),
    ],
    buildParams(answers) {
      return withDevice(
        { localPath: value(answers, 'localPath'), remotePath: value(answers, 'remotePath') },
        answers,
      );
    },
    describe(params) {
      return translate('businessActions.mobile-push-file.describe.1', {
        value: String(params.remotePath ?? ''),
      });
    },
  },
  {
    id: 'mobile-pull-file',
    nodeType: 'mobile.pullFile',
    category: 'mobile',
    titleKey: 'businessActions.mobile-pull-file.title',
    icon: '📥',
    summaryKey: 'businessActions.mobile-pull-file.summary',
    helpKey: 'businessActions.mobile-pull-file.help',
    risk: 'low',
    questions: [
      {
        key: 'remotePath',
        labelKey: 'businessActions.mobile-pull-file.questions.remotePath.label',
        kind: 'text',
        placeholderKey: 'businessActions.mobile-pull-file.questions.remotePath.placeholder',
        required: true,
      },
      {
        key: 'localPath',
        labelKey: 'businessActions.mobile-pull-file.questions.localPath.label',
        kind: 'path',
        pathKind: 'save',
        placeholderKey: 'businessActions.mobile-pull-file.questions.localPath.placeholder',
        required: true,
      },
      deviceQuestion(),
    ],
    buildParams(answers) {
      return withDevice(
        { remotePath: value(answers, 'remotePath'), localPath: value(answers, 'localPath') },
        answers,
      );
    },
    describe(params) {
      return translate('businessActions.mobile-pull-file.describe.1', {
        value: String(params.localPath ?? ''),
      });
    },
  },
  {
    id: 'mobile-long-press',
    nodeType: 'mobile.longPress',
    category: 'mobile-input',
    titleKey: 'businessActions.mobile-long-press.title',
    icon: '👇',
    summaryKey: 'businessActions.mobile-long-press.summary',
    helpKey: 'businessActions.mobile-long-press.help',
    risk: 'low',
    questions: [
      {
        key: 'target',
        labelKey: 'businessActions.mobile-long-press.questions.target.label',
        kind: 'text',
        placeholderKey: 'businessActions.mobile-long-press.questions.target.placeholder',
        required: true,
      },
      {
        key: 'durationMs',
        labelKey: 'businessActions.mobile-long-press.questions.durationMs.label',
        kind: 'number',
        placeholderKey: 'businessActions.mobile-long-press.questions.durationMs.placeholder',
      },
      deviceQuestion(),
    ],
    buildParams(answers) {
      return withDevice(
        {
          target: value(answers, 'target'),
          durationMs: numberOrVariable(answers, 'durationMs', 800, 0),
        },
        answers,
      );
    },
    describe(params) {
      return translate('businessActions.mobile-long-press.describe.1', {
        value: String(params.target ?? ''),
      });
    },
  },
  {
    id: 'mobile-double-tap',
    nodeType: 'mobile.doubleTap',
    category: 'mobile-input',
    titleKey: 'businessActions.mobile-double-tap.title',
    icon: '👆',
    summaryKey: 'businessActions.mobile-double-tap.summary',
    helpKey: 'businessActions.mobile-double-tap.help',
    risk: 'low',
    questions: [
      {
        key: 'target',
        labelKey: 'businessActions.mobile-double-tap.questions.target.label',
        kind: 'text',
        placeholderKey: 'businessActions.mobile-double-tap.questions.target.placeholder',
        required: true,
      },
      deviceQuestion(),
    ],
    buildParams(answers) {
      return withDevice({ target: value(answers, 'target') }, answers);
    },
    describe(params) {
      return translate('businessActions.mobile-double-tap.describe.1', {
        value: String(params.target ?? ''),
      });
    },
  },
  {
    id: 'mobile-long-press-at',
    nodeType: 'mobile.longPressAt',
    category: 'mobile-input',
    titleKey: 'businessActions.mobile-long-press-at.title',
    icon: '👇',
    summaryKey: 'businessActions.mobile-long-press-at.summary',
    helpKey: 'businessActions.mobile-long-press-at.help',
    risk: 'low',
    questions: [
      {
        key: 'x',
        labelKey: 'businessActions.mobile-long-press-at.questions.x.label',
        kind: 'number',
        placeholderKey: 'businessActions.mobile-long-press-at.questions.x.placeholder',
        required: true,
      },
      {
        key: 'y',
        labelKey: 'businessActions.mobile-long-press-at.questions.y.label',
        kind: 'number',
        placeholderKey: 'businessActions.mobile-long-press-at.questions.y.placeholder',
        required: true,
      },
      {
        key: 'durationMs',
        labelKey: 'businessActions.mobile-long-press-at.questions.durationMs.label',
        kind: 'number',
        placeholderKey: 'businessActions.mobile-long-press-at.questions.durationMs.placeholder',
      },
      deviceQuestion(),
    ],
    buildParams(answers) {
      return withDevice(
        {
          x: numberOrVariable(answers, 'x', 0),
          y: numberOrVariable(answers, 'y', 0),
          durationMs: numberOrVariable(answers, 'durationMs', 800, 0),
        },
        answers,
      );
    },
    describe(params) {
      return translate('businessActions.mobile-long-press-at.describe.1', {
        value: String(params.x ?? 0) + ',' + String(params.y ?? 0),
      });
    },
  },
  {
    id: 'mobile-double-tap-at',
    nodeType: 'mobile.doubleTapAt',
    category: 'mobile-input',
    titleKey: 'businessActions.mobile-double-tap-at.title',
    icon: '👆',
    summaryKey: 'businessActions.mobile-double-tap-at.summary',
    helpKey: 'businessActions.mobile-double-tap-at.help',
    risk: 'low',
    questions: [
      {
        key: 'x',
        labelKey: 'businessActions.mobile-double-tap-at.questions.x.label',
        kind: 'number',
        placeholderKey: 'businessActions.mobile-double-tap-at.questions.x.placeholder',
        required: true,
      },
      {
        key: 'y',
        labelKey: 'businessActions.mobile-double-tap-at.questions.y.label',
        kind: 'number',
        placeholderKey: 'businessActions.mobile-double-tap-at.questions.y.placeholder',
        required: true,
      },
      deviceQuestion(),
    ],
    buildParams(answers) {
      return withDevice(
        {
          x: numberOrVariable(answers, 'x', 0),
          y: numberOrVariable(answers, 'y', 0),
        },
        answers,
      );
    },
    describe(params) {
      return translate('businessActions.mobile-double-tap-at.describe.1', {
        value: String(params.x ?? 0) + ',' + String(params.y ?? 0),
      });
    },
  },
  {
    id: 'mobile-drag',
    nodeType: 'mobile.drag',
    category: 'mobile-input',
    titleKey: 'businessActions.mobile-drag.title',
    icon: '✋',
    summaryKey: 'businessActions.mobile-drag.summary',
    helpKey: 'businessActions.mobile-drag.help',
    risk: 'low',
    questions: [
      {
        key: 'start',
        labelKey: 'businessActions.mobile-drag.questions.start.label',
        kind: 'text',
        placeholderKey: 'businessActions.mobile-drag.questions.start.placeholder',
        required: true,
      },
      {
        key: 'end',
        labelKey: 'businessActions.mobile-drag.questions.end.label',
        kind: 'text',
        placeholderKey: 'businessActions.mobile-drag.questions.end.placeholder',
        required: true,
      },
      {
        key: 'durationMs',
        labelKey: 'businessActions.mobile-drag.questions.durationMs.label',
        kind: 'number',
        placeholderKey: 'businessActions.mobile-drag.questions.durationMs.placeholder',
      },
      deviceQuestion(),
    ],
    buildParams(answers) {
      const parse = (input: string) => {
        const parts = input
          .replace('，', ',')
          .split(',')
          .map((part) => Number(part.trim()));
        return {
          x: Number.isFinite(parts[0]) ? Number(parts[0]) : 0,
          y: Number.isFinite(parts[1]) ? Number(parts[1]) : 0,
        };
      };
      const start = parse(value(answers, 'start'));
      const end = parse(value(answers, 'end'));
      return withDevice(
        {
          fromX: start.x,
          fromY: start.y,
          toX: end.x,
          toY: end.y,
          durationMs: numberOrVariable(answers, 'durationMs', 500, 0),
        },
        answers,
      );
    },
    describe() {
      return translate('businessActions.mobile-drag.describe.1');
    },
  },
  {
    id: 'mobile-scroll-to',
    nodeType: 'mobile.scrollTo',
    category: 'mobile-input',
    titleKey: 'businessActions.mobile-scroll-to.title',
    icon: '🔄',
    summaryKey: 'businessActions.mobile-scroll-to.summary',
    helpKey: 'businessActions.mobile-scroll-to.help',
    risk: 'low',
    questions: [
      {
        key: 'target',
        labelKey: 'businessActions.mobile-scroll-to.questions.target.label',
        kind: 'text',
        placeholderKey: 'businessActions.mobile-scroll-to.questions.target.placeholder',
        required: true,
      },
      {
        key: 'direction',
        labelKey: 'businessActions.mobile-scroll-to.questions.direction.label',
        kind: 'select',
        options: [
          {
            value: 'up',
            labelKey: 'businessActions.mobile-scroll-to.questions.direction.options.up',
          },
          {
            value: 'down',
            labelKey: 'businessActions.mobile-scroll-to.questions.direction.options.down',
          },
        ],
        defaultValue: 'up',
      },
      {
        key: 'maxSwipes',
        labelKey: 'businessActions.mobile-scroll-to.questions.maxSwipes.label',
        kind: 'number',
        placeholderKey: 'businessActions.mobile-scroll-to.questions.maxSwipes.placeholder',
      },
      deviceQuestion(),
    ],
    buildParams(answers) {
      return withDevice(
        {
          target: value(answers, 'target'),
          direction: selectValue(answers, 'direction', 'up', ['up', 'down']),
          maxSwipes: numberOrVariable(answers, 'maxSwipes', 5, 1),
        },
        answers,
      );
    },
    describe(params) {
      return translate('businessActions.mobile-scroll-to.describe.1', {
        value: String(params.target ?? ''),
      });
    },
  },
  {
    id: 'mobile-screen-record',
    nodeType: 'mobile.screenRecord',
    category: 'mobile',
    titleKey: 'businessActions.mobile-screen-record.title',
    icon: '⏺️',
    summaryKey: 'businessActions.mobile-screen-record.summary',
    helpKey: 'businessActions.mobile-screen-record.help',
    risk: 'low',
    questions: [
      {
        key: 'seconds',
        labelKey: 'businessActions.mobile-screen-record.questions.seconds.label',
        kind: 'number',
        placeholderKey: 'businessActions.mobile-screen-record.questions.seconds.placeholder',
      },
      {
        key: 'path',
        labelKey: 'businessActions.mobile-screen-record.questions.path.label',
        kind: 'path',
        pathKind: 'save',
        placeholderKey: 'businessActions.mobile-screen-record.questions.path.placeholder',
        required: true,
      },
      deviceQuestion(),
    ],
    buildParams(answers) {
      return withDevice(
        { seconds: numberOrVariable(answers, 'seconds', 10, 0), path: value(answers, 'path') },
        answers,
      );
    },
    describe(params) {
      return translate('businessActions.mobile-screen-record.describe.1', {
        value: String(params.path ?? ''),
      });
    },
  },
  {
    id: 'mobile-notification',
    nodeType: 'mobile.notification',
    category: 'mobile',
    titleKey: 'businessActions.mobile-notification.title',
    icon: '🔔',
    summaryKey: 'businessActions.mobile-notification.summary',
    helpKey: 'businessActions.mobile-notification.help',
    risk: 'low',
    questions: [
      {
        key: 'action',
        labelKey: 'businessActions.mobile-notification.questions.action.label',
        kind: 'select',
        options: [
          {
            value: 'open',
            labelKey: 'businessActions.mobile-notification.questions.action.options.open',
          },
          {
            value: 'close',
            labelKey: 'businessActions.mobile-notification.questions.action.options.close',
          },
        ],
        defaultValue: 'open',
      },
      deviceQuestion(),
    ],
    buildParams(answers) {
      return withDevice(
        { action: selectValue(answers, 'action', 'open', ['open', 'close']) },
        answers,
      );
    },
    describe(params) {
      return translate('businessActions.mobile-notification.describe.1', {
        value: String(params.action ?? 'open'),
      });
    },
  },
  {
    id: 'mobile-pinch',
    nodeType: 'mobile.pinch',
    category: 'mobile-input',
    titleKey: 'businessActions.mobile-pinch.title',
    icon: '🤏',
    summaryKey: 'businessActions.mobile-pinch.summary',
    helpKey: 'businessActions.mobile-pinch.help',
    risk: 'low',
    questions: [
      {
        key: 'x',
        labelKey: 'businessActions.mobile-pinch.questions.x.label',
        kind: 'number',
        placeholderKey: 'businessActions.mobile-pinch.questions.x.placeholder',
        required: true,
      },
      {
        key: 'y',
        labelKey: 'businessActions.mobile-pinch.questions.y.label',
        kind: 'number',
        placeholderKey: 'businessActions.mobile-pinch.questions.y.placeholder',
        required: true,
      },
      {
        key: 'scale',
        labelKey: 'businessActions.mobile-pinch.questions.scale.label',
        kind: 'number',
        placeholderKey: 'businessActions.mobile-pinch.questions.scale.placeholder',
      },
      {
        key: 'durationMs',
        labelKey: 'businessActions.mobile-pinch.questions.durationMs.label',
        kind: 'number',
        placeholderKey: 'businessActions.mobile-pinch.questions.durationMs.placeholder',
      },
      deviceQuestion(),
    ],
    buildParams(answers) {
      return withDevice(
        {
          x: numberOrVariable(answers, 'x', 0),
          y: numberOrVariable(answers, 'y', 0),
          scale: numberOrVariable(answers, 'scale', 2, 0),
          durationMs: numberOrVariable(answers, 'durationMs', 400, 0),
        },
        answers,
      );
    },
    describe(params) {
      return translate('businessActions.mobile-pinch.describe.1', {
        value: `${params.x ?? 0},${params.y ?? 0} ×${params.scale ?? 2}`,
      });
    },
  },
  {
    id: 'mobile-open-url',
    nodeType: 'mobile.openUrl',
    category: 'mobile',
    titleKey: 'businessActions.mobile-open-url.title',
    icon: '🔗',
    summaryKey: 'businessActions.mobile-open-url.summary',
    helpKey: 'businessActions.mobile-open-url.help',
    risk: 'medium',
    questions: [
      {
        key: 'url',
        labelKey: 'businessActions.mobile-open-url.questions.url.label',
        kind: 'text',
        placeholderKey: 'businessActions.mobile-open-url.questions.url.placeholder',
        required: true,
      },
      {
        key: 'packageName',
        labelKey: 'businessActions.mobile-open-url.questions.packageName.label',
        kind: 'app',
        placeholderKey: 'businessActions.mobile-open-url.questions.packageName.placeholder',
      },
      deviceQuestion(),
    ],
    buildParams(answers) {
      const params: Record<string, unknown> = { url: value(answers, 'url') };
      optional(value(answers, 'packageName'), 'packageName', params);
      return withDevice(params, answers);
    },
    describe(params) {
      return translate('businessActions.mobile-open-url.describe.1', {
        value: String(params.url ?? ''),
      });
    },
  },
  {
    id: 'mobile-shell',
    nodeType: 'mobile.shell',
    category: 'mobile',
    titleKey: 'businessActions.mobile-shell.title',
    icon: '🖥️',
    summaryKey: 'businessActions.mobile-shell.summary',
    helpKey: 'businessActions.mobile-shell.help',
    risk: 'high',
    output: { variableType: 'string', defaultName: 'shellOutput' },
    questions: [
      {
        key: 'preset',
        labelKey: 'businessActions.mobile-shell.questions.preset.label',
        kind: 'select',
        defaultValue: 'custom',
        options: [
          {
            value: 'custom',
            labelKey: 'businessActions.mobile-shell.questions.preset.options.custom',
          },
          {
            value: 'logcatRecent',
            labelKey: 'businessActions.mobile-shell.questions.preset.options.logcatRecent',
          },
          {
            value: 'logcatClear',
            labelKey: 'businessActions.mobile-shell.questions.preset.options.logcatClear',
          },
        ],
      },
      {
        key: 'command',
        labelKey: 'businessActions.mobile-shell.questions.command.label',
        kind: 'longText',
        placeholderKey: 'businessActions.mobile-shell.questions.command.placeholder',
      },
      {
        key: 'output',
        labelKey: 'businessActions.mobile-shell.questions.output.label',
        kind: 'text',
        placeholderKey: 'businessActions.mobile-shell.questions.output.placeholder',
      },
      deviceQuestion(),
    ],
    buildParams(answers) {
      const preset = value(answers, 'preset') || 'custom';
      const command =
        preset === 'logcatRecent'
          ? 'logcat -d -v time -t 500'
          : preset === 'logcatClear'
            ? 'logcat -c'
            : value(answers, 'command');
      return withDevice(
        {
          command,
          output: value(answers, 'output') || 'shellOutput',
        },
        answers,
      );
    },
    describe(params) {
      return translate('businessActions.mobile-shell.describe.1', {
        value: String(params.command ?? '').slice(0, 60),
      });
    },
  },
  {
    id: 'mobile-current-app',
    nodeType: 'mobile.currentApp',
    category: 'mobile',
    titleKey: 'businessActions.mobile-current-app.title',
    icon: '📱',
    summaryKey: 'businessActions.mobile-current-app.summary',
    helpKey: 'businessActions.mobile-current-app.help',
    risk: 'low',
    output: { variableType: 'string', defaultName: 'currentApp' },
    questions: [
      {
        key: 'output',
        labelKey: 'businessActions.mobile-current-app.questions.output.label',
        kind: 'text',
        placeholderKey: 'businessActions.mobile-current-app.questions.output.placeholder',
      },
      deviceQuestion(),
    ],
    buildParams(answers) {
      return withDevice({ output: value(answers, 'output') || 'currentApp' }, answers);
    },
    describe() {
      return translate('businessActions.mobile-current-app.describe.1');
    },
  },
  {
    id: 'mobile-notifications',
    nodeType: 'mobile.notifications',
    category: 'mobile',
    titleKey: 'businessActions.mobile-notifications.title',
    icon: '🔔',
    summaryKey: 'businessActions.mobile-notifications.summary',
    helpKey: 'businessActions.mobile-notifications.help',
    risk: 'low',
    output: { variableType: 'table', defaultName: 'notifications' },
    questions: [
      {
        key: 'output',
        labelKey: 'businessActions.mobile-notifications.questions.output.label',
        kind: 'text',
        placeholderKey: 'businessActions.mobile-notifications.questions.output.placeholder',
      },
      deviceQuestion(),
    ],
    buildParams(answers) {
      return withDevice({ output: value(answers, 'output') || 'notifications' }, answers);
    },
    describe() {
      return translate('businessActions.mobile-notifications.describe.1');
    },
  },
  {
    id: 'mobile-clipboard',
    nodeType: 'mobile.clipboard',
    category: 'mobile',
    titleKey: 'businessActions.mobile-clipboard.title',
    icon: '📋',
    summaryKey: 'businessActions.mobile-clipboard.summary',
    helpKey: 'businessActions.mobile-clipboard.help',
    risk: 'medium',
    questions: [
      {
        key: 'action',
        labelKey: 'businessActions.mobile-clipboard.questions.action.label',
        kind: 'select',
        defaultValue: 'read',
        options: [
          {
            value: 'read',
            labelKey: 'businessActions.mobile-clipboard.questions.action.options.read',
          },
          {
            value: 'write',
            labelKey: 'businessActions.mobile-clipboard.questions.action.options.write',
          },
        ],
      },
      {
        key: 'text',
        labelKey: 'businessActions.mobile-clipboard.questions.text.label',
        kind: 'longText',
        placeholderKey: 'businessActions.mobile-clipboard.questions.text.placeholder',
      },
      {
        key: 'output',
        labelKey: 'businessActions.mobile-clipboard.questions.output.label',
        kind: 'text',
        placeholderKey: 'businessActions.mobile-clipboard.questions.output.placeholder',
      },
      deviceQuestion(),
    ],
    buildParams(answers) {
      const action = selectValue(answers, 'action', 'read', ['read', 'write']);
      const params: Record<string, unknown> = { action };
      if (action === 'write') {
        params.text = value(answers, 'text');
      } else {
        params.output = value(answers, 'output') || 'clipboardText';
      }
      return withDevice(params, answers);
    },
    describe(params) {
      return translate('businessActions.mobile-clipboard.describe.1', {
        value: String(params.action ?? 'read'),
      });
    },
  },
  {
    id: 'browser-evaluate',
    nodeType: 'browser.evaluate',
    category: 'browser-data',
    titleKey: 'businessActions.browser-evaluate.title',
    icon: '🧪',
    summaryKey: 'businessActions.browser-evaluate.summary',
    helpKey: 'businessActions.browser-evaluate.help',
    risk: 'medium',
    output: { variableType: 'string', defaultName: 'evaluateResult' },
    questions: [
      {
        key: 'script',
        labelKey: 'businessActions.browser-evaluate.questions.script.label',
        kind: 'longText',
        placeholderKey: 'businessActions.browser-evaluate.questions.script.placeholder',
        required: true,
      },
    ],
    buildParams(answers) {
      return { script: value(answers, 'script') };
    },
    describe() {
      return translate('businessActions.browser-evaluate.describe.1');
    },
  },
  {
    id: 'browser-wait-response',
    nodeType: 'browser.waitResponse',
    category: 'browser-data',
    titleKey: 'businessActions.browser-wait-response.title',
    icon: '📡',
    summaryKey: 'businessActions.browser-wait-response.summary',
    helpKey: 'businessActions.browser-wait-response.help',
    risk: 'low',
    output: { variableType: 'string', defaultName: 'responseBody' },
    questions: [
      {
        key: 'url',
        labelKey: 'businessActions.browser-wait-response.questions.url.label',
        kind: 'text',
        placeholderKey: 'businessActions.browser-wait-response.questions.url.placeholder',
        required: true,
      },
      {
        key: 'method',
        labelKey: 'businessActions.browser-wait-response.questions.method.label',
        kind: 'select',
        options: [
          {
            value: '',
            labelKey: 'businessActions.browser-wait-response.questions.method.options.any',
          },
          { value: 'GET', label: 'GET' },
          { value: 'POST', label: 'POST' },
          { value: 'PUT', label: 'PUT' },
          { value: 'DELETE', label: 'DELETE' },
          { value: 'PATCH', label: 'PATCH' },
        ],
      },
    ],
    buildParams(answers) {
      const method = selectValue(answers, 'method', '', [
        '',
        'GET',
        'POST',
        'PUT',
        'DELETE',
        'PATCH',
      ]);
      return { url: value(answers, 'url'), ...(method ? { method } : {}) };
    },
    describe(params) {
      return translate('businessActions.browser-wait-response.describe.1', {
        value: String(params.url ?? ''),
      });
    },
  },
  {
    id: 'browser-save-page',
    nodeType: 'browser.savePage',
    category: 'browser-data',
    titleKey: 'businessActions.browser-save-page.title',
    icon: '📄',
    summaryKey: 'businessActions.browser-save-page.summary',
    helpKey: 'businessActions.browser-save-page.help',
    risk: 'low',
    questions: [
      {
        key: 'path',
        labelKey: 'businessActions.browser-save-page.questions.path.label',
        kind: 'path',
        pathKind: 'save',
        placeholderKey: 'businessActions.browser-save-page.questions.path.placeholder',
        required: true,
      },
      {
        key: 'format',
        labelKey: 'businessActions.browser-save-page.questions.format.label',
        kind: 'select',
        options: [
          {
            value: 'pdf',
            labelKey: 'businessActions.browser-save-page.questions.format.options.pdf',
          },
          {
            value: 'html',
            labelKey: 'businessActions.browser-save-page.questions.format.options.html',
          },
        ],
      },
    ],
    buildParams(answers) {
      const format = selectValue(answers, 'format', 'pdf', ['pdf', 'html']);
      return { path: value(answers, 'path'), format };
    },
    describe(params) {
      return translate('businessActions.browser-save-page.describe.1', {
        value: String(params.path ?? ''),
      });
    },
  },
  {
    id: 'browser-assert',
    nodeType: 'browser.assert',
    category: 'browser-data',
    titleKey: 'businessActions.browser-assert.title',
    icon: '✅',
    summaryKey: 'businessActions.browser-assert.summary',
    helpKey: 'businessActions.browser-assert.help',
    risk: 'low',
    questions: [
      {
        key: 'target',
        labelKey: 'businessActions.browser-assert.questions.target.label',
        kind: 'text',
        placeholderKey: 'businessActions.browser-assert.questions.target.placeholder',
        required: true,
      },
      {
        key: 'kind',
        labelKey: 'businessActions.browser-assert.questions.kind.label',
        kind: 'select',
        options: [
          {
            value: 'exists',
            labelKey: 'businessActions.browser-assert.questions.kind.options.exists',
          },
          {
            value: 'count',
            labelKey: 'businessActions.browser-assert.questions.kind.options.count',
          },
          { value: 'text', labelKey: 'businessActions.browser-assert.questions.kind.options.text' },
          {
            value: 'attribute',
            labelKey: 'businessActions.browser-assert.questions.kind.options.attribute',
          },
        ],
      },
      {
        key: 'expected',
        labelKey: 'businessActions.browser-assert.questions.expected.label',
        kind: 'text',
        placeholderKey: 'businessActions.browser-assert.questions.expected.placeholder',
      },
      {
        key: 'attribute',
        labelKey: 'businessActions.browser-assert.questions.attribute.label',
        kind: 'text',
        placeholderKey: 'businessActions.browser-assert.questions.attribute.placeholder',
        suggestions: ['text', 'html', 'value', 'class', 'id', 'href', 'src', 'title', 'aria-label'],
      },
    ],
    buildParams(answers) {
      const kind = selectValue(answers, 'kind', 'exists', ['exists', 'count', 'text', 'attribute']);
      const expected = value(answers, 'expected');
      const attribute = value(answers, 'attribute');
      return {
        target: value(answers, 'target'),
        kind,
        ...(expected ? { expected } : {}),
        ...(attribute ? { attribute } : {}),
      };
    },
    describe(params) {
      return translate('businessActions.browser-assert.describe.1', {
        value: describeTarget(params),
      });
    },
  },
  {
    id: 'browser-refresh',
    nodeType: 'browser.refresh',
    category: 'browser',
    titleKey: 'businessActions.browser-refresh.title',
    icon: '🔄',
    summaryKey: 'businessActions.browser-refresh.summary',
    helpKey: 'businessActions.browser-refresh.help',
    risk: 'low',
    questions: [
      {
        key: 'timeoutSeconds',
        labelKey: 'businessActions.browser-refresh.questions.timeoutseconds.label',
        kind: 'number',
        defaultValue: '30',
      },
    ],
    buildParams(answers) {
      return {
        timeoutMs: numberOrVariableScaled(answers, 'timeoutSeconds', 30, 1000, 1),
      };
    },
    describe() {
      return translate('businessActions.browser-refresh.describe.1');
    },
  },
  {
    id: 'browser-right-click',
    nodeType: 'browser.rightClick',
    category: 'browser-input',
    titleKey: 'businessActions.browser-right-click.title',
    icon: '🖱️',
    summaryKey: 'businessActions.browser-right-click.summary',
    helpKey: 'businessActions.browser-right-click.help',
    risk: 'low',
    questions: [
      {
        key: 'target',
        labelKey: 'businessActions.browser-right-click.questions.target.label',
        kind: 'text',
        placeholderKey: 'businessActions.browser-right-click.questions.target.placeholder',
        required: true,
      },
    ],
    buildParams(answers) {
      return { target: value(answers, 'target') };
    },
    describe(params) {
      return translate('businessActions.browser-right-click.describe.1', {
        value: describeTarget(params),
      });
    },
  },
  {
    id: 'browser-drag',
    nodeType: 'browser.drag',
    category: 'browser-input',
    titleKey: 'businessActions.browser-drag.title',
    icon: '✋',
    summaryKey: 'businessActions.browser-drag.summary',
    helpKey: 'businessActions.browser-drag.help',
    risk: 'low',
    questions: [
      {
        key: 'source',
        labelKey: 'businessActions.browser-drag.questions.source.label',
        kind: 'text',
        placeholderKey: 'businessActions.browser-drag.questions.source.placeholder',
        required: true,
      },
      {
        key: 'target',
        labelKey: 'businessActions.browser-drag.questions.target.label',
        kind: 'text',
        placeholderKey: 'businessActions.browser-drag.questions.target.placeholder',
        required: true,
      },
    ],
    buildParams(answers) {
      return { source: value(answers, 'source'), target: value(answers, 'target') };
    },
    describe(params) {
      return translate('businessActions.browser-drag.describe.1', {
        value: String(params.source ?? ''),
        value2: String(params.target ?? ''),
      });
    },
  },
  {
    id: 'browser-screenshot',
    nodeType: 'browser.screenshot',
    category: 'browser-data',
    titleKey: 'businessActions.browser-screenshot.title',
    icon: '📸',
    summaryKey: 'businessActions.browser-screenshot.summary',
    helpKey: 'businessActions.browser-screenshot.help',
    risk: 'low',
    questions: [
      {
        key: 'path',
        labelKey: 'businessActions.browser-screenshot.questions.path.label',
        kind: 'path',
        pathKind: 'save',
        placeholderKey: 'businessActions.browser-screenshot.questions.path.placeholder',
        required: true,
      },
      {
        key: 'scope',
        labelKey: 'businessActions.browser-screenshot.questions.scope.label',
        kind: 'select',
        defaultValue: 'full',
        options: [
          {
            value: 'full',
            labelKey: 'businessActions.browser-screenshot.questions.scope.options.full',
          },
          {
            value: 'viewport',
            labelKey: 'businessActions.browser-screenshot.questions.scope.options.viewport',
          },
        ],
      },
      {
        key: 'target',
        labelKey: 'businessActions.browser-screenshot.questions.target.label',
        kind: 'text',
        placeholderKey: 'businessActions.browser-screenshot.questions.target.placeholder',
      },
    ],
    buildParams(answers) {
      const params: Record<string, unknown> = {
        path: value(answers, 'path'),
        fullPage: value(answers, 'scope') !== 'viewport',
      };
      optional(value(answers, 'target'), 'target', params);
      if (params.target) params.fullPage = false;
      return params;
    },
    describe(params) {
      if (params.target) {
        return translate('businessActions.browser-screenshot.describe.2', {
          value: describeTarget(params),
        });
      }
      return translate('businessActions.browser-screenshot.describe.1', {
        value: String(params.path ?? ''),
      });
    },
  },
  {
    id: 'browser-fill-date',
    nodeType: 'browser.fillDate',
    category: 'browser-input',
    titleKey: 'businessActions.browser-fill-date.title',
    icon: '🗓️',
    summaryKey: 'businessActions.browser-fill-date.summary',
    helpKey: 'businessActions.browser-fill-date.help',
    risk: 'low',
    questions: [
      {
        key: 'target',
        labelKey: 'businessActions.browser-fill-date.questions.target.label',
        kind: 'text',
        placeholderKey: 'businessActions.browser-fill-date.questions.target.placeholder',
        required: true,
      },
      {
        key: 'value',
        labelKey: 'businessActions.browser-fill-date.questions.value.label',
        kind: 'text',
        placeholderKey: 'businessActions.browser-fill-date.questions.value.placeholder',
        required: true,
      },
    ],
    buildParams(answers) {
      return { target: value(answers, 'target'), value: value(answers, 'value') };
    },
    describe(params) {
      return translate('businessActions.browser-fill-date.describe.1', {
        value: describeTarget(params),
        value2: String(params.value ?? ''),
      });
    },
  },
  {
    id: 'browser-cookie',
    nodeType: 'browser.cookie',
    category: 'browser',
    titleKey: 'businessActions.browser-cookie.title',
    icon: '🍪',
    summaryKey: 'businessActions.browser-cookie.summary',
    helpKey: 'businessActions.browser-cookie.help',
    risk: 'medium',
    questions: [
      {
        key: 'action',
        labelKey: 'businessActions.browser-cookie.questions.action.label',
        kind: 'select',
        defaultValue: 'get',
        options: [
          { value: 'get', labelKey: 'businessActions.browser-cookie.questions.action.options.get' },
          { value: 'set', labelKey: 'businessActions.browser-cookie.questions.action.options.set' },
          {
            value: 'clear',
            labelKey: 'businessActions.browser-cookie.questions.action.options.clear',
          },
          {
            value: 'export',
            labelKey: 'businessActions.browser-cookie.questions.action.options.export',
          },
          {
            value: 'import',
            labelKey: 'businessActions.browser-cookie.questions.action.options.import',
          },
        ],
      },
      {
        key: 'input',
        labelKey: 'businessActions.browser-cookie.questions.input.label',
        kind: 'longText',
        placeholderKey: 'businessActions.browser-cookie.questions.input.placeholder',
      },
    ],
    buildParams(answers) {
      const action = selectValue(answers, 'action', 'get', [
        'get',
        'set',
        'clear',
        'export',
        'import',
      ]);
      const input = value(answers, 'input');
      const [name = '', cookieValue = '', url = ''] = input.split('|');
      if (action === 'get') return { action, output: 'cookies' };
      if (action === 'clear') return { action };
      if (action === 'export' || action === 'import') {
        return { action, path: input.trim() };
      }
      const params: Record<string, unknown> = { action, name: name.trim(), value: cookieValue };
      optional(url.trim(), 'url', params);
      return params;
    },
    describe(params) {
      return translate('businessActions.browser-cookie.describe.1', {
        value: String(params.action ?? 'get'),
      });
    },
  },
  {
    id: 'browser-storage',
    nodeType: 'browser.storage',
    category: 'browser',
    titleKey: 'businessActions.browser-storage.title',
    icon: '💾',
    summaryKey: 'businessActions.browser-storage.summary',
    helpKey: 'businessActions.browser-storage.help',
    risk: 'medium',
    questions: [
      {
        key: 'action',
        labelKey: 'businessActions.browser-storage.questions.action.label',
        kind: 'select',
        defaultValue: 'get',
        options: [
          {
            value: 'get',
            labelKey: 'businessActions.browser-storage.questions.action.options.get',
          },
          {
            value: 'set',
            labelKey: 'businessActions.browser-storage.questions.action.options.set',
          },
          {
            value: 'remove',
            labelKey: 'businessActions.browser-storage.questions.action.options.remove',
          },
          {
            value: 'clear',
            labelKey: 'businessActions.browser-storage.questions.action.options.clear',
          },
          {
            value: 'export',
            labelKey: 'businessActions.browser-storage.questions.action.options.export',
          },
        ],
      },
      {
        key: 'input',
        labelKey: 'businessActions.browser-storage.questions.input.label',
        kind: 'browserStorage',
        placeholderKey: 'businessActions.browser-storage.questions.input.placeholder',
      },
    ],
    buildParams(answers) {
      const action = selectValue(answers, 'action', 'get', [
        'get',
        'set',
        'remove',
        'clear',
        'export',
      ]);
      const input = value(answers, 'input');
      if (action === 'export') {
        return { action, path: input };
      }
      const [scopeText = 'local', key = '', storageValue = ''] = input.split('|');
      const params: Record<string, unknown> = {
        action,
        scope: scopeText.trim() === 'session' ? 'session' : 'local',
        output: 'storageValue',
      };
      if (key.trim()) params.key = key.trim();
      if (action === 'set') params.value = storageValue;
      return params;
    },
    describe(params) {
      return translate('businessActions.browser-storage.describe.1', {
        value: String(params.action ?? 'get'),
      });
    },
  },
  {
    id: 'browser-route',
    nodeType: 'browser.route',
    category: 'browser',
    titleKey: 'businessActions.browser-route.title',
    icon: '🛰️',
    summaryKey: 'businessActions.browser-route.summary',
    helpKey: 'businessActions.browser-route.help',
    risk: 'medium',
    questions: [
      {
        key: 'url',
        labelKey: 'businessActions.browser-route.questions.url.label',
        kind: 'text',
        placeholderKey: 'businessActions.browser-route.questions.url.placeholder',
        required: true,
      },
      {
        key: 'action',
        labelKey: 'businessActions.browser-route.questions.action.label',
        kind: 'select',
        defaultValue: 'mock',
        options: [
          {
            value: 'mock',
            labelKey: 'businessActions.browser-route.questions.action.options.mock',
          },
          {
            value: 'block',
            labelKey: 'businessActions.browser-route.questions.action.options.block',
          },
          {
            value: 'headers',
            labelKey: 'businessActions.browser-route.questions.action.options.headers',
          },
        ],
      },
      {
        key: 'method',
        labelKey: 'businessActions.browser-route.questions.method.label',
        kind: 'select',
        defaultValue: '',
        options: [
          { value: '', label: 'Any' },
          { value: 'GET', label: 'GET' },
          { value: 'POST', label: 'POST' },
          { value: 'PUT', label: 'PUT' },
          { value: 'PATCH', label: 'PATCH' },
          { value: 'DELETE', label: 'DELETE' },
          { value: 'HEAD', label: 'HEAD' },
          { value: 'OPTIONS', label: 'OPTIONS' },
        ],
      },
      {
        key: 'response',
        labelKey: 'businessActions.browser-route.questions.response.label',
        kind: 'longText',
        placeholderKey: 'businessActions.browser-route.questions.response.placeholder',
      },
      {
        key: 'status',
        labelKey: 'businessActions.browser-route.questions.status.label',
        kind: 'number',
        placeholderKey: 'businessActions.browser-route.questions.status.placeholder',
      },
    ],
    buildParams(answers) {
      const action = selectValue(answers, 'action', 'mock', ['mock', 'block', 'headers']);
      const response = value(answers, 'response');
      const params: Record<string, unknown> = { url: value(answers, 'url'), action };
      const method = value(answers, 'method');
      if (method) params.method = method.toUpperCase();
      if (value(answers, 'status')) {
        params.status = numberOrVariable(answers, 'status', 200, 100);
      }
      if (action === 'mock' && response) {
        params.body = response;
        const trimmed = response.trim();
        params.contentType =
          trimmed.startsWith('{') || trimmed.startsWith('[') ? 'application/json' : 'text/plain';
      }
      if (action === 'headers' && response) params.headers = response;
      return params;
    },
    describe(params) {
      return translate('businessActions.browser-route.describe.1', {
        value: String(params.url ?? ''),
      });
    },
  },
  {
    id: 'browser-clear-routes',
    nodeType: 'browser.clearRoutes',
    category: 'browser',
    titleKey: 'businessActions.browser-clear-routes.title',
    icon: '🧹',
    summaryKey: 'businessActions.browser-clear-routes.summary',
    helpKey: 'businessActions.browser-clear-routes.help',
    risk: 'low',
    questions: [],
    buildParams() {
      return {};
    },
    describe() {
      return translate('businessActions.browser-clear-routes.describe.1');
    },
  },
  {
    id: 'browser-wait-download',
    nodeType: 'browser.waitDownload',
    category: 'browser-data',
    titleKey: 'businessActions.browser-wait-download.title',
    icon: '⬇️',
    summaryKey: 'businessActions.browser-wait-download.summary',
    helpKey: 'businessActions.browser-wait-download.help',
    risk: 'low',
    questions: [
      {
        key: 'path',
        labelKey: 'businessActions.browser-wait-download.questions.path.label',
        kind: 'path',
        pathKind: 'save',
        placeholderKey: 'businessActions.browser-wait-download.questions.path.placeholder',
        required: true,
      },
      {
        key: 'target',
        labelKey: 'businessActions.browser-wait-download.questions.target.label',
        kind: 'text',
        placeholderKey: 'businessActions.browser-wait-download.questions.target.placeholder',
      },
      {
        key: 'timeoutMs',
        labelKey: 'businessActions.browser-wait-download.questions.timeoutMs.label',
        kind: 'number',
        placeholderKey: 'businessActions.browser-wait-download.questions.timeoutMs.placeholder',
      },
    ],
    buildParams(answers) {
      const params: Record<string, unknown> = {
        path: value(answers, 'path'),
        timeoutMs: numberOrVariable(answers, 'timeoutMs', 30000, 0),
      };
      const target = value(answers, 'target');
      if (target) params.target = target;
      return params;
    },
    describe(params) {
      return translate('businessActions.browser-wait-download.describe.1', {
        value: String(params.path ?? ''),
      });
    },
  },
  {
    id: 'browser-modify-request',
    nodeType: 'browser.modifyRequest',
    category: 'browser',
    titleKey: 'businessActions.browser-modify-request.title',
    icon: '✏️',
    summaryKey: 'businessActions.browser-modify-request.summary',
    helpKey: 'businessActions.browser-modify-request.help',
    risk: 'medium',
    questions: [
      {
        key: 'url',
        labelKey: 'businessActions.browser-modify-request.questions.url.label',
        kind: 'text',
        placeholderKey: 'businessActions.browser-modify-request.questions.url.placeholder',
        required: true,
      },
      {
        key: 'method',
        labelKey: 'businessActions.browser-modify-request.questions.method.label',
        kind: 'select',
        defaultValue: '',
        options: [
          { value: '', label: 'Any' },
          { value: 'GET', label: 'GET' },
          { value: 'POST', label: 'POST' },
          { value: 'PUT', label: 'PUT' },
          { value: 'PATCH', label: 'PATCH' },
          { value: 'DELETE', label: 'DELETE' },
          { value: 'HEAD', label: 'HEAD' },
          { value: 'OPTIONS', label: 'OPTIONS' },
        ],
      },
      {
        key: 'headers',
        labelKey: 'businessActions.browser-modify-request.questions.headers.label',
        kind: 'longText',
        placeholderKey: 'businessActions.browser-modify-request.questions.headers.placeholder',
      },
      {
        key: 'body',
        labelKey: 'businessActions.browser-modify-request.questions.body.label',
        kind: 'longText',
        placeholderKey: 'businessActions.browser-modify-request.questions.body.placeholder',
      },
      {
        key: 'priority',
        labelKey: 'businessActions.browser-modify-request.questions.priority.label',
        kind: 'number',
        placeholderKey: 'businessActions.browser-modify-request.questions.priority.placeholder',
      },
    ],
    buildParams(answers) {
      const params: Record<string, unknown> = {
        url: value(answers, 'url'),
        priority: numberOrVariable(answers, 'priority', 0, 0),
      };
      optional(value(answers, 'method'), 'method', params);
      optional(value(answers, 'headers'), 'headers', params);
      optional(value(answers, 'body'), 'body', params);
      return params;
    },
    describe(params) {
      return translate('businessActions.browser-modify-request.describe.1', {
        value: String(params.url ?? ''),
      });
    },
  },
  {
    id: 'browser-export-har',
    nodeType: 'browser.exportHar',
    category: 'browser',
    titleKey: 'businessActions.browser-export-har.title',
    icon: '🧾',
    summaryKey: 'businessActions.browser-export-har.summary',
    helpKey: 'businessActions.browser-export-har.help',
    risk: 'low',
    questions: [
      {
        key: 'path',
        labelKey: 'businessActions.browser-export-har.questions.path.label',
        kind: 'path',
        pathKind: 'save',
        placeholderKey: 'businessActions.browser-export-har.questions.path.placeholder',
        required: true,
      },
    ],
    buildParams(answers) {
      return { path: value(answers, 'path') };
    },
    describe(params) {
      return translate('businessActions.browser-export-har.describe.1', {
        value: String(params.path ?? ''),
      });
    },
  },
  {
    id: 'browser-trace',
    nodeType: 'browser.trace',
    category: 'browser',
    titleKey: 'businessActions.browser-trace.title',
    icon: '🎬',
    summaryKey: 'businessActions.browser-trace.summary',
    helpKey: 'businessActions.browser-trace.help',
    risk: 'low',
    questions: [
      {
        key: 'action',
        labelKey: 'businessActions.browser-trace.questions.action.label',
        kind: 'select',
        defaultValue: 'start',
        options: [
          {
            value: 'start',
            labelKey: 'businessActions.browser-trace.questions.action.options.start',
          },
          {
            value: 'stop',
            labelKey: 'businessActions.browser-trace.questions.action.options.stop',
          },
        ],
      },
      {
        key: 'path',
        labelKey: 'businessActions.browser-trace.questions.path.label',
        kind: 'path',
        pathKind: 'save',
        placeholderKey: 'businessActions.browser-trace.questions.path.placeholder',
      },
    ],
    buildParams(answers) {
      const action = selectValue(answers, 'action', 'start', ['start', 'stop']);
      const params: Record<string, unknown> = { action };
      optional(value(answers, 'path'), 'path', params);
      return params;
    },
    describe(params) {
      return translate('businessActions.browser-trace.describe.1', {
        value: String(params.action ?? 'start'),
      });
    },
  },
  {
    id: 'browser-permissions',
    nodeType: 'browser.permissions',
    category: 'browser',
    titleKey: 'businessActions.browser-permissions.title',
    icon: '🛂',
    summaryKey: 'businessActions.browser-permissions.summary',
    helpKey: 'businessActions.browser-permissions.help',
    risk: 'low',
    questions: [
      {
        key: 'action',
        labelKey: 'businessActions.browser-permissions.questions.action.label',
        kind: 'select',
        defaultValue: 'grant',
        options: [
          {
            value: 'grant',
            labelKey: 'businessActions.browser-permissions.questions.action.options.grant',
          },
          {
            value: 'clear',
            labelKey: 'businessActions.browser-permissions.questions.action.options.clear',
          },
        ],
      },
      {
        key: 'permissions',
        labelKey: 'businessActions.browser-permissions.questions.permissions.label',
        kind: 'text',
        placeholderKey: 'businessActions.browser-permissions.questions.permissions.placeholder',
      },
      {
        key: 'origin',
        labelKey: 'businessActions.browser-permissions.questions.origin.label',
        kind: 'text',
        placeholderKey: 'businessActions.browser-permissions.questions.origin.placeholder',
      },
    ],
    buildParams(answers) {
      const action = selectValue(answers, 'action', 'grant', ['grant', 'clear']);
      const params: Record<string, unknown> = { action };
      if (action === 'grant') {
        params.permissions = splitList(answers, 'permissions');
      }
      optional(value(answers, 'origin'), 'origin', params);
      return params;
    },
    describe(params) {
      return translate('businessActions.browser-permissions.describe.1', {
        value: String(params.action ?? 'grant'),
      });
    },
  },
  {
    id: 'browser-geolocation',
    nodeType: 'browser.geolocation',
    category: 'browser',
    titleKey: 'businessActions.browser-geolocation.title',
    icon: '📍',
    summaryKey: 'businessActions.browser-geolocation.summary',
    helpKey: 'businessActions.browser-geolocation.help',
    risk: 'low',
    questions: [
      {
        key: 'latitude',
        labelKey: 'businessActions.browser-geolocation.questions.latitude.label',
        kind: 'number',
        placeholderKey: 'businessActions.browser-geolocation.questions.latitude.placeholder',
        required: true,
      },
      {
        key: 'longitude',
        labelKey: 'businessActions.browser-geolocation.questions.longitude.label',
        kind: 'number',
        placeholderKey: 'businessActions.browser-geolocation.questions.longitude.placeholder',
        required: true,
      },
      {
        key: 'accuracy',
        labelKey: 'businessActions.browser-geolocation.questions.accuracy.label',
        kind: 'number',
        placeholderKey: 'businessActions.browser-geolocation.questions.accuracy.placeholder',
      },
    ],
    buildParams(answers) {
      return {
        latitude: numberOrVariable(answers, 'latitude', 0),
        longitude: numberOrVariable(answers, 'longitude', 0),
        accuracy: numberOrVariable(answers, 'accuracy', 10, 0),
      };
    },
    describe(params) {
      return translate('businessActions.browser-geolocation.describe.1', {
        value: `${params.latitude ?? 0},${params.longitude ?? 0}`,
      });
    },
  },
  {
    id: 'browser-wait-websocket',
    nodeType: 'browser.waitWebSocket',
    category: 'browser-data',
    titleKey: 'businessActions.browser-wait-websocket.title',
    icon: '📨',
    summaryKey: 'businessActions.browser-wait-websocket.summary',
    helpKey: 'businessActions.browser-wait-websocket.help',
    risk: 'low',
    output: { variableType: 'string', defaultName: 'webSocketFrame' },
    questions: [
      {
        key: 'url',
        labelKey: 'businessActions.browser-wait-websocket.questions.url.label',
        kind: 'text',
        placeholderKey: 'businessActions.browser-wait-websocket.questions.url.placeholder',
      },
      {
        key: 'direction',
        labelKey: 'businessActions.browser-wait-websocket.questions.direction.label',
        kind: 'select',
        defaultValue: 'received',
        options: [
          {
            value: 'received',
            labelKey: 'businessActions.browser-wait-websocket.questions.direction.options.received',
          },
          {
            value: 'sent',
            labelKey: 'businessActions.browser-wait-websocket.questions.direction.options.sent',
          },
        ],
      },
      {
        key: 'text',
        labelKey: 'businessActions.browser-wait-websocket.questions.text.label',
        kind: 'text',
        placeholderKey: 'businessActions.browser-wait-websocket.questions.text.placeholder',
      },
      {
        key: 'timeoutMs',
        labelKey: 'businessActions.browser-wait-websocket.questions.timeoutMs.label',
        kind: 'number',
        placeholderKey: 'businessActions.browser-wait-websocket.questions.timeoutMs.placeholder',
      },
      {
        key: 'output',
        labelKey: 'businessActions.browser-wait-websocket.questions.output.label',
        kind: 'text',
        placeholderKey: 'businessActions.browser-wait-websocket.questions.output.placeholder',
      },
    ],
    buildParams(answers) {
      const params: Record<string, unknown> = {
        direction: selectValue(answers, 'direction', 'received', ['received', 'sent']),
        timeoutMs: numberOrVariable(answers, 'timeoutMs', 15000, 0),
        output: value(answers, 'output') || 'webSocketFrame',
      };
      optional(value(answers, 'url'), 'url', params);
      optional(value(answers, 'text'), 'text', params);
      return params;
    },
    describe(params) {
      return translate('businessActions.browser-wait-websocket.describe.1', {
        value: String(params.url ?? '*'),
      });
    },
  },
  {
    id: 'browser-client-cert',
    nodeType: 'browser.clientCert',
    category: 'browser',
    titleKey: 'businessActions.browser-client-cert.title',
    icon: '🔐',
    summaryKey: 'businessActions.browser-client-cert.summary',
    helpKey: 'businessActions.browser-client-cert.help',
    risk: 'medium',
    questions: [
      {
        key: 'origin',
        labelKey: 'businessActions.browser-client-cert.questions.origin.label',
        kind: 'text',
        placeholderKey: 'businessActions.browser-client-cert.questions.origin.placeholder',
        required: true,
      },
      {
        key: 'certPath',
        labelKey: 'businessActions.browser-client-cert.questions.certPath.label',
        kind: 'path',
        pathKind: 'file',
        placeholderKey: 'businessActions.browser-client-cert.questions.certPath.placeholder',
      },
      {
        key: 'keyPath',
        labelKey: 'businessActions.browser-client-cert.questions.keyPath.label',
        kind: 'path',
        pathKind: 'file',
        placeholderKey: 'businessActions.browser-client-cert.questions.keyPath.placeholder',
      },
      {
        key: 'pfxPath',
        labelKey: 'businessActions.browser-client-cert.questions.pfxPath.label',
        kind: 'path',
        pathKind: 'file',
        placeholderKey: 'businessActions.browser-client-cert.questions.pfxPath.placeholder',
      },
      {
        key: 'passphrase',
        labelKey: 'businessActions.browser-client-cert.questions.passphrase.label',
        kind: 'text',
        placeholderKey: 'businessActions.browser-client-cert.questions.passphrase.placeholder',
      },
    ],
    buildParams(answers) {
      const params: Record<string, unknown> = { origin: value(answers, 'origin') };
      optional(value(answers, 'certPath'), 'certPath', params);
      optional(value(answers, 'keyPath'), 'keyPath', params);
      optional(value(answers, 'pfxPath'), 'pfxPath', params);
      optional(value(answers, 'passphrase'), 'passphrase', params);
      return params;
    },
    describe(params) {
      return translate('businessActions.browser-client-cert.describe.1', {
        value: String(params.origin ?? ''),
      });
    },
  },
  {
    id: 'desktop-assert',
    nodeType: 'desktop.assert',
    category: 'desktop-input',
    titleKey: 'businessActions.desktop-assert.title',
    icon: '✅',
    summaryKey: 'businessActions.desktop-assert.summary',
    helpKey: 'businessActions.desktop-assert.help',
    risk: 'low',
    questions: [
      {
        key: 'target',
        labelKey: 'businessActions.desktop-assert.questions.target.label',
        kind: 'text',
        placeholderKey: 'businessActions.desktop-assert.questions.target.placeholder',
        required: true,
      },
      {
        key: 'kind',
        labelKey: 'businessActions.desktop-assert.questions.kind.label',
        kind: 'select',
        options: [
          {
            value: 'exists',
            labelKey: 'businessActions.desktop-assert.questions.kind.options.exists',
          },
          {
            value: 'enabled',
            labelKey: 'businessActions.desktop-assert.questions.kind.options.enabled',
          },
          {
            value: 'visible',
            labelKey: 'businessActions.desktop-assert.questions.kind.options.visible',
          },
          {
            value: 'checked',
            labelKey: 'businessActions.desktop-assert.questions.kind.options.checked',
          },
          { value: 'text', labelKey: 'businessActions.desktop-assert.questions.kind.options.text' },
        ],
      },
      {
        key: 'expected',
        labelKey: 'businessActions.desktop-assert.questions.expected.label',
        kind: 'text',
        placeholderKey: 'businessActions.desktop-assert.questions.expected.placeholder',
      },
    ],
    buildParams(answers) {
      const kind = selectValue(answers, 'kind', 'exists', [
        'exists',
        'enabled',
        'visible',
        'checked',
        'text',
      ]);
      const expected = value(answers, 'expected');
      return { target: value(answers, 'target'), kind, ...(expected ? { expected } : {}) };
    },
    describe(params) {
      return translate('businessActions.desktop-assert.describe.1', {
        value: describeTarget(params),
      });
    },
  },
  {
    id: 'desktop-read-text',
    nodeType: 'desktop.readText',
    category: 'desktop',
    titleKey: 'businessActions.desktop-read-text.title',
    icon: '📖',
    summaryKey: 'businessActions.desktop-read-text.summary',
    helpKey: 'businessActions.desktop-read-text.help',
    risk: 'low',
    output: { variableType: 'string', defaultName: 'desktopText' },
    questions: [
      {
        key: 'window',
        labelKey: 'businessActions.desktop-read-text.questions.window.label',
        kind: 'desktopWindow',
        placeholderKey: 'businessActions.desktop-read-text.questions.window.placeholder',
        required: true,
      },
      {
        key: 'target',
        labelKey: 'businessActions.desktop-read-text.questions.target.label',
        kind: 'text',
        placeholderKey: 'businessActions.desktop-read-text.questions.target.placeholder',
        required: true,
      },
    ],
    buildParams(answers) {
      return { target: value(answers, 'target'), window: value(answers, 'window') };
    },
    describe(params) {
      return translate('businessActions.desktop-read-text.describe.1', {
        value: String(params.window ?? ''),
      });
    },
  },
  {
    id: 'desktop-wait-for',
    nodeType: 'desktop.waitFor',
    category: 'desktop-input',
    titleKey: 'businessActions.desktop-wait-for.title',
    icon: '⏳',
    summaryKey: 'businessActions.desktop-wait-for.summary',
    helpKey: 'businessActions.desktop-wait-for.help',
    risk: 'low',
    questions: [
      {
        key: 'window',
        labelKey: 'businessActions.desktop-wait-for.questions.window.label',
        kind: 'desktopWindow',
        placeholderKey: 'businessActions.desktop-wait-for.questions.window.placeholder',
        required: true,
      },
      {
        key: 'target',
        labelKey: 'businessActions.desktop-wait-for.questions.target.label',
        kind: 'text',
        placeholderKey: 'businessActions.desktop-wait-for.questions.target.placeholder',
        required: true,
      },
    ],
    buildParams(answers) {
      return { target: value(answers, 'target'), window: value(answers, 'window') };
    },
    describe(params) {
      return translate('businessActions.desktop-wait-for.describe.1', {
        value: String(params.window ?? ''),
      });
    },
  },
  {
    id: 'desktop-list-windows',
    nodeType: 'desktop.listWindows',
    category: 'desktop',
    titleKey: 'businessActions.desktop-list-windows.title',
    icon: '🪟',
    summaryKey: 'businessActions.desktop-list-windows.summary',
    helpKey: 'businessActions.desktop-list-windows.help',
    risk: 'low',
    output: { variableType: 'table', defaultName: 'windows' },
    questions: [
      {
        key: 'filter',
        labelKey: 'businessActions.desktop-list-windows.questions.filter.label',
        kind: 'text',
        placeholderKey: 'businessActions.desktop-list-windows.questions.filter.placeholder',
      },
      {
        key: 'scope',
        labelKey: 'businessActions.desktop-list-windows.questions.scope.label',
        kind: 'text',
        placeholderKey: 'businessActions.desktop-list-windows.questions.scope.placeholder',
      },
    ],
    buildParams(answers) {
      const params: Record<string, unknown> = { output: 'windows' };
      optional(value(answers, 'filter'), 'filter', params);
      const scope = value(answers, 'scope');
      if (/^\d+$/.test(scope)) {
        params.processId = Number(scope);
      } else if (scope) {
        params.className = scope;
      }
      return params;
    },
    describe(params) {
      const parts = [
        params.filter
          ? translate('businessActions.desktop-list-windows.describe.1', {
              value: String(params.filter),
            })
          : '',
        params.className
          ? translate('businessActions.desktop-list-windows.describe.2', {
              value: String(params.className),
            })
          : '',
        params.processId
          ? translate('businessActions.desktop-list-windows.describe.3', {
              value: String(params.processId),
            })
          : '',
      ].filter(Boolean);
      return parts.length > 0
        ? translate('businessActions.desktop-list-windows.describe.4', { value: parts.join('、') })
        : translate('businessActions.desktop-list-windows.describe.5');
    },
  },
  {
    id: 'desktop-list-controls',
    nodeType: 'desktop.listControls',
    category: 'desktop',
    titleKey: 'businessActions.desktop-list-controls.title',
    icon: '🧭',
    summaryKey: 'businessActions.desktop-list-controls.summary',
    helpKey: 'businessActions.desktop-list-controls.help',
    risk: 'low',
    output: { variableType: 'table', defaultName: 'controls' },
    questions: [
      {
        key: 'window',
        labelKey: 'businessActions.desktop-list-controls.questions.window.label',
        kind: 'desktopWindow',
        placeholderKey: 'businessActions.desktop-list-controls.questions.window.placeholder',
      },
      {
        key: 'maxItems',
        labelKey: 'businessActions.desktop-list-controls.questions.maxitems.label',
        kind: 'number',
        defaultValue: '100',
      },
    ],
    buildParams(answers) {
      const params: Record<string, unknown> = {
        output: 'controls',
        maxItems: numberOrVariable(answers, 'maxItems', 100, 1),
      };
      optional(value(answers, 'window'), 'window', params);
      return params;
    },
    describe(params) {
      return translate('businessActions.desktop-list-controls.describe.1', {
        value: String(
          params.window ?? translate('businessActions.desktop-list-controls.describe.2'),
        ),
      });
    },
  },
  {
    id: 'desktop-wait-window',
    nodeType: 'desktop.waitWindow',
    category: 'desktop',
    titleKey: 'businessActions.desktop-wait-window.title',
    icon: '🪟',
    summaryKey: 'businessActions.desktop-wait-window.summary',
    helpKey: 'businessActions.desktop-wait-window.help',
    risk: 'low',
    questions: [
      {
        key: 'title',
        labelKey: 'businessActions.desktop-wait-window.questions.title.label',
        kind: 'text',
        placeholderKey: 'businessActions.desktop-wait-window.questions.title.placeholder',
        required: true,
      },
      {
        key: 'state',
        labelKey: 'businessActions.desktop-wait-window.questions.state.label',
        kind: 'select',
        defaultValue: 'appears',
        options: [
          {
            value: 'appears',
            labelKey: 'businessActions.desktop-wait-window.questions.state.options.appears',
          },
          {
            value: 'disappears',
            labelKey: 'businessActions.desktop-wait-window.questions.state.options.disappears',
          },
        ],
      },
    ],
    buildParams(answers) {
      return {
        title: value(answers, 'title'),
        state: value(answers, 'state') || 'appears',
      };
    },
    describe(params) {
      return translate('businessActions.desktop-wait-window.describe.1', {
        value: String(params.title ?? ''),
        value2:
          params.state === 'disappears'
            ? translate('businessActions.desktop-wait-window.describe.2')
            : translate('businessActions.desktop-wait-window.describe.3'),
      });
    },
  },
  {
    id: 'desktop-move-mouse',
    nodeType: 'desktop.moveMouse',
    category: 'desktop-input',
    titleKey: 'businessActions.desktop-move-mouse.title',
    icon: '🖱️',
    summaryKey: 'businessActions.desktop-move-mouse.summary',
    helpKey: 'businessActions.desktop-move-mouse.help',
    risk: 'low',
    questions: [
      {
        key: 'target',
        labelKey: 'businessActions.desktop-move-mouse.questions.target.label',
        kind: 'text',
        placeholderKey: 'businessActions.desktop-move-mouse.questions.target.placeholder',
      },
      {
        key: 'coordinates',
        labelKey: 'businessActions.desktop-move-mouse.questions.coordinates.label',
        kind: 'text',
        placeholderKey: 'businessActions.desktop-move-mouse.questions.coordinates.placeholder',
      },
    ],
    buildParams(answers) {
      const params: Record<string, unknown> = {};
      optional(value(answers, 'target'), 'target', params);
      const coordinates = value(answers, 'coordinates');
      if (coordinates) {
        const [x, y] = coordinates.split(/[,，\s]+/).map(Number);
        if (Number.isFinite(x) && Number.isFinite(y)) {
          params.x = x;
          params.y = y;
        }
      }
      return params;
    },
    describe(params) {
      if (params.target) {
        return translate('businessActions.desktop-move-mouse.describe.1', {
          value: describeTarget(params),
        });
      }
      return translate('businessActions.desktop-move-mouse.describe.2', {
        value: String(params.x ?? ''),
        value2: String(params.y ?? ''),
      });
    },
  },
  {
    id: 'desktop-wait-idle',
    nodeType: 'desktop.waitIdle',
    category: 'desktop',
    titleKey: 'businessActions.desktop-wait-idle.title',
    icon: '🕰️',
    summaryKey: 'businessActions.desktop-wait-idle.summary',
    helpKey: 'businessActions.desktop-wait-idle.help',
    risk: 'low',
    questions: [
      {
        key: 'window',
        labelKey: 'businessActions.desktop-wait-idle.questions.window.label',
        kind: 'desktopWindow',
        placeholderKey: 'businessActions.desktop-wait-idle.questions.window.placeholder',
      },
      {
        key: 'stableSeconds',
        labelKey: 'businessActions.desktop-wait-idle.questions.stableseconds.label',
        kind: 'number',
        defaultValue: '1',
      },
    ],
    buildParams(answers) {
      const params: Record<string, unknown> = {
        stableMs: numberOrVariableScaledAtLeast(answers, 'stableSeconds', 1, 1000, 100, 0),
      };
      optional(value(answers, 'window'), 'window', params);
      return params;
    },
    describe(params) {
      return translate('businessActions.desktop-wait-idle.describe.1', {
        value: Number(params.stableMs ?? 1000) / 1000,
      });
    },
  },
  {
    id: 'desktop-wait-image',
    nodeType: 'desktop.waitImage',
    category: 'desktop',
    titleKey: 'businessActions.desktop-wait-image.title',
    icon: '🖼️',
    summaryKey: 'businessActions.desktop-wait-image.summary',
    helpKey: 'businessActions.desktop-wait-image.help',
    risk: 'low',
    questions: [
      {
        key: 'template',
        labelKey: 'businessActions.desktop-wait-image.questions.template.label',
        kind: 'longText',
        placeholderKey: 'businessActions.desktop-wait-image.questions.template.placeholder',
        required: true,
      },
      {
        key: 'state',
        labelKey: 'businessActions.desktop-wait-image.questions.state.label',
        kind: 'select',
        defaultValue: 'appear',
        options: [
          {
            value: 'appear',
            labelKey: 'businessActions.desktop-wait-image.questions.state.options.appear',
          },
          {
            value: 'disappear',
            labelKey: 'businessActions.desktop-wait-image.questions.state.options.disappear',
          },
        ],
      },
      {
        key: 'timeoutMs',
        labelKey: 'businessActions.desktop-wait-image.questions.timeoutMs.label',
        kind: 'number',
        placeholderKey: 'businessActions.desktop-wait-image.questions.timeoutMs.placeholder',
      },
      {
        key: 'threshold',
        labelKey: 'businessActions.desktop-wait-image.questions.threshold.label',
        kind: 'number',
        placeholderKey: 'businessActions.desktop-wait-image.questions.threshold.placeholder',
      },
    ],
    buildParams(answers) {
      return {
        template: value(answers, 'template'),
        state: selectValue(answers, 'state', 'appear', ['appear', 'disappear']),
        timeoutMs: numberOrVariable(answers, 'timeoutMs', 10000, 0),
        threshold: numberOrVariable(answers, 'threshold', 0.85, 0),
      };
    },
    describe(params) {
      return translate('businessActions.desktop-wait-image.describe.1', {
        value: String(params.state ?? 'appear'),
      });
    },
  },
  {
    id: 'desktop-file-dialog',
    nodeType: 'desktop.fileDialog',
    category: 'desktop',
    titleKey: 'businessActions.desktop-file-dialog.title',
    icon: '📂',
    summaryKey: 'businessActions.desktop-file-dialog.summary',
    helpKey: 'businessActions.desktop-file-dialog.help',
    risk: 'medium',
    questions: [
      {
        key: 'path',
        labelKey: 'businessActions.desktop-file-dialog.questions.path.label',
        kind: 'path',
        pathKind: 'any',
        placeholderKey: 'businessActions.desktop-file-dialog.questions.path.placeholder',
        required: true,
      },
      {
        key: 'mode',
        labelKey: 'businessActions.desktop-file-dialog.questions.mode.label',
        kind: 'select',
        defaultValue: 'open',
        options: [
          {
            value: 'open',
            labelKey: 'businessActions.desktop-file-dialog.questions.mode.options.open',
          },
          {
            value: 'save',
            labelKey: 'businessActions.desktop-file-dialog.questions.mode.options.save',
          },
        ],
      },
    ],
    buildParams(answers) {
      return {
        path: value(answers, 'path'),
        mode: value(answers, 'mode') || 'open',
      };
    },
    describe(params) {
      return translate('businessActions.desktop-file-dialog.describe.1', {
        value:
          params.mode === 'save'
            ? translate('businessActions.desktop-file-dialog.describe.2')
            : translate('businessActions.desktop-file-dialog.describe.3'),
        value2: String(params.path ?? ''),
      });
    },
  },
  {
    id: 'desktop-process',
    nodeType: 'desktop.process',
    category: 'desktop',
    titleKey: 'businessActions.desktop-process.title',
    icon: '⚙️',
    summaryKey: 'businessActions.desktop-process.summary',
    helpKey: 'businessActions.desktop-process.help',
    risk: 'high',
    output: { variableType: 'string', defaultName: 'processId' },
    questions: [
      {
        key: 'action',
        labelKey: 'businessActions.desktop-process.questions.action.label',
        kind: 'select',
        defaultValue: 'start',
        options: [
          {
            value: 'start',
            labelKey: 'businessActions.desktop-process.questions.action.options.start',
          },
          {
            value: 'run',
            labelKey: 'businessActions.desktop-process.questions.action.options.run',
          },
          {
            value: 'stop',
            labelKey: 'businessActions.desktop-process.questions.action.options.stop',
          },
          {
            value: 'wait',
            labelKey: 'businessActions.desktop-process.questions.action.options.wait',
          },
          {
            value: 'list',
            labelKey: 'businessActions.desktop-process.questions.action.options.list',
          },
        ],
      },
      {
        key: 'target',
        labelKey: 'businessActions.desktop-process.questions.target.label',
        kind: 'desktopApp',
        placeholderKey: 'businessActions.desktop-process.questions.target.placeholder',
      },
      {
        key: 'args',
        labelKey: 'businessActions.desktop-process.questions.args.label',
        kind: 'text',
        placeholderKey: 'businessActions.desktop-process.questions.args.placeholder',
      },
      {
        key: 'env',
        labelKey: 'businessActions.desktop-process.questions.env.label',
        kind: 'longText',
        placeholderKey: 'businessActions.desktop-process.questions.env.placeholder',
      },
      {
        key: 'cwd',
        labelKey: 'businessActions.desktop-process.questions.cwd.label',
        kind: 'path',
        pathKind: 'folder',
        placeholderKey: 'businessActions.desktop-process.questions.cwd.placeholder',
      },
    ],
    buildParams(answers) {
      const env: Record<string, string> = {};
      for (const line of value(answers, 'env')
        .split(String.fromCharCode(10))
        .flatMap((part) => part.split(';'))) {
        const separator = line.indexOf('=');
        if (separator <= 0) continue;
        const key = line.slice(0, separator).trim();
        if (key) env[key] = line.slice(separator + 1).trim();
      }
      const args = value(answers, 'args');
      const cwd = value(answers, 'cwd');
      const action = value(answers, 'action') || 'start';
      return {
        action,
        target: value(answers, 'target'),
        output:
          action === 'list'
            ? 'processes'
            : action === 'wait'
              ? 'processResult'
              : action === 'run'
                ? 'runResult'
                : 'processId',
        ...(args ? { args } : {}),
        ...(Object.keys(env).length ? { env } : {}),
        ...(cwd ? { cwd } : {}),
        ...(action === 'run' ? { failOnExit: true } : {}),
      };
    },
    describe(params) {
      if (params.action === 'list') {
        return translate('businessActions.desktop-process.describe.4', {
          value: String(params.filter ?? ''),
        });
      }
      if (params.action === 'stop') {
        return translate('businessActions.desktop-process.describe.1', {
          value: String(params.target ?? ''),
        });
      }
      if (params.action === 'run') {
        return translate('businessActions.desktop-process.describe.5', {
          value: String(params.target ?? ''),
        });
      }
      if (params.action === 'wait') {
        return translate('businessActions.desktop-process.describe.3', {
          value: String(params.target ?? ''),
        });
      }
      return translate('businessActions.desktop-process.describe.2', {
        value: String(params.target ?? ''),
      });
    },
  },
  {
    id: 'desktop-click-text',
    nodeType: 'desktop.clickText',
    category: 'desktop-input',
    titleKey: 'businessActions.desktop-click-text.title',
    icon: '🎯',
    summaryKey: 'businessActions.desktop-click-text.summary',
    helpKey: 'businessActions.desktop-click-text.help',
    risk: 'medium',
    questions: [
      {
        key: 'window',
        labelKey: 'businessActions.desktop-click-text.questions.window.label',
        kind: 'desktopWindow',
        placeholderKey: 'businessActions.desktop-click-text.questions.window.placeholder',
        required: true,
      },
      {
        key: 'text',
        labelKey: 'businessActions.desktop-click-text.questions.text.label',
        kind: 'text',
        placeholderKey: 'businessActions.desktop-click-text.questions.text.placeholder',
        required: true,
      },
    ],
    buildParams(answers) {
      return { text: value(answers, 'text'), window: value(answers, 'window') };
    },
    describe(params) {
      return translate('businessActions.desktop-click-text.describe.1', {
        value: String(params.text ?? ''),
      });
    },
  },
  {
    id: 'desktop-select',
    nodeType: 'desktop.select',
    category: 'desktop-input',
    titleKey: 'businessActions.desktop-select.title',
    icon: '🔽',
    summaryKey: 'businessActions.desktop-select.summary',
    helpKey: 'businessActions.desktop-select.help',
    risk: 'low',
    questions: [
      {
        key: 'target',
        labelKey: 'businessActions.desktop-select.questions.target.label',
        kind: 'text',
        placeholderKey: 'businessActions.desktop-select.questions.target.placeholder',
        required: true,
      },
      {
        key: 'value',
        labelKey: 'businessActions.desktop-select.questions.value.label',
        kind: 'text',
        placeholderKey: 'businessActions.desktop-select.questions.value.placeholder',
        required: true,
      },
    ],
    buildParams(answers) {
      return { target: value(answers, 'target'), value: value(answers, 'value') };
    },
    describe(params) {
      return translate('businessActions.desktop-select.describe.1', {
        value: describeTarget(params),
        value2: String(params.value ?? ''),
      });
    },
  },
  {
    id: 'desktop-toggle',
    nodeType: 'desktop.toggle',
    category: 'desktop-input',
    titleKey: 'businessActions.desktop-toggle.title',
    icon: '☑️',
    summaryKey: 'businessActions.desktop-toggle.summary',
    helpKey: 'businessActions.desktop-toggle.help',
    risk: 'low',
    questions: [
      {
        key: 'target',
        labelKey: 'businessActions.desktop-toggle.questions.target.label',
        kind: 'text',
        placeholderKey: 'businessActions.desktop-toggle.questions.target.placeholder',
        required: true,
      },
      {
        key: 'checked',
        labelKey: 'businessActions.desktop-toggle.questions.checked.label',
        kind: 'select',
        defaultValue: 'true',
        options: [
          {
            value: 'true',
            labelKey: 'businessActions.desktop-toggle.questions.checked.options.true',
          },
          {
            value: 'false',
            labelKey: 'businessActions.desktop-toggle.questions.checked.options.false',
          },
        ],
      },
    ],
    buildParams(answers) {
      return { target: value(answers, 'target'), checked: value(answers, 'checked') !== 'false' };
    },
    describe(params) {
      return translate('businessActions.desktop-toggle.describe.1', {
        value:
          params.checked === false
            ? translate('businessActions.desktop-toggle.describe.2')
            : translate('businessActions.desktop-toggle.describe.3'),
        value2: describeTarget(params),
      });
    },
  },
  {
    id: 'desktop-tree',
    nodeType: 'desktop.tree',
    category: 'desktop-input',
    titleKey: 'businessActions.desktop-tree.title',
    icon: '🌳',
    summaryKey: 'businessActions.desktop-tree.summary',
    helpKey: 'businessActions.desktop-tree.help',
    risk: 'low',
    questions: [
      {
        key: 'target',
        labelKey: 'businessActions.desktop-tree.questions.target.label',
        kind: 'text',
        placeholderKey: 'businessActions.desktop-tree.questions.target.placeholder',
        required: true,
      },
      {
        key: 'expanded',
        labelKey: 'businessActions.desktop-tree.questions.expanded.label',
        kind: 'select',
        defaultValue: 'true',
        options: [
          {
            value: 'true',
            labelKey: 'businessActions.desktop-tree.questions.expanded.options.true',
          },
          {
            value: 'false',
            labelKey: 'businessActions.desktop-tree.questions.expanded.options.false',
          },
        ],
      },
    ],
    buildParams(answers) {
      return { target: value(answers, 'target'), expanded: value(answers, 'expanded') !== 'false' };
    },
    describe(params) {
      return translate('businessActions.desktop-tree.describe.1', {
        value:
          params.expanded === false
            ? translate('businessActions.desktop-tree.describe.2')
            : translate('businessActions.desktop-tree.describe.3'),
        value2: describeTarget(params),
      });
    },
  },
  {
    id: 'desktop-wait-gone',
    nodeType: 'desktop.waitGone',
    category: 'desktop-input',
    titleKey: 'businessActions.desktop-wait-gone.title',
    icon: '⌛',
    summaryKey: 'businessActions.desktop-wait-gone.summary',
    helpKey: 'businessActions.desktop-wait-gone.help',
    risk: 'low',
    questions: [
      {
        key: 'window',
        labelKey: 'businessActions.desktop-wait-gone.questions.window.label',
        kind: 'desktopWindow',
        placeholderKey: 'businessActions.desktop-wait-gone.questions.window.placeholder',
        required: true,
      },
      {
        key: 'target',
        labelKey: 'businessActions.desktop-wait-gone.questions.target.label',
        kind: 'text',
        placeholderKey: 'businessActions.desktop-wait-gone.questions.target.placeholder',
        required: true,
      },
    ],
    buildParams(answers) {
      return { target: value(answers, 'target'), window: value(answers, 'window') };
    },
    describe(params) {
      return translate('businessActions.desktop-wait-gone.describe.1', {
        value: String(params.window ?? ''),
        value2: describeTarget(params),
      });
    },
  },
  {
    id: 'desktop-hover',
    nodeType: 'desktop.hover',
    category: 'desktop-input',
    titleKey: 'businessActions.desktop-hover.title',
    icon: '🖱️',
    summaryKey: 'businessActions.desktop-hover.summary',
    helpKey: 'businessActions.desktop-hover.help',
    risk: 'low',
    questions: [
      {
        key: 'window',
        labelKey: 'businessActions.desktop-hover.questions.window.label',
        kind: 'desktopWindow',
        placeholderKey: 'businessActions.desktop-hover.questions.window.placeholder',
        required: true,
      },
      {
        key: 'target',
        labelKey: 'businessActions.desktop-hover.questions.target.label',
        kind: 'text',
        placeholderKey: 'businessActions.desktop-hover.questions.target.placeholder',
        required: true,
      },
    ],
    buildParams(answers) {
      return { target: value(answers, 'target'), window: value(answers, 'window') };
    },
    describe(params) {
      return translate('businessActions.desktop-hover.describe.1', {
        value: String(params.window ?? ''),
        value2: describeTarget(params),
      });
    },
  },
  {
    id: 'desktop-screenshot',
    nodeType: 'desktop.screenshot',
    category: 'desktop',
    titleKey: 'businessActions.desktop-screenshot.title',
    icon: '📸',
    summaryKey: 'businessActions.desktop-screenshot.summary',
    helpKey: 'businessActions.desktop-screenshot.help',
    risk: 'low',
    questions: [
      {
        key: 'path',
        labelKey: 'businessActions.desktop-screenshot.questions.path.label',
        kind: 'path',
        pathKind: 'save',
        placeholderKey: 'businessActions.desktop-screenshot.questions.path.placeholder',
        required: true,
      },
      {
        key: 'target',
        labelKey: 'businessActions.desktop-screenshot.questions.target.label',
        kind: 'text',
        placeholderKey: 'businessActions.desktop-screenshot.questions.target.placeholder',
      },
    ],
    buildParams(answers) {
      const params: Record<string, unknown> = { path: value(answers, 'path') };
      optional(value(answers, 'target'), 'target', params);
      optional(value(answers, 'region'), 'region', params);
      return params;
    },
    describe(params) {
      if (params.target) {
        return translate('businessActions.desktop-screenshot.describe.1', {
          value: describeTarget(params),
        });
      }
      return params.region
        ? translate('businessActions.desktop-screenshot.describe.2', {
            value: String(params.region),
          })
        : translate('businessActions.desktop-screenshot.describe.3', {
            value: String(params.path ?? ''),
          });
    },
  },
  {
    id: 'desktop-read-table',
    nodeType: 'desktop.readTable',
    category: 'desktop',
    titleKey: 'businessActions.desktop-read-table.title',
    icon: '📊',
    summaryKey: 'businessActions.desktop-read-table.summary',
    helpKey: 'businessActions.desktop-read-table.help',
    risk: 'low',
    output: { variableType: 'table', defaultName: 'desktopTable' },
    questions: [
      {
        key: 'window',
        labelKey: 'businessActions.desktop-read-table.questions.window.label',
        kind: 'desktopWindow',
        placeholderKey: 'businessActions.desktop-read-table.questions.window.placeholder',
        required: true,
      },
      {
        key: 'target',
        labelKey: 'businessActions.desktop-read-table.questions.target.label',
        kind: 'text',
        placeholderKey: 'businessActions.desktop-read-table.questions.target.placeholder',
        required: true,
      },
    ],
    buildParams(answers) {
      return { target: value(answers, 'target'), window: value(answers, 'window') };
    },
    describe(params) {
      return translate('businessActions.desktop-read-table.describe.1', {
        value: String(params.window ?? ''),
      });
    },
  },
  {
    id: 'desktop-clipboard',
    nodeType: 'desktop.clipboard',
    category: 'desktop',
    titleKey: 'businessActions.desktop-clipboard.title',
    icon: '📋',
    summaryKey: 'businessActions.desktop-clipboard.summary',
    helpKey: 'businessActions.desktop-clipboard.help',
    risk: 'low',
    output: { variableType: 'string', defaultName: 'clipboardText' },
    questions: [
      {
        key: 'action',
        labelKey: 'businessActions.desktop-clipboard.questions.action.label',
        kind: 'select',
        defaultValue: 'read',
        options: [
          {
            value: 'read',
            labelKey: 'businessActions.desktop-clipboard.questions.action.options.read',
          },
          {
            value: 'write',
            labelKey: 'businessActions.desktop-clipboard.questions.action.options.write',
          },
          {
            value: 'clear',
            labelKey: 'businessActions.desktop-clipboard.questions.action.options.clear',
          },
        ],
      },
      {
        key: 'value',
        labelKey: 'businessActions.desktop-clipboard.questions.value.label',
        kind: 'longText',
        placeholderKey: 'businessActions.desktop-clipboard.questions.value.placeholder',
      },
    ],
    buildParams(answers) {
      return { action: value(answers, 'action') || 'read', value: value(answers, 'value') };
    },
    describe(params) {
      if (params.action === 'write')
        return translate('businessActions.desktop-clipboard.describe.1');
      if (params.action === 'clear')
        return translate('businessActions.desktop-clipboard.describe.2');
      return translate('businessActions.desktop-clipboard.describe.3');
    },
  },
  {
    id: 'excel-save-as',
    nodeType: 'data.excel.saveAs',
    category: 'data',
    titleKey: 'businessActions.excel-save-as.title',
    icon: '📗',
    summaryKey: 'businessActions.excel-save-as.summary',
    helpKey: 'businessActions.excel-save-as.help',
    risk: 'medium',
    questions: [
      {
        key: 'path',
        labelKey: 'businessActions.excel-save-as.questions.path.label',
        kind: 'path',
        pathKind: 'file',
        placeholderKey: 'businessActions.excel-save-as.questions.path.placeholder',
        required: true,
      },
      {
        key: 'saveTo',
        labelKey: 'businessActions.excel-save-as.questions.saveto.label',
        kind: 'path',
        pathKind: 'save',
        placeholderKey: 'businessActions.excel-save-as.questions.saveto.placeholder',
        required: true,
      },
    ],
    buildParams(answers) {
      return {
        path: value(answers, 'path'),
        saveTo: value(answers, 'saveTo'),
        overwrite: true,
      };
    },
    describe(params) {
      return translate('businessActions.excel-save-as.describe.1', {
        value: String(params.saveTo ?? ''),
      });
    },
  },
  {
    id: 'redis-command',
    nodeType: 'data.redis',
    category: 'integration',
    titleKey: 'businessActions.redis-command.title',
    icon: '🧰',
    summaryKey: 'businessActions.redis-command.summary',
    helpKey: 'businessActions.redis-command.help',
    risk: 'medium',
    output: { variableType: 'string', defaultName: 'redisResult' },
    questions: [
      {
        key: 'url',
        labelKey: 'businessActions.redis-command.questions.url.label',
        kind: 'text',
        placeholder: 'redis://127.0.0.1:6379/0',
        required: true,
      },
      {
        key: 'commandLine',
        labelKey: 'businessActions.redis-command.questions.commandline.label',
        kind: 'text',
        placeholderKey: 'businessActions.redis-command.questions.commandline.placeholder',
        required: true,
      },
    ],
    buildParams(answers) {
      const parts = value(answers, 'commandLine').trim().split(/\s+/);
      return {
        url: value(answers, 'url'),
        command: parts[0] ?? '',
        args: parts.slice(1),
      };
    },
    describe(params) {
      return `Redis ${String(params.command ?? '')}`;
    },
  },
  {
    id: 'mongo-operation',
    nodeType: 'data.mongo',
    category: 'integration',
    titleKey: 'businessActions.mongo-operation.title',
    icon: '🍃',
    summaryKey: 'businessActions.mongo-operation.summary',
    helpKey: 'businessActions.mongo-operation.help',
    risk: 'medium',
    output: { variableType: 'table', defaultName: 'mongoResult' },
    questions: [
      {
        key: 'url',
        labelKey: 'businessActions.mongo-operation.questions.url.label',
        kind: 'text',
        placeholder: 'mongodb://127.0.0.1:27017',
        required: true,
      },
      {
        key: 'requestJson',
        labelKey: 'businessActions.mongo-operation.questions.requestjson.label',
        kind: 'longText',
        placeholder:
          '{"database":"shop","collection":"orders","operation":"find","payload":{"filter":{}},"limit":100}',
        required: true,
      },
    ],
    buildParams(answers) {
      const url = value(answers, 'url');
      const request = (() => {
        try {
          return JSON.parse(value(answers, 'requestJson')) as Record<string, unknown>;
        } catch {
          return {};
        }
      })();
      return {
        url,
        database: String(request.database ?? ''),
        collection: String(request.collection ?? ''),
        operation: String(request.operation ?? 'find'),
        ...(request.payload !== undefined ? { payload: request.payload } : {}),
        ...(typeof request.limit === 'number' ? { limit: request.limit } : {}),
      };
    },
    describe(params) {
      return `MongoDB ${String(params.operation ?? '')} ${String(
        params.database ?? '',
      )}.${String(params.collection ?? '')}`;
    },
  },
  {
    id: 'qr-decode',
    nodeType: 'data.qr.decode',
    category: 'data-media',
    titleKey: 'businessActions.qr-decode.title',
    icon: '🔎',
    summaryKey: 'businessActions.qr-decode.summary',
    helpKey: 'businessActions.qr-decode.help',
    risk: 'low',
    output: { variableType: 'table', defaultName: 'qrCodes' },
    questions: [
      {
        key: 'path',
        labelKey: 'businessActions.qr-decode.questions.path.label',
        kind: 'path',
        pathKind: 'file',
        placeholderKey: 'businessActions.qr-decode.questions.path.placeholder',
        required: true,
      },
      {
        key: 'missing',
        labelKey: 'businessActions.qr-decode.questions.missing.label',
        kind: 'select',
        defaultValue: 'error',
        options: [
          { value: 'error', labelKey: 'businessActions.qr-decode.questions.missing.options.error' },
          {
            value: 'continue',
            labelKey: 'businessActions.qr-decode.questions.missing.options.continue',
          },
        ],
      },
    ],
    buildParams(answers) {
      return {
        path: value(answers, 'path'),
        allowEmpty: value(answers, 'missing') === 'continue',
        maxResults: 50,
        output: 'qrCodes',
      };
    },
    describe(params) {
      return translate('businessActions.qr-decode.describe.1', {
        value: String(params.path ?? ''),
      });
    },
  },
  {
    id: 'code-javascript',
    nodeType: 'code.javascript',
    category: 'code',
    titleKey: 'businessActions.code-javascript.title',
    icon: '🟨',
    summaryKey: 'businessActions.code-javascript.summary',
    helpKey: 'businessActions.code-javascript.help',
    risk: 'medium',
    output: { variableType: 'string', defaultName: 'codeResult' },
    questions: [
      {
        key: 'code',
        labelKey: 'businessActions.code-javascript.questions.code.label',
        kind: 'longText',
        placeholder: 'const total = input.a + input.b; return { total };',
        required: true,
      },
      {
        key: 'input',
        labelKey: 'businessActions.code-javascript.questions.input.label',
        kind: 'longText',
        placeholderKey: 'businessActions.code-javascript.questions.input.placeholder',
      },
      {
        key: 'permissionProfile',
        labelKey: 'businessActions.code-javascript.questions.permissionProfile.label',
        kind: 'select',
        defaultValue: 'standard',
        options: [
          {
            value: 'standard',
            labelKey:
              'businessActions.code-javascript.questions.permissionProfile.options.standard',
          },
          {
            value: 'trusted',
            labelKey: 'businessActions.code-javascript.questions.permissionProfile.options.trusted',
          },
        ],
      },
    ],
    buildParams(answers) {
      const result: Record<string, unknown> = {
        code: value(answers, 'code'),
        timeoutMs: 60_000,
        permissionProfile: value(answers, 'permissionProfile') || 'standard',
      };
      optional(value(answers, 'input'), 'input', result);
      return result;
    },
    describe() {
      return translate('businessActions.code-javascript.describe.1');
    },
  },
  {
    id: 'code-python',
    nodeType: 'code.python',
    category: 'code',
    titleKey: 'businessActions.code-python.title',
    icon: '🐍',
    summaryKey: 'businessActions.code-python.summary',
    helpKey: 'businessActions.code-python.help',
    risk: 'medium',
    output: { variableType: 'string', defaultName: 'pyResult' },
    questions: [
      {
        key: 'code',
        labelKey: 'businessActions.code-python.questions.code.label',
        kind: 'longText',
        placeholder: 'return {"total": input["a"] + input["b"]}',
        required: true,
      },
      {
        key: 'input',
        labelKey: 'businessActions.code-python.questions.input.label',
        kind: 'longText',
        placeholderKey: 'businessActions.code-python.questions.input.placeholder',
      },
      {
        key: 'permissionProfile',
        labelKey: 'businessActions.code-python.questions.permissionProfile.label',
        kind: 'select',
        defaultValue: 'standard',
        options: [
          {
            value: 'standard',
            labelKey: 'businessActions.code-python.questions.permissionProfile.options.standard',
          },
          {
            value: 'trusted',
            labelKey: 'businessActions.code-python.questions.permissionProfile.options.trusted',
          },
        ],
      },
    ],
    buildParams(answers) {
      const result: Record<string, unknown> = {
        code: value(answers, 'code'),
        timeoutMs: 60_000,
        permissionProfile: value(answers, 'permissionProfile') || 'standard',
      };
      optional(value(answers, 'input'), 'input', result);
      return result;
    },
    describe() {
      return translate('businessActions.code-python.describe.1');
    },
  },
  {
    id: 'code-powershell',
    nodeType: 'code.powershell',
    category: 'code',
    titleKey: 'businessActions.code-powershell.title',
    icon: '🔷',
    summaryKey: 'businessActions.code-powershell.summary',
    helpKey: 'businessActions.code-powershell.help',
    risk: 'medium',
    output: { variableType: 'string', defaultName: 'psResult' },
    questions: [
      {
        key: 'code',
        labelKey: 'businessActions.code-powershell.questions.code.label',
        kind: 'longText',
        placeholder: '$result = @{ total = [int]$codeInput.a + [int]$codeInput.b }',
        required: true,
      },
      {
        key: 'input',
        labelKey: 'businessActions.code-powershell.questions.input.label',
        kind: 'longText',
        placeholderKey: 'businessActions.code-powershell.questions.input.placeholder',
      },
      {
        key: 'permissionProfile',
        labelKey: 'businessActions.code-powershell.questions.permissionProfile.label',
        kind: 'select',
        defaultValue: 'standard',
        options: [
          {
            value: 'standard',
            labelKey:
              'businessActions.code-powershell.questions.permissionProfile.options.standard',
          },
          {
            value: 'trusted',
            labelKey: 'businessActions.code-powershell.questions.permissionProfile.options.trusted',
          },
        ],
      },
    ],
    buildParams(answers) {
      const result: Record<string, unknown> = {
        code: value(answers, 'code'),
        timeoutMs: 60_000,
        permissionProfile: value(answers, 'permissionProfile') || 'standard',
      };
      optional(value(answers, 'input'), 'input', result);
      return result;
    },
    describe() {
      return translate('businessActions.code-powershell.describe.1');
    },
  },
  {
    id: 'plugin-action',
    nodeType: 'code.pluginAction',
    category: 'code',
    titleKey: 'businessActions.plugin-action.title',
    icon: '🧩',
    summaryKey: 'businessActions.plugin-action.summary',
    helpKey: 'businessActions.plugin-action.help',
    risk: 'medium',
    output: { variableType: 'string', defaultName: 'pluginResult' },
    questions: [
      {
        key: 'pluginId',
        labelKey: 'businessActions.plugin-action.questions.pluginId.label',
        kind: 'text',
        placeholderKey: 'businessActions.plugin-action.questions.pluginId.placeholder',
        required: true,
      },
      {
        key: 'actionId',
        labelKey: 'businessActions.plugin-action.questions.actionId.label',
        kind: 'text',
        placeholderKey: 'businessActions.plugin-action.questions.actionId.placeholder',
        required: true,
      },
      {
        key: 'input',
        labelKey: 'businessActions.plugin-action.questions.input.label',
        kind: 'jsonObject',
        placeholderKey: 'businessActions.plugin-action.questions.input.placeholder',
      },
    ],
    buildParams(answers) {
      const result: Record<string, unknown> = {
        pluginId: value(answers, 'pluginId'),
        actionId: value(answers, 'actionId'),
        timeoutMs: 60_000,
      };
      optional(value(answers, 'input'), 'input', result);
      return result;
    },
    describe() {
      return translate('businessActions.plugin-action.describe.1');
    },
  },
  {
    id: 'ai-chat',
    nodeType: 'ai.chat',
    category: 'ai',
    titleKey: 'businessActions.ai-chat.title',
    icon: '🤖',
    summaryKey: 'businessActions.ai-chat.summary',
    helpKey: 'businessActions.ai-chat.help',
    risk: 'low',
    output: { variableType: 'string', defaultName: 'aiReply' },
    questions: [
      {
        key: 'prompt',
        labelKey: 'businessActions.ai-chat.questions.prompt.label',
        kind: 'longText',
        placeholderKey: 'businessActions.ai-chat.questions.prompt.placeholder',
        required: true,
      },
      {
        key: 'image',
        labelKey: 'businessActions.ai-chat.questions.image.label',
        kind: 'path',
        pathKind: 'file',
        placeholderKey: 'businessActions.ai-chat.questions.image.placeholder',
      },
    ],
    buildParams(answers) {
      const result: Record<string, unknown> = {
        prompt: value(answers, 'prompt'),
        temperature: 0.2,
        maxTokens: 2048,
      };
      optional(value(answers, 'image'), 'image', result);
      return result;
    },
    describe(params) {
      return translate('businessActions.ai-chat.describe.1', {
        value: String(params.prompt ?? '').slice(0, 40),
      });
    },
  },
  {
    id: 'ai-extract',
    nodeType: 'ai.extract',
    category: 'ai',
    titleKey: 'businessActions.ai-extract.title',
    icon: '📑',
    summaryKey: 'businessActions.ai-extract.summary',
    helpKey: 'businessActions.ai-extract.help',
    risk: 'low',
    output: { variableType: 'string', defaultName: 'aiExtracted' },
    questions: [
      {
        key: 'text',
        labelKey: 'businessActions.ai-extract.questions.text.label',
        kind: 'longText',
        placeholderKey: 'businessActions.ai-extract.questions.text.placeholder',
        required: true,
      },
      {
        key: 'fields',
        labelKey: 'businessActions.ai-extract.questions.fields.label',
        kind: 'text',
        placeholderKey: 'businessActions.ai-extract.questions.fields.placeholder',
        required: true,
      },
    ],
    buildParams(answers) {
      return {
        text: value(answers, 'text'),
        fields: value(answers, 'fields'),
        maxTokens: 4096,
      };
    },
    describe(params) {
      return translate('businessActions.ai-extract.describe.1', {
        value: String(params.fields ?? ''),
      });
    },
  },
  {
    id: 'file-rename',
    nodeType: 'file.rename',
    category: 'file',
    titleKey: 'businessActions.file-rename.title',
    icon: '✏️',
    summaryKey: 'businessActions.file-rename.summary',
    helpKey: 'businessActions.file-rename.help',
    risk: 'medium',
    questions: [
      {
        key: 'path',
        labelKey: 'businessActions.file-rename.questions.path.label',
        kind: 'path',
        pathKind: 'file',
        placeholderKey: 'businessActions.file-rename.questions.path.placeholder',
        required: true,
      },
      {
        key: 'newName',
        labelKey: 'businessActions.file-rename.questions.newname.label',
        kind: 'text',
        placeholderKey: 'businessActions.file-rename.questions.newname.placeholder',
        required: true,
      },
    ],
    buildParams(answers) {
      return { path: value(answers, 'path'), newName: value(answers, 'newName') };
    },
    describe(params) {
      return translate('businessActions.file-rename.describe.1', {
        value: String(params.newName ?? ''),
      });
    },
  },
  {
    id: 'logic-string',
    nodeType: 'logic.string',
    category: 'logic-data',
    titleKey: 'businessActions.logic-string.title',
    icon: '🔤',
    summaryKey: 'businessActions.logic-string.summary',
    helpKey: 'businessActions.logic-string.help',
    risk: 'low',
    output: { variableType: 'string', defaultName: 'textResult' },
    questions: [
      {
        key: 'operation',
        labelKey: 'businessActions.logic-string.questions.operation.label',
        kind: 'select',
        defaultValue: 'trim',
        options: [
          {
            value: 'trim',
            labelKey: 'businessActions.logic-string.questions.operation.options.trim',
          },
          {
            value: 'upper',
            labelKey: 'businessActions.logic-string.questions.operation.options.upper',
          },
          {
            value: 'lower',
            labelKey: 'businessActions.logic-string.questions.operation.options.lower',
          },
          {
            value: 'length',
            labelKey: 'businessActions.logic-string.questions.operation.options.length',
          },
          {
            value: 'contains',
            labelKey: 'businessActions.logic-string.questions.operation.options.contains',
          },
          {
            value: 'replace',
            labelKey: 'businessActions.logic-string.questions.operation.options.replace',
          },
          {
            value: 'substring',
            labelKey: 'businessActions.logic-string.questions.operation.options.substring',
          },
          {
            value: 'split',
            labelKey: 'businessActions.logic-string.questions.operation.options.split',
          },
          {
            value: 'join',
            labelKey: 'businessActions.logic-string.questions.operation.options.join',
          },
          {
            value: 'regexExtract',
            labelKey: 'businessActions.logic-string.questions.operation.options.regexextract',
          },
          {
            value: 'regexMatch',
            labelKey: 'businessActions.logic-string.questions.operation.options.regexmatch',
          },
          {
            value: 'regexMatchAll',
            labelKey: 'businessActions.logic-string.questions.operation.options.regexmatchall',
          },
          {
            value: 'regexReplace',
            labelKey: 'businessActions.logic-string.questions.operation.options.regexreplace',
          },
        ],
      },
      {
        key: 'input',
        labelKey: 'businessActions.logic-string.questions.input.label',
        kind: 'longText',
        placeholderKey: 'businessActions.logic-string.questions.input.placeholder',
        required: true,
      },
    ],
    buildParams(answers) {
      const operation = selectValue(answers, 'operation', 'trim', [
        'trim',
        'upper',
        'lower',
        'length',
        'contains',
        'replace',
        'substring',
        'split',
        'join',
        'regexExtract',
        'regexMatch',
        'regexMatchAll',
        'regexReplace',
      ]);
      const [text = '', first = '', second = ''] = value(answers, 'input').split('|');
      const params: Record<string, unknown> = {
        value: text.trim(),
        operation,
        output: 'textResult',
      };
      if (operation === 'contains') params.find = first.trim();
      if (operation === 'replace') {
        params.find = first;
        params.replace = second;
      }
      if (operation === 'substring') {
        params.start = Math.max(0, Number(first) || 0);
        params.length = Math.max(0, Number(second) || 0);
      }
      if (operation === 'split' || operation === 'join') params.separator = first || ',';
      if (operation === 'regexExtract') {
        params.pattern = first;
        params.group = Math.max(0, Number(second) || 0);
      }
      if (operation === 'regexMatch' || operation === 'regexMatchAll') {
        params.pattern = first;
      }
      if (operation === 'regexReplace') {
        params.pattern = first;
        params.replace = second;
      }
      return params;
    },
    describe(params) {
      return translate('businessActions.logic-string.describe.1', {
        value: String(params.operation ?? ''),
      });
    },
  },
  {
    id: 'logic-number',
    nodeType: 'logic.number',
    category: 'logic-data',
    titleKey: 'businessActions.logic-number.title',
    icon: '🔢',
    summaryKey: 'businessActions.logic-number.summary',
    helpKey: 'businessActions.logic-number.help',
    risk: 'low',
    output: { variableType: 'string', defaultName: 'numberResult' },
    questions: [
      {
        key: 'operation',
        labelKey: 'businessActions.logic-number.questions.operation.label',
        kind: 'select',
        defaultValue: 'round',
        options: [
          {
            value: 'round',
            labelKey: 'businessActions.logic-number.questions.operation.options.round',
          },
          {
            value: 'floor',
            labelKey: 'businessActions.logic-number.questions.operation.options.floor',
          },
          {
            value: 'ceil',
            labelKey: 'businessActions.logic-number.questions.operation.options.ceil',
          },
          {
            value: 'abs',
            labelKey: 'businessActions.logic-number.questions.operation.options.abs',
          },
          {
            value: 'sum',
            labelKey: 'businessActions.logic-number.questions.operation.options.sum',
          },
          {
            value: 'percent',
            labelKey: 'businessActions.logic-number.questions.operation.options.percent',
          },
        ],
      },
      {
        key: 'input',
        labelKey: 'businessActions.logic-number.questions.input.label',
        kind: 'text',
        placeholderKey: 'businessActions.logic-number.questions.input.placeholder',
        required: true,
      },
    ],
    buildParams(answers) {
      const [valueText = '', parameter = ''] = value(answers, 'input').split('|');
      return {
        value: valueText.trim(),
        operation: selectValue(answers, 'operation', 'round', [
          'round',
          'floor',
          'ceil',
          'abs',
          'sum',
          'percent',
        ]),
        digits: Math.min(10, Math.max(0, Number(parameter) || 0)),
        output: 'numberResult',
      };
    },
    describe(params) {
      return translate('businessActions.logic-number.describe.1', {
        value: String(params.operation ?? ''),
      });
    },
  },
  {
    id: 'logic-date',
    nodeType: 'logic.date',
    category: 'logic-data',
    titleKey: 'businessActions.logic-date.title',
    icon: '📅',
    summaryKey: 'businessActions.logic-date.summary',
    helpKey: 'businessActions.logic-date.help',
    risk: 'low',
    output: { variableType: 'string', defaultName: 'dateResult' },
    questions: [
      {
        key: 'operation',
        labelKey: 'businessActions.logic-date.questions.operation.label',
        kind: 'select',
        defaultValue: 'now',
        options: [
          { value: 'now', labelKey: 'businessActions.logic-date.questions.operation.options.now' },
          {
            value: 'format',
            labelKey: 'businessActions.logic-date.questions.operation.options.format',
          },
          {
            value: 'addDays',
            labelKey: 'businessActions.logic-date.questions.operation.options.adddays',
          },
          {
            value: 'diffDays',
            labelKey: 'businessActions.logic-date.questions.operation.options.diffdays',
          },
        ],
      },
      {
        key: 'input',
        labelKey: 'businessActions.logic-date.questions.input.label',
        kind: 'text',
        placeholderKey: 'businessActions.logic-date.questions.input.placeholder',
      },
    ],
    buildParams(answers) {
      const operation = selectValue(answers, 'operation', 'now', [
        'now',
        'format',
        'addDays',
        'diffDays',
      ]);
      const [date = '', first = '', second = ''] = value(answers, 'input').split('|');
      const params: Record<string, unknown> = {
        operation,
        output: 'dateResult',
      };
      if (operation === 'now') {
        params.format = date || 'YYYY-MM-DD HH:mm:ss';
      } else {
        params.value = date.trim();
      }
      if (operation === 'format') params.format = first || 'YYYY-MM-DD HH:mm:ss';
      if (operation === 'addDays') {
        params.amount = Number(first) || 0;
        params.format = second || 'YYYY-MM-DD HH:mm:ss';
      }
      if (operation === 'diffDays') params.other = first;
      return params;
    },
    describe(params) {
      return translate('businessActions.logic-date.describe.1', {
        value: String(params.operation ?? ''),
      });
    },
  },
  {
    id: 'logic-json-get',
    nodeType: 'logic.jsonGet',
    category: 'logic-data',
    titleKey: 'businessActions.logic-json-get.title',
    icon: '🧾',
    summaryKey: 'businessActions.logic-json-get.summary',
    helpKey: 'businessActions.logic-json-get.help',
    risk: 'low',
    output: { variableType: 'string', defaultName: 'jsonValue' },
    questions: [
      {
        key: 'json',
        labelKey: 'businessActions.logic-json-get.questions.json.label',
        kind: 'jsonObject',
        placeholder: '{{httpResponse}}',
        required: true,
      },
      {
        key: 'path',
        labelKey: 'businessActions.logic-json-get.questions.path.label',
        kind: 'text',
        placeholderKey: 'businessActions.logic-json-get.questions.path.placeholder',
      },
    ],
    buildParams(answers) {
      return {
        json: value(answers, 'json'),
        path: value(answers, 'path'),
        output: 'jsonValue',
      };
    },
    describe(params) {
      return translate('businessActions.logic-json-get.describe.1', {
        value: String(params.path || '/'),
      });
    },
  },
  {
    id: 'logic-while',
    nodeType: 'logic.while',
    category: 'logic',
    titleKey: 'businessActions.logic-while.title',
    icon: '♾️',
    summaryKey: 'businessActions.logic-while.summary',
    helpKey: 'businessActions.logic-while.help',
    risk: 'low',
    questions: [
      {
        key: 'condition',
        labelKey: 'businessActions.logic-while.questions.condition.label',
        kind: 'text',
        placeholderKey: 'businessActions.logic-while.questions.condition.placeholder',
        required: true,
      },
      {
        key: 'maxIterations',
        labelKey: 'businessActions.logic-while.questions.maxiterations.label',
        kind: 'number',
        defaultValue: '1000',
      },
    ],
    buildParams(answers) {
      return {
        condition: value(answers, 'condition'),
        maxIterations: numberOrVariable(answers, 'maxIterations', 1000, 1),
      };
    },
    describe(params) {
      return translate('businessActions.logic-while.describe.1', {
        value: String(params.condition ?? ''),
      });
    },
  },
  {
    id: 'logic-break',
    nodeType: 'logic.break',
    category: 'logic',
    titleKey: 'businessActions.logic-break.title',
    icon: '⏏️',
    summaryKey: 'businessActions.logic-break.summary',
    helpKey: 'businessActions.logic-break.help',
    risk: 'low',
    questions: [],
    buildParams() {
      return {};
    },
    describe() {
      return translate('businessActions.logic-break.describe.1');
    },
  },
  {
    id: 'logic-continue',
    nodeType: 'logic.continue',
    category: 'logic',
    titleKey: 'businessActions.logic-continue.title',
    icon: '↪️',
    summaryKey: 'businessActions.logic-continue.summary',
    helpKey: 'businessActions.logic-continue.help',
    risk: 'low',
    questions: [],
    buildParams() {
      return {};
    },
    describe() {
      return translate('businessActions.logic-continue.describe.1');
    },
  },
  {
    id: 'logic-stop',
    nodeType: 'logic.stop',
    category: 'logic',
    titleKey: 'businessActions.logic-stop.title',
    icon: '⏹️',
    summaryKey: 'businessActions.logic-stop.summary',
    helpKey: 'businessActions.logic-stop.help',
    risk: 'low',
    questions: [
      {
        key: 'message',
        labelKey: 'businessActions.logic-stop.questions.message.label',
        kind: 'text',
        placeholderKey: 'businessActions.logic-stop.questions.message.placeholder',
      },
    ],
    buildParams(answers) {
      const params: Record<string, unknown> = {};
      optional(value(answers, 'message'), 'message', params);
      return params;
    },
    describe(params) {
      return params.message
        ? translate('businessActions.logic-stop.describe.1', { value: String(params.message) })
        : translate('businessActions.logic-stop.describe.2');
    },
  },
  {
    id: 'subflow-run',
    nodeType: 'logic.subflow',
    category: 'logic',
    titleKey: 'businessActions.subflow-run.title',
    icon: '🔗',
    summaryKey: 'businessActions.subflow-run.summary',
    helpKey: 'businessActions.subflow-run.help',
    risk: 'low',
    questions: [
      {
        key: 'workflowId',
        labelKey: 'businessActions.subflow-run.questions.workflowid.label',
        kind: 'text',
        placeholderKey: 'businessActions.subflow-run.questions.workflowid.placeholder',
        required: true,
      },
      {
        key: 'io',
        labelKey: 'businessActions.subflow-run.questions.io.label',
        kind: 'subflowIo',
        placeholderKey: 'businessActions.subflow-run.questions.io.placeholder',
      },
    ],
    buildParams(answers) {
      const text = value(answers, 'io');
      const separator = text.indexOf('|');
      let inputsText = '';
      let outputsText = '';
      if (separator >= 0) {
        inputsText = text.slice(0, separator);
        outputsText = text.slice(separator + 1);
      } else if (text.includes('=')) {
        inputsText = text;
      } else {
        outputsText = text;
      }
      const inputs: Record<string, string> = {};
      for (const pair of inputsText.split('&')) {
        const equals = pair.indexOf('=');
        if (equals > 0) {
          inputs[pair.slice(0, equals).trim()] = pair.slice(equals + 1).trim();
        }
      }
      const outputs = outputsText
        .split(/[\n,，;；]/)
        .map((name) => name.trim())
        .filter(Boolean);
      return { workflowId: value(answers, 'workflowId'), inputs, outputs };
    },
    describe(params) {
      return translate('businessActions.subflow-run.describe.1', {
        value: String(params.workflowId ?? ''),
      });
    },
  },
  {
    id: 'logic-if',
    nodeType: 'logic.if',
    category: 'logic',
    titleKey: 'businessActions.logic-if.title',
    icon: '🔀',
    summaryKey: 'businessActions.logic-if.summary',
    helpKey: 'businessActions.logic-if.help',
    risk: 'low',
    questions: [
      {
        key: 'condition',
        labelKey: 'businessActions.logic-if.questions.condition.label',
        kind: 'text',
        placeholderKey: 'businessActions.logic-if.questions.condition.placeholder',
        required: true,
      },
    ],
    buildParams(answers) {
      return { condition: value(answers, 'condition') };
    },
    describe(params) {
      return translate('businessActions.logic-if.describe.1', {
        value: String(params.condition ?? ''),
      });
    },
  },
  {
    id: 'logic-try',
    nodeType: 'logic.try',
    category: 'logic',
    titleKey: 'businessActions.logic-try.title',
    icon: '🛟',
    summaryKey: 'businessActions.logic-try.summary',
    helpKey: 'businessActions.logic-try.help',
    risk: 'low',
    questions: [],
    buildParams() {
      return {};
    },
    describe() {
      return translate('businessActions.logic-try.describe.1');
    },
  },
  {
    id: 'logic-switch',
    nodeType: 'logic.switch',
    category: 'logic',
    titleKey: 'businessActions.logic-switch.title',
    icon: '🧭',
    summaryKey: 'businessActions.logic-switch.summary',
    helpKey: 'businessActions.logic-switch.help',
    risk: 'low',
    questions: [
      {
        key: 'expression',
        labelKey: 'businessActions.logic-switch.questions.expression.label',
        kind: 'text',
        placeholderKey: 'businessActions.logic-switch.questions.expression.placeholder',
        required: true,
      },
      {
        key: 'cases',
        labelKey: 'businessActions.logic-switch.questions.cases.label',
        kind: 'text',
        placeholderKey: 'businessActions.logic-switch.questions.cases.placeholder',
        required: true,
      },
    ],
    buildParams(answers) {
      return {
        expression: value(answers, 'expression'),
        cases: splitList(answers, 'cases'),
      };
    },
    describe(params) {
      const cases = Array.isArray(params.cases) ? params.cases.join(' / ') : '';
      return translate('businessActions.logic-switch.describe.1', {
        value: String(params.expression ?? ''),
        cases: cases,
      });
    },
  },
  {
    id: 'logic-for-each',
    nodeType: 'logic.forEach',
    category: 'logic',
    titleKey: 'businessActions.logic-for-each.title',
    icon: '🔁',
    summaryKey: 'businessActions.logic-for-each.summary',
    helpKey: 'businessActions.logic-for-each.help',
    risk: 'low',
    questions: [
      {
        key: 'items',
        labelKey: 'businessActions.logic-for-each.questions.items.label',
        kind: 'text',
        placeholderKey: 'businessActions.logic-for-each.questions.items.placeholder',
        required: true,
      },
      {
        key: 'itemVariable',
        labelKey: 'businessActions.logic-for-each.questions.itemvariable.label',
        kind: 'text',
        defaultValue: 'row',
        placeholderKey: 'businessActions.logic-for-each.questions.itemvariable.placeholder',
      },
    ],
    buildParams(answers) {
      return {
        items: value(answers, 'items'),
        itemVariable: value(answers, 'itemVariable') || 'row',
      };
    },
    describe(params) {
      return translate('businessActions.logic-for-each.describe.1', {
        value: String(params.items ?? ''),
      });
    },
  },
  {
    id: 'logic-wait',
    nodeType: 'logic.wait',
    category: 'logic',
    titleKey: 'businessActions.logic-wait.title',
    icon: '⏳',
    summaryKey: 'businessActions.logic-wait.summary',
    helpKey: 'businessActions.logic-wait.help',
    risk: 'low',
    questions: [
      {
        key: 'seconds',
        labelKey: 'businessActions.logic-wait.questions.seconds.label',
        kind: 'number',
        defaultValue: '3',
        placeholderKey: 'businessActions.logic-wait.questions.seconds.placeholder',
      },
      {
        key: 'until',
        labelKey: 'businessActions.logic-wait.questions.until.label',
        kind: 'text',
        placeholderKey: 'businessActions.logic-wait.questions.until.placeholder',
      },
    ],
    buildParams(answers) {
      const until = value(answers, 'until');
      if (until) {
        return { until };
      }
      return { ms: numberOrVariableScaled(answers, 'seconds', 3, 1000, 0) };
    },
    describe(params) {
      if (typeof params.until === 'string' && params.until) {
        return translate('businessActions.logic-wait.describe.1', { until: params.until });
      }
      return translate('businessActions.logic-wait.describe.2', {
        value: Number(params.ms ?? 0) / 1000,
      });
    },
  },
  {
    id: 'logic-set-variable',
    nodeType: 'logic.setVariable',
    category: 'logic-data',
    titleKey: 'businessActions.logic-set-variable.title',
    icon: '🔧',
    summaryKey: 'businessActions.logic-set-variable.summary',
    helpKey: 'businessActions.logic-set-variable.help',
    risk: 'low',
    questions: [
      {
        key: 'name',
        labelKey: 'businessActions.logic-set-variable.questions.name.label',
        kind: 'text',
        placeholderKey: 'businessActions.logic-set-variable.questions.name.placeholder',
        required: true,
      },
      {
        key: 'value',
        labelKey: 'businessActions.logic-set-variable.questions.value.label',
        kind: 'text',
        placeholderKey: 'businessActions.logic-set-variable.questions.value.placeholder',
        required: true,
      },
    ],
    buildParams(answers) {
      return { name: value(answers, 'name'), value: value(answers, 'value') };
    },
    describe(params) {
      return translate('businessActions.logic-set-variable.describe.1', {
        value: String(params.name ?? ''),
      });
    },
  },
  {
    id: 'human-confirm',
    nodeType: 'human.confirm',
    category: 'human',
    titleKey: 'businessActions.human-confirm.title',
    icon: '🙋',
    summaryKey: 'businessActions.human-confirm.summary',
    helpKey: 'businessActions.human-confirm.help',
    risk: 'low',
    questions: [
      {
        key: 'prompt',
        labelKey: 'businessActions.human-confirm.questions.prompt.label',
        kind: 'longText',
        placeholderKey: 'businessActions.human-confirm.questions.prompt.placeholder',
        required: true,
      },
      {
        key: 'timeoutSeconds',
        labelKey: 'businessActions.human-confirm.questions.timeoutseconds.label',
        kind: 'number',
        defaultValue: '300',
      },
    ],
    buildParams(answers) {
      return {
        prompt: value(answers, 'prompt'),
        timeoutMs: numberOrVariableScaled(answers, 'timeoutSeconds', 300, 1000, 1),
      };
    },
    describe(params) {
      return translate('businessActions.human-confirm.describe.1', {
        value: String(params.prompt ?? ''),
      });
    },
  },
  {
    id: 'human-wait',
    nodeType: 'human.wait',
    category: 'human',
    titleKey: 'businessActions.human-wait.title',
    icon: '⏸️',
    summaryKey: 'businessActions.human-wait.summary',
    helpKey: 'businessActions.human-wait.help',
    risk: 'low',
    questions: [
      {
        key: 'prompt',
        labelKey: 'businessActions.human-wait.questions.prompt.label',
        kind: 'longText',
        placeholderKey: 'businessActions.human-wait.questions.prompt.placeholder',
        required: true,
      },
      {
        key: 'timeoutSeconds',
        labelKey: 'businessActions.human-wait.questions.timeoutseconds.label',
        kind: 'number',
        defaultValue: '1800',
      },
    ],
    buildParams(answers) {
      return {
        prompt: value(answers, 'prompt'),
        timeoutMs: numberOrVariableScaled(answers, 'timeoutSeconds', 1800, 1000, 1),
      };
    },
    describe(params) {
      return translate('businessActions.human-wait.describe.1', {
        value: String(params.prompt ?? ''),
      });
    },
  },
  {
    id: 'human-input',
    nodeType: 'human.input',
    category: 'human',
    titleKey: 'businessActions.human-input.title',
    icon: '⌨️',
    summaryKey: 'businessActions.human-input.summary',
    helpKey: 'businessActions.human-input.help',
    risk: 'low',
    output: { variableType: 'string', defaultName: 'humanInput' },
    questions: [
      {
        key: 'prompt',
        labelKey: 'businessActions.human-input.questions.prompt.label',
        kind: 'longText',
        placeholderKey: 'businessActions.human-input.questions.prompt.placeholder',
        required: true,
      },
      {
        key: 'defaultValue',
        labelKey: 'businessActions.human-input.questions.defaultvalue.label',
        kind: 'text',
        placeholderKey: 'businessActions.human-input.questions.defaultvalue.placeholder',
      },
    ],
    buildParams(answers) {
      const params: Record<string, unknown> = { prompt: value(answers, 'prompt') };
      optional(value(answers, 'defaultValue'), 'defaultValue', params);
      return params;
    },
    describe(params) {
      return translate('businessActions.human-input.describe.1', {
        value: String(params.prompt ?? ''),
      });
    },
  },
  {
    id: 'human-raise',
    nodeType: 'human.raise',
    category: 'human',
    titleKey: 'businessActions.human-raise.title',
    icon: '⛔',
    summaryKey: 'businessActions.human-raise.summary',
    helpKey: 'businessActions.human-raise.help',
    risk: 'low',
    questions: [
      {
        key: 'message',
        labelKey: 'businessActions.human-raise.questions.message.label',
        kind: 'longText',
        placeholderKey: 'businessActions.human-raise.questions.message.placeholder',
        required: true,
      },
      {
        key: 'code',
        labelKey: 'businessActions.human-raise.questions.code.label',
        kind: 'text',
        placeholderKey: 'businessActions.human-raise.questions.code.placeholder',
      },
    ],
    buildParams(answers) {
      const params: Record<string, unknown> = { message: value(answers, 'message') };
      optional(value(answers, 'code'), 'code', params);
      return params;
    },
    describe(params) {
      const code = params.code ? `[${String(params.code)}] ` : '';
      return translate('businessActions.human-raise.describe.1', {
        code: code,
        value: String(params.message ?? ''),
      });
    },
  },
  {
    id: 'integration-http',
    nodeType: 'integration.http',
    category: 'integration',
    titleKey: 'businessActions.integration-http.title',
    icon: '🌐',
    summaryKey: 'businessActions.integration-http.summary',
    helpKey: 'businessActions.integration-http.help',
    risk: 'medium',
    output: { variableType: 'string', defaultName: 'httpResponse' },
    questions: [
      {
        key: 'request',
        labelKey: 'businessActions.integration-http.questions.request.label',
        kind: 'httpRequestLine',
        placeholderKey: 'businessActions.integration-http.questions.request.placeholder',
        required: true,
      },
      {
        key: 'body',
        labelKey: 'businessActions.integration-http.questions.body.label',
        kind: 'longText',
        placeholder: '{"orderNo":"A-1"}',
      },
      {
        key: 'httpOptions',
        labelKey: 'businessActions.integration-http.questions.httpoptions.label',
        kind: 'httpOptions',
      },
    ],
    buildParams(answers) {
      const raw = value(answers, 'request');
      const separator = raw.indexOf(' ');
      const method = separator > 0 ? raw.slice(0, separator).trim().toUpperCase() : 'POST';
      const url = separator > 0 ? raw.slice(separator + 1).trim() : raw;
      const body = value(answers, 'body');
      const params: Record<string, unknown> = {
        method,
        url,
        output: 'httpResponse',
      };
      if (body) {
        params.body = body;
        params.json = /^[[{]/.test(body);
      }
      const form: Record<string, string> = {};
      for (const pair of value(answers, 'form').split('&')) {
        const equals = pair.indexOf('=');
        if (equals > 0) form[pair.slice(0, equals).trim()] = pair.slice(equals + 1).trim();
      }
      if (Object.keys(form).length > 0) {
        params.form = form;
        delete params.body;
        delete params.json;
      }
      const cookies: Record<string, string> = {};
      for (const pair of value(answers, 'cookies').split(/[;&\n]/)) {
        const equals = pair.indexOf('=');
        if (equals > 0) cookies[pair.slice(0, equals).trim()] = pair.slice(equals + 1).trim();
      }
      if (Object.keys(cookies).length > 0) params.cookies = cookies;
      const headersText = value(answers, 'headers');
      if (headersText) {
        try {
          const parsed = JSON.parse(headersText) as unknown;
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            params.headers = parsed;
          }
        } catch {
          // Invalid JSON headers are ignored; the request still runs without them.
        }
      }
      const username = value(answers, 'username');
      if (username) {
        params.username = username;
        params.password = value(answers, 'password');
      }
      const bearerToken = value(answers, 'bearerToken');
      if (bearerToken) params.bearerToken = bearerToken;
      const apiKey = value(answers, 'apiKeyValue');
      if (apiKey) {
        params.apiKey = apiKey;
        params.apiKeyName = value(answers, 'apiKeyName') || 'X-API-Key';
        params.apiKeyIn = selectValue(answers, 'apiKeyIn', 'header', ['header', 'query']);
      }
      const oauthTokenUrl = value(answers, 'oauthTokenUrl');
      const oauthClientId = value(answers, 'oauthClientId');
      const oauthClientSecret = value(answers, 'oauthClientSecret');
      if (oauthTokenUrl && oauthClientId && oauthClientSecret) {
        params.oauth2 = {
          tokenUrl: oauthTokenUrl,
          clientId: oauthClientId,
          clientSecret: oauthClientSecret,
          ...(value(answers, 'oauthScope') ? { scope: value(answers, 'oauthScope') } : {}),
        };
      }
      const optionsText = value(answers, 'httpOptions');
      if (optionsText) {
        try {
          const options = JSON.parse(optionsText) as Record<string, unknown>;
          const objectValue = (key: string): Record<string, string> | undefined => {
            const item = options[key];
            if (!item || typeof item !== 'object' || Array.isArray(item)) return undefined;
            const result: Record<string, string> = {};
            for (const [pairKey, pairValue] of Object.entries(item)) {
              if (pairKey.trim()) {
                result[pairKey] =
                  pairValue === null || pairValue === undefined ? '' : String(pairValue);
              }
            }
            return Object.keys(result).length > 0 ? result : undefined;
          };
          const headers = objectValue('headers');
          if (headers) params.headers = headers;
          const form = objectValue('form');
          if (form) {
            params.form = form;
            delete params.body;
            delete params.json;
          }
          const cookies = objectValue('cookies');
          if (cookies) params.cookies = cookies;
          const auth =
            options.auth && typeof options.auth === 'object' && !Array.isArray(options.auth)
              ? (options.auth as Record<string, unknown>)
              : undefined;
          if (auth) {
            delete params.username;
            delete params.password;
            delete params.bearerToken;
            delete params.apiKey;
            delete params.apiKeyName;
            delete params.apiKeyIn;
            delete params.oauth2;
            const mode = String(auth.mode ?? 'none');
            if (mode === 'basic' && auth.username) {
              params.username = String(auth.username);
              params.password = String(auth.password ?? '');
            } else if (mode === 'bearer' && auth.token) {
              params.bearerToken = String(auth.token);
            } else if (mode === 'apiKey' && auth.apiKeyValue) {
              params.apiKey = String(auth.apiKeyValue);
              params.apiKeyName = String(auth.apiKeyName ?? 'X-API-Key');
              params.apiKeyIn = auth.apiKeyIn === 'query' ? 'query' : 'header';
            } else if (mode === 'oauth2' && auth.tokenUrl && auth.clientId && auth.clientSecret) {
              params.oauth2 = {
                tokenUrl: String(auth.tokenUrl),
                clientId: String(auth.clientId),
                clientSecret: String(auth.clientSecret),
                ...(auth.scope ? { scope: String(auth.scope) } : {}),
              };
            }
          }
        } catch {
          // Invalid structured options are ignored; the basic request still runs.
        }
      }
      return params;
    },
    describe(params) {
      return `${String(params.method ?? 'POST')} 「${String(params.url ?? '')}」`;
    },
  },
  {
    id: 'integration-connector',
    nodeType: 'integration.connector',
    category: 'integration',
    titleKey: 'businessActions.integration-connector.title',
    icon: '🔌',
    summaryKey: 'businessActions.integration-connector.summary',
    helpKey: 'businessActions.integration-connector.help',
    risk: 'medium',
    output: { variableType: 'string', defaultName: 'connectorResult' },
    questions: [
      {
        key: 'connectorId',
        labelKey: 'businessActions.integration-connector.questions.connectorId.label',
        kind: 'text',
        placeholderKey: 'businessActions.integration-connector.questions.connectorId.placeholder',
        required: true,
      },
      {
        key: 'operationId',
        labelKey: 'businessActions.integration-connector.questions.operationId.label',
        kind: 'text',
        placeholderKey: 'businessActions.integration-connector.questions.operationId.placeholder',
        required: true,
      },
      {
        key: 'input',
        labelKey: 'businessActions.integration-connector.questions.input.label',
        kind: 'jsonObject',
        placeholderKey: 'businessActions.integration-connector.questions.input.placeholder',
      },
    ],
    buildParams(answers) {
      const result: Record<string, unknown> = {
        connectorId: value(answers, 'connectorId'),
        operationId: value(answers, 'operationId'),
        output: 'connectorResult',
        timeoutMs: 60_000,
      };
      optional(value(answers, 'input'), 'input', result);
      return result;
    },
    describe(params) {
      return `连接器「${String(params.connectorId ?? '')}」操作「${String(params.operationId ?? '')}」`;
    },
  },
  {
    id: 'integration-email',
    nodeType: 'integration.email',
    category: 'integration-notify',
    titleKey: 'businessActions.integration-email.title',
    icon: '✉️',
    summaryKey: 'businessActions.integration-email.summary',
    helpKey: 'businessActions.integration-email.help',
    risk: 'medium',
    questions: [
      {
        key: 'to',
        labelKey: 'businessActions.integration-email.questions.to.label',
        kind: 'text',
        placeholderKey: 'businessActions.integration-email.questions.to.placeholder',
        required: true,
      },
      {
        key: 'content',
        labelKey: 'businessActions.integration-email.questions.content.label',
        kind: 'longText',
        placeholderKey: 'businessActions.integration-email.questions.content.placeholder',
        required: true,
      },
    ],
    buildParams(answers) {
      const content = value(answers, 'content');
      const separator = content.indexOf('|');
      return {
        host: '{{smtpHost}}',
        port: '{{smtpPort}}',
        username: '{{smtpUser}}',
        password: '{{smtpPassword}}',
        from: '{{smtpFrom}}',
        to: splitList(answers, 'to'),
        subject: separator >= 0 ? content.slice(0, separator).trim() : 'DingBanTongShi 通知',
        body: separator >= 0 ? content.slice(separator + 1).trim() : content,
        useTls: true,
      };
    },
    describe(params) {
      const to = Array.isArray(params.to) ? params.to.join('、') : '';
      return translate('businessActions.integration-email.describe.1', {
        to: to,
        value: String(params.subject ?? ''),
      });
    },
  },
  {
    id: 'integration-email-read',
    nodeType: 'integration.emailRead',
    category: 'integration-notify',
    titleKey: 'businessActions.integration-email-read.title',
    icon: '📬',
    summaryKey: 'businessActions.integration-email-read.summary',
    helpKey: 'businessActions.integration-email-read.help',
    risk: 'low',
    output: { variableType: 'table', defaultName: 'emails' },
    questions: [
      {
        key: 'connection',
        labelKey: 'businessActions.integration-email-read.questions.connection.label',
        kind: 'longText',
        // secretlint-disable-next-line
        placeholder: 'imaps://user:password@imap.example.com:993/INBOX',
        required: true,
      },
      {
        key: 'options',
        labelKey: 'businessActions.integration-email-read.questions.options.label',
        kind: 'text',
        placeholderKey: 'businessActions.integration-email-read.questions.options.placeholder',
        defaultValue: '10|否',
      },
    ],
    buildParams(answers) {
      const [count = '10', unread = '否'] = value(answers, 'options').split('|');
      return {
        connection: value(answers, 'connection'),
        limit: Math.max(1, Math.min(100, Number(count) || 10)),
        unreadOnly: unread.trim().toLowerCase().startsWith('是'),
        output: 'emails',
      };
    },
    describe(params) {
      return translate('businessActions.integration-email-read.describe.1', {
        value: String(params.limit ?? 10),
      });
    },
  },
  {
    id: 'integration-file-watch',
    nodeType: 'integration.fileWatch',
    category: 'integration',
    titleKey: 'businessActions.integration-file-watch.title',
    icon: '📡',
    summaryKey: 'businessActions.integration-file-watch.summary',
    helpKey: 'businessActions.integration-file-watch.help',
    risk: 'low',
    questions: [
      {
        key: 'path',
        labelKey: 'businessActions.integration-file-watch.questions.path.label',
        kind: 'path',
        pathKind: 'file',
        placeholderKey: 'businessActions.integration-file-watch.questions.path.placeholder',
        required: true,
      },
      {
        key: 'event',
        labelKey: 'businessActions.integration-file-watch.questions.event.label',
        kind: 'select',
        defaultValue: 'exists',
        options: [
          {
            value: 'exists',
            labelKey: 'businessActions.integration-file-watch.questions.event.options.exists',
          },
          {
            value: 'changed',
            labelKey: 'businessActions.integration-file-watch.questions.event.options.changed',
          },
        ],
      },
    ],
    buildParams(answers) {
      return {
        path: value(answers, 'path'),
        event: value(answers, 'event') || 'exists',
      };
    },
    describe(params) {
      return params.event === 'changed'
        ? translate('businessActions.integration-file-watch.describe.1', {
            value: String(params.path ?? ''),
          })
        : translate('businessActions.integration-file-watch.describe.2', {
            value: String(params.path ?? ''),
          });
    },
  },
  {
    id: 'integration-sftp-upload',
    nodeType: 'integration.sftpUpload',
    category: 'integration',
    titleKey: 'businessActions.integration-sftp-upload.title',
    icon: '📤',
    summaryKey: 'businessActions.integration-sftp-upload.summary',
    helpKey: 'businessActions.integration-sftp-upload.help',
    risk: 'medium',
    questions: [
      {
        key: 'connection',
        labelKey: 'businessActions.integration-sftp-upload.questions.connection.label',
        kind: 'longText',
        placeholder: 'sftp://user:password@host:22/upload',
        required: true,
      },
      {
        key: 'localPath',
        labelKey: 'businessActions.integration-sftp-upload.questions.localpath.label',
        kind: 'path',
        pathKind: 'file',
        placeholder: 'C:\\DingBanTongShi\\订单.xlsx',
        required: true,
      },
      {
        key: 'remotePath',
        labelKey: 'businessActions.integration-sftp-upload.questions.remotepath.label',
        kind: 'text',
        placeholder: 'orders/订单.xlsx',
        required: true,
      },
    ],
    buildParams(answers) {
      const [legacyLocal, legacyRemote] = mappingPair(answers, 'mapping');
      return {
        connection: value(answers, 'connection'),
        localPath: value(answers, 'localPath') || legacyLocal,
        remotePath: value(answers, 'remotePath') || legacyRemote,
        overwrite: true,
      };
    },
    describe(params) {
      return translate('businessActions.integration-sftp-upload.describe.1', {
        value: String(params.localPath ?? ''),
        value2: String(params.remotePath ?? ''),
      });
    },
  },
  {
    id: 'integration-sftp-download',
    nodeType: 'integration.sftpDownload',
    category: 'integration',
    titleKey: 'businessActions.integration-sftp-download.title',
    icon: '📥',
    summaryKey: 'businessActions.integration-sftp-download.summary',
    helpKey: 'businessActions.integration-sftp-download.help',
    risk: 'medium',
    questions: [
      {
        key: 'connection',
        labelKey: 'businessActions.integration-sftp-download.questions.connection.label',
        kind: 'longText',
        placeholder: 'sftp://user:password@host:22/upload',
        required: true,
      },
      {
        key: 'remotePath',
        labelKey: 'businessActions.integration-sftp-download.questions.remotepath.label',
        kind: 'text',
        placeholder: 'orders/订单.xlsx',
        required: true,
      },
      {
        key: 'localPath',
        labelKey: 'businessActions.integration-sftp-download.questions.localpath.label',
        kind: 'path',
        pathKind: 'save',
        placeholder: 'C:\\DingBanTongShi\\订单.xlsx',
        required: true,
      },
    ],
    buildParams(answers) {
      const [legacyRemote, legacyLocal] = mappingPair(answers, 'mapping');
      return {
        connection: value(answers, 'connection'),
        remotePath: value(answers, 'remotePath') || legacyRemote,
        localPath: value(answers, 'localPath') || legacyLocal,
        overwrite: true,
      };
    },
    describe(params) {
      return translate('businessActions.integration-sftp-download.describe.1', {
        value: String(params.remotePath ?? ''),
        value2: String(params.localPath ?? ''),
      });
    },
  },
  {
    id: 'integration-sftp-list',
    nodeType: 'integration.sftpList',
    category: 'integration',
    titleKey: 'businessActions.integration-sftp-list.title',
    icon: '📂',
    summaryKey: 'businessActions.integration-sftp-list.summary',
    helpKey: 'businessActions.integration-sftp-list.help',
    risk: 'low',
    output: { variableType: 'table', defaultName: 'sftpFiles' },
    questions: [
      {
        key: 'connection',
        labelKey: 'businessActions.integration-sftp-list.questions.connection.label',
        kind: 'longText',
        placeholder: 'sftp://user:password@host:22/upload',
        required: true,
      },
      {
        key: 'remotePath',
        labelKey: 'businessActions.integration-sftp-list.questions.remotepath.label',
        kind: 'text',
        placeholderKey: 'businessActions.integration-sftp-list.questions.remotepath.placeholder',
      },
    ],
    buildParams(answers) {
      const params: Record<string, unknown> = {
        connection: value(answers, 'connection'),
        remotePath: value(answers, 'remotePath') || '.',
        output: 'sftpFiles',
      };
      return params;
    },
    describe(params) {
      return translate('businessActions.integration-sftp-list.describe.1', {
        value: String(params.remotePath ?? '.'),
      });
    },
  },
  {
    id: 'integration-sftp-delete',
    nodeType: 'integration.sftpDelete',
    category: 'integration',
    titleKey: 'businessActions.integration-sftp-delete.title',
    icon: '🗑️',
    summaryKey: 'businessActions.integration-sftp-delete.summary',
    helpKey: 'businessActions.integration-sftp-delete.help',
    risk: 'high',
    questions: [
      {
        key: 'connection',
        labelKey: 'businessActions.integration-sftp-delete.questions.connection.label',
        kind: 'longText',
        placeholder: 'sftp://user:password@host:22/upload',
        required: true,
      },
      {
        key: 'remotePath',
        labelKey: 'businessActions.integration-sftp-delete.questions.remotepath.label',
        kind: 'text',
        placeholderKey: 'businessActions.integration-sftp-delete.questions.remotepath.placeholder',
        required: true,
      },
    ],
    buildParams(answers) {
      return {
        connection: value(answers, 'connection'),
        remotePath: value(answers, 'remotePath'),
        recursive: false,
      };
    },
    describe(params) {
      return translate('businessActions.integration-sftp-delete.describe.1', {
        value: String(params.remotePath ?? ''),
      });
    },
  },
  {
    id: 'integration-ftp-upload',
    nodeType: 'integration.ftpUpload',
    category: 'integration',
    titleKey: 'businessActions.integration-ftp-upload.title',
    icon: '📤',
    summaryKey: 'businessActions.integration-ftp-upload.summary',
    helpKey: 'businessActions.integration-ftp-upload.help',
    risk: 'medium',
    questions: [
      {
        key: 'connection',
        labelKey: 'businessActions.integration-ftp-upload.questions.connection.label',
        kind: 'longText',
        placeholder: 'ftp://user:password@host:21/upload',
        required: true,
      },
      {
        key: 'localPath',
        labelKey: 'businessActions.integration-ftp-upload.questions.localpath.label',
        kind: 'path',
        pathKind: 'file',
        placeholder: 'C:\\DingBanTongShi\\订单.xlsx',
        required: true,
      },
      {
        key: 'remotePath',
        labelKey: 'businessActions.integration-ftp-upload.questions.remotepath.label',
        kind: 'text',
        placeholder: 'orders/订单.xlsx',
        required: true,
      },
    ],
    buildParams(answers) {
      const [legacyLocal, legacyRemote] = mappingPair(answers, 'mapping');
      return {
        connection: value(answers, 'connection'),
        localPath: value(answers, 'localPath') || legacyLocal,
        remotePath: value(answers, 'remotePath') || legacyRemote,
        overwrite: true,
      };
    },
    describe(params) {
      return translate('businessActions.integration-ftp-upload.describe.1', {
        value: String(params.localPath ?? ''),
        value2: String(params.remotePath ?? ''),
      });
    },
  },
  {
    id: 'integration-ftp-download',
    nodeType: 'integration.ftpDownload',
    category: 'integration',
    titleKey: 'businessActions.integration-ftp-download.title',
    icon: '📥',
    summaryKey: 'businessActions.integration-ftp-download.summary',
    helpKey: 'businessActions.integration-ftp-download.help',
    risk: 'medium',
    questions: [
      {
        key: 'connection',
        labelKey: 'businessActions.integration-ftp-download.questions.connection.label',
        kind: 'longText',
        placeholder: 'ftp://user:password@host:21/upload',
        required: true,
      },
      {
        key: 'remotePath',
        labelKey: 'businessActions.integration-ftp-download.questions.remotepath.label',
        kind: 'text',
        placeholder: 'orders/订单.xlsx',
        required: true,
      },
      {
        key: 'localPath',
        labelKey: 'businessActions.integration-ftp-download.questions.localpath.label',
        kind: 'path',
        pathKind: 'save',
        placeholder: 'C:\\DingBanTongShi\\订单.xlsx',
        required: true,
      },
    ],
    buildParams(answers) {
      const [legacyRemote, legacyLocal] = mappingPair(answers, 'mapping');
      return {
        connection: value(answers, 'connection'),
        remotePath: value(answers, 'remotePath') || legacyRemote,
        localPath: value(answers, 'localPath') || legacyLocal,
        overwrite: true,
      };
    },
    describe(params) {
      return translate('businessActions.integration-ftp-download.describe.1', {
        value: String(params.remotePath ?? ''),
        value2: String(params.localPath ?? ''),
      });
    },
  },
  {
    id: 'integration-ftp-list',
    nodeType: 'integration.ftpList',
    category: 'integration',
    titleKey: 'businessActions.integration-ftp-list.title',
    icon: '📂',
    summaryKey: 'businessActions.integration-ftp-list.summary',
    helpKey: 'businessActions.integration-ftp-list.help',
    risk: 'low',
    output: { variableType: 'table', defaultName: 'ftpFiles' },
    questions: [
      {
        key: 'connection',
        labelKey: 'businessActions.integration-ftp-list.questions.connection.label',
        kind: 'longText',
        placeholder: 'ftp://user:password@host:21/upload',
        required: true,
      },
      {
        key: 'remotePath',
        labelKey: 'businessActions.integration-ftp-list.questions.remotepath.label',
        kind: 'text',
        placeholderKey: 'businessActions.integration-ftp-list.questions.remotepath.placeholder',
      },
    ],
    buildParams(answers) {
      return {
        connection: value(answers, 'connection'),
        remotePath: value(answers, 'remotePath') || '.',
        output: 'ftpFiles',
      };
    },
    describe(params) {
      return translate('businessActions.integration-ftp-list.describe.1', {
        value: String(params.remotePath ?? '.'),
      });
    },
  },
  {
    id: 'integration-ftp-delete',
    nodeType: 'integration.ftpDelete',
    category: 'integration',
    titleKey: 'businessActions.integration-ftp-delete.title',
    icon: '🗑️',
    summaryKey: 'businessActions.integration-ftp-delete.summary',
    helpKey: 'businessActions.integration-ftp-delete.help',
    risk: 'high',
    questions: [
      {
        key: 'connection',
        labelKey: 'businessActions.integration-ftp-delete.questions.connection.label',
        kind: 'longText',
        placeholder: 'ftp://user:password@host:21/upload',
        required: true,
      },
      {
        key: 'remotePath',
        labelKey: 'businessActions.integration-ftp-delete.questions.remotepath.label',
        kind: 'text',
        placeholderKey: 'businessActions.integration-ftp-delete.questions.remotepath.placeholder',
        required: true,
      },
    ],
    buildParams(answers) {
      return {
        connection: value(answers, 'connection'),
        remotePath: value(answers, 'remotePath'),
        recursive: false,
      };
    },
    describe(params) {
      return translate('businessActions.integration-ftp-delete.describe.1', {
        value: String(params.remotePath ?? ''),
      });
    },
  },
  {
    id: 'integration-cloud-upload',
    nodeType: 'integration.cloudUpload',
    category: 'integration',
    titleKey: 'businessActions.integration-cloud-upload.title',
    icon: '☁️',
    summaryKey: 'businessActions.integration-cloud-upload.summary',
    helpKey: 'businessActions.integration-cloud-upload.help',
    risk: 'medium',
    questions: [
      {
        key: 'connection',
        labelKey: 'businessActions.integration-cloud-upload.questions.connection.label',
        kind: 'longText',
        placeholder:
          's3://ACCESS:SECRET@bucket/prefix?endpoint=https%3A%2F%2Foss-cn-hangzhou.aliyuncs.com',
        required: true,
      },
      {
        key: 'localPath',
        labelKey: 'businessActions.integration-cloud-upload.questions.localpath.label',
        kind: 'path',
        pathKind: 'file',
        placeholder: 'C:\\DingBanTongShi\\订单.xlsx',
        required: true,
      },
      {
        key: 'remotePath',
        labelKey: 'businessActions.integration-cloud-upload.questions.remotepath.label',
        kind: 'text',
        placeholder: 'orders/订单.xlsx',
        required: true,
      },
    ],
    buildParams(answers) {
      const [legacyLocal, legacyRemote] = mappingPair(answers, 'mapping');
      return {
        connection: value(answers, 'connection'),
        localPath: value(answers, 'localPath') || legacyLocal,
        remotePath: value(answers, 'remotePath') || legacyRemote,
        overwrite: true,
      };
    },
    describe(params) {
      return translate('businessActions.integration-cloud-upload.describe.1', {
        value: String(params.localPath ?? ''),
        value2: String(params.remotePath ?? ''),
      });
    },
  },
  {
    id: 'integration-cloud-download',
    nodeType: 'integration.cloudDownload',
    category: 'integration',
    titleKey: 'businessActions.integration-cloud-download.title',
    icon: '☁️',
    summaryKey: 'businessActions.integration-cloud-download.summary',
    helpKey: 'businessActions.integration-cloud-download.help',
    risk: 'medium',
    questions: [
      {
        key: 'connection',
        labelKey: 'businessActions.integration-cloud-download.questions.connection.label',
        kind: 'longText',
        // secretlint-disable-next-line
        placeholder: 'webdavs://user:password@dav.example.com/remote.php/dav/files/user',
        required: true,
      },
      {
        key: 'remotePath',
        labelKey: 'businessActions.integration-cloud-download.questions.remotepath.label',
        kind: 'text',
        placeholder: 'orders/订单.xlsx',
        required: true,
      },
      {
        key: 'localPath',
        labelKey: 'businessActions.integration-cloud-download.questions.localpath.label',
        kind: 'path',
        pathKind: 'save',
        placeholder: 'C:\\DingBanTongShi\\订单.xlsx',
        required: true,
      },
    ],
    buildParams(answers) {
      const [legacyRemote, legacyLocal] = mappingPair(answers, 'mapping');
      return {
        connection: value(answers, 'connection'),
        remotePath: value(answers, 'remotePath') || legacyRemote,
        localPath: value(answers, 'localPath') || legacyLocal,
        overwrite: true,
      };
    },
    describe(params) {
      return translate('businessActions.integration-cloud-download.describe.1', {
        value: String(params.remotePath ?? ''),
        value2: String(params.localPath ?? ''),
      });
    },
  },
  {
    id: 'integration-cloud-list',
    nodeType: 'integration.cloudList',
    category: 'integration',
    titleKey: 'businessActions.integration-cloud-list.title',
    icon: '📂',
    summaryKey: 'businessActions.integration-cloud-list.summary',
    helpKey: 'businessActions.integration-cloud-list.help',
    risk: 'low',
    output: { variableType: 'table', defaultName: 'cloudFiles' },
    questions: [
      {
        key: 'connection',
        labelKey: 'businessActions.integration-cloud-list.questions.connection.label',
        kind: 'longText',
        placeholder: 's3://ACCESS:SECRET@bucket?endpoint=https%3A%2F%2Fminio.example.com',
        required: true,
      },
      {
        key: 'remotePath',
        labelKey: 'businessActions.integration-cloud-list.questions.remotepath.label',
        kind: 'text',
        placeholderKey: 'businessActions.integration-cloud-list.questions.remotepath.placeholder',
      },
    ],
    buildParams(answers) {
      return {
        connection: value(answers, 'connection'),
        remotePath: value(answers, 'remotePath'),
        output: 'cloudFiles',
      };
    },
    describe(params) {
      return translate('businessActions.integration-cloud-list.describe.1', {
        value: String(params.remotePath || '/'),
      });
    },
  },
  {
    id: 'integration-cloud-delete',
    nodeType: 'integration.cloudDelete',
    category: 'integration',
    titleKey: 'businessActions.integration-cloud-delete.title',
    icon: '🗑️',
    summaryKey: 'businessActions.integration-cloud-delete.summary',
    helpKey: 'businessActions.integration-cloud-delete.help',
    risk: 'high',
    questions: [
      {
        key: 'connection',
        labelKey: 'businessActions.integration-cloud-delete.questions.connection.label',
        kind: 'longText',
        placeholder:
          's3://ACCESS:SECRET@bucket?endpoint=https%3A%2F%2Foss-cn-hangzhou.aliyuncs.com',
        required: true,
      },
      {
        key: 'remotePath',
        labelKey: 'businessActions.integration-cloud-delete.questions.remotepath.label',
        kind: 'text',
        placeholderKey: 'businessActions.integration-cloud-delete.questions.remotepath.placeholder',
        required: true,
      },
    ],
    buildParams(answers) {
      return {
        connection: value(answers, 'connection'),
        remotePath: value(answers, 'remotePath'),
        recursive: false,
      };
    },
    describe(params) {
      return translate('businessActions.integration-cloud-delete.describe.1', {
        value: String(params.remotePath ?? ''),
      });
    },
  },
  {
    id: 'integration-sms',
    nodeType: 'integration.sms',
    category: 'integration-notify',
    titleKey: 'businessActions.integration-sms.title',
    icon: '📱',
    summaryKey: 'businessActions.integration-sms.summary',
    helpKey: 'businessActions.integration-sms.help',
    risk: 'medium',
    questions: [
      {
        key: 'connection',
        labelKey: 'businessActions.integration-sms.questions.connection.label',
        kind: 'longText',
        placeholder: 'aliyun://AccessKeyId:AccessKeySecret@cn-hangzhou',
        required: true,
      },
      {
        key: 'message',
        labelKey: 'businessActions.integration-sms.questions.message.label',
        kind: 'longText',
        placeholder: '13800138000,13900139000|DingBanTongShi|SMS_123456|code=123456&minutes=5',
        required: true,
      },
    ],
    buildParams(answers) {
      const [phones = '', signName = '', templateCode = '', parameters = ''] = value(
        answers,
        'message',
      ).split('|');
      const phoneNumbers = phones
        .split(/[\n,，;；]/)
        .map((phone) => phone.trim())
        .filter(Boolean);
      const templateParams: Record<string, string> = {};
      for (const pair of parameters.split('&')) {
        const separator = pair.indexOf('=');
        if (separator > 0) {
          templateParams[pair.slice(0, separator).trim()] = pair.slice(separator + 1).trim();
        }
      }
      return {
        connection: value(answers, 'connection'),
        phoneNumbers,
        signName: signName.trim(),
        templateCode: templateCode.trim(),
        templateParams,
      };
    },
    describe(params) {
      const count = Array.isArray(params.phoneNumbers) ? params.phoneNumbers.length : 0;
      return translate('businessActions.integration-sms.describe.1', {
        count: count,
        value: String(params.templateCode ?? ''),
      });
    },
  },
  {
    id: 'integration-voice',
    nodeType: 'integration.voice',
    category: 'integration-notify',
    titleKey: 'businessActions.integration-voice.title',
    icon: '📞',
    summaryKey: 'businessActions.integration-voice.summary',
    helpKey: 'businessActions.integration-voice.help',
    risk: 'medium',
    questions: [
      {
        key: 'connection',
        labelKey: 'businessActions.integration-voice.questions.connection.label',
        kind: 'longText',
        placeholder: 'aliyun://AccessKeyId:AccessKeySecret@cn-hangzhou',
        required: true,
      },
      {
        key: 'message',
        labelKey: 'businessActions.integration-voice.questions.message.label',
        kind: 'longText',
        placeholder: '13800138000|TTS_123456|code=123456&minutes=5',
        required: true,
      },
    ],
    buildParams(answers) {
      const [phones = '', templateCode = '', parameters = ''] = value(answers, 'message').split(
        '|',
      );
      const phoneNumbers = phones
        .split(/[\n,，;；]/)
        .map((phone) => phone.trim())
        .filter(Boolean);
      const templateParams: Record<string, string> = {};
      for (const pair of parameters.split('&')) {
        const separator = pair.indexOf('=');
        if (separator > 0) {
          templateParams[pair.slice(0, separator).trim()] = pair.slice(separator + 1).trim();
        }
      }
      return {
        connection: value(answers, 'connection'),
        phoneNumbers,
        templateCode: templateCode.trim(),
        templateParams,
        playTimes: 1,
      };
    },
    describe(params) {
      const count = Array.isArray(params.phoneNumbers) ? params.phoneNumbers.length : 0;
      return translate('businessActions.integration-voice.describe.1', {
        count: count,
        value: String(params.templateCode ?? ''),
      });
    },
  },
  {
    id: 'integration-database',
    nodeType: 'integration.database',
    category: 'integration',
    titleKey: 'businessActions.integration-database.title',
    icon: '🗄️',
    summaryKey: 'businessActions.integration-database.summary',
    helpKey: 'businessActions.integration-database.help',
    risk: 'medium',
    output: { variableType: 'table', defaultName: 'dbRows' },
    questions: [
      {
        key: 'database',
        labelKey: 'businessActions.integration-database.questions.database.label',
        kind: 'longText',
        placeholderKey: 'businessActions.integration-database.questions.database.placeholder',
        required: true,
      },
      {
        key: 'query',
        labelKey: 'businessActions.integration-database.questions.query.label',
        kind: 'longText',
        placeholder: 'select * from orders where status = ?',
        required: true,
      },
    ],
    buildParams(answers) {
      const database = value(answers, 'database');
      const driver = database.startsWith('mysql://')
        ? 'mysql'
        : database.startsWith('postgres://') || database.startsWith('postgresql://')
          ? 'postgres'
          : database.startsWith('sqlserver://') || database.startsWith('mssql://')
            ? 'sqlserver'
            : database.startsWith('oracle://')
              ? 'oracle'
              : 'sqlite';
      return {
        driver,
        database,
        query: value(answers, 'query'),
        params: [],
        output: 'dbRows',
      };
    },
    describe(params) {
      return translate('businessActions.integration-database.describe.1', {
        value: String(params.database ?? ''),
      });
    },
  },
  {
    id: 'integration-database-execute',
    nodeType: 'integration.databaseExecute',
    category: 'integration',
    titleKey: 'businessActions.integration-database-execute.title',
    icon: '💾',
    summaryKey: 'businessActions.integration-database-execute.summary',
    helpKey: 'businessActions.integration-database-execute.help',
    risk: 'high',
    output: { variableType: 'string', defaultName: 'dbAffected' },
    questions: [
      {
        key: 'database',
        labelKey: 'businessActions.integration-database-execute.questions.database.label',
        kind: 'longText',
        placeholderKey:
          'businessActions.integration-database-execute.questions.database.placeholder',
        required: true,
      },
      {
        key: 'query',
        labelKey: 'businessActions.integration-database-execute.questions.query.label',
        kind: 'longText',
        placeholder: 'update orders set status = ? where id = ?',
        required: true,
      },
    ],
    buildParams(answers) {
      const database = value(answers, 'database');
      const driver = database.startsWith('mysql://')
        ? 'mysql'
        : database.startsWith('postgres://') || database.startsWith('postgresql://')
          ? 'postgres'
          : database.startsWith('sqlserver://') || database.startsWith('mssql://')
            ? 'sqlserver'
            : database.startsWith('oracle://')
              ? 'oracle'
              : 'sqlite';
      return {
        driver,
        database,
        query: value(answers, 'query'),
        params: [],
        output: 'dbAffected',
      };
    },
    describe(params) {
      return translate('businessActions.integration-database-execute.describe.1', {
        value: String(params.database ?? ''),
      });
    },
  },
  {
    id: 'integration-im',
    nodeType: 'integration.im',
    category: 'integration-notify',
    titleKey: 'businessActions.integration-im.title',
    icon: '💬',
    summaryKey: 'businessActions.integration-im.summary',
    helpKey: 'businessActions.integration-im.help',
    risk: 'low',
    questions: [
      {
        key: 'webhook',
        labelKey: 'businessActions.integration-im.questions.webhook.label',
        kind: 'text',
        placeholderKey: 'businessActions.integration-im.questions.webhook.placeholder',
        required: true,
      },
      {
        key: 'message',
        labelKey: 'businessActions.integration-im.questions.message.label',
        kind: 'longText',
        placeholderKey: 'businessActions.integration-im.questions.message.placeholder',
        required: true,
      },
    ],
    buildParams(answers) {
      const webhook = value(answers, 'webhook');
      const lowered = webhook.toLowerCase();
      const provider = lowered.includes('dingtalk')
        ? 'dingtalk'
        : lowered.includes('feishu') || lowered.includes('larksuite')
          ? 'feishu'
          : 'wecom';
      return { provider, webhook, message: value(answers, 'message') };
    },
    describe(params) {
      const provider =
        params.provider === 'dingtalk'
          ? translate('businessActions.integration-im.describe.1')
          : params.provider === 'feishu'
            ? translate('businessActions.integration-im.describe.2')
            : translate('businessActions.integration-im.describe.3');
      return translate('businessActions.integration-im.describe.4', { provider: provider });
    },
  },
  {
    id: 'ocr-read-text',
    nodeType: 'ocr.recognizeText',
    category: 'ocr',
    titleKey: 'businessActions.ocr-read-text.title',
    icon: '🔤',
    summaryKey: 'businessActions.ocr-read-text.summary',
    helpKey: 'businessActions.ocr-read-text.help',
    risk: 'low',
    questions: [
      {
        key: 'path',
        labelKey: 'businessActions.ocr-read-text.questions.path.label',
        kind: 'path',
        pathKind: 'file',
        placeholderKey: 'businessActions.ocr-read-text.questions.path.placeholder',
        required: true,
      },
      {
        key: 'output',
        labelKey: 'businessActions.ocr-read-text.questions.output.label',
        kind: 'text',
        placeholderKey: 'businessActions.ocr-read-text.questions.output.placeholder',
      },
    ],
    buildParams(answers) {
      const params: Record<string, unknown> = { path: value(answers, 'path') };
      optional(value(answers, 'output'), 'output', params);
      return params;
    },
    describe(params) {
      return translate('businessActions.ocr-read-text.describe.1', {
        value: String(params.path ?? ''),
      });
    },
  },
  {
    id: 'ocr-match-image',
    nodeType: 'ocr.matchImage',
    category: 'ocr',
    titleKey: 'businessActions.ocr-match-image.title',
    icon: '🧩',
    summaryKey: 'businessActions.ocr-match-image.summary',
    helpKey: 'businessActions.ocr-match-image.help',
    risk: 'low',
    questions: [
      {
        key: 'imagePath',
        labelKey: 'businessActions.ocr-match-image.questions.imagepath.label',
        kind: 'path',
        pathKind: 'file',
        placeholderKey: 'businessActions.ocr-match-image.questions.imagepath.placeholder',
        required: true,
      },
      {
        key: 'templatePath',
        labelKey: 'businessActions.ocr-match-image.questions.templatepath.label',
        kind: 'path',
        pathKind: 'file',
        placeholderKey: 'businessActions.ocr-match-image.questions.templatepath.placeholder',
        required: true,
      },
      {
        key: 'threshold',
        labelKey: 'businessActions.ocr-match-image.questions.threshold.label',
        kind: 'text',
        defaultValue: '0.85',
        placeholderKey: 'businessActions.ocr-match-image.questions.threshold.placeholder',
      },
      {
        key: 'output',
        labelKey: 'businessActions.ocr-match-image.questions.output.label',
        kind: 'text',
        placeholderKey: 'businessActions.ocr-match-image.questions.output.placeholder',
      },
    ],
    buildParams(answers) {
      const params: Record<string, unknown> = {
        imagePath: value(answers, 'imagePath'),
        templatePath: value(answers, 'templatePath'),
        threshold: numberOrVariable(answers, 'threshold', 0.85, 0),
      };
      optional(value(answers, 'output'), 'output', params);
      return params;
    },
    describe(params) {
      return translate('businessActions.ocr-match-image.describe.1', {
        value: String(params.templatePath ?? ''),
        value2: String(params.imagePath ?? ''),
      });
    },
  },
  {
    id: 'browser-click-image',
    nodeType: 'browser.clickImage',
    category: 'browser-input',
    titleKey: 'businessActions.browser-click-image.title',
    icon: '🖼️',
    summaryKey: 'businessActions.browser-click-image.summary',
    helpKey: 'businessActions.browser-click-image.help',
    risk: 'low',
    questions: [
      {
        key: 'path',
        labelKey: 'businessActions.browser-click-image.questions.path.label',
        kind: 'path',
        pathKind: 'file',
        placeholderKey: 'businessActions.browser-click-image.questions.path.placeholder',
        required: true,
      },
      {
        key: 'threshold',
        labelKey: 'businessActions.browser-click-image.questions.threshold.label',
        kind: 'text',
        defaultValue: '0.85',
        placeholderKey: 'businessActions.browser-click-image.questions.threshold.placeholder',
      },
    ],
    buildParams(answers) {
      return {
        path: value(answers, 'path'),
        threshold: numberOrVariable(answers, 'threshold', 0.85, 0),
      };
    },
    describe(params) {
      return translate('businessActions.browser-click-image.describe.1', {
        value: String(params.path ?? ''),
      });
    },
  },
  {
    id: 'desktop-click-image',
    nodeType: 'desktop.clickImage',
    category: 'desktop-input',
    titleKey: 'businessActions.desktop-click-image.title',
    icon: '🖼️',
    summaryKey: 'businessActions.desktop-click-image.summary',
    helpKey: 'businessActions.desktop-click-image.help',
    risk: 'low',
    questions: [
      {
        key: 'path',
        labelKey: 'businessActions.desktop-click-image.questions.path.label',
        kind: 'path',
        pathKind: 'file',
        placeholderKey: 'businessActions.desktop-click-image.questions.path.placeholder',
        required: true,
      },
      {
        key: 'window',
        labelKey: 'businessActions.desktop-click-image.questions.window.label',
        kind: 'desktopWindow',
        placeholderKey: 'businessActions.desktop-click-image.questions.window.placeholder',
      },
      {
        key: 'threshold',
        labelKey: 'businessActions.desktop-click-image.questions.threshold.label',
        kind: 'text',
        defaultValue: '0.85',
        placeholderKey: 'businessActions.desktop-click-image.questions.threshold.placeholder',
      },
    ],
    buildParams(answers) {
      const params: Record<string, unknown> = {
        path: value(answers, 'path'),
        threshold: numberOrVariable(answers, 'threshold', 0.85, 0),
      };
      optional(value(answers, 'window'), 'window', params);
      return params;
    },
    describe(params) {
      return translate('businessActions.desktop-click-image.describe.1', {
        value: String(params.path ?? ''),
      });
    },
  },
  {
    id: 'mobile-tap-image',
    nodeType: 'mobile.tapImage',
    category: 'mobile-input',
    titleKey: 'businessActions.mobile-tap-image.title',
    icon: '🖼️',
    summaryKey: 'businessActions.mobile-tap-image.summary',
    helpKey: 'businessActions.mobile-tap-image.help',
    risk: 'low',
    questions: [
      {
        key: 'path',
        labelKey: 'businessActions.mobile-tap-image.questions.path.label',
        kind: 'path',
        pathKind: 'file',
        placeholderKey: 'businessActions.mobile-tap-image.questions.path.placeholder',
        required: true,
      },
      {
        key: 'threshold',
        labelKey: 'businessActions.mobile-tap-image.questions.threshold.label',
        kind: 'text',
        defaultValue: '0.85',
        placeholderKey: 'businessActions.mobile-tap-image.questions.threshold.placeholder',
      },
      {
        key: 'device',
        labelKey: 'businessActions.mobile-tap-image.questions.device.label',
        kind: 'text',
        placeholderKey: 'businessActions.mobile-tap-image.questions.device.placeholder',
      },
    ],
    buildParams(answers) {
      const params: Record<string, unknown> = {
        path: value(answers, 'path'),
        threshold: numberOrVariable(answers, 'threshold', 0.85, 0),
      };
      optional(value(answers, 'device'), 'device', params);
      return params;
    },
    describe(params) {
      return translate('businessActions.mobile-tap-image.describe.1', {
        value: String(params.path ?? ''),
      });
    },
  },
  {
    id: 'browser-click-coordinate',
    nodeType: 'browser.clickAt',
    category: 'browser-input',
    titleKey: 'businessActions.browser-click-coordinate.title',
    icon: '🎯',
    summaryKey: 'businessActions.browser-click-coordinate.summary',
    helpKey: 'businessActions.browser-click-coordinate.help',
    risk: 'low',
    questions: [
      {
        key: 'x',
        labelKey: 'businessActions.browser-click-coordinate.questions.x.label',
        kind: 'number',
        placeholderKey: 'businessActions.browser-click-coordinate.questions.x.placeholder',
        required: true,
      },
      {
        key: 'y',
        labelKey: 'businessActions.browser-click-coordinate.questions.y.label',
        kind: 'number',
        placeholderKey: 'businessActions.browser-click-coordinate.questions.y.placeholder',
        required: true,
      },
      {
        key: 'button',
        labelKey: 'businessActions.browser-click-coordinate.questions.button.label',
        kind: 'select',
        defaultValue: 'left',
        options: [
          {
            value: 'left',
            labelKey: 'businessActions.browser-click-coordinate.questions.button.options.left',
          },
          {
            value: 'right',
            labelKey: 'businessActions.browser-click-coordinate.questions.button.options.right',
          },
        ],
      },
    ],
    buildParams(answers) {
      return {
        x: numberOrVariable(answers, 'x', 0, 0),
        y: numberOrVariable(answers, 'y', 0, 0),
        button: value(answers, 'button') === 'right' ? 'right' : 'left',
      };
    },
    describe(params) {
      return translate('businessActions.browser-click-coordinate.describe.1', {
        value: `${String(params.x ?? 0)},${String(params.y ?? 0)}`,
      });
    },
  },
  {
    id: 'mobile-assert',
    nodeType: 'mobile.assert',
    category: 'mobile',
    titleKey: 'businessActions.mobile-assert.title',
    icon: '✅',
    summaryKey: 'businessActions.mobile-assert.summary',
    helpKey: 'businessActions.mobile-assert.help',
    risk: 'low',
    questions: [
      {
        key: 'target',
        labelKey: 'businessActions.mobile-assert.questions.target.label',
        kind: 'text',
        placeholderKey: 'businessActions.mobile-assert.questions.target.placeholder',
        required: true,
      },
      {
        key: 'kind',
        labelKey: 'businessActions.mobile-assert.questions.kind.label',
        kind: 'select',
        defaultValue: 'exists',
        options: [
          {
            value: 'exists',
            labelKey: 'businessActions.mobile-assert.questions.kind.options.exists',
          },
          {
            value: 'absent',
            labelKey: 'businessActions.mobile-assert.questions.kind.options.absent',
          },
          {
            value: 'text',
            labelKey: 'businessActions.mobile-assert.questions.kind.options.text',
          },
          {
            value: 'count',
            labelKey: 'businessActions.mobile-assert.questions.kind.options.count',
          },
          {
            value: 'enabled',
            labelKey: 'businessActions.mobile-assert.questions.kind.options.enabled',
          },
          {
            value: 'visible',
            labelKey: 'businessActions.mobile-assert.questions.kind.options.visible',
          },
          {
            value: 'checked',
            labelKey: 'businessActions.mobile-assert.questions.kind.options.checked',
          },
        ],
      },
      {
        key: 'expected',
        labelKey: 'businessActions.mobile-assert.questions.expected.label',
        kind: 'text',
        placeholderKey: 'businessActions.mobile-assert.questions.expected.placeholder',
      },
      deviceQuestion(),
    ],
    buildParams(answers) {
      const params: Record<string, unknown> = {
        target: value(answers, 'target'),
        kind: value(answers, 'kind') || 'exists',
      };
      optional(value(answers, 'expected'), 'expected', params);
      return withDevice(params, answers);
    },
    describe(params) {
      return translate('businessActions.mobile-assert.describe.1', {
        value: String(params.target ?? ''),
        value2: String(params.kind ?? 'exists'),
      });
    },
  },
  {
    id: 'mobile-hierarchy',
    nodeType: 'mobile.hierarchy',
    category: 'mobile',
    titleKey: 'businessActions.mobile-hierarchy.title',
    icon: '🌳',
    summaryKey: 'businessActions.mobile-hierarchy.summary',
    helpKey: 'businessActions.mobile-hierarchy.help',
    risk: 'low',
    questions: [
      {
        key: 'path',
        labelKey: 'businessActions.mobile-hierarchy.questions.path.label',
        kind: 'path',
        pathKind: 'save',
        placeholderKey: 'businessActions.mobile-hierarchy.questions.path.placeholder',
      },
      {
        key: 'output',
        labelKey: 'businessActions.mobile-hierarchy.questions.output.label',
        kind: 'text',
        placeholderKey: 'businessActions.mobile-hierarchy.questions.output.placeholder',
      },
      deviceQuestion(),
    ],
    buildParams(answers) {
      const params: Record<string, unknown> = {};
      optional(value(answers, 'path'), 'path', params);
      optional(value(answers, 'output'), 'output', params);
      return withDevice(params, answers);
    },
    describe(params) {
      return translate('businessActions.mobile-hierarchy.describe.1', {
        value: String(params.path ?? ''),
      });
    },
  },
  {
    id: 'mobile-permission',
    nodeType: 'mobile.permission',
    category: 'mobile-input',
    titleKey: 'businessActions.mobile-permission.title',
    icon: '🔐',
    summaryKey: 'businessActions.mobile-permission.summary',
    helpKey: 'businessActions.mobile-permission.help',
    risk: 'low',
    questions: [
      {
        key: 'action',
        labelKey: 'businessActions.mobile-permission.questions.action.label',
        kind: 'select',
        defaultValue: 'list',
        options: [
          {
            value: 'list',
            labelKey: 'businessActions.mobile-permission.questions.action.options.list',
          },
          {
            value: 'grant',
            labelKey: 'businessActions.mobile-permission.questions.action.options.grant',
          },
          {
            value: 'revoke',
            labelKey: 'businessActions.mobile-permission.questions.action.options.revoke',
          },
        ],
      },
      {
        key: 'packageName',
        labelKey: 'businessActions.mobile-permission.questions.packagename.label',
        kind: 'text',
        placeholderKey: 'businessActions.mobile-permission.questions.packagename.placeholder',
        required: true,
      },
      {
        key: 'permission',
        labelKey: 'businessActions.mobile-permission.questions.permission.label',
        kind: 'text',
        placeholderKey: 'businessActions.mobile-permission.questions.permission.placeholder',
      },
      {
        key: 'output',
        labelKey: 'businessActions.mobile-permission.questions.output.label',
        kind: 'text',
        placeholderKey: 'businessActions.mobile-permission.questions.output.placeholder',
      },
      deviceQuestion(),
    ],
    buildParams(answers) {
      const params: Record<string, unknown> = {
        action: value(answers, 'action') || 'list',
        packageName: value(answers, 'packageName'),
      };
      optional(value(answers, 'permission'), 'permission', params);
      optional(value(answers, 'output'), 'output', params);
      return withDevice(params, answers);
    },
    describe(params) {
      return translate('businessActions.mobile-permission.describe.1', {
        value: String(params.action ?? 'list'),
        value2: String(params.packageName ?? ''),
      });
    },
  },
  {
    id: 'mobile-open-settings',
    nodeType: 'mobile.openSettings',
    category: 'mobile-input',
    titleKey: 'businessActions.mobile-open-settings.title',
    icon: '⚙️',
    summaryKey: 'businessActions.mobile-open-settings.summary',
    helpKey: 'businessActions.mobile-open-settings.help',
    risk: 'low',
    questions: [
      {
        key: 'page',
        labelKey: 'businessActions.mobile-open-settings.questions.page.label',
        kind: 'select',
        defaultValue: 'settings',
        options: [
          {
            value: 'settings',
            labelKey: 'businessActions.mobile-open-settings.questions.page.options.settings',
          },
          {
            value: 'wifi',
            labelKey: 'businessActions.mobile-open-settings.questions.page.options.wifi',
          },
          {
            value: 'bluetooth',
            labelKey: 'businessActions.mobile-open-settings.questions.page.options.bluetooth',
          },
          {
            value: 'display',
            labelKey: 'businessActions.mobile-open-settings.questions.page.options.display',
          },
          {
            value: 'sound',
            labelKey: 'businessActions.mobile-open-settings.questions.page.options.sound',
          },
          {
            value: 'battery',
            labelKey: 'businessActions.mobile-open-settings.questions.page.options.battery',
          },
          {
            value: 'apps',
            labelKey: 'businessActions.mobile-open-settings.questions.page.options.apps',
          },
          {
            value: 'app',
            labelKey: 'businessActions.mobile-open-settings.questions.page.options.app',
          },
          {
            value: 'location',
            labelKey: 'businessActions.mobile-open-settings.questions.page.options.location',
          },
          {
            value: 'developer',
            labelKey: 'businessActions.mobile-open-settings.questions.page.options.developer',
          },
          {
            value: 'notification',
            labelKey: 'businessActions.mobile-open-settings.questions.page.options.notification',
          },
        ],
      },
      {
        key: 'packageName',
        labelKey: 'businessActions.mobile-open-settings.questions.packagename.label',
        kind: 'text',
        placeholderKey: 'businessActions.mobile-open-settings.questions.packagename.placeholder',
      },
      deviceQuestion(),
    ],
    buildParams(answers) {
      const params: Record<string, unknown> = { page: value(answers, 'page') || 'settings' };
      optional(value(answers, 'packageName'), 'packageName', params);
      return withDevice(params, answers);
    },
    describe(params) {
      return translate('businessActions.mobile-open-settings.describe.1', {
        value: String(params.page ?? 'settings'),
      });
    },
  },
  {
    id: 'logic-assert',
    nodeType: 'logic.assert',
    category: 'logic',
    titleKey: 'businessActions.logic-assert.title',
    icon: '✅',
    summaryKey: 'businessActions.logic-assert.summary',
    helpKey: 'businessActions.logic-assert.help',
    risk: 'low',
    questions: [
      {
        key: 'condition',
        labelKey: 'businessActions.logic-assert.questions.condition.label',
        kind: 'longText',
        placeholderKey: 'businessActions.logic-assert.questions.condition.placeholder',
        required: true,
      },
      {
        key: 'message',
        labelKey: 'businessActions.logic-assert.questions.message.label',
        kind: 'text',
        placeholderKey: 'businessActions.logic-assert.questions.message.placeholder',
      },
    ],
    buildParams(answers) {
      const params: Record<string, unknown> = { condition: value(answers, 'condition') };
      optional(value(answers, 'message'), 'message', params);
      return params;
    },
    describe(params) {
      return translate('businessActions.logic-assert.describe.1', {
        value: String(params.condition ?? ''),
      });
    },
  },
  {
    id: 'logic-throw',
    nodeType: 'logic.throw',
    category: 'logic',
    titleKey: 'businessActions.logic-throw.title',
    icon: '🛑',
    summaryKey: 'businessActions.logic-throw.summary',
    helpKey: 'businessActions.logic-throw.help',
    risk: 'low',
    questions: [
      {
        key: 'message',
        labelKey: 'businessActions.logic-throw.questions.message.label',
        kind: 'longText',
        placeholderKey: 'businessActions.logic-throw.questions.message.placeholder',
        required: true,
      },
      {
        key: 'code',
        labelKey: 'businessActions.logic-throw.questions.code.label',
        kind: 'text',
        placeholderKey: 'businessActions.logic-throw.questions.code.placeholder',
      },
    ],
    buildParams(answers) {
      const params: Record<string, unknown> = { message: value(answers, 'message') };
      optional(value(answers, 'code'), 'code', params);
      return params;
    },
    describe(params) {
      return translate('businessActions.logic-throw.describe.1', {
        value: String(params.message ?? ''),
      });
    },
  },
  {
    id: 'logic-parallel',
    nodeType: 'logic.parallel',
    category: 'logic',
    titleKey: 'businessActions.logic-parallel.title',
    icon: '⚡',
    summaryKey: 'businessActions.logic-parallel.summary',
    helpKey: 'businessActions.logic-parallel.help',
    risk: 'low',
    questions: [
      {
        key: 'workflows',
        labelKey: 'businessActions.logic-parallel.questions.workflows.label',
        kind: 'text',
        placeholderKey: 'businessActions.logic-parallel.questions.workflows.placeholder',
        required: true,
      },
      {
        key: 'inputs',
        labelKey: 'businessActions.logic-parallel.questions.inputs.label',
        kind: 'text',
        placeholderKey: 'businessActions.logic-parallel.questions.inputs.placeholder',
      },
      {
        key: 'failFast',
        labelKey: 'businessActions.logic-parallel.questions.failfast.label',
        kind: 'select',
        defaultValue: 'stop',
        options: [
          {
            value: 'stop',
            labelKey: 'businessActions.logic-parallel.questions.failfast.options.stop',
          },
          {
            value: 'continue',
            labelKey: 'businessActions.logic-parallel.questions.failfast.options.continue',
          },
        ],
      },
      {
        key: 'output',
        labelKey: 'businessActions.logic-parallel.questions.output.label',
        kind: 'text',
        placeholderKey: 'businessActions.logic-parallel.questions.output.placeholder',
      },
    ],
    buildParams(answers) {
      const workflows = value(answers, 'workflows')
        .split(/[\n,，;；]/)
        .map((name) => name.trim())
        .filter(Boolean);
      const inputs: Record<string, string> = {};
      for (const pair of value(answers, 'inputs').split('&')) {
        const equals = pair.indexOf('=');
        if (equals > 0) {
          inputs[pair.slice(0, equals).trim()] = pair.slice(equals + 1).trim();
        }
      }
      const params: Record<string, unknown> = {
        workflows,
        inputs,
        failFast: value(answers, 'failFast') !== 'continue',
      };
      optional(value(answers, 'output'), 'output', params);
      return params;
    },
    describe(params) {
      const workflows = Array.isArray(params.workflows) ? params.workflows : [];
      return translate('businessActions.logic-parallel.describe.1', {
        value: workflows.join(', '),
      });
    },
  },
  {
    id: 'logic-retry',
    nodeType: 'logic.retry',
    category: 'logic',
    titleKey: 'businessActions.logic-retry.title',
    icon: '🔁',
    summaryKey: 'businessActions.logic-retry.summary',
    helpKey: 'businessActions.logic-retry.help',
    risk: 'low',
    questions: [
      {
        key: 'workflowId',
        labelKey: 'businessActions.logic-retry.questions.workflowid.label',
        kind: 'text',
        placeholderKey: 'businessActions.logic-retry.questions.workflowid.placeholder',
        required: true,
      },
      {
        key: 'io',
        labelKey: 'businessActions.logic-retry.questions.io.label',
        kind: 'subflowIo',
        placeholderKey: 'businessActions.logic-retry.questions.io.placeholder',
      },
      {
        key: 'attempts',
        labelKey: 'businessActions.logic-retry.questions.attempts.label',
        kind: 'number',
        defaultValue: '3',
        placeholderKey: 'businessActions.logic-retry.questions.attempts.placeholder',
      },
      {
        key: 'delayMs',
        labelKey: 'businessActions.logic-retry.questions.delay.label',
        kind: 'number',
        defaultValue: '1000',
        placeholderKey: 'businessActions.logic-retry.questions.delay.placeholder',
      },
    ],
    buildParams(answers) {
      const text = value(answers, 'io');
      const separator = text.indexOf('|');
      let inputsText = '';
      let outputsText = '';
      if (separator >= 0) {
        inputsText = text.slice(0, separator);
        outputsText = text.slice(separator + 1);
      } else if (text.includes('=')) {
        inputsText = text;
      } else {
        outputsText = text;
      }
      const inputs: Record<string, string> = {};
      for (const pair of inputsText.split('&')) {
        const equals = pair.indexOf('=');
        if (equals > 0) {
          inputs[pair.slice(0, equals).trim()] = pair.slice(equals + 1).trim();
        }
      }
      const outputs = outputsText
        .split(/[\n,，;；]/)
        .map((name) => name.trim())
        .filter(Boolean);
      return {
        workflowId: value(answers, 'workflowId'),
        inputs,
        outputs,
        attempts: numberOrVariable(answers, 'attempts', 3, 1),
        delayMs: numberOrVariable(answers, 'delayMs', 1000, 0),
      };
    },
    describe(params) {
      return translate('businessActions.logic-retry.describe.1', {
        value: String(params.workflowId ?? ''),
        value2: String(params.attempts ?? 3),
      });
    },
  },
  {
    id: 'logic-json',
    nodeType: 'logic.json',
    category: 'logic-data',
    titleKey: 'businessActions.logic-json.title',
    icon: '🧾',
    summaryKey: 'businessActions.logic-json.summary',
    helpKey: 'businessActions.logic-json.help',
    risk: 'low',
    questions: [
      {
        key: 'text',
        labelKey: 'businessActions.logic-json.questions.text.label',
        kind: 'jsonObject',
        placeholderKey: 'businessActions.logic-json.questions.text.placeholder',
        required: true,
      },
      {
        key: 'operation',
        labelKey: 'businessActions.logic-json.questions.operation.label',
        kind: 'select',
        defaultValue: 'get',
        options: [
          {
            value: 'get',
            labelKey: 'businessActions.logic-json.questions.operation.options.get',
          },
          {
            value: 'parse',
            labelKey: 'businessActions.logic-json.questions.operation.options.parse',
          },
          {
            value: 'stringify',
            labelKey: 'businessActions.logic-json.questions.operation.options.stringify',
          },
          {
            value: 'set',
            labelKey: 'businessActions.logic-json.questions.operation.options.set',
          },
          {
            value: 'keys',
            labelKey: 'businessActions.logic-json.questions.operation.options.keys',
          },
          {
            value: 'length',
            labelKey: 'businessActions.logic-json.questions.operation.options.length',
          },
          {
            value: 'has',
            labelKey: 'businessActions.logic-json.questions.operation.options.has',
          },
        ],
      },
      {
        key: 'path',
        labelKey: 'businessActions.logic-json.questions.path.label',
        kind: 'text',
        placeholderKey: 'businessActions.logic-json.questions.path.placeholder',
      },
      {
        key: 'value',
        labelKey: 'businessActions.logic-json.questions.value.label',
        kind: 'text',
        placeholderKey: 'businessActions.logic-json.questions.value.placeholder',
      },
      {
        key: 'output',
        labelKey: 'businessActions.logic-json.questions.output.label',
        kind: 'text',
        placeholderKey: 'businessActions.logic-json.questions.output.placeholder',
      },
    ],
    buildParams(answers) {
      const operation = value(answers, 'operation') || 'get';
      const params: Record<string, unknown> = {
        text: value(answers, 'text'),
        operation,
        output: value(answers, 'output') || 'jsonResult',
      };
      optional(value(answers, 'path'), 'path', params);
      if (operation === 'set') {
        params.value = value(answers, 'value');
      }
      return params;
    },
    describe(params) {
      return translate('businessActions.logic-json.describe.1', {
        value: String(params.operation ?? 'get'),
        value2: String(params.path ?? ''),
      });
    },
  },
  {
    id: 'logic-array',
    nodeType: 'logic.array',
    category: 'logic-data',
    titleKey: 'businessActions.logic-array.title',
    icon: '📚',
    summaryKey: 'businessActions.logic-array.summary',
    helpKey: 'businessActions.logic-array.help',
    risk: 'low',
    questions: [
      {
        key: 'value',
        labelKey: 'businessActions.logic-array.questions.value.label',
        kind: 'longText',
        placeholderKey: 'businessActions.logic-array.questions.value.placeholder',
        required: true,
      },
      {
        key: 'operation',
        labelKey: 'businessActions.logic-array.questions.operation.label',
        kind: 'select',
        defaultValue: 'length',
        options: [
          {
            value: 'length',
            labelKey: 'businessActions.logic-array.questions.operation.options.length',
          },
          {
            value: 'get',
            labelKey: 'businessActions.logic-array.questions.operation.options.get',
          },
          {
            value: 'join',
            labelKey: 'businessActions.logic-array.questions.operation.options.join',
          },
          {
            value: 'slice',
            labelKey: 'businessActions.logic-array.questions.operation.options.slice',
          },
          {
            value: 'append',
            labelKey: 'businessActions.logic-array.questions.operation.options.append',
          },
          {
            value: 'reverse',
            labelKey: 'businessActions.logic-array.questions.operation.options.reverse',
          },
          {
            value: 'distinct',
            labelKey: 'businessActions.logic-array.questions.operation.options.distinct',
          },
          {
            value: 'sort',
            labelKey: 'businessActions.logic-array.questions.operation.options.sort',
          },
          {
            value: 'contains',
            labelKey: 'businessActions.logic-array.questions.operation.options.contains',
          },
          {
            value: 'indexOf',
            labelKey: 'businessActions.logic-array.questions.operation.options.indexof',
          },
          {
            value: 'sum',
            labelKey: 'businessActions.logic-array.questions.operation.options.sum',
          },
        ],
      },
      {
        key: 'index',
        labelKey: 'businessActions.logic-array.questions.index.label',
        kind: 'number',
        placeholderKey: 'businessActions.logic-array.questions.index.placeholder',
      },
      {
        key: 'item',
        labelKey: 'businessActions.logic-array.questions.item.label',
        kind: 'text',
        placeholderKey: 'businessActions.logic-array.questions.item.placeholder',
      },
      {
        key: 'output',
        labelKey: 'businessActions.logic-array.questions.output.label',
        kind: 'text',
        placeholderKey: 'businessActions.logic-array.questions.output.placeholder',
      },
    ],
    buildParams(answers) {
      const operation = value(answers, 'operation') || 'length';
      const params: Record<string, unknown> = {
        value: value(answers, 'value'),
        operation,
        output: value(answers, 'output') || 'arrayResult',
      };
      if (operation === 'get' || operation === 'slice') {
        params.index = numberOrVariable(answers, 'index', 0, 0);
      }
      if (operation === 'slice') params.start = numberOrVariable(answers, 'index', 0, 0);
      if (operation === 'append' || operation === 'contains' || operation === 'indexOf') {
        params.item = value(answers, 'item');
      }
      if (operation === 'join') params.separator = ',';
      return params;
    },
    describe(params) {
      return translate('businessActions.logic-array.describe.1', {
        value: String(params.operation ?? 'length'),
      });
    },
  },
  {
    id: 'logic-wait-until',
    nodeType: 'logic.waitUntil',
    category: 'logic',
    titleKey: 'businessActions.logic-wait-until.title',
    icon: '⏳',
    summaryKey: 'businessActions.logic-wait-until.summary',
    helpKey: 'businessActions.logic-wait-until.help',
    risk: 'low',
    questions: [
      {
        key: 'condition',
        labelKey: 'businessActions.logic-wait-until.questions.condition.label',
        kind: 'longText',
        placeholderKey: 'businessActions.logic-wait-until.questions.condition.placeholder',
        required: true,
      },
      {
        key: 'timeout',
        labelKey: 'businessActions.logic-wait-until.questions.timeout.label',
        kind: 'number',
        defaultValue: '30',
        placeholderKey: 'businessActions.logic-wait-until.questions.timeout.placeholder',
      },
    ],
    buildParams(answers) {
      return {
        condition: value(answers, 'condition'),
        timeoutMs: numberOrVariableScaled(answers, 'timeout', 30, 1000, 1),
      };
    },
    describe(params) {
      return translate('businessActions.logic-wait-until.describe.1', {
        value: String(params.condition ?? ''),
      });
    },
  },
  {
    id: 'file-search',
    nodeType: 'file.search',
    category: 'file',
    titleKey: 'businessActions.file-search.title',
    icon: '🔎',
    summaryKey: 'businessActions.file-search.summary',
    helpKey: 'businessActions.file-search.help',
    risk: 'low',
    questions: [
      {
        key: 'path',
        labelKey: 'businessActions.file-search.questions.path.label',
        kind: 'path',
        pathKind: 'folder',
        placeholderKey: 'businessActions.file-search.questions.path.placeholder',
        required: true,
      },
      {
        key: 'pattern',
        labelKey: 'businessActions.file-search.questions.pattern.label',
        kind: 'text',
        placeholderKey: 'businessActions.file-search.questions.pattern.placeholder',
      },
      {
        key: 'content',
        labelKey: 'businessActions.file-search.questions.content.label',
        kind: 'text',
        placeholderKey: 'businessActions.file-search.questions.content.placeholder',
      },
      {
        key: 'contentRegex',
        labelKey: 'businessActions.file-search.questions.contentregex.label',
        kind: 'text',
        placeholderKey: 'businessActions.file-search.questions.contentregex.placeholder',
      },
      {
        key: 'output',
        labelKey: 'businessActions.file-search.questions.output.label',
        kind: 'text',
        placeholderKey: 'businessActions.file-search.questions.output.placeholder',
      },
    ],
    buildParams(answers) {
      const params: Record<string, unknown> = {
        path: value(answers, 'path'),
        output: value(answers, 'output') || 'fileMatches',
      };
      optional(value(answers, 'pattern'), 'pattern', params);
      optional(value(answers, 'content'), 'content', params);
      optional(value(answers, 'contentRegex'), 'contentRegex', params);
      return params;
    },
    describe(params) {
      return translate('businessActions.file-search.describe.1', {
        value: String(params.pattern ?? ''),
        value2: String(params.path ?? ''),
      });
    },
  },
  {
    id: 'browser-list-tabs',
    nodeType: 'browser.listTabs',
    category: 'browser',
    titleKey: 'businessActions.browser-list-tabs.title',
    icon: '🗂️',
    summaryKey: 'businessActions.browser-list-tabs.summary',
    helpKey: 'businessActions.browser-list-tabs.help',
    risk: 'low',
    questions: [
      {
        key: 'output',
        labelKey: 'businessActions.browser-list-tabs.questions.output.label',
        kind: 'text',
        placeholderKey: 'businessActions.browser-list-tabs.questions.output.placeholder',
      },
    ],
    buildParams(answers) {
      return { output: value(answers, 'output') || 'browserTabs' };
    },
    describe() {
      return translate('businessActions.browser-list-tabs.describe.1');
    },
  },
  {
    id: 'browser-console-logs',
    nodeType: 'browser.consoleLogs',
    category: 'browser-data',
    titleKey: 'businessActions.browser-console-logs.title',
    icon: '📜',
    summaryKey: 'businessActions.browser-console-logs.summary',
    helpKey: 'businessActions.browser-console-logs.help',
    risk: 'low',
    questions: [
      {
        key: 'types',
        labelKey: 'businessActions.browser-console-logs.questions.types.label',
        kind: 'text',
        placeholderKey: 'businessActions.browser-console-logs.questions.types.placeholder',
      },
      {
        key: 'clear',
        labelKey: 'businessActions.browser-console-logs.questions.clear.label',
        kind: 'select',
        defaultValue: 'keep',
        options: [
          {
            value: 'keep',
            labelKey: 'businessActions.browser-console-logs.questions.clear.options.keep',
          },
          {
            value: 'clear',
            labelKey: 'businessActions.browser-console-logs.questions.clear.options.clear',
          },
        ],
      },
      {
        key: 'limit',
        labelKey: 'businessActions.browser-console-logs.questions.limit.label',
        kind: 'number',
        defaultValue: '200',
        placeholderKey: 'businessActions.browser-console-logs.questions.limit.placeholder',
      },
      {
        key: 'output',
        labelKey: 'businessActions.browser-console-logs.questions.output.label',
        kind: 'text',
        placeholderKey: 'businessActions.browser-console-logs.questions.output.placeholder',
      },
    ],
    buildParams(answers) {
      return {
        types: value(answers, 'types'),
        clear: value(answers, 'clear') === 'clear',
        limit: numberOrVariable(answers, 'limit', 200),
        output: value(answers, 'output') || 'consoleLogs',
      };
    },
    describe(params) {
      return translate('businessActions.browser-console-logs.describe.1', {
        value: String(params.types ?? ''),
      });
    },
  },
  {
    id: 'browser-clipboard',
    nodeType: 'browser.clipboard',
    category: 'browser-data',
    titleKey: 'businessActions.browser-clipboard.title',
    icon: '📋',
    summaryKey: 'businessActions.browser-clipboard.summary',
    helpKey: 'businessActions.browser-clipboard.help',
    risk: 'low',
    questions: [
      {
        key: 'action',
        labelKey: 'businessActions.browser-clipboard.questions.action.label',
        kind: 'select',
        defaultValue: 'read',
        options: [
          {
            value: 'read',
            labelKey: 'businessActions.browser-clipboard.questions.action.options.read',
          },
          {
            value: 'write',
            labelKey: 'businessActions.browser-clipboard.questions.action.options.write',
          },
        ],
      },
      {
        key: 'text',
        labelKey: 'businessActions.browser-clipboard.questions.text.label',
        kind: 'longText',
        placeholderKey: 'businessActions.browser-clipboard.questions.text.placeholder',
      },
      {
        key: 'output',
        labelKey: 'businessActions.browser-clipboard.questions.output.label',
        kind: 'text',
        placeholderKey: 'businessActions.browser-clipboard.questions.output.placeholder',
      },
    ],
    buildParams(answers) {
      const params: Record<string, unknown> = { action: value(answers, 'action') || 'read' };
      optional(value(answers, 'text'), 'text', params);
      optional(value(answers, 'output'), 'output', params);
      return params;
    },
    describe(params) {
      return translate('businessActions.browser-clipboard.describe.1', {
        value: String(params.action ?? 'read'),
      });
    },
  },
  {
    id: 'browser-viewport',
    nodeType: 'browser.viewport',
    category: 'browser',
    titleKey: 'businessActions.browser-viewport.title',
    icon: '🖥️',
    summaryKey: 'businessActions.browser-viewport.summary',
    helpKey: 'businessActions.browser-viewport.help',
    risk: 'low',
    questions: [
      {
        key: 'width',
        labelKey: 'businessActions.browser-viewport.questions.width.label',
        kind: 'number',
        defaultValue: '1280',
        placeholderKey: 'businessActions.browser-viewport.questions.width.placeholder',
      },
      {
        key: 'height',
        labelKey: 'businessActions.browser-viewport.questions.height.label',
        kind: 'number',
        defaultValue: '800',
        placeholderKey: 'businessActions.browser-viewport.questions.height.placeholder',
      },
    ],
    buildParams(answers) {
      return {
        width: numberOrVariable(answers, 'width', 1280, 1),
        height: numberOrVariable(answers, 'height', 800, 1),
      };
    },
    describe(params) {
      return translate('businessActions.browser-viewport.describe.1', {
        value: `${String(params.width ?? 0)}×${String(params.height ?? 0)}`,
      });
    },
  },
  {
    id: 'browser-user-agent',
    nodeType: 'browser.userAgent',
    category: 'browser',
    titleKey: 'businessActions.browser-user-agent.title',
    icon: '🪪',
    summaryKey: 'businessActions.browser-user-agent.summary',
    helpKey: 'businessActions.browser-user-agent.help',
    risk: 'low',
    questions: [
      {
        key: 'value',
        labelKey: 'businessActions.browser-user-agent.questions.value.label',
        kind: 'text',
        placeholderKey: 'businessActions.browser-user-agent.questions.value.placeholder',
        required: true,
      },
    ],
    buildParams(answers) {
      return { value: value(answers, 'value') };
    },
    describe(params) {
      return translate('businessActions.browser-user-agent.describe.1', {
        value: String(params.value ?? ''),
      });
    },
  },
  {
    id: 'browser-http-auth',
    nodeType: 'browser.httpAuth',
    category: 'browser',
    titleKey: 'businessActions.browser-http-auth.title',
    icon: '🔑',
    summaryKey: 'businessActions.browser-http-auth.summary',
    helpKey: 'businessActions.browser-http-auth.help',
    risk: 'low',
    questions: [
      {
        key: 'mode',
        labelKey: 'businessActions.browser-http-auth.questions.mode.label',
        kind: 'select',
        defaultValue: 'set',
        options: [
          {
            value: 'set',
            labelKey: 'businessActions.browser-http-auth.questions.mode.options.set',
          },
          {
            value: 'clear',
            labelKey: 'businessActions.browser-http-auth.questions.mode.options.clear',
          },
        ],
      },
      {
        key: 'username',
        labelKey: 'businessActions.browser-http-auth.questions.username.label',
        kind: 'text',
        placeholderKey: 'businessActions.browser-http-auth.questions.username.placeholder',
      },
      {
        key: 'password',
        labelKey: 'businessActions.browser-http-auth.questions.password.label',
        kind: 'text',
        placeholderKey: 'businessActions.browser-http-auth.questions.password.placeholder',
      },
    ],
    buildParams(answers) {
      if (value(answers, 'mode') === 'clear') return { clear: true };
      return { username: value(answers, 'username'), password: value(answers, 'password') };
    },
    describe(params) {
      return params.clear
        ? translate('businessActions.browser-http-auth.describe.2')
        : translate('businessActions.browser-http-auth.describe.1', {
            value: String(params.username ?? ''),
          });
    },
  },
  {
    id: 'mobile-notification-click',
    nodeType: 'mobile.notificationClick',
    category: 'mobile',
    titleKey: 'businessActions.mobile-notification-click.title',
    icon: '🔔',
    summaryKey: 'businessActions.mobile-notification-click.summary',
    helpKey: 'businessActions.mobile-notification-click.help',
    risk: 'low',
    questions: [
      {
        key: 'text',
        labelKey: 'businessActions.mobile-notification-click.questions.text.label',
        kind: 'text',
        placeholderKey: 'businessActions.mobile-notification-click.questions.text.placeholder',
      },
      {
        key: 'close',
        labelKey: 'businessActions.mobile-notification-click.questions.close.label',
        kind: 'select',
        defaultValue: 'close',
        options: [
          {
            value: 'close',
            labelKey: 'businessActions.mobile-notification-click.questions.close.options.close',
          },
          {
            value: 'keep',
            labelKey: 'businessActions.mobile-notification-click.questions.close.options.keep',
          },
        ],
      },
      {
        key: 'timeout',
        labelKey: 'businessActions.mobile-notification-click.questions.timeout.label',
        kind: 'number',
        defaultValue: '5',
        placeholderKey: 'businessActions.mobile-notification-click.questions.timeout.placeholder',
      },
      {
        key: 'output',
        labelKey: 'businessActions.mobile-notification-click.questions.output.label',
        kind: 'text',
        placeholderKey: 'businessActions.mobile-notification-click.questions.output.placeholder',
      },
      deviceQuestion(),
    ],
    buildParams(answers) {
      const params: Record<string, unknown> = {
        text: value(answers, 'text'),
        close: value(answers, 'close') !== 'keep',
        timeoutMs: numberOrVariableScaled(answers, 'timeout', 5, 1000, 1),
      };
      optional(value(answers, 'output'), 'output', params);
      return withDevice(params, answers);
    },
    describe(params) {
      return translate('businessActions.mobile-notification-click.describe.1', {
        value: String(params.text ?? ''),
      });
    },
  },
  {
    id: 'mobile-emulator',
    nodeType: 'mobile.emulator',
    category: 'mobile',
    titleKey: 'businessActions.mobile-emulator.title',
    icon: '📱',
    summaryKey: 'businessActions.mobile-emulator.summary',
    helpKey: 'businessActions.mobile-emulator.help',
    risk: 'medium',
    questions: [
      {
        key: 'action',
        labelKey: 'businessActions.mobile-emulator.questions.action.label',
        kind: 'select',
        defaultValue: 'list',
        options: [
          {
            value: 'list',
            labelKey: 'businessActions.mobile-emulator.questions.action.options.list',
          },
          {
            value: 'start',
            labelKey: 'businessActions.mobile-emulator.questions.action.options.start',
          },
          {
            value: 'stop',
            labelKey: 'businessActions.mobile-emulator.questions.action.options.stop',
          },
        ],
      },
      {
        key: 'avd',
        labelKey: 'businessActions.mobile-emulator.questions.avd.label',
        kind: 'text',
        placeholderKey: 'businessActions.mobile-emulator.questions.avd.placeholder',
      },
      {
        key: 'serial',
        labelKey: 'businessActions.mobile-emulator.questions.serial.label',
        kind: 'text',
        placeholderKey: 'businessActions.mobile-emulator.questions.serial.placeholder',
      },
      {
        key: 'noWindow',
        labelKey: 'businessActions.mobile-emulator.questions.nowindow.label',
        kind: 'select',
        defaultValue: 'headless',
        options: [
          {
            value: 'headless',
            labelKey: 'businessActions.mobile-emulator.questions.nowindow.options.headless',
          },
          {
            value: 'window',
            labelKey: 'businessActions.mobile-emulator.questions.nowindow.options.window',
          },
        ],
      },
      {
        key: 'output',
        labelKey: 'businessActions.mobile-emulator.questions.output.label',
        kind: 'text',
        placeholderKey: 'businessActions.mobile-emulator.questions.output.placeholder',
      },
    ],
    buildParams(answers) {
      const action = value(answers, 'action') || 'list';
      const params: Record<string, unknown> = {
        action,
        output: value(answers, 'output') || (action === 'list' ? 'emulators' : 'emulator'),
      };
      optional(value(answers, 'avd'), 'avd', params);
      optional(value(answers, 'serial'), 'serial', params);
      if (action === 'start') params.noWindow = value(answers, 'noWindow') !== 'window';
      return params;
    },
    describe(params) {
      return translate('businessActions.mobile-emulator.describe.1', {
        value: String(params.action ?? 'list'),
        value2: String(params.avd ?? params.serial ?? ''),
      });
    },
  },
  {
    id: 'mobile-webview-debug',
    nodeType: 'mobile.webviewDebug',
    category: 'mobile-input',
    titleKey: 'businessActions.mobile-webview-debug.title',
    icon: '🧩',
    summaryKey: 'businessActions.mobile-webview-debug.summary',
    helpKey: 'businessActions.mobile-webview-debug.help',
    risk: 'low',
    questions: [
      {
        key: 'port',
        labelKey: 'businessActions.mobile-webview-debug.questions.port.label',
        kind: 'number',
        defaultValue: '9222',
        placeholderKey: 'businessActions.mobile-webview-debug.questions.port.placeholder',
      },
      {
        key: 'packageName',
        labelKey: 'businessActions.mobile-webview-debug.questions.packagename.label',
        kind: 'text',
        placeholderKey: 'businessActions.mobile-webview-debug.questions.packagename.placeholder',
      },
      {
        key: 'action',
        labelKey: 'businessActions.mobile-webview-debug.questions.action.label',
        kind: 'select',
        defaultValue: 'forward',
        options: [
          {
            value: 'forward',
            labelKey: 'businessActions.mobile-webview-debug.questions.action.options.forward',
          },
          {
            value: 'click',
            labelKey: 'businessActions.mobile-webview-debug.questions.action.options.click',
          },
          {
            value: 'text',
            labelKey: 'businessActions.mobile-webview-debug.questions.action.options.text',
          },
          {
            value: 'wait',
            labelKey: 'businessActions.mobile-webview-debug.questions.action.options.wait',
          },
          {
            value: 'eval',
            labelKey: 'businessActions.mobile-webview-debug.questions.action.options.eval',
          },
          {
            value: 'url',
            labelKey: 'businessActions.mobile-webview-debug.questions.action.options.url',
          },
        ],
      },
      {
        key: 'target',
        labelKey: 'businessActions.mobile-webview-debug.questions.target.label',
        kind: 'longText',
        placeholderKey: 'businessActions.mobile-webview-debug.questions.target.placeholder',
      },
      deviceQuestion(),
    ],
    buildParams(answers) {
      const action = value(answers, 'action') || 'forward';
      const params: Record<string, unknown> = {
        port: numberOrVariable(answers, 'port', 9222, 1),
        action,
        output: action === 'forward' ? 'webviewDebug' : 'webviewResult',
      };
      optional(value(answers, 'packageName'), 'packageName', params);
      optional(value(answers, 'target'), 'target', params);
      return withDevice(params, answers);
    },
    describe(params) {
      return translate('businessActions.mobile-webview-debug.describe.1', {
        value: String(params.action ?? 'forward'),
        port: String(params.port ?? 9222),
      });
    },
  },
  {
    id: 'mobile-system-dialog',
    nodeType: 'mobile.systemDialog',
    category: 'mobile-input',
    titleKey: 'businessActions.mobile-system-dialog.title',
    icon: '🛡️',
    summaryKey: 'businessActions.mobile-system-dialog.summary',
    helpKey: 'businessActions.mobile-system-dialog.help',
    risk: 'low',
    questions: [
      {
        key: 'action',
        labelKey: 'businessActions.mobile-system-dialog.questions.action.label',
        kind: 'select',
        defaultValue: 'accept',
        options: [
          {
            value: 'accept',
            labelKey: 'businessActions.mobile-system-dialog.questions.action.options.accept',
          },
          {
            value: 'dismiss',
            labelKey: 'businessActions.mobile-system-dialog.questions.action.options.dismiss',
          },
          {
            value: 'wait',
            labelKey: 'businessActions.mobile-system-dialog.questions.action.options.wait',
          },
        ],
      },
      {
        key: 'text',
        labelKey: 'businessActions.mobile-system-dialog.questions.text.label',
        kind: 'text',
        placeholderKey: 'businessActions.mobile-system-dialog.questions.text.placeholder',
      },
      {
        key: 'timeoutMs',
        labelKey: 'businessActions.mobile-system-dialog.questions.timeout.label',
        kind: 'number',
        defaultValue: '5000',
        placeholderKey: 'businessActions.mobile-system-dialog.questions.timeout.placeholder',
      },
      deviceQuestion(),
    ],
    buildParams(answers) {
      const action = selectValue(answers, 'action', 'accept', ['accept', 'dismiss', 'wait']);
      const params: Record<string, unknown> = {
        action,
        timeoutMs: numberOrVariable(answers, 'timeoutMs', 5000, 100),
      };
      optional(value(answers, 'text'), 'text', params);
      return withDevice(params, answers);
    },
    describe(params) {
      const action = String(params.action ?? 'accept');
      const label =
        action === 'dismiss'
          ? translate('businessActions.mobile-system-dialog.questions.action.options.dismiss')
          : action === 'wait'
            ? translate('businessActions.mobile-system-dialog.questions.action.options.wait')
            : translate('businessActions.mobile-system-dialog.questions.action.options.accept');
      return translate('businessActions.mobile-system-dialog.describe.1', { value: label });
    },
  },
  {
    id: 'integration-ssh',
    nodeType: 'integration.ssh',
    category: 'integration',
    titleKey: 'businessActions.integration-ssh.title',
    icon: '🖥️',
    summaryKey: 'businessActions.integration-ssh.summary',
    helpKey: 'businessActions.integration-ssh.help',
    risk: 'high',
    questions: [
      {
        key: 'connection',
        labelKey: 'businessActions.integration-ssh.questions.connection.label',
        kind: 'text',
        placeholderKey: 'businessActions.integration-ssh.questions.connection.placeholder',
        required: true,
      },
      {
        key: 'command',
        labelKey: 'businessActions.integration-ssh.questions.command.label',
        kind: 'longText',
        placeholderKey: 'businessActions.integration-ssh.questions.command.placeholder',
        required: true,
      },
      {
        key: 'output',
        labelKey: 'businessActions.integration-ssh.questions.output.label',
        kind: 'text',
        placeholderKey: 'businessActions.integration-ssh.questions.output.placeholder',
      },
    ],
    buildParams(answers) {
      return {
        connection: value(answers, 'connection'),
        command: value(answers, 'command'),
        output: value(answers, 'output') || 'sshResult',
      };
    },
    describe(params) {
      return translate('businessActions.integration-ssh.describe.1', {
        value: String(params.command ?? ''),
      });
    },
  },
  {
    id: 'integration-database-transaction',
    nodeType: 'integration.databaseTransaction',
    category: 'integration',
    titleKey: 'businessActions.integration-database-transaction.title',
    icon: '🧮',
    summaryKey: 'businessActions.integration-database-transaction.summary',
    helpKey: 'businessActions.integration-database-transaction.help',
    risk: 'high',
    questions: [
      {
        key: 'driver',
        labelKey: 'businessActions.integration-database-transaction.questions.driver.label',
        kind: 'select',
        defaultValue: 'sqlite',
        options: [
          {
            value: 'sqlite',
            labelKey:
              'businessActions.integration-database-transaction.questions.driver.options.sqlite',
          },
          {
            value: 'sqlserver',
            labelKey:
              'businessActions.integration-database-transaction.questions.driver.options.sqlserver',
          },
          {
            value: 'mysql',
            labelKey:
              'businessActions.integration-database-transaction.questions.driver.options.mysql',
          },
          {
            value: 'postgres',
            labelKey:
              'businessActions.integration-database-transaction.questions.driver.options.postgres',
          },
          {
            value: 'oracle',
            labelKey:
              'businessActions.integration-database-transaction.questions.driver.options.oracle',
          },
        ],
      },
      {
        key: 'database',
        labelKey: 'businessActions.integration-database-transaction.questions.database.label',
        kind: 'text',
        placeholderKey:
          'businessActions.integration-database-transaction.questions.database.placeholder',
        required: true,
      },
      {
        key: 'statements',
        labelKey: 'businessActions.integration-database-transaction.questions.statements.label',
        kind: 'longText',
        placeholderKey:
          'businessActions.integration-database-transaction.questions.statements.placeholder',
        required: true,
      },
      {
        key: 'output',
        labelKey: 'businessActions.integration-database-transaction.questions.output.label',
        kind: 'text',
        placeholderKey:
          'businessActions.integration-database-transaction.questions.output.placeholder',
      },
    ],
    buildParams(answers) {
      const statements = value(answers, 'statements')
        .split(String.fromCharCode(10))
        .map((line) => line.trim())
        .filter((line) => line && !line.startsWith('--'))
        .map((query) => ({ query }));
      return {
        driver: value(answers, 'driver') || 'sqlite',
        database: value(answers, 'database'),
        statements,
        output: value(answers, 'output') || 'transactionResult',
      };
    },
    describe(params) {
      const statements = Array.isArray(params.statements) ? params.statements : [];
      return translate('businessActions.integration-database-transaction.describe.1', {
        value: String(statements.length),
        value2: String(params.database ?? ''),
      });
    },
  },
  {
    id: 'integration-mq',
    nodeType: 'integration.mq',
    category: 'integration',
    titleKey: 'businessActions.integration-mq.title',
    icon: '📨',
    summaryKey: 'businessActions.integration-mq.summary',
    helpKey: 'businessActions.integration-mq.help',
    risk: 'medium',
    questions: [
      {
        key: 'protocol',
        labelKey: 'businessActions.integration-mq.questions.protocol.label',
        kind: 'select',
        defaultValue: 'amqp',
        options: [
          {
            value: 'amqp',
            labelKey: 'businessActions.integration-mq.questions.protocol.options.amqp',
          },
          {
            value: 'mqtt',
            labelKey: 'businessActions.integration-mq.questions.protocol.options.mqtt',
          },
        ],
      },
      {
        key: 'action',
        labelKey: 'businessActions.integration-mq.questions.action.label',
        kind: 'select',
        defaultValue: 'publish',
        options: [
          {
            value: 'publish',
            labelKey: 'businessActions.integration-mq.questions.action.options.publish',
          },
          {
            value: 'consume',
            labelKey: 'businessActions.integration-mq.questions.action.options.consume',
          },
        ],
      },
      {
        key: 'url',
        labelKey: 'businessActions.integration-mq.questions.url.label',
        kind: 'text',
        placeholderKey: 'businessActions.integration-mq.questions.url.placeholder',
        required: true,
      },
      {
        key: 'topic',
        labelKey: 'businessActions.integration-mq.questions.topic.label',
        kind: 'text',
        placeholderKey: 'businessActions.integration-mq.questions.topic.placeholder',
        required: true,
      },
      {
        key: 'message',
        labelKey: 'businessActions.integration-mq.questions.message.label',
        kind: 'longText',
        placeholderKey: 'businessActions.integration-mq.questions.message.placeholder',
      },
    ],
    buildParams(answers) {
      return {
        protocol: value(answers, 'protocol') || 'amqp',
        action: value(answers, 'action') || 'publish',
        url: value(answers, 'url'),
        topic: value(answers, 'topic'),
        message: value(answers, 'message'),
        output: 'mqResult',
      };
    },
    describe(params) {
      return translate('businessActions.integration-mq.describe.1', {
        value: String(params.action ?? 'publish'),
        value2: String(params.topic ?? ''),
      });
    },
  },
  {
    id: 'integration-webhook-wait',
    nodeType: 'integration.webhookWait',
    category: 'integration',
    titleKey: 'businessActions.integration-webhook-wait.title',
    icon: '📥',
    summaryKey: 'businessActions.integration-webhook-wait.summary',
    helpKey: 'businessActions.integration-webhook-wait.help',
    risk: 'medium',
    questions: [
      {
        key: 'port',
        labelKey: 'businessActions.integration-webhook-wait.questions.port.label',
        kind: 'number',
        defaultValue: '8787',
        placeholderKey: 'businessActions.integration-webhook-wait.questions.port.placeholder',
        required: true,
      },
      {
        key: 'path',
        labelKey: 'businessActions.integration-webhook-wait.questions.path.label',
        kind: 'text',
        defaultValue: '/webhook',
        placeholderKey: 'businessActions.integration-webhook-wait.questions.path.placeholder',
      },
      {
        key: 'method',
        labelKey: 'businessActions.integration-webhook-wait.questions.method.label',
        kind: 'select',
        defaultValue: 'POST',
        options: [
          {
            value: 'POST',
            labelKey: 'businessActions.integration-webhook-wait.questions.method.options.post',
          },
          {
            value: 'GET',
            labelKey: 'businessActions.integration-webhook-wait.questions.method.options.get',
          },
          {
            value: 'PUT',
            labelKey: 'businessActions.integration-webhook-wait.questions.method.options.put',
          },
        ],
      },
      {
        key: 'timeout',
        labelKey: 'businessActions.integration-webhook-wait.questions.timeout.label',
        kind: 'number',
        defaultValue: '60',
        placeholderKey: 'businessActions.integration-webhook-wait.questions.timeout.placeholder',
      },
      {
        key: 'responseStatus',
        labelKey: 'businessActions.integration-webhook-wait.questions.responsestatus.label',
        kind: 'number',
        defaultValue: '200',
        placeholderKey:
          'businessActions.integration-webhook-wait.questions.responsestatus.placeholder',
      },
    ],
    buildParams(answers) {
      return {
        port: numberOrVariable(answers, 'port', 8787, 1),
        path: value(answers, 'path') || '/webhook',
        method: value(answers, 'method') || 'POST',
        timeoutMs: numberOrVariableScaled(answers, 'timeout', 60, 1000, 1),
        responseStatus: numberOrVariable(answers, 'responseStatus', 200, 100),
        output: 'webhookRequest',
      };
    },
    describe(params) {
      return translate('businessActions.integration-webhook-wait.describe.1', {
        value: String(params.port ?? ''),
        value2: String(params.path ?? ''),
      });
    },
  },
  {
    id: 'mobile-app-list',
    nodeType: 'mobile.appList',
    category: 'mobile',
    titleKey: 'businessActions.mobile-app-list.title',
    icon: '📦',
    summaryKey: 'businessActions.mobile-app-list.summary',
    helpKey: 'businessActions.mobile-app-list.help',
    risk: 'low',
    questions: [
      {
        key: 'scope',
        labelKey: 'businessActions.mobile-app-list.questions.scope.label',
        kind: 'select',
        defaultValue: 'launchable',
        options: [
          {
            value: 'launchable',
            labelKey: 'businessActions.mobile-app-list.questions.scope.options.launchable',
          },
          {
            value: 'thirdParty',
            labelKey: 'businessActions.mobile-app-list.questions.scope.options.thirdparty',
          },
          {
            value: 'all',
            labelKey: 'businessActions.mobile-app-list.questions.scope.options.all',
          },
        ],
      },
      {
        key: 'output',
        labelKey: 'businessActions.mobile-app-list.questions.output.label',
        kind: 'text',
        placeholderKey: 'businessActions.mobile-app-list.questions.output.placeholder',
      },
      deviceQuestion(),
    ],
    buildParams(answers) {
      const params: Record<string, unknown> = {
        includeSystem: value(answers, 'scope') === 'all',
        output: value(answers, 'output') || 'apps',
      };
      return withDevice(params, answers);
    },
    describe(params) {
      return translate('businessActions.mobile-app-list.describe.1', {
        value: String(params.output ?? 'apps'),
      });
    },
  },
  {
    id: 'mobile-app-info',
    nodeType: 'mobile.appInfo',
    category: 'mobile',
    titleKey: 'businessActions.mobile-app-info.title',
    icon: 'ℹ️',
    summaryKey: 'businessActions.mobile-app-info.summary',
    helpKey: 'businessActions.mobile-app-info.help',
    risk: 'low',
    questions: [
      {
        key: 'packageName',
        labelKey: 'businessActions.mobile-app-info.questions.packagename.label',
        kind: 'text',
        placeholderKey: 'businessActions.mobile-app-info.questions.packagename.placeholder',
        required: true,
      },
      {
        key: 'output',
        labelKey: 'businessActions.mobile-app-info.questions.output.label',
        kind: 'text',
        placeholderKey: 'businessActions.mobile-app-info.questions.output.placeholder',
      },
      deviceQuestion(),
    ],
    buildParams(answers) {
      return withDevice(
        {
          packageName: value(answers, 'packageName'),
          output: value(answers, 'output') || 'appInfo',
        },
        answers,
      );
    },
    describe(params) {
      return translate('businessActions.mobile-app-info.describe.1', {
        value: String(params.packageName ?? ''),
      });
    },
  },
  {
    id: 'mobile-start-activity',
    nodeType: 'mobile.startActivity',
    category: 'mobile-input',
    titleKey: 'businessActions.mobile-start-activity.title',
    icon: '🚀',
    summaryKey: 'businessActions.mobile-start-activity.summary',
    helpKey: 'businessActions.mobile-start-activity.help',
    risk: 'medium',
    questions: [
      {
        key: 'action',
        labelKey: 'businessActions.mobile-start-activity.questions.action.label',
        kind: 'text',
        defaultValue: 'android.intent.action.MAIN',
        placeholderKey: 'businessActions.mobile-start-activity.questions.action.placeholder',
      },
      {
        key: 'component',
        labelKey: 'businessActions.mobile-start-activity.questions.component.label',
        kind: 'text',
        placeholderKey: 'businessActions.mobile-start-activity.questions.component.placeholder',
      },
      {
        key: 'data',
        labelKey: 'businessActions.mobile-start-activity.questions.data.label',
        kind: 'text',
        placeholderKey: 'businessActions.mobile-start-activity.questions.data.placeholder',
      },
      {
        key: 'extras',
        labelKey: 'businessActions.mobile-start-activity.questions.extras.label',
        kind: 'keyValueLines',
        placeholderKey: 'businessActions.mobile-start-activity.questions.extras.placeholder',
      },
      deviceQuestion(),
    ],
    buildParams(answers) {
      const extras: Record<string, string> = {};
      for (const line of value(answers, 'extras').split(String.fromCharCode(10))) {
        const separator = line.indexOf('=');
        if (separator <= 0) continue;
        const key = line.slice(0, separator).trim();
        if (key) extras[key] = line.slice(separator + 1).trim();
      }
      const params: Record<string, unknown> = {
        action: value(answers, 'action') || 'android.intent.action.MAIN',
      };
      optional(value(answers, 'component'), 'component', params);
      optional(value(answers, 'data'), 'data', params);
      if (Object.keys(extras).length > 0) params.extras = extras;
      return withDevice(params, answers);
    },
    describe(params) {
      return translate('businessActions.mobile-start-activity.describe.1', {
        value: String(params.component ?? params.action ?? ''),
      });
    },
  },
  {
    id: 'mobile-rotate',
    nodeType: 'mobile.rotate',
    category: 'mobile-input',
    titleKey: 'businessActions.mobile-rotate.title',
    icon: '🔄',
    summaryKey: 'businessActions.mobile-rotate.summary',
    helpKey: 'businessActions.mobile-rotate.help',
    risk: 'low',
    questions: [
      {
        key: 'rotation',
        labelKey: 'businessActions.mobile-rotate.questions.rotation.label',
        kind: 'select',
        defaultValue: '0',
        options: [
          {
            value: '0',
            labelKey: 'businessActions.mobile-rotate.questions.rotation.options.portrait',
          },
          {
            value: '1',
            labelKey: 'businessActions.mobile-rotate.questions.rotation.options.landscape',
          },
          {
            value: '2',
            labelKey: 'businessActions.mobile-rotate.questions.rotation.options.reversePortrait',
          },
          {
            value: '3',
            labelKey: 'businessActions.mobile-rotate.questions.rotation.options.reverseLandscape',
          },
        ],
      },
      deviceQuestion(),
    ],
    buildParams(answers) {
      return withDevice({ rotation: numberOrVariable(answers, 'rotation', 0, 0) }, answers);
    },
    describe(params) {
      return translate('businessActions.mobile-rotate.describe.1', {
        value: String(params.rotation ?? 0),
      });
    },
  },
  {
    id: 'mobile-device-state',
    nodeType: 'mobile.deviceState',
    category: 'mobile',
    titleKey: 'businessActions.mobile-device-state.title',
    icon: '🔋',
    summaryKey: 'businessActions.mobile-device-state.summary',
    helpKey: 'businessActions.mobile-device-state.help',
    risk: 'low',
    questions: [
      {
        key: 'output',
        labelKey: 'businessActions.mobile-device-state.questions.output.label',
        kind: 'text',
        placeholderKey: 'businessActions.mobile-device-state.questions.output.placeholder',
      },
      deviceQuestion(),
    ],
    buildParams(answers) {
      return withDevice({ output: value(answers, 'output') || 'deviceState' }, answers);
    },
    describe() {
      return translate('businessActions.mobile-device-state.describe.1');
    },
  },
  {
    id: 'mobile-network',
    nodeType: 'mobile.network',
    category: 'mobile-input',
    titleKey: 'businessActions.mobile-network.title',
    icon: '📶',
    summaryKey: 'businessActions.mobile-network.summary',
    helpKey: 'businessActions.mobile-network.help',
    risk: 'medium',
    questions: [
      {
        key: 'action',
        labelKey: 'businessActions.mobile-network.questions.action.label',
        kind: 'select',
        defaultValue: 'status',
        options: [
          {
            value: 'status',
            labelKey: 'businessActions.mobile-network.questions.action.options.status',
          },
          {
            value: 'wifiOn',
            labelKey: 'businessActions.mobile-network.questions.action.options.wifiOn',
          },
          {
            value: 'wifiOff',
            labelKey: 'businessActions.mobile-network.questions.action.options.wifiOff',
          },
          {
            value: 'dataOn',
            labelKey: 'businessActions.mobile-network.questions.action.options.dataOn',
          },
          {
            value: 'dataOff',
            labelKey: 'businessActions.mobile-network.questions.action.options.dataOff',
          },
          {
            value: 'airplaneOn',
            labelKey: 'businessActions.mobile-network.questions.action.options.airplaneOn',
          },
          {
            value: 'airplaneOff',
            labelKey: 'businessActions.mobile-network.questions.action.options.airplaneOff',
          },
        ],
      },
      {
        key: 'output',
        labelKey: 'businessActions.mobile-network.questions.output.label',
        kind: 'text',
        placeholderKey: 'businessActions.mobile-network.questions.output.placeholder',
      },
      deviceQuestion(),
    ],
    buildParams(answers) {
      return withDevice(
        {
          action: value(answers, 'action') || 'status',
          output: value(answers, 'output') || 'networkState',
        },
        answers,
      );
    },
    describe(params) {
      return translate('businessActions.mobile-network.describe.1', {
        value: String(params.action ?? 'status'),
      });
    },
  },
  {
    id: 'mobile-brightness',
    nodeType: 'mobile.brightness',
    category: 'mobile-input',
    titleKey: 'businessActions.mobile-brightness.title',
    icon: '🔆',
    summaryKey: 'businessActions.mobile-brightness.summary',
    helpKey: 'businessActions.mobile-brightness.help',
    risk: 'low',
    questions: [
      {
        key: 'action',
        labelKey: 'businessActions.mobile-brightness.questions.action.label',
        kind: 'select',
        defaultValue: 'get',
        options: [
          {
            value: 'get',
            labelKey: 'businessActions.mobile-brightness.questions.action.options.get',
          },
          {
            value: 'set',
            labelKey: 'businessActions.mobile-brightness.questions.action.options.set',
          },
          {
            value: 'auto',
            labelKey: 'businessActions.mobile-brightness.questions.action.options.auto',
          },
        ],
      },
      {
        key: 'value',
        labelKey: 'businessActions.mobile-brightness.questions.value.label',
        kind: 'number',
        placeholderKey: 'businessActions.mobile-brightness.questions.value.placeholder',
      },
      {
        key: 'output',
        labelKey: 'businessActions.mobile-brightness.questions.output.label',
        kind: 'text',
        placeholderKey: 'businessActions.mobile-brightness.questions.output.placeholder',
      },
      deviceQuestion(),
    ],
    buildParams(answers) {
      const params: Record<string, unknown> = {
        action: value(answers, 'action') || 'get',
        output: value(answers, 'output') || 'brightness',
      };
      if (value(answers, 'action') === 'set') {
        params.value = numberOrVariable(answers, 'value', 128, 0);
      }
      return withDevice(params, answers);
    },
    describe(params) {
      return translate('businessActions.mobile-brightness.describe.1', {
        value: String(params.action ?? 'get'),
        value2: String(params.value ?? ''),
      });
    },
  },
  {
    id: 'mobile-screen',
    nodeType: 'mobile.screen',
    category: 'mobile-input',
    titleKey: 'businessActions.mobile-screen.title',
    icon: '📴',
    summaryKey: 'businessActions.mobile-screen.summary',
    helpKey: 'businessActions.mobile-screen.help',
    risk: 'medium',
    questions: [
      {
        key: 'action',
        labelKey: 'businessActions.mobile-screen.questions.action.label',
        kind: 'select',
        defaultValue: 'status',
        options: [
          {
            value: 'status',
            labelKey: 'businessActions.mobile-screen.questions.action.options.status',
          },
          {
            value: 'on',
            labelKey: 'businessActions.mobile-screen.questions.action.options.on',
          },
          {
            value: 'off',
            labelKey: 'businessActions.mobile-screen.questions.action.options.off',
          },
          {
            value: 'unlock',
            labelKey: 'businessActions.mobile-screen.questions.action.options.unlock',
          },
          {
            value: 'lock',
            labelKey: 'businessActions.mobile-screen.questions.action.options.lock',
          },
        ],
      },
      {
        key: 'output',
        labelKey: 'businessActions.mobile-screen.questions.output.label',
        kind: 'text',
        placeholderKey: 'businessActions.mobile-screen.questions.output.placeholder',
      },
      deviceQuestion(),
    ],
    buildParams(answers) {
      return withDevice(
        {
          action: value(answers, 'action') || 'status',
          output: value(answers, 'output') || 'screenState',
        },
        answers,
      );
    },
    describe(params) {
      return translate('businessActions.mobile-screen.describe.1', {
        value: String(params.action ?? 'status'),
      });
    },
  },
  {
    id: 'desktop-screen-info',
    nodeType: 'desktop.screenInfo',
    category: 'desktop',
    titleKey: 'businessActions.desktop-screen-info.title',
    icon: '🖥️',
    summaryKey: 'businessActions.desktop-screen-info.summary',
    helpKey: 'businessActions.desktop-screen-info.help',
    risk: 'low',
    questions: [
      {
        key: 'output',
        labelKey: 'businessActions.desktop-screen-info.questions.output.label',
        kind: 'text',
        placeholderKey: 'businessActions.desktop-screen-info.questions.output.placeholder',
      },
    ],
    buildParams(answers) {
      return { output: value(answers, 'output') || 'screenInfo' };
    },
    describe() {
      return translate('businessActions.desktop-screen-info.describe.1');
    },
  },
  {
    id: 'desktop-tray',
    nodeType: 'desktop.tray',
    category: 'desktop',
    titleKey: 'businessActions.desktop-tray.title',
    icon: '🧷',
    summaryKey: 'businessActions.desktop-tray.summary',
    helpKey: 'businessActions.desktop-tray.help',
    risk: 'low',
    questions: [
      {
        key: 'action',
        labelKey: 'businessActions.desktop-tray.questions.action.label',
        kind: 'select',
        defaultValue: 'list',
        options: [
          {
            value: 'list',
            labelKey: 'businessActions.desktop-tray.questions.action.options.list',
          },
          {
            value: 'click',
            labelKey: 'businessActions.desktop-tray.questions.action.options.click',
          },
        ],
      },
      {
        key: 'name',
        labelKey: 'businessActions.desktop-tray.questions.name.label',
        kind: 'text',
        placeholderKey: 'businessActions.desktop-tray.questions.name.placeholder',
      },
      {
        key: 'output',
        labelKey: 'businessActions.desktop-tray.questions.output.label',
        kind: 'text',
        placeholderKey: 'businessActions.desktop-tray.questions.output.placeholder',
      },
    ],
    buildParams(answers) {
      const action = selectValue(answers, 'action', 'list', ['list', 'click']);
      const params: Record<string, unknown> = {
        action,
        output: value(answers, 'output') || (action === 'click' ? 'trayIcon' : 'trayIcons'),
      };
      optional(value(answers, 'name'), 'name', params);
      return params;
    },
    describe(params) {
      return translate('businessActions.desktop-tray.describe.1', {
        value: String(params.action ?? 'list'),
      });
    },
  },
  {
    id: 'desktop-window-info',
    nodeType: 'desktop.windowInfo',
    category: 'desktop',
    titleKey: 'businessActions.desktop-window-info.title',
    icon: '🪟',
    summaryKey: 'businessActions.desktop-window-info.summary',
    helpKey: 'businessActions.desktop-window-info.help',
    risk: 'low',
    questions: [
      {
        key: 'window',
        labelKey: 'businessActions.desktop-window-info.questions.window.label',
        kind: 'desktopWindow',
        placeholderKey: 'businessActions.desktop-window-info.questions.window.placeholder',
        required: true,
      },
      {
        key: 'output',
        labelKey: 'businessActions.desktop-window-info.questions.output.label',
        kind: 'text',
        placeholderKey: 'businessActions.desktop-window-info.questions.output.placeholder',
      },
    ],
    buildParams(answers) {
      return {
        window: value(answers, 'window'),
        output: value(answers, 'output') || 'windowInfo',
      };
    },
    describe(params) {
      return translate('businessActions.desktop-window-info.describe.1', {
        value: String(params.window ?? ''),
      });
    },
  },
  {
    id: 'desktop-click-at',
    nodeType: 'desktop.clickAt',
    category: 'desktop-input',
    titleKey: 'businessActions.desktop-click-at.title',
    icon: '🎯',
    summaryKey: 'businessActions.desktop-click-at.summary',
    helpKey: 'businessActions.desktop-click-at.help',
    risk: 'medium',
    questions: [
      {
        key: 'x',
        labelKey: 'businessActions.desktop-click-at.questions.x.label',
        kind: 'number',
        placeholderKey: 'businessActions.desktop-click-at.questions.x.placeholder',
        required: true,
      },
      {
        key: 'y',
        labelKey: 'businessActions.desktop-click-at.questions.y.label',
        kind: 'number',
        placeholderKey: 'businessActions.desktop-click-at.questions.y.placeholder',
        required: true,
      },
      {
        key: 'button',
        labelKey: 'businessActions.desktop-click-at.questions.button.label',
        kind: 'select',
        defaultValue: 'left',
        options: [
          {
            value: 'left',
            labelKey: 'businessActions.desktop-click-at.questions.button.options.left',
          },
          {
            value: 'right',
            labelKey: 'businessActions.desktop-click-at.questions.button.options.right',
          },
        ],
      },
    ],
    buildParams(answers) {
      return {
        x: numberOrVariable(answers, 'x', 0, 0),
        y: numberOrVariable(answers, 'y', 0, 0),
        button: value(answers, 'button') === 'right' ? 'right' : 'left',
      };
    },
    describe(params) {
      return translate('businessActions.desktop-click-at.describe.1', {
        value: `${String(params.x ?? 0)},${String(params.y ?? 0)}`,
      });
    },
  },
  {
    id: 'browser-performance',
    nodeType: 'browser.performance',
    category: 'browser-data',
    titleKey: 'businessActions.browser-performance.title',
    icon: '📈',
    summaryKey: 'businessActions.browser-performance.summary',
    helpKey: 'businessActions.browser-performance.help',
    risk: 'low',
    questions: [
      {
        key: 'output',
        labelKey: 'businessActions.browser-performance.questions.output.label',
        kind: 'text',
        placeholderKey: 'businessActions.browser-performance.questions.output.placeholder',
      },
    ],
    buildParams(answers) {
      return { output: value(answers, 'output') || 'performance' };
    },
    describe() {
      return translate('businessActions.browser-performance.describe.1');
    },
  },
  {
    id: 'browser-accessibility',
    nodeType: 'browser.accessibility',
    category: 'browser-data',
    titleKey: 'businessActions.browser-accessibility.title',
    icon: '🪪',
    summaryKey: 'businessActions.browser-accessibility.summary',
    helpKey: 'businessActions.browser-accessibility.help',
    risk: 'low',
    questions: [
      {
        key: 'root',
        labelKey: 'businessActions.browser-accessibility.questions.root.label',
        kind: 'text',
        placeholderKey: 'businessActions.browser-accessibility.questions.root.placeholder',
      },
      {
        key: 'output',
        labelKey: 'businessActions.browser-accessibility.questions.output.label',
        kind: 'text',
        placeholderKey: 'businessActions.browser-accessibility.questions.output.placeholder',
      },
    ],
    buildParams(answers) {
      const params: Record<string, unknown> = {
        output: value(answers, 'output') || 'accessibilitySnapshot',
      };
      optional(value(answers, 'root'), 'root', params);
      return params;
    },
    describe() {
      return translate('businessActions.browser-accessibility.describe.1');
    },
  },
  {
    id: 'browser-wait-function',
    nodeType: 'browser.waitForFunction',
    category: 'browser',
    titleKey: 'businessActions.browser-wait-function.title',
    icon: '⌛',
    summaryKey: 'businessActions.browser-wait-function.summary',
    helpKey: 'businessActions.browser-wait-function.help',
    risk: 'low',
    questions: [
      {
        key: 'script',
        labelKey: 'businessActions.browser-wait-function.questions.script.label',
        kind: 'longText',
        placeholderKey: 'businessActions.browser-wait-function.questions.script.placeholder',
        required: true,
      },
      {
        key: 'timeout',
        labelKey: 'businessActions.browser-wait-function.questions.timeout.label',
        kind: 'number',
        defaultValue: '30',
        placeholderKey: 'businessActions.browser-wait-function.questions.timeout.placeholder',
      },
      {
        key: 'polling',
        labelKey: 'businessActions.browser-wait-function.questions.polling.label',
        kind: 'number',
        defaultValue: '200',
        placeholderKey: 'businessActions.browser-wait-function.questions.polling.placeholder',
      },
      {
        key: 'output',
        labelKey: 'businessActions.browser-wait-function.questions.output.label',
        kind: 'text',
        placeholderKey: 'businessActions.browser-wait-function.questions.output.placeholder',
      },
    ],
    buildParams(answers) {
      const params: Record<string, unknown> = {
        script: value(answers, 'script'),
        timeoutMs: numberOrVariableScaled(answers, 'timeout', 30, 1000, 1),
        pollingMs: numberOrVariable(answers, 'polling', 200, 20),
      };
      optional(value(answers, 'output'), 'output', params);
      return params;
    },
    describe() {
      return translate('businessActions.browser-wait-function.describe.1');
    },
  },
  {
    id: 'browser-window',
    nodeType: 'browser.window',
    category: 'browser',
    titleKey: 'businessActions.browser-window.title',
    icon: '🪟',
    summaryKey: 'businessActions.browser-window.summary',
    helpKey: 'businessActions.browser-window.help',
    risk: 'medium',
    questions: [
      {
        key: 'action',
        labelKey: 'businessActions.browser-window.questions.action.label',
        kind: 'select',
        defaultValue: 'info',
        options: [
          {
            value: 'info',
            labelKey: 'businessActions.browser-window.questions.action.options.info',
          },
          {
            value: 'focus',
            labelKey: 'businessActions.browser-window.questions.action.options.focus',
          },
          {
            value: 'minimize',
            labelKey: 'businessActions.browser-window.questions.action.options.minimize',
          },
          {
            value: 'maximize',
            labelKey: 'businessActions.browser-window.questions.action.options.maximize',
          },
          {
            value: 'restore',
            labelKey: 'businessActions.browser-window.questions.action.options.restore',
          },
          {
            value: 'move',
            labelKey: 'businessActions.browser-window.questions.action.options.move',
          },
          {
            value: 'resize',
            labelKey: 'businessActions.browser-window.questions.action.options.resize',
          },
          {
            value: 'close',
            labelKey: 'businessActions.browser-window.questions.action.options.close',
          },
        ],
      },
      {
        key: 'geometry',
        labelKey: 'businessActions.browser-window.questions.geometry.label',
        kind: 'text',
        placeholderKey: 'businessActions.browser-window.questions.geometry.placeholder',
      },
      {
        key: 'output',
        labelKey: 'businessActions.browser-window.questions.output.label',
        kind: 'text',
        placeholderKey: 'businessActions.browser-window.questions.output.placeholder',
      },
    ],
    buildParams(answers) {
      const action = value(answers, 'action') || 'info';
      const params: Record<string, unknown> = {
        action,
        output: value(answers, 'output') || (action === 'info' ? 'browserWindow' : ''),
      };
      if (action === 'move' || action === 'resize') {
        const parts = value(answers, 'geometry')
          .split(/[,，]/)
          .map((part) => Number(part.trim()));
        if (action === 'move') {
          if (Number.isFinite(parts[0])) params.x = parts[0];
          if (Number.isFinite(parts[1])) params.y = parts[1];
        } else {
          if (Number.isFinite(parts[0])) params.width = parts[0];
          if (Number.isFinite(parts[1])) params.height = parts[1];
        }
      }
      if (!params.output) delete params.output;
      return params;
    },
    describe(params) {
      return translate('businessActions.browser-window.describe.1', {
        value: String(params.action ?? 'info'),
      });
    },
  },
  {
    id: 'desktop-system',
    nodeType: 'desktop.system',
    category: 'desktop',
    titleKey: 'businessActions.desktop-system.title',
    icon: '🛠️',
    summaryKey: 'businessActions.desktop-system.summary',
    helpKey: 'businessActions.desktop-system.help',
    risk: 'medium',
    questions: [
      {
        key: 'action',
        labelKey: 'businessActions.desktop-system.questions.action.label',
        kind: 'select',
        defaultValue: 'lock',
        options: [
          {
            value: 'lock',
            labelKey: 'businessActions.desktop-system.questions.action.options.lock',
          },
          {
            value: 'mute',
            labelKey: 'businessActions.desktop-system.questions.action.options.mute',
          },
          {
            value: 'volumeUp',
            labelKey: 'businessActions.desktop-system.questions.action.options.volumeup',
          },
          {
            value: 'volumeDown',
            labelKey: 'businessActions.desktop-system.questions.action.options.volumedown',
          },
          {
            value: 'screenOff',
            labelKey: 'businessActions.desktop-system.questions.action.options.screenoff',
          },
          {
            value: 'showDesktop',
            labelKey: 'businessActions.desktop-system.questions.action.options.showdesktop',
          },
          {
            value: 'taskManager',
            labelKey: 'businessActions.desktop-system.questions.action.options.taskmanager',
          },
        ],
      },
      {
        key: 'times',
        labelKey: 'businessActions.desktop-system.questions.times.label',
        kind: 'number',
        defaultValue: '1',
        placeholderKey: 'businessActions.desktop-system.questions.times.placeholder',
      },
    ],
    buildParams(answers) {
      return {
        action: value(answers, 'action') || 'lock',
        times: numberOrVariable(answers, 'times', 1, 1),
      };
    },
    describe(params) {
      return translate('businessActions.desktop-system.describe.1', {
        value: String(params.action ?? 'lock'),
      });
    },
  },
  {
    id: 'mobile-phone',
    nodeType: 'mobile.phone',
    category: 'mobile-input',
    titleKey: 'businessActions.mobile-phone.title',
    icon: '📞',
    summaryKey: 'businessActions.mobile-phone.summary',
    helpKey: 'businessActions.mobile-phone.help',
    risk: 'medium',
    questions: [
      {
        key: 'action',
        labelKey: 'businessActions.mobile-phone.questions.action.label',
        kind: 'select',
        defaultValue: 'dial',
        options: [
          {
            value: 'dial',
            labelKey: 'businessActions.mobile-phone.questions.action.options.dial',
          },
          {
            value: 'call',
            labelKey: 'businessActions.mobile-phone.questions.action.options.call',
          },
          {
            value: 'sms',
            labelKey: 'businessActions.mobile-phone.questions.action.options.sms',
          },
        ],
      },
      {
        key: 'number',
        labelKey: 'businessActions.mobile-phone.questions.number.label',
        kind: 'text',
        placeholderKey: 'businessActions.mobile-phone.questions.number.placeholder',
        required: true,
      },
      {
        key: 'text',
        labelKey: 'businessActions.mobile-phone.questions.text.label',
        kind: 'longText',
        placeholderKey: 'businessActions.mobile-phone.questions.text.placeholder',
      },
      deviceQuestion(),
    ],
    buildParams(answers) {
      const params: Record<string, unknown> = {
        action: value(answers, 'action') || 'dial',
        number: value(answers, 'number'),
      };
      optional(value(answers, 'text'), 'text', params);
      return withDevice(params, answers);
    },
    describe(params) {
      return translate('businessActions.mobile-phone.describe.1', {
        value: String(params.action ?? 'dial'),
        value2: String(params.number ?? ''),
      });
    },
  },
  {
    id: 'mobile-network-info',
    nodeType: 'mobile.networkInfo',
    category: 'mobile',
    titleKey: 'businessActions.mobile-network-info.title',
    icon: '🌐',
    summaryKey: 'businessActions.mobile-network-info.summary',
    helpKey: 'businessActions.mobile-network-info.help',
    risk: 'low',
    questions: [
      {
        key: 'output',
        labelKey: 'businessActions.mobile-network-info.questions.output.label',
        kind: 'text',
        placeholderKey: 'businessActions.mobile-network-info.questions.output.placeholder',
      },
      deviceQuestion(),
    ],
    buildParams(answers) {
      return withDevice({ output: value(answers, 'output') || 'networkInfo' }, answers);
    },
    describe() {
      return translate('businessActions.mobile-network-info.describe.1');
    },
  },
  {
    id: 'mobile-performance',
    nodeType: 'mobile.performance',
    category: 'mobile',
    titleKey: 'businessActions.mobile-performance.title',
    icon: '📊',
    summaryKey: 'businessActions.mobile-performance.summary',
    helpKey: 'businessActions.mobile-performance.help',
    risk: 'low',
    questions: [
      {
        key: 'packageName',
        labelKey: 'businessActions.mobile-performance.questions.packagename.label',
        kind: 'text',
        placeholderKey: 'businessActions.mobile-performance.questions.packagename.placeholder',
      },
      {
        key: 'output',
        labelKey: 'businessActions.mobile-performance.questions.output.label',
        kind: 'text',
        placeholderKey: 'businessActions.mobile-performance.questions.output.placeholder',
      },
      deviceQuestion(),
    ],
    buildParams(answers) {
      const params: Record<string, unknown> = {
        output: value(answers, 'output') || 'mobilePerformance',
      };
      optional(value(answers, 'packageName'), 'packageName', params);
      return withDevice(params, answers);
    },
    describe(params) {
      return translate('businessActions.mobile-performance.describe.1', {
        value: String(params.packageName ?? ''),
      });
    },
  },
  {
    id: 'mobile-notification-send',
    nodeType: 'mobile.notificationSend',
    category: 'mobile-input',
    titleKey: 'businessActions.mobile-notification-send.title',
    icon: '📣',
    summaryKey: 'businessActions.mobile-notification-send.summary',
    helpKey: 'businessActions.mobile-notification-send.help',
    risk: 'low',
    questions: [
      {
        key: 'title',
        labelKey: 'businessActions.mobile-notification-send.questions.title.label',
        kind: 'text',
        placeholderKey: 'businessActions.mobile-notification-send.questions.title.placeholder',
        required: true,
      },
      {
        key: 'text',
        labelKey: 'businessActions.mobile-notification-send.questions.text.label',
        kind: 'longText',
        placeholderKey: 'businessActions.mobile-notification-send.questions.text.placeholder',
        required: true,
      },
      {
        key: 'tag',
        labelKey: 'businessActions.mobile-notification-send.questions.tag.label',
        kind: 'text',
        defaultValue: 'dingbantongshi',
        placeholderKey: 'businessActions.mobile-notification-send.questions.tag.placeholder',
      },
      deviceQuestion(),
    ],
    buildParams(answers) {
      return withDevice(
        {
          title: value(answers, 'title'),
          text: value(answers, 'text'),
          tag: value(answers, 'tag') || 'dingbantongshi',
        },
        answers,
      );
    },
    describe(params) {
      return translate('businessActions.mobile-notification-send.describe.1', {
        value: String(params.title ?? ''),
      });
    },
  },
  {
    id: 'mobile-wireless',
    nodeType: 'mobile.wireless',
    category: 'mobile-input',
    titleKey: 'businessActions.mobile-wireless.title',
    icon: '📡',
    summaryKey: 'businessActions.mobile-wireless.summary',
    helpKey: 'businessActions.mobile-wireless.help',
    risk: 'low',
    questions: [
      {
        key: 'action',
        labelKey: 'businessActions.mobile-wireless.questions.action.label',
        kind: 'select',
        defaultValue: 'connect',
        options: [
          {
            value: 'pair',
            labelKey: 'businessActions.mobile-wireless.questions.action.options.pair',
          },
          {
            value: 'connect',
            labelKey: 'businessActions.mobile-wireless.questions.action.options.connect',
          },
          {
            value: 'disconnect',
            labelKey: 'businessActions.mobile-wireless.questions.action.options.disconnect',
          },
        ],
      },
      {
        key: 'address',
        labelKey: 'businessActions.mobile-wireless.questions.address.label',
        kind: 'text',
        placeholderKey: 'businessActions.mobile-wireless.questions.address.placeholder',
      },
      {
        key: 'pairingCode',
        labelKey: 'businessActions.mobile-wireless.questions.pairingcode.label',
        kind: 'text',
        placeholderKey: 'businessActions.mobile-wireless.questions.pairingcode.placeholder',
      },
      {
        key: 'output',
        labelKey: 'businessActions.mobile-wireless.questions.output.label',
        kind: 'text',
        placeholderKey: 'businessActions.mobile-wireless.questions.output.placeholder',
      },
    ],
    buildParams(answers) {
      const params: Record<string, unknown> = {
        action: value(answers, 'action') || 'connect',
        output: value(answers, 'output') || 'wirelessResult',
      };
      optional(value(answers, 'address'), 'address', params);
      optional(value(answers, 'pairingCode'), 'pairingCode', params);
      return params;
    },
    describe(params) {
      return translate('businessActions.mobile-wireless.describe.1', {
        value: String(params.action ?? 'connect'),
        value2: String(params.address ?? ''),
      });
    },
  },
  {
    id: 'ocr-extract-fields',
    nodeType: 'ocr.readFields',
    category: 'ocr',
    titleKey: 'businessActions.ocr-extract-fields.title',
    icon: '🧾',
    summaryKey: 'businessActions.ocr-extract-fields.summary',
    helpKey: 'businessActions.ocr-extract-fields.help',
    risk: 'low',
    questions: [
      {
        key: 'path',
        labelKey: 'businessActions.ocr-extract-fields.questions.path.label',
        kind: 'path',
        pathKind: 'file',
        placeholderKey: 'businessActions.ocr-extract-fields.questions.path.placeholder',
        required: true,
      },
      {
        key: 'output',
        labelKey: 'businessActions.ocr-extract-fields.questions.output.label',
        kind: 'text',
        placeholderKey: 'businessActions.ocr-extract-fields.questions.output.placeholder',
      },
    ],
    buildParams(answers) {
      return {
        path: value(answers, 'path'),
        output: value(answers, 'output') || 'ocrFields',
      };
    },
    describe(params) {
      return translate('businessActions.ocr-extract-fields.describe.1', {
        value: String(params.path ?? ''),
      });
    },
  },
  {
    id: 'mobile-unlock',
    nodeType: 'mobile.unlock',
    category: 'mobile-input',
    titleKey: 'businessActions.mobile-unlock.title',
    icon: '🔓',
    summaryKey: 'businessActions.mobile-unlock.summary',
    helpKey: 'businessActions.mobile-unlock.help',
    risk: 'medium',
    questions: [
      {
        key: 'code',
        labelKey: 'businessActions.mobile-unlock.questions.code.label',
        kind: 'text',
        placeholderKey: 'businessActions.mobile-unlock.questions.code.placeholder',
      },
      deviceQuestion(),
    ],
    buildParams(answers) {
      const params: Record<string, unknown> = {};
      optional(value(answers, 'code'), 'code', params);
      return withDevice(params, answers);
    },
    describe() {
      return translate('businessActions.mobile-unlock.describe.1');
    },
  },
  {
    id: 'mobile-contacts',
    nodeType: 'mobile.contacts',
    category: 'mobile',
    titleKey: 'businessActions.mobile-contacts.title',
    icon: '👥',
    summaryKey: 'businessActions.mobile-contacts.summary',
    helpKey: 'businessActions.mobile-contacts.help',
    risk: 'low',
    questions: [
      {
        key: 'limit',
        labelKey: 'businessActions.mobile-contacts.questions.limit.label',
        kind: 'number',
        defaultValue: '200',
        placeholderKey: 'businessActions.mobile-contacts.questions.limit.placeholder',
      },
      {
        key: 'output',
        labelKey: 'businessActions.mobile-contacts.questions.output.label',
        kind: 'text',
        placeholderKey: 'businessActions.mobile-contacts.questions.output.placeholder',
      },
      deviceQuestion(),
    ],
    buildParams(answers) {
      return withDevice(
        {
          limit: numberOrVariable(answers, 'limit', 200),
          output: value(answers, 'output') || 'contacts',
        },
        answers,
      );
    },
    describe() {
      return translate('businessActions.mobile-contacts.describe.1');
    },
  },
  {
    id: 'file-compare-images',
    nodeType: 'file.compareImages',
    category: 'file',
    titleKey: 'businessActions.file-compare-images.title',
    icon: '🖼️',
    summaryKey: 'businessActions.file-compare-images.summary',
    helpKey: 'businessActions.file-compare-images.help',
    risk: 'low',
    questions: [
      {
        key: 'actual',
        labelKey: 'businessActions.file-compare-images.questions.actual.label',
        kind: 'path',
        pathKind: 'file',
        placeholderKey: 'businessActions.file-compare-images.questions.actual.placeholder',
        required: true,
      },
      {
        key: 'baseline',
        labelKey: 'businessActions.file-compare-images.questions.baseline.label',
        kind: 'path',
        pathKind: 'file',
        placeholderKey: 'businessActions.file-compare-images.questions.baseline.placeholder',
        required: true,
      },
      {
        key: 'threshold',
        labelKey: 'businessActions.file-compare-images.questions.threshold.label',
        kind: 'number',
        defaultValue: '0.01',
        placeholderKey: 'businessActions.file-compare-images.questions.threshold.placeholder',
      },
      {
        key: 'diffPath',
        labelKey: 'businessActions.file-compare-images.questions.diffpath.label',
        kind: 'path',
        pathKind: 'save',
        placeholderKey: 'businessActions.file-compare-images.questions.diffpath.placeholder',
      },
      {
        key: 'output',
        labelKey: 'businessActions.file-compare-images.questions.output.label',
        kind: 'text',
        placeholderKey: 'businessActions.file-compare-images.questions.output.placeholder',
      },
    ],
    buildParams(answers) {
      const params: Record<string, unknown> = {
        actual: value(answers, 'actual'),
        baseline: value(answers, 'baseline'),
        threshold: numberOrVariable(answers, 'threshold', 0.01, 0),
        output: value(answers, 'output') || 'imageComparison',
      };
      optional(value(answers, 'diffPath'), 'diffPath', params);
      return params;
    },
    describe(params) {
      return translate('businessActions.file-compare-images.describe.1', {
        value: String(params.actual ?? ''),
        value2: String(params.baseline ?? ''),
      });
    },
  },
  {
    id: 'desktop-environment',
    nodeType: 'desktop.environment',
    category: 'desktop',
    titleKey: 'businessActions.desktop-environment.title',
    icon: '💻',
    summaryKey: 'businessActions.desktop-environment.summary',
    helpKey: 'businessActions.desktop-environment.help',
    risk: 'low',
    questions: [
      {
        key: 'output',
        labelKey: 'businessActions.desktop-environment.questions.output.label',
        kind: 'text',
        placeholderKey: 'businessActions.desktop-environment.questions.output.placeholder',
      },
    ],
    buildParams(answers) {
      return { output: value(answers, 'output') || 'environment' };
    },
    describe() {
      return translate('businessActions.desktop-environment.describe.1');
    },
  },
  {
    id: 'desktop-service',
    nodeType: 'desktop.service',
    category: 'desktop',
    titleKey: 'businessActions.desktop-service.title',
    icon: '⚙️',
    summaryKey: 'businessActions.desktop-service.summary',
    helpKey: 'businessActions.desktop-service.help',
    risk: 'high',
    questions: [
      {
        key: 'action',
        labelKey: 'businessActions.desktop-service.questions.action.label',
        kind: 'select',
        defaultValue: 'list',
        options: [
          {
            value: 'list',
            labelKey: 'businessActions.desktop-service.questions.action.options.list',
          },
          {
            value: 'status',
            labelKey: 'businessActions.desktop-service.questions.action.options.status',
          },
          {
            value: 'start',
            labelKey: 'businessActions.desktop-service.questions.action.options.start',
          },
          {
            value: 'stop',
            labelKey: 'businessActions.desktop-service.questions.action.options.stop',
          },
          {
            value: 'restart',
            labelKey: 'businessActions.desktop-service.questions.action.options.restart',
          },
        ],
      },
      {
        key: 'name',
        labelKey: 'businessActions.desktop-service.questions.name.label',
        kind: 'text',
        placeholderKey: 'businessActions.desktop-service.questions.name.placeholder',
      },
      {
        key: 'filter',
        labelKey: 'businessActions.desktop-service.questions.filter.label',
        kind: 'text',
        placeholderKey: 'businessActions.desktop-service.questions.filter.placeholder',
      },
      {
        key: 'output',
        labelKey: 'businessActions.desktop-service.questions.output.label',
        kind: 'text',
        placeholderKey: 'businessActions.desktop-service.questions.output.placeholder',
      },
    ],
    buildParams(answers) {
      const action = value(answers, 'action') || 'list';
      const params: Record<string, unknown> = {
        action,
        output: value(answers, 'output') || (action === 'list' ? 'services' : 'serviceResult'),
      };
      optional(value(answers, 'name'), 'name', params);
      optional(value(answers, 'filter'), 'filter', params);
      return params;
    },
    describe(params) {
      return translate('businessActions.desktop-service.describe.1', {
        value: String(params.action ?? 'list'),
        value2: String(params.name ?? params.filter ?? ''),
      });
    },
  },
  {
    id: 'mobile-location',
    nodeType: 'mobile.location',
    category: 'mobile-input',
    titleKey: 'businessActions.mobile-location.title',
    icon: '📍',
    summaryKey: 'businessActions.mobile-location.summary',
    helpKey: 'businessActions.mobile-location.help',
    risk: 'medium',
    questions: [
      {
        key: 'action',
        labelKey: 'businessActions.mobile-location.questions.action.label',
        kind: 'select',
        defaultValue: 'set',
        options: [
          {
            value: 'set',
            labelKey: 'businessActions.mobile-location.questions.action.options.set',
          },
          {
            value: 'clear',
            labelKey: 'businessActions.mobile-location.questions.action.options.clear',
          },
        ],
      },
      {
        key: 'latitude',
        labelKey: 'businessActions.mobile-location.questions.latitude.label',
        kind: 'number',
        placeholderKey: 'businessActions.mobile-location.questions.latitude.placeholder',
      },
      {
        key: 'longitude',
        labelKey: 'businessActions.mobile-location.questions.longitude.label',
        kind: 'number',
        placeholderKey: 'businessActions.mobile-location.questions.longitude.placeholder',
      },
      {
        key: 'accuracy',
        labelKey: 'businessActions.mobile-location.questions.accuracy.label',
        kind: 'number',
        defaultValue: '5',
        placeholderKey: 'businessActions.mobile-location.questions.accuracy.placeholder',
      },
      deviceQuestion(),
    ],
    buildParams(answers) {
      const action = value(answers, 'action') || 'set';
      const params: Record<string, unknown> = { action };
      if (action === 'set') {
        params.latitude = numberOrVariable(answers, 'latitude', 0);
        params.longitude = numberOrVariable(answers, 'longitude', 0);
        params.accuracy = numberOrVariable(answers, 'accuracy', 5, 0);
      }
      return withDevice(params, answers);
    },
    describe(params) {
      return translate('businessActions.mobile-location.describe.1', {
        value: String(params.action ?? 'set'),
        value2:
          params.action === 'set'
            ? `${String(params.latitude ?? '')},${String(params.longitude ?? '')}`
            : '',
      });
    },
  },
  {
    id: 'browser-cdp',
    nodeType: 'browser.cdp',
    category: 'browser-data',
    titleKey: 'businessActions.browser-cdp.title',
    icon: '🧰',
    summaryKey: 'businessActions.browser-cdp.summary',
    helpKey: 'businessActions.browser-cdp.help',
    risk: 'high',
    questions: [
      {
        key: 'method',
        labelKey: 'businessActions.browser-cdp.questions.method.label',
        kind: 'text',
        placeholderKey: 'businessActions.browser-cdp.questions.method.placeholder',
        required: true,
      },
      {
        key: 'params',
        labelKey: 'businessActions.browser-cdp.questions.params.label',
        kind: 'longText',
        placeholderKey: 'businessActions.browser-cdp.questions.params.placeholder',
      },
      {
        key: 'output',
        labelKey: 'businessActions.browser-cdp.questions.output.label',
        kind: 'text',
        placeholderKey: 'businessActions.browser-cdp.questions.output.placeholder',
      },
    ],
    buildParams(answers) {
      const params: Record<string, unknown> = {
        method: value(answers, 'method'),
        output: value(answers, 'output') || 'cdpResult',
      };
      const text = value(answers, 'params').trim();
      if (text) {
        try {
          params.params = JSON.parse(text);
        } catch {
          // The engine reports an invalid parameter if the payload is not an object.
        }
      }
      return params;
    },
    describe(params) {
      return translate('businessActions.browser-cdp.describe.1', {
        value: String(params.method ?? ''),
      });
    },
  },
  {
    id: 'desktop-registry',
    nodeType: 'desktop.registry',
    category: 'desktop',
    titleKey: 'businessActions.desktop-registry.title',
    icon: '🗄️',
    summaryKey: 'businessActions.desktop-registry.summary',
    helpKey: 'businessActions.desktop-registry.help',
    risk: 'high',
    questions: [
      {
        key: 'action',
        labelKey: 'businessActions.desktop-registry.questions.action.label',
        kind: 'select',
        defaultValue: 'read',
        options: [
          {
            value: 'read',
            labelKey: 'businessActions.desktop-registry.questions.action.options.read',
          },
          {
            value: 'write',
            labelKey: 'businessActions.desktop-registry.questions.action.options.write',
          },
          {
            value: 'delete',
            labelKey: 'businessActions.desktop-registry.questions.action.options.delete',
          },
          {
            value: 'list',
            labelKey: 'businessActions.desktop-registry.questions.action.options.list',
          },
        ],
      },
      {
        key: 'key',
        labelKey: 'businessActions.desktop-registry.questions.key.label',
        kind: 'text',
        placeholderKey: 'businessActions.desktop-registry.questions.key.placeholder',
        required: true,
      },
      {
        key: 'name',
        labelKey: 'businessActions.desktop-registry.questions.name.label',
        kind: 'text',
        placeholderKey: 'businessActions.desktop-registry.questions.name.placeholder',
      },
      {
        key: 'value',
        labelKey: 'businessActions.desktop-registry.questions.value.label',
        kind: 'longText',
        placeholderKey: 'businessActions.desktop-registry.questions.value.placeholder',
      },
      {
        key: 'valueType',
        labelKey: 'businessActions.desktop-registry.questions.valuetype.label',
        kind: 'select',
        defaultValue: 'string',
        options: [
          {
            value: 'string',
            labelKey: 'businessActions.desktop-registry.questions.valuetype.options.string',
          },
          {
            value: 'expandString',
            labelKey: 'businessActions.desktop-registry.questions.valuetype.options.expandstring',
          },
          {
            value: 'dword',
            labelKey: 'businessActions.desktop-registry.questions.valuetype.options.dword',
          },
          {
            value: 'qword',
            labelKey: 'businessActions.desktop-registry.questions.valuetype.options.qword',
          },
          {
            value: 'multiString',
            labelKey: 'businessActions.desktop-registry.questions.valuetype.options.multistring',
          },
        ],
      },
    ],
    buildParams(answers) {
      const rawKey = value(answers, 'key').trim();
      const match = /^(HKCU|HKLM|HKCR|HKU|HKCC)\\(.+)$/i.exec(rawKey);
      return {
        action: value(answers, 'action') || 'read',
        hive: match ? match[1]!.toUpperCase() : 'HKCU',
        key: match ? match[2]! : rawKey,
        name: value(answers, 'name'),
        value: value(answers, 'value'),
        valueType: value(answers, 'valueType') || 'string',
        output: 'registryResult',
      };
    },
    describe(params) {
      return translate('businessActions.desktop-registry.describe.1', {
        value: String(params.action ?? 'read'),
        value2: String(params.key ?? ''),
      });
    },
  },
  {
    id: 'desktop-scheduled-task',
    nodeType: 'desktop.scheduledTask',
    category: 'desktop',
    titleKey: 'businessActions.desktop-scheduled-task.title',
    icon: '⏰',
    summaryKey: 'businessActions.desktop-scheduled-task.summary',
    helpKey: 'businessActions.desktop-scheduled-task.help',
    risk: 'high',
    questions: [
      {
        key: 'action',
        labelKey: 'businessActions.desktop-scheduled-task.questions.action.label',
        kind: 'select',
        defaultValue: 'list',
        options: [
          {
            value: 'list',
            labelKey: 'businessActions.desktop-scheduled-task.questions.action.options.list',
          },
          {
            value: 'status',
            labelKey: 'businessActions.desktop-scheduled-task.questions.action.options.status',
          },
          {
            value: 'run',
            labelKey: 'businessActions.desktop-scheduled-task.questions.action.options.run',
          },
          {
            value: 'enable',
            labelKey: 'businessActions.desktop-scheduled-task.questions.action.options.enable',
          },
          {
            value: 'disable',
            labelKey: 'businessActions.desktop-scheduled-task.questions.action.options.disable',
          },
          {
            value: 'create',
            labelKey: 'businessActions.desktop-scheduled-task.questions.action.options.create',
          },
          {
            value: 'delete',
            labelKey: 'businessActions.desktop-scheduled-task.questions.action.options.delete',
          },
        ],
      },
      {
        key: 'name',
        labelKey: 'businessActions.desktop-scheduled-task.questions.name.label',
        kind: 'text',
        placeholderKey: 'businessActions.desktop-scheduled-task.questions.name.placeholder',
      },
      {
        key: 'command',
        labelKey: 'businessActions.desktop-scheduled-task.questions.command.label',
        kind: 'text',
        placeholderKey: 'businessActions.desktop-scheduled-task.questions.command.placeholder',
      },
      {
        key: 'arguments',
        labelKey: 'businessActions.desktop-scheduled-task.questions.arguments.label',
        kind: 'text',
        placeholderKey: 'businessActions.desktop-scheduled-task.questions.arguments.placeholder',
      },
      {
        key: 'startTime',
        labelKey: 'businessActions.desktop-scheduled-task.questions.starttime.label',
        kind: 'text',
        defaultValue: '09:00',
        placeholderKey: 'businessActions.desktop-scheduled-task.questions.starttime.placeholder',
      },
    ],
    buildParams(answers) {
      const action = value(answers, 'action') || 'list';
      const params: Record<string, unknown> = {
        action,
        output: action === 'list' ? 'scheduledTasks' : 'scheduledTask',
      };
      optional(value(answers, 'name'), 'name', params);
      optional(value(answers, 'command'), 'command', params);
      optional(value(answers, 'arguments'), 'arguments', params);
      if (action === 'create') params.startTime = value(answers, 'startTime') || '09:00';
      return params;
    },
    describe(params) {
      return translate('businessActions.desktop-scheduled-task.describe.1', {
        value: String(params.action ?? 'list'),
        value2: String(params.name ?? ''),
      });
    },
  },
  {
    id: 'mobile-calendar',
    nodeType: 'mobile.calendar',
    category: 'mobile',
    titleKey: 'businessActions.mobile-calendar.title',
    icon: '📅',
    summaryKey: 'businessActions.mobile-calendar.summary',
    helpKey: 'businessActions.mobile-calendar.help',
    risk: 'low',
    questions: [
      {
        key: 'limit',
        labelKey: 'businessActions.mobile-calendar.questions.limit.label',
        kind: 'number',
        defaultValue: '200',
        placeholderKey: 'businessActions.mobile-calendar.questions.limit.placeholder',
      },
      {
        key: 'output',
        labelKey: 'businessActions.mobile-calendar.questions.output.label',
        kind: 'text',
        placeholderKey: 'businessActions.mobile-calendar.questions.output.placeholder',
      },
      deviceQuestion(),
    ],
    buildParams(answers) {
      return withDevice(
        {
          limit: numberOrVariable(answers, 'limit', 200),
          output: value(answers, 'output') || 'calendarEvents',
        },
        answers,
      );
    },
    describe() {
      return translate('businessActions.mobile-calendar.describe.1');
    },
  },
  {
    id: 'desktop-power',
    nodeType: 'desktop.power',
    category: 'desktop',
    titleKey: 'businessActions.desktop-power.title',
    icon: '⏻',
    summaryKey: 'businessActions.desktop-power.summary',
    helpKey: 'businessActions.desktop-power.help',
    risk: 'high',
    questions: [
      {
        key: 'action',
        labelKey: 'businessActions.desktop-power.questions.action.label',
        kind: 'select',
        defaultValue: 'sleep',
        options: [
          {
            value: 'sleep',
            labelKey: 'businessActions.desktop-power.questions.action.options.sleep',
          },
          {
            value: 'hibernate',
            labelKey: 'businessActions.desktop-power.questions.action.options.hibernate',
          },
          {
            value: 'shutdown',
            labelKey: 'businessActions.desktop-power.questions.action.options.shutdown',
          },
          {
            value: 'restart',
            labelKey: 'businessActions.desktop-power.questions.action.options.restart',
          },
          {
            value: 'abort',
            labelKey: 'businessActions.desktop-power.questions.action.options.abort',
          },
        ],
      },
      {
        key: 'delaySeconds',
        labelKey: 'businessActions.desktop-power.questions.delayseconds.label',
        kind: 'number',
        defaultValue: '60',
        placeholderKey: 'businessActions.desktop-power.questions.delayseconds.placeholder',
      },
      {
        key: 'force',
        labelKey: 'businessActions.desktop-power.questions.force.label',
        kind: 'select',
        defaultValue: 'normal',
        options: [
          {
            value: 'normal',
            labelKey: 'businessActions.desktop-power.questions.force.options.normal',
          },
          {
            value: 'force',
            labelKey: 'businessActions.desktop-power.questions.force.options.force',
          },
        ],
      },
      {
        key: 'output',
        labelKey: 'businessActions.desktop-power.questions.output.label',
        kind: 'text',
        placeholderKey: 'businessActions.desktop-power.questions.output.placeholder',
      },
    ],
    buildParams(answers) {
      return {
        action: value(answers, 'action') || 'sleep',
        delaySeconds: numberOrVariable(answers, 'delaySeconds', 60, 0),
        force: value(answers, 'force') === 'force',
        output: value(answers, 'output') || 'powerResult',
      };
    },
    describe(params) {
      return translate('businessActions.desktop-power.describe.1', {
        value: String(params.action ?? 'sleep'),
        value2: String(params.delaySeconds ?? ''),
      });
    },
  },
  {
    id: 'integration-email-attachments',
    nodeType: 'integration.emailAttachments',
    category: 'integration',
    titleKey: 'businessActions.integration-email-attachments.title',
    icon: '📎',
    summaryKey: 'businessActions.integration-email-attachments.summary',
    helpKey: 'businessActions.integration-email-attachments.help',
    risk: 'low',
    questions: [
      {
        key: 'connection',
        labelKey: 'businessActions.integration-email-attachments.questions.connection.label',
        kind: 'text',
        placeholderKey:
          'businessActions.integration-email-attachments.questions.connection.placeholder',
        required: true,
      },
      {
        key: 'saveTo',
        labelKey: 'businessActions.integration-email-attachments.questions.saveto.label',
        kind: 'path',
        pathKind: 'folder',
        placeholderKey:
          'businessActions.integration-email-attachments.questions.saveto.placeholder',
        required: true,
      },
      {
        key: 'subjectFilter',
        labelKey: 'businessActions.integration-email-attachments.questions.subjectfilter.label',
        kind: 'text',
        placeholderKey:
          'businessActions.integration-email-attachments.questions.subjectfilter.placeholder',
      },
      {
        key: 'limit',
        labelKey: 'businessActions.integration-email-attachments.questions.limit.label',
        kind: 'number',
        defaultValue: '10',
        placeholderKey: 'businessActions.integration-email-attachments.questions.limit.placeholder',
      },
      {
        key: 'output',
        labelKey: 'businessActions.integration-email-attachments.questions.output.label',
        kind: 'text',
        placeholderKey:
          'businessActions.integration-email-attachments.questions.output.placeholder',
      },
    ],
    buildParams(answers) {
      const params: Record<string, unknown> = {
        connection: value(answers, 'connection'),
        saveTo: value(answers, 'saveTo'),
        limit: numberOrVariable(answers, 'limit', 10),
        output: value(answers, 'output') || 'attachments',
      };
      optional(value(answers, 'subjectFilter'), 'subjectFilter', params);
      return params;
    },
    describe(params) {
      return translate('businessActions.integration-email-attachments.describe.1', {
        value: String(params.subjectFilter ?? ''),
        value2: String(params.saveTo ?? ''),
      });
    },
  },
  {
    id: 'human-rescue',
    nodeType: 'human.rescue',
    category: 'human',
    titleKey: 'businessActions.human-rescue.title',
    icon: '🆘',
    summaryKey: 'businessActions.human-rescue.summary',
    helpKey: 'businessActions.human-rescue.help',
    risk: 'low',
    questions: [
      {
        key: 'prompt',
        labelKey: 'businessActions.human-rescue.questions.prompt.label',
        kind: 'longText',
        placeholderKey: 'businessActions.human-rescue.questions.prompt.placeholder',
        required: true,
      },
      {
        key: 'title',
        labelKey: 'businessActions.human-rescue.questions.title.label',
        kind: 'text',
        placeholderKey: 'businessActions.human-rescue.questions.title.placeholder',
      },
      {
        key: 'mode',
        labelKey: 'businessActions.human-rescue.questions.mode.label',
        kind: 'select',
        defaultValue: 'wait',
        options: [
          {
            value: 'wait',
            labelKey: 'businessActions.human-rescue.questions.mode.options.wait',
          },
          {
            value: 'input',
            labelKey: 'businessActions.human-rescue.questions.mode.options.input',
          },
        ],
      },
      {
        key: 'source',
        labelKey: 'businessActions.human-rescue.questions.source.label',
        kind: 'select',
        defaultValue: 'auto',
        options: [
          {
            value: 'auto',
            labelKey: 'businessActions.human-rescue.questions.source.options.auto',
          },
          {
            value: 'browser',
            labelKey: 'businessActions.human-rescue.questions.source.options.browser',
          },
          {
            value: 'desktop',
            labelKey: 'businessActions.human-rescue.questions.source.options.desktop',
          },
          {
            value: 'mobile',
            labelKey: 'businessActions.human-rescue.questions.source.options.mobile',
          },
        ],
      },
      {
        key: 'output',
        labelKey: 'businessActions.human-rescue.questions.output.label',
        kind: 'text',
        placeholderKey: 'businessActions.human-rescue.questions.output.placeholder',
      },
    ],
    buildParams(answers) {
      const mode = value(answers, 'mode') || 'wait';
      const params: Record<string, unknown> = {
        prompt: value(answers, 'prompt'),
        mode,
        source: value(answers, 'source') || 'auto',
        screenshot: true,
      };
      optional(value(answers, 'title'), 'title', params);
      if (mode === 'input') params.output = value(answers, 'output') || 'humanInput';
      return params;
    },
    describe(params) {
      return translate('businessActions.human-rescue.describe.1', {
        value: String(params.title ?? params.prompt ?? ''),
      });
    },
  },
  {
    id: 'data-join',
    nodeType: 'data.join',
    category: 'data',
    titleKey: 'businessActions.data-join.title',
    icon: '🔗',
    summaryKey: 'businessActions.data-join.summary',
    helpKey: 'businessActions.data-join.help',
    risk: 'low',
    output: { variableType: 'table', defaultName: 'tableResult' },
    questions: [
      {
        key: 'left',
        labelKey: 'businessActions.data-join.questions.left.label',
        kind: 'tableVariable',
        placeholderKey: 'businessActions.data-join.questions.left.placeholder',
        required: true,
      },
      {
        key: 'right',
        labelKey: 'businessActions.data-join.questions.right.label',
        kind: 'tableVariable',
        placeholderKey: 'businessActions.data-join.questions.right.placeholder',
        required: true,
      },
      {
        key: 'leftKey',
        labelKey: 'businessActions.data-join.questions.leftkey.label',
        kind: 'number',
        defaultValue: '0',
        placeholderKey: 'businessActions.data-join.questions.leftkey.placeholder',
        required: true,
      },
      {
        key: 'rightKey',
        labelKey: 'businessActions.data-join.questions.rightkey.label',
        kind: 'number',
        defaultValue: '0',
        placeholderKey: 'businessActions.data-join.questions.rightkey.placeholder',
        required: true,
      },
      {
        key: 'joinType',
        labelKey: 'businessActions.data-join.questions.jointype.label',
        kind: 'select',
        defaultValue: 'inner',
        options: [
          {
            value: 'inner',
            labelKey: 'businessActions.data-join.questions.jointype.options.inner',
          },
          {
            value: 'left',
            labelKey: 'businessActions.data-join.questions.jointype.options.left',
          },
        ],
      },
    ],
    buildParams(answers) {
      return {
        left: tableAnswer(value(answers, 'left')),
        right: tableAnswer(value(answers, 'right')),
        leftKey: numberOrVariable(answers, 'leftKey', 0, 0),
        rightKey: numberOrVariable(answers, 'rightKey', 0, 0),
        joinType: value(answers, 'joinType') || 'inner',
        output: 'tableResult',
      };
    },
    describe(params) {
      return translate('businessActions.data-join.describe.1', {
        value: String(params.joinType ?? 'inner'),
      });
    },
  },
  {
    id: 'data-lookup',
    nodeType: 'data.lookup',
    category: 'data',
    titleKey: 'businessActions.data-lookup.title',
    icon: '🔎',
    summaryKey: 'businessActions.data-lookup.summary',
    helpKey: 'businessActions.data-lookup.help',
    risk: 'low',
    output: { variableType: 'table', defaultName: 'tableResult' },
    questions: [
      {
        key: 'table',
        labelKey: 'businessActions.data-lookup.questions.table.label',
        kind: 'tableVariable',
        placeholderKey: 'businessActions.data-lookup.questions.table.placeholder',
        required: true,
      },
      {
        key: 'lookupTable',
        labelKey: 'businessActions.data-lookup.questions.lookuptable.label',
        kind: 'tableVariable',
        placeholderKey: 'businessActions.data-lookup.questions.lookuptable.placeholder',
        required: true,
      },
      {
        key: 'keyColumn',
        labelKey: 'businessActions.data-lookup.questions.keycolumn.label',
        kind: 'number',
        defaultValue: '0',
        placeholderKey: 'businessActions.data-lookup.questions.keycolumn.placeholder',
        required: true,
      },
      {
        key: 'lookupKeyColumn',
        labelKey: 'businessActions.data-lookup.questions.lookupkeycolumn.label',
        kind: 'number',
        defaultValue: '0',
        placeholderKey: 'businessActions.data-lookup.questions.lookupkeycolumn.placeholder',
        required: true,
      },
      {
        key: 'valueColumn',
        labelKey: 'businessActions.data-lookup.questions.valuecolumn.label',
        kind: 'number',
        defaultValue: '1',
        placeholderKey: 'businessActions.data-lookup.questions.valuecolumn.placeholder',
        required: true,
      },
    ],
    buildParams(answers) {
      return {
        table: tableAnswer(value(answers, 'table')),
        lookupTable: tableAnswer(value(answers, 'lookupTable')),
        keyColumn: numberOrVariable(answers, 'keyColumn', 0, 0),
        lookupKeyColumn: numberOrVariable(answers, 'lookupKeyColumn', 0, 0),
        valueColumn: numberOrVariable(answers, 'valueColumn', 1, 0),
        output: 'tableResult',
      };
    },
    describe() {
      return translate('businessActions.data-lookup.describe.1');
    },
  },
  {
    id: 'data-group',
    nodeType: 'data.group',
    category: 'data',
    titleKey: 'businessActions.data-group.title',
    icon: '📊',
    summaryKey: 'businessActions.data-group.summary',
    helpKey: 'businessActions.data-group.help',
    risk: 'low',
    questions: [
      {
        key: 'table',
        labelKey: 'businessActions.data-group.questions.table.label',
        kind: 'tableVariable',
        placeholderKey: 'businessActions.data-group.questions.table.placeholder',
        required: true,
      },
      {
        key: 'groupColumn',
        labelKey: 'businessActions.data-group.questions.groupcolumn.label',
        kind: 'number',
        defaultValue: '0',
        placeholderKey: 'businessActions.data-group.questions.groupcolumn.placeholder',
        required: true,
      },
      {
        key: 'valueColumn',
        labelKey: 'businessActions.data-group.questions.valuecolumn.label',
        kind: 'number',
        defaultValue: '1',
        placeholderKey: 'businessActions.data-group.questions.valuecolumn.placeholder',
      },
      {
        key: 'aggregate',
        labelKey: 'businessActions.data-group.questions.aggregate.label',
        kind: 'select',
        defaultValue: 'sum',
        options: [
          {
            value: 'sum',
            labelKey: 'businessActions.data-group.questions.aggregate.options.sum',
          },
          {
            value: 'count',
            labelKey: 'businessActions.data-group.questions.aggregate.options.count',
          },
          {
            value: 'avg',
            labelKey: 'businessActions.data-group.questions.aggregate.options.avg',
          },
          {
            value: 'min',
            labelKey: 'businessActions.data-group.questions.aggregate.options.min',
          },
          {
            value: 'max',
            labelKey: 'businessActions.data-group.questions.aggregate.options.max',
          },
        ],
      },
      {
        key: 'output',
        labelKey: 'businessActions.data-group.questions.output.label',
        kind: 'text',
        placeholderKey: 'businessActions.data-group.questions.output.placeholder',
      },
    ],
    buildParams(answers) {
      return {
        table: tableAnswer(value(answers, 'table')),
        groupColumn: numberOrVariable(answers, 'groupColumn', 0, 0),
        valueColumn: numberOrVariable(answers, 'valueColumn', 1, 0),
        aggregate: value(answers, 'aggregate') || 'sum',
        output: value(answers, 'output') || 'tableResult',
      };
    },
    describe(params) {
      return translate('businessActions.data-group.describe.1', {
        value: String(params.aggregate ?? 'sum'),
      });
    },
  },
  {
    id: 'data-filter',
    nodeType: 'data.filter',
    category: 'data',
    titleKey: 'businessActions.data-filter.title',
    icon: '🧹',
    summaryKey: 'businessActions.data-filter.summary',
    helpKey: 'businessActions.data-filter.help',
    risk: 'low',
    output: { variableType: 'table', defaultName: 'tableResult' },
    questions: [
      {
        key: 'table',
        labelKey: 'businessActions.data-filter.questions.table.label',
        kind: 'tableVariable',
        placeholderKey: 'businessActions.data-filter.questions.table.placeholder',
        required: true,
      },
      {
        key: 'columnIndex',
        labelKey: 'businessActions.data-filter.questions.columnindex.label',
        kind: 'number',
        defaultValue: '0',
        placeholderKey: 'businessActions.data-filter.questions.columnindex.placeholder',
        required: true,
      },
      {
        key: 'compare',
        labelKey: 'businessActions.data-filter.questions.compare.label',
        kind: 'select',
        defaultValue: 'equals',
        options: [
          {
            value: 'equals',
            labelKey: 'businessActions.data-filter.questions.compare.options.equals',
          },
          {
            value: 'notEquals',
            labelKey: 'businessActions.data-filter.questions.compare.options.notequals',
          },
          {
            value: 'contains',
            labelKey: 'businessActions.data-filter.questions.compare.options.contains',
          },
          {
            value: 'notContains',
            labelKey: 'businessActions.data-filter.questions.compare.options.notcontains',
          },
          {
            value: 'gt',
            labelKey: 'businessActions.data-filter.questions.compare.options.gt',
          },
          {
            value: 'lt',
            labelKey: 'businessActions.data-filter.questions.compare.options.lt',
          },
          {
            value: 'gte',
            labelKey: 'businessActions.data-filter.questions.compare.options.gte',
          },
          {
            value: 'lte',
            labelKey: 'businessActions.data-filter.questions.compare.options.lte',
          },
          {
            value: 'empty',
            labelKey: 'businessActions.data-filter.questions.compare.options.empty',
          },
          {
            value: 'notEmpty',
            labelKey: 'businessActions.data-filter.questions.compare.options.notempty',
          },
        ],
      },
      {
        key: 'value',
        labelKey: 'businessActions.data-filter.questions.value.label',
        kind: 'text',
        placeholderKey: 'businessActions.data-filter.questions.value.placeholder',
      },
      {
        key: 'output',
        labelKey: 'businessActions.data-filter.questions.output.label',
        kind: 'text',
        placeholderKey: 'businessActions.data-filter.questions.output.placeholder',
      },
    ],
    buildParams(answers) {
      return {
        table: tableAnswer(value(answers, 'table')),
        columnIndex: numberOrVariable(answers, 'columnIndex', 0, 0),
        compare: value(answers, 'compare') || 'equals',
        value: value(answers, 'value'),
        output: value(answers, 'output') || 'tableResult',
      };
    },
    describe(params) {
      return translate('businessActions.data-filter.describe.1', {
        value: String(params.compare ?? 'equals'),
      });
    },
  },
  {
    id: 'data-sort',
    nodeType: 'data.sort',
    category: 'data',
    titleKey: 'businessActions.data-sort.title',
    icon: '↕️',
    summaryKey: 'businessActions.data-sort.summary',
    helpKey: 'businessActions.data-sort.help',
    risk: 'low',
    output: { variableType: 'table', defaultName: 'tableResult' },
    questions: [
      {
        key: 'table',
        labelKey: 'businessActions.data-sort.questions.table.label',
        kind: 'tableVariable',
        placeholderKey: 'businessActions.data-sort.questions.table.placeholder',
        required: true,
      },
      {
        key: 'columnIndex',
        labelKey: 'businessActions.data-sort.questions.columnindex.label',
        kind: 'number',
        defaultValue: '0',
        placeholderKey: 'businessActions.data-sort.questions.columnindex.placeholder',
        required: true,
      },
      {
        key: 'descending',
        labelKey: 'businessActions.data-sort.questions.descending.label',
        kind: 'select',
        defaultValue: 'asc',
        options: [
          {
            value: 'asc',
            labelKey: 'businessActions.data-sort.questions.descending.options.asc',
          },
          {
            value: 'desc',
            labelKey: 'businessActions.data-sort.questions.descending.options.desc',
          },
        ],
      },
      {
        key: 'output',
        labelKey: 'businessActions.data-sort.questions.output.label',
        kind: 'text',
        placeholderKey: 'businessActions.data-sort.questions.output.placeholder',
      },
    ],
    buildParams(answers) {
      return {
        table: tableAnswer(value(answers, 'table')),
        columnIndex: numberOrVariable(answers, 'columnIndex', 0, 0),
        descending: ['desc', 'true'].includes(value(answers, 'descending')),
        output: value(answers, 'output') || 'tableResult',
      };
    },
    describe() {
      return translate('businessActions.data-sort.describe.1');
    },
  },
  {
    id: 'data-merge',
    nodeType: 'data.merge',
    category: 'data',
    titleKey: 'businessActions.data-merge.title',
    icon: '🧱',
    summaryKey: 'businessActions.data-merge.summary',
    helpKey: 'businessActions.data-merge.help',
    risk: 'low',
    output: { variableType: 'table', defaultName: 'tableResult' },
    questions: [
      {
        key: 'table',
        labelKey: 'businessActions.data-merge.questions.table.label',
        kind: 'tableVariable',
        placeholderKey: 'businessActions.data-merge.questions.table.placeholder',
        required: true,
      },
      {
        key: 'otherTable',
        labelKey: 'businessActions.data-merge.questions.othertable.label',
        kind: 'tableVariable',
        placeholderKey: 'businessActions.data-merge.questions.othertable.placeholder',
        required: true,
      },
      {
        key: 'output',
        labelKey: 'businessActions.data-merge.questions.output.label',
        kind: 'text',
        placeholderKey: 'businessActions.data-merge.questions.output.placeholder',
      },
    ],
    buildParams(answers) {
      return {
        table: tableAnswer(value(answers, 'table')),
        otherTable: tableAnswer(value(answers, 'otherTable')),
        output: value(answers, 'output') || 'tableResult',
      };
    },
    describe() {
      return translate('businessActions.data-merge.describe.1');
    },
  },
];

export const BUSINESS_ACTION_MAP = new Map(BUSINESS_ACTIONS.map((action) => [action.id, action]));

export function findActionByNodeType(nodeType: string): BusinessAction | undefined {
  return BUSINESS_ACTIONS.find((action) => action.nodeType === nodeType);
}

export function actionsByCategory(category: BusinessCategory): BusinessAction[] {
  return BUSINESS_ACTIONS.filter((action) => action.category === category);
}

export function defaultAnswers(action: BusinessAction): Record<string, string> {
  return Object.fromEntries(
    action.questions.map((question) => [question.key, question.defaultValue ?? '']),
  );
}

export function isHighRisk(action: BusinessAction): boolean {
  return action.risk === 'high';
}
