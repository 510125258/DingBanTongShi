import { findActionByNodeType, type BusinessAction } from '@dingbantongshi/business-actions';
import type {
  Workflow,
  WorkflowNode,
  WorkflowVariable,
  WorkflowVariableType,
} from '@dingbantongshi/workflow-schema';

export type RecordedEvent =
  | { kind: 'browser.navigate'; url: string; title?: string }
  | { kind: 'browser.click'; target: string; text?: string; label?: string }
  | { kind: 'browser.rightClick'; target: string; text?: string; label?: string }
  | { kind: 'browser.pressKey'; key: string }
  | { kind: 'browser.type'; target: string; value: string; label?: string }
  | { kind: 'browser.select'; target: string; value: string; label?: string }
  | { kind: 'browser.fileUpload'; target: string; files: string[]; label?: string }
  | { kind: 'browser.fileDownload'; target: string; path: string; label?: string }
  | { kind: 'browser.tab'; target: string }
  | { kind: 'desktop.window'; title: string }
  | { kind: 'desktop.click'; target: string; window: string; label?: string }
  | { kind: 'desktop.toggle'; target: string; window: string; checked: boolean; label?: string }
  | { kind: 'desktop.type'; target: string; value: string; window: string; label?: string }
  | { kind: 'mobile.tap'; target: string; label?: string }
  | { kind: 'mobile.tapAt'; x: number; y: number }
  | { kind: 'mobile.longPress'; target: string; durationMs?: number; label?: string }
  | { kind: 'mobile.longPressAt'; x: number; y: number; durationMs?: number }
  | { kind: 'mobile.doubleTap'; target: string; label?: string }
  | { kind: 'mobile.doubleTapAt'; x: number; y: number }
  | { kind: 'mobile.input'; value: string; label?: string }
  | {
      kind: 'mobile.swipe';
      fromX: number;
      fromY: number;
      toX: number;
      toY: number;
      durationMs?: number;
    }
  | { kind: 'mobile.pinch'; x: number; y: number; scale: number; durationMs?: number };

export type RecordedField =
  'url' | 'target' | 'value' | 'window' | 'title' | 'from' | 'to' | 'path';

export interface ParameterHint {
  key: string;
  variableName: string;
  label: string;
  question: string;
  value: string;
  eventIndex: number;
  field: RecordedField;
}

export interface RecordedWorkflowOptions {
  workflowId?: string;
  name?: string;
  description?: string;
  parameterAnswers?: Record<string, string>;
}

export interface RecordedWorkflowResult {
  workflow: Workflow;
  hints: ParameterHint[];
}

const DATE_PATTERN = /^\d{4}[-/年]\d{1,2}[-/月]\d{1,2}日?$/;
const ORDER_PATTERN = /^[A-Z]{2,}[-_]?\d{4,}(?:[-_]\d+)*$/;
const AMOUNT_PATTERN = /^[￥¥]\s?[\d,]+(?:\.\d{1,2})?$/;
const FILE_PATH_PATTERN = /^(?:[A-Za-z]:[\\/]|\\\\)/;

function eventField(event: RecordedEvent, field: RecordedField): string | undefined {
  const value = (event as unknown as Record<string, unknown>)[field];
  return typeof value === 'string' ? value : undefined;
}

function withField(event: RecordedEvent, field: RecordedField, value: string): RecordedEvent {
  return { ...event, [field]: value } as RecordedEvent;
}

function inferForField(
  text: string,
  eventIndex: number,
  field: RecordedField,
): Omit<ParameterHint, 'key'> | undefined {
  const trimmed = text.trim();
  if (!trimmed) {
    return undefined;
  }

  if (/^https?:\/\/\S+$/i.test(trimmed)) {
    return {
      variableName: 'url',
      label: '网址',
      question: '这次要打开哪个网址？',
      value: trimmed,
      eventIndex,
      field,
    };
  }
  if (DATE_PATTERN.test(trimmed)) {
    return {
      variableName: 'date',
      label: '日期',
      question: '这次使用哪一天？',
      value: trimmed,
      eventIndex,
      field,
    };
  }
  if (ORDER_PATTERN.test(trimmed)) {
    return {
      variableName: 'orderNo',
      label: '订单号/编号',
      question: '这次要处理的订单号或编号是什么？',
      value: trimmed,
      eventIndex,
      field,
    };
  }
  if (AMOUNT_PATTERN.test(trimmed)) {
    return {
      variableName: 'amount',
      label: '金额',
      question: '这次使用多少金额？',
      value: trimmed,
      eventIndex,
      field,
    };
  }
  if (FILE_PATH_PATTERN.test(trimmed)) {
    return {
      variableName: 'filePath',
      label: '文件位置',
      question: '这次要使用哪个文件？',
      value: trimmed,
      eventIndex,
      field,
    };
  }
  return undefined;
}

export function inferParameters(events: RecordedEvent[]): ParameterHint[] {
  const hints: ParameterHint[] = [];
  const counters = new Map<string, number>();

  events.forEach((event, eventIndex) => {
    const fields: RecordedField[] =
      event.kind === 'browser.navigate'
        ? ['url']
        : event.kind === 'browser.pressKey' ||
            event.kind === 'browser.tab' ||
            event.kind === 'mobile.swipe' ||
            event.kind === 'mobile.pinch' ||
            event.kind === 'mobile.tapAt' ||
            event.kind === 'mobile.longPressAt' ||
            event.kind === 'mobile.doubleTapAt'
          ? []
          : event.kind === 'mobile.tap' ||
              event.kind === 'mobile.longPress' ||
              event.kind === 'mobile.doubleTap'
            ? ['target']
            : event.kind === 'browser.type' || event.kind === 'desktop.type'
              ? ['target', 'value']
              : event.kind === 'browser.click' ||
                  event.kind === 'browser.rightClick' ||
                  event.kind === 'desktop.click' ||
                  event.kind === 'desktop.toggle'
                ? ['target', 'window']
                : event.kind === 'browser.select'
                  ? ['target', 'value']
                  : event.kind === 'browser.fileUpload'
                    ? ['target']
                    : event.kind === 'browser.fileDownload'
                      ? ['target', 'path']
                      : ['title'];

    for (const field of fields) {
      const text = eventField(event, field);
      if (!text) {
        continue;
      }
      const hint = inferForField(text, eventIndex, field);
      if (!hint) {
        continue;
      }
      const count = (counters.get(hint.variableName) ?? 0) + 1;
      counters.set(hint.variableName, count);
      const variableName = `${hint.variableName}${count}`;
      hints.push({
        ...hint,
        key: `${eventIndex}-${field}-${variableName}`,
        variableName,
      });
    }
  });

  return hints;
}

export function applyParameterHints(
  events: RecordedEvent[],
  hints: ParameterHint[],
): RecordedEvent[] {
  const result = events.map((event) => ({ ...event }));

  for (const hint of hints) {
    const event = result[hint.eventIndex];
    if (!event) {
      continue;
    }
    const replacement = `{{${hint.variableName}}}`;
    result[hint.eventIndex] = withField(event, hint.field, replacement);
  }

  return result;
}

function eventNode(event: RecordedEvent): {
  action: BusinessAction;
  answers: Record<string, string>;
} {
  switch (event.kind) {
    case 'browser.navigate':
      return {
        action: findActionByNodeType('browser.open')!,
        answers: { url: event.url },
      };
    case 'browser.click':
      return {
        action: findActionByNodeType('browser.click')!,
        answers: { target: event.target },
      };
    case 'browser.rightClick':
      return {
        action: findActionByNodeType('browser.rightClick')!,
        answers: { target: event.target },
      };
    case 'browser.pressKey':
      return {
        action: findActionByNodeType('browser.pressKey')!,
        answers: { key: event.key },
      };
    case 'browser.type':
      return {
        action: findActionByNodeType('browser.type')!,
        answers: { target: event.target, value: event.value },
      };
    case 'browser.select':
      return {
        action: findActionByNodeType('browser.select')!,
        answers: { target: event.target, value: event.value },
      };
    case 'browser.fileUpload':
      return {
        action: findActionByNodeType('browser.upload')!,
        answers: { target: event.target, files: event.files.join('\n') },
      };
    case 'browser.fileDownload':
      return event.target
        ? {
            action: findActionByNodeType('browser.download')!,
            answers: { target: event.target, saveTo: event.path },
          }
        : {
            action: findActionByNodeType('browser.waitDownload')!,
            answers: { path: event.path },
          };
    case 'browser.tab':
      return {
        action: findActionByNodeType('browser.switchTab')!,
        answers: { target: event.target },
      };
    case 'desktop.window':
      return {
        action: findActionByNodeType('desktop.window')!,
        answers: { title: event.title, action: 'focus' },
      };
    case 'desktop.click':
      return {
        action: findActionByNodeType('desktop.click')!,
        answers: { target: event.target, window: event.window },
      };
    case 'desktop.toggle':
      return {
        action: findActionByNodeType('desktop.toggle')!,
        answers: {
          target: event.target,
          window: event.window,
          checked: event.checked ? 'true' : 'false',
        },
      };
    case 'desktop.type':
      return {
        action: findActionByNodeType('desktop.type')!,
        answers: { window: event.window, value: event.value },
      };
    case 'mobile.tap':
      return {
        action: findActionByNodeType('mobile.tap')!,
        answers: { target: event.target },
      };
    case 'mobile.tapAt':
      return {
        action: findActionByNodeType('mobile.tapAt')!,
        answers: { x: String(event.x), y: String(event.y) },
      };
    case 'mobile.longPress':
      return {
        action: findActionByNodeType('mobile.longPress')!,
        answers: {
          target: event.target,
          durationMs: String(event.durationMs ?? 800),
        },
      };
    case 'mobile.longPressAt':
      return {
        action: findActionByNodeType('mobile.longPressAt')!,
        answers: {
          x: String(event.x),
          y: String(event.y),
          durationMs: String(event.durationMs ?? 800),
        },
      };
    case 'mobile.doubleTap':
      return {
        action: findActionByNodeType('mobile.doubleTap')!,
        answers: { target: event.target },
      };
    case 'mobile.doubleTapAt':
      return {
        action: findActionByNodeType('mobile.doubleTapAt')!,
        answers: { x: String(event.x), y: String(event.y) },
      };
    case 'mobile.input':
      return {
        action: findActionByNodeType('mobile.input')!,
        answers: { text: event.value },
      };
    case 'mobile.swipe':
      return {
        action: findActionByNodeType('mobile.swipe')!,
        answers: {
          start: `${event.fromX},${event.fromY}`,
          end: `${event.toX},${event.toY}`,
          durationMs: String(event.durationMs ?? 300),
        },
      };
    case 'mobile.pinch':
      return {
        action: findActionByNodeType('mobile.pinch')!,
        answers: {
          x: String(event.x),
          y: String(event.y),
          scale: String(event.scale),
          durationMs: String(event.durationMs ?? 400),
        },
      };
  }
}

function hintVariables(
  hints: ParameterHint[],
  answers: Record<string, string>,
): Record<string, WorkflowVariable> {
  return Object.fromEntries(
    hints.map((hint) => [
      hint.variableName,
      {
        type: 'string' as WorkflowVariableType,
        value: answers[hint.key] ?? hint.value,
        description: hint.label,
      },
    ]),
  );
}

export function buildRecordedWorkflow(
  rawEvents: RecordedEvent[],
  options: RecordedWorkflowOptions = {},
): RecordedWorkflowResult {
  const hints = inferParameters(rawEvents);
  const events = hints.length ? applyParameterHints(rawEvents, hints) : rawEvents;
  const variables: Record<string, WorkflowVariable> = hintVariables(
    hints,
    options.parameterAnswers ?? {},
  );
  const nodes: WorkflowNode[] = [];
  let lastTable: string | undefined;

  events.forEach((event, index) => {
    const { action, answers } = eventNode(event);
    const params = action.buildParams(answers);

    if (action.output) {
      const variableName = `${action.output.defaultName}_${index + 1}`;
      params.output = variableName;
      variables[variableName] = {
        type: action.output.variableType,
        description: action.titleKey,
      };
      if (action.output.variableType === 'table') {
        lastTable = variableName;
      }
    }

    if (action.usesTable) {
      if (lastTable) {
        params.values = `{{${lastTable}}}`;
      } else {
        delete params.values;
      }
    }

    nodes.push({
      id: `step-${index + 1}`,
      type: action.nodeType,
      title: describeRecordedStep(rawEvents[index] ?? event),
      params,
    });
  });

  return {
    hints,
    workflow: {
      schemaVersion: '0.1',
      workflowId: options.workflowId ?? `recorded-${Date.now()}`,
      name: options.name ?? '录制的新任务',
      description: options.description ?? '由 DingBanTongShi 录制器生成',
      variables,
      nodes,
      edges: nodes.slice(1).map((node, index) => ({
        from: nodes[index]!.id,
        to: node.id,
      })),
    },
  };
}

export function describeRecordedStep(event: RecordedEvent): string {
  switch (event.kind) {
    case 'browser.navigate':
      return `打开网页「${event.url}」`;
    case 'browser.click':
      return `点击「${event.label || event.text || event.target}」`;
    case 'browser.rightClick':
      return `右键点击「${event.label || event.text || event.target}」`;
    case 'browser.pressKey':
      return `按下「${event.key}」`;
    case 'browser.type':
      return `在「${event.label || event.target}」填写「${event.value}」`;
    case 'browser.select':
      return `在「${event.label || event.target}」选择「${event.value}」`;
    case 'browser.fileUpload':
      return `上传「${event.files.join('、')}」到「${event.label || event.target}」`;
    case 'browser.fileDownload':
      return `下载到「${event.path}」`;
    case 'browser.tab':
      return `切换到标签页「${event.target}」`;
    case 'desktop.window':
      return `切换到「${event.title}」窗口`;
    case 'desktop.click':
      return `在「${event.window}」点击「${event.label || event.target}」`;
    case 'desktop.toggle':
      return `在「${event.window}」${event.checked ? '勾选' : '取消勾选'}「${
        event.label || event.target
      }」`;
    case 'desktop.type':
      return `在「${event.window}」输入文字`;
    case 'mobile.tap':
      return `点击「${event.label || event.target}」`;
    case 'mobile.tapAt':
      return `点击坐标 (${event.x}, ${event.y})`;
    case 'mobile.longPress':
      return `长按「${event.label || event.target}」`;
    case 'mobile.longPressAt':
      return `长按坐标 (${event.x}, ${event.y})`;
    case 'mobile.doubleTap':
      return `双击「${event.label || event.target}」`;
    case 'mobile.doubleTapAt':
      return `双击坐标 (${event.x}, ${event.y})`;
    case 'mobile.input':
      return `输入「${event.value}」`;
    case 'mobile.swipe':
      return `从 (${event.fromX}, ${event.fromY}) 滑动到 (${event.toX}, ${event.toY})`;
    case 'mobile.pinch':
      return `在 (${event.x}, ${event.y}) 双指缩放 ×${event.scale}`;
  }
}
