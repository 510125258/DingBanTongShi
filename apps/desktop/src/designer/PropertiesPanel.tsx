import {
  nodeLifecycle,
  type ValidationIssue,
  type Workflow,
} from '@dingbantongshi/workflow-schema';
import { invoke } from '@tauri-apps/api/core';

import {
  Alert,
  App as AntdApp,
  Avatar,
  Checkbox,
  Collapse,
  Empty,
  Flex,
  Form,
  List,
  Modal,
  Popover,
  Select,
  Space,
  Tabs,
  Tag,
  Typography,
} from 'antd';

import {
  CheckCircleFilled,
  ExclamationCircleFilled,
  InfoCircleOutlined,
  TagOutlined,
} from '@ant-design/icons';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { UiButton, UiInput, UiTextArea } from '../ui/antd';
import { BrowserElementPicker } from './BrowserElementPicker';
import { CoordinatePicker } from './CoordinatePicker';
import { PathInput } from './PathInput';
import { ExcelSheetPreview } from './ExcelSheetPreview';
import { ExcelSheetSelect } from './ExcelSheetSelect';
import { DesktopAppSelect } from './DesktopAppSelect';
import { DesktopWindowSelect } from './DesktopWindowSelect';
import { DesktopControlPicker } from './DesktopControlPicker';
import { ElementImageCapture } from './ElementImageCapture';
import {
  createElement,
  ELEMENTS_CHANGED_EVENT,
  loadElements,
  splitStrategyTarget,
  strategyLabel,
  targetFromElement,
  type ElementKind,
  type ElementRecord,
} from './elementLibrary';
import { MobileAppSelect } from './MobileAppSelect';
import { MobileCoordinatePicker } from './MobileCoordinatePicker';
import { MobileDeviceSelect } from './MobileDeviceSelect';
import { MobileElementPicker } from './MobileElementPicker';
import { RegionPicker } from './RegionPicker';
import { isTableTransformNode, TableTransformDialog } from './TableTransformDialog';
import type { DesignerStep, DraftAnnotation, DraftEdge, DraftGroup, WorkflowDraft } from './model';
import {
  directBodySteps,
  directTrySteps,
  draftVariableOptions,
  isLoopStep,
  isTryStep,
  stepAction,
  stepDescription,
  stepIoPreview,
} from './model';
import { VariablePicker } from './VariablePicker';
import { ExcelSheetsInput } from './ExcelSheetsInput';
import { SubflowIoEditor } from './SubflowIoEditor';
import { HttpRequestLineInput } from './HttpRequestLineInput';
import { HttpOptionsEditor } from './HttpOptionsEditor';
import { JsonObjectEditor } from './JsonObjectEditor';
import { KeyValueLinesEditor } from './KeyValueLinesEditor';
import { BrowserStorageInput } from './BrowserStorageInput';
import { ConditionBuilder } from './ConditionBuilder';
import { t, tData } from '../i18n';

interface PluginActionInfo {
  id: string;
  name: string;
  version?: string;
  actions: string[];
}

interface ConnectorOperationInfo {
  id: string;
  method: string;
  path: string;
}

interface InstalledConnectorInfo {
  id: string;
  name: string;
  operations: ConnectorOperationInfo[];
}

function targetSummary(target: string): string {
  const value = target.trim();
  if (!value) return '';
  const named = /(?:^|[;|])\s*(?:name|text)=([^;|]+)/i.exec(value);
  if (named?.[1]?.trim()) return named[1].trim();
  const ocr = /(?:^|[;|])\s*ocr=([^;|]+)/i.exec(value);
  if (ocr?.[1]?.trim()) return ocr[1].trim();
  const point = /@-?\d+(?:\.\d+)?,-?\d+(?:\.\d+)?/.exec(value);
  if (point) return point[0];
  if (value.startsWith('image')) return 'image';
  return value.length > 42 ? `${value.slice(0, 42)}…` : value;
}

function targetPlaceholder(base?: string): string {
  return [
    base,
    `${t('ui.designer.propertiesPanel.fallbackNotation')}${t(
      'ui.designer.propertiesPanel.ocrButtonText',
    )}${t('ui.designer.propertiesPanel.forTheFallbackImagePleaseTakeAScreenshot')}`,
  ]
    .filter(Boolean)
    .join('，');
}

const CONDITION_NODE_TYPES = new Set([
  'logic.if',
  'logic.while',
  'logic.wait',
  'logic.waitUntil',
  'logic.assert',
]);

function isConditionQuestion(nodeType: string, key: string): boolean {
  return CONDITION_NODE_TYPES.has(nodeType) && (key === 'condition' || key === 'until');
}

const CUSTOM_VARIABLE_EDITORS = new Set([
  'excelSheets',
  'subflowIo',
  'httpRequestLine',
  'httpOptions',
  'jsonObject',
  'keyValueLines',
  'browserStorage',
]);

/** Catalog selectors must keep a single installed id, not a free variable expression. */
function isCatalogSelectorKey(nodeType: string, key: string): boolean {
  if (nodeType === 'code.pluginAction') return key === 'pluginId' || key === 'actionId';
  if (nodeType === 'integration.connector') return key === 'connectorId' || key === 'operationId';
  if (nodeType === 'logic.subflow') return key === 'workflowId';
  return false;
}

function withCurrentOption(
  options: Array<{ value: string; label: string }>,
  current: string,
): Array<{ value: string; label: string }> {
  if (!current || options.some((option) => option.value === current)) return options;
  return [...options, { value: current, label: current }];
}

interface PropertiesPanelProps {
  draft: WorkflowDraft;
  step: DesignerStep | null;
  workflowLibrary: Record<string, Workflow>;
  edge: DraftEdge | null;
  annotation: DraftAnnotation | null;
  group: DraftGroup | null;
  issues: ValidationIssue[];
  /** Variables from the latest trial or live run, for previews in dialogs. */
  previewVariables?: Record<string, unknown> | null;
  onAnnotationChange: (
    annotationId: string,
    patch: Partial<Pick<DraftAnnotation, 'text' | 'color'>>,
  ) => void;
  onGroupChange: (
    groupId: string,
    patch: Partial<Pick<DraftGroup, 'title' | 'width' | 'height' | 'color'>>,
  ) => void;
  onDeleteAnnotation: (annotationId: string) => void;
  onDeleteGroup: (groupId: string) => void;
  onAnswer: (stepId: string, key: string, value: string) => void;
  onAnswers: (stepId: string, answers: Record<string, string>) => void;
  onTitle: (stepId: string, title: string) => void;
  onStepOptions: (
    stepId: string,
    patch: Partial<{
      retry: number;
      retryDelayMs: number;
      timeoutMs: number;
      onError: 'stop' | 'continue' | 'skip';
      runIf: string;
      breakpoint: boolean;
      disabled: boolean;
    }>,
  ) => void;
  onMove: (stepId: string, offset: number) => void;
  onDuplicate: (stepId: string) => void;
  onRemove: (stepId: string) => void;
  onRunTo: (stepId: string) => void;
  onOpenSubflow: (workflowId: string) => void;
  onEdgeCondition: (edgeId: string, condition: string) => void;
  onRemoveEdge: (edgeId: string) => void;
}

export function PropertiesPanel({
  draft,
  step,
  workflowLibrary,
  edge,
  annotation,
  group,
  issues,
  previewVariables,
  onAnnotationChange,
  onGroupChange,
  onDeleteAnnotation,
  onDeleteGroup,
  onAnswer,
  onAnswers,
  onTitle,
  onStepOptions,
  onMove,
  onDuplicate,
  onRemove,
  onRunTo,
  onOpenSubflow,
  onEdgeCondition,
  onRemoveEdge,
}: PropertiesPanelProps) {
  const { message } = AntdApp.useApp();
  const [elements, setElements] = useState<ElementRecord[]>(() => loadElements());
  const [pendingElement, setPendingElement] = useState<{
    target: string;
    kind: ElementKind;
  } | null>(null);
  const [pendingElementName, setPendingElementName] = useState('');
  const [pickedElement, setPickedElement] = useState<{
    target: string;
    screenshot?: string;
  } | null>(null);
  const [pluginCatalog, setPluginCatalog] = useState<PluginActionInfo[]>([]);
  const [pluginCatalogReady, setPluginCatalogReady] = useState(false);
  const [pluginCatalogLoading, setPluginCatalogLoading] = useState(false);
  const [connectorCatalog, setConnectorCatalog] = useState<InstalledConnectorInfo[]>([]);
  const [connectorCatalogReady, setConnectorCatalogReady] = useState(false);
  const [connectorCatalogLoading, setConnectorCatalogLoading] = useState(false);
  const [tableDialogOpen, setTableDialogOpen] = useState(false);
  const [jsonToggle, setJsonToggle] = useState<{
    raw: boolean;
    pairable: boolean;
    toggle: () => void;
  } | null>(null);
  const lastFieldRef = useRef<{ key: string; start: number; end: number } | null>(null);
  const onJsonToggleReady = useCallback(
    (api: { raw: boolean; pairable: boolean; toggle: () => void }) => setJsonToggle(api),
    [],
  );
  const variableOptions = useMemo(
    () => draftVariableOptions(draft, step?.id, previewVariables),
    [draft, step?.id, previewVariables],
  );

  useEffect(() => {
    const reload = (): void => setElements(loadElements());
    window.addEventListener(ELEMENTS_CHANGED_EVENT, reload);
    return () => window.removeEventListener(ELEMENTS_CHANGED_EVENT, reload);
  }, []);

  useEffect(() => {
    const remember = (event: Event): void => {
      const target = event.target;
      if (!(target instanceof HTMLInputElement) && !(target instanceof HTMLTextAreaElement)) {
        return;
      }
      if (!target.closest('.properties-panel') || target.closest('.ant-select')) {
        return;
      }
      const key = target.closest('[data-field-key]')?.getAttribute('data-field-key');
      if (!key) return;
      lastFieldRef.current = {
        key,
        start: target.selectionStart ?? 0,
        end: target.selectionEnd ?? 0,
      };
    };
    document.addEventListener('focusin', remember);
    document.addEventListener('select', remember, true);
    document.addEventListener('keyup', remember);
    document.addEventListener('click', remember);
    return () => {
      document.removeEventListener('focusin', remember);
      document.removeEventListener('select', remember, true);
      document.removeEventListener('keyup', remember);
      document.removeEventListener('click', remember);
    };
  }, []);

  useEffect(() => {
    if (step?.actionId !== 'plugin-action' || pluginCatalogReady) return;
    let active = true;
    setPluginCatalogLoading(true);
    invoke<{ plugins?: PluginActionInfo[] }>('plugin_actions')
      .then((result) => {
        if (active) setPluginCatalog(Array.isArray(result?.plugins) ? result.plugins : []);
      })
      .catch(() => {
        if (active) setPluginCatalog([]);
      })
      .finally(() => {
        if (active) {
          setPluginCatalogLoading(false);
          setPluginCatalogReady(true);
        }
      });
    return () => {
      active = false;
    };
  }, [step?.actionId, pluginCatalogReady]);

  useEffect(() => {
    if (step?.actionId !== 'integration-connector' || connectorCatalogReady) return;
    let active = true;
    setConnectorCatalogLoading(true);
    invoke<InstalledConnectorInfo[]>('connector_catalog')
      .then((result) => {
        if (active) setConnectorCatalog(Array.isArray(result) ? result : []);
      })
      .catch(() => {
        if (active) setConnectorCatalog([]);
      })
      .finally(() => {
        if (active) {
          setConnectorCatalogLoading(false);
          setConnectorCatalogReady(true);
        }
      });
    return () => {
      active = false;
    };
  }, [step?.actionId, connectorCatalogReady]);

  const mobileContext = useMemo(() => {
    const steps = draft.steps ?? [];
    const stepIndex = step ? steps.findIndex((item) => item.id === step.id) : -1;
    const preceding = stepIndex < 0 ? steps : steps.slice(0, stepIndex);
    const deviceStep = [...preceding]
      .reverse()
      .find((item) => String(item.answers.device ?? '').trim());
    const launchStep = [...preceding].reverse().find((item) => item.actionId === 'mobile-launch');
    return {
      device:
        String(step?.answers.device ?? '').trim() ||
        String(deviceStep?.answers.device ?? '').trim(),
      app:
        String(step?.answers.packageName ?? '').trim() ||
        String(launchStep?.answers.packageName ?? '').trim(),
    };
  }, [draft.steps, step]);

  function savePendingElement(): void {
    if (!pendingElement || !pendingElementName.trim()) {
      message.warning(t('ui.designer.propertiesPanel.pleaseFillInTheElementName'));
      return;
    }
    createElement({
      name: pendingElementName,
      kind: pendingElement.kind,
      strategies: splitStrategyTarget(pendingElement.target),
      ...(pickedElement?.target === pendingElement.target && pickedElement.screenshot
        ? { screenshot: pickedElement.screenshot }
        : {}),
    });
    setPendingElement(null);
    setPendingElementName('');
    setPickedElement(null);
    message.success(t('ui.designer.propertiesPanel.savedToElementLibrary'));
  }

  if (edge) {
    return (
      <aside
        className="properties-panel"
        aria-label={t('ui.designer.propertiesPanel.connectionSettings')}
      >
        <Flex className="properties-head" align="flex-start" gap={10}>
          <Avatar shape="square" className="properties-icon" aria-hidden>
            🔗
          </Avatar>
          <div>
            <Typography.Title level={2}>
              {t('ui.designer.propertiesPanel.connectionConditions')}
            </Typography.Title>
            <Typography.Text type="secondary">
              {edge.from} → {edge.to}
            </Typography.Text>
          </div>
        </Flex>
        <label className="field-label" htmlFor="edge-condition">
          {t('ui.designer.propertiesPanel.whenToTakeThisBranch')}
        </label>
        <ConditionBuilder
          key={`${edge.id}-condition`}
          value={edge.condition ?? ''}
          options={variableOptions}
          onChange={(value) => onEdgeCondition(edge.id, value)}
          placeholder={t('ui.designer.propertiesPanel.leaveBlankToAlwaysTakeThisLine')}
        />
        <Space className="properties-actions">
          <UiButton type="button" className="danger small" onClick={() => onRemoveEdge(edge.id)}>
            {t('ui.designer.propertiesPanel.deleteConnection')}
          </UiButton>
        </Space>
      </aside>
    );
  }

  if (annotation) {
    return (
      <aside
        className="properties-panel"
        aria-label={t('ui.designer.propertiesPanel.annotationSettings')}
      >
        <Flex className="properties-head" align="flex-start" gap={10}>
          <Avatar shape="square" className="properties-icon" aria-hidden>
            📝
          </Avatar>
          <div>
            <Typography.Title level={2}>
              {t('ui.designer.propertiesPanel.canvasAnnotation')}
            </Typography.Title>
            <Typography.Text type="secondary">
              {t('ui.designer.propertiesPanel.instructionsWrittenForColleaguesToReadWillNot')}
            </Typography.Text>
          </div>
        </Flex>
        <label className="field-label" htmlFor="annotation-text">
          {t('ui.designer.propertiesPanel.annotationContent')}
        </label>
        <UiTextArea
          id="annotation-text"
          className="text-input textarea"
          rows={8}
          value={annotation.text}
          onChange={(event) => onAnnotationChange(annotation.id, { text: event.target.value })}
        />
        <label className="field-label" htmlFor="annotation-color">
          {t('ui.designer.propertiesPanel.noteColor')}
        </label>
        <Select
          id="annotation-color"
          value={annotation.color ?? 'yellow'}
          onChange={(value) => onAnnotationChange(annotation.id, { color: value })}
          options={[
            { value: 'yellow', label: t('ui.designer.propertiesPanel.yellow') },
            { value: 'blue', label: t('ui.designer.propertiesPanel.blue') },
            { value: 'green', label: t('ui.designer.propertiesPanel.green') },
            { value: 'pink', label: t('ui.designer.propertiesPanel.pink') },
          ]}
        />
        <Space className="properties-actions">
          <UiButton
            type="button"
            className="danger small"
            onClick={() => onDeleteAnnotation(annotation.id)}
          >
            {t('ui.designer.propertiesPanel.deleteComment')}
          </UiButton>
        </Space>
      </aside>
    );
  }

  if (group) {
    return (
      <aside
        className="properties-panel"
        aria-label={t('ui.designer.propertiesPanel.groupSettings')}
      >
        <Flex className="properties-head" align="flex-start" gap={10}>
          <Avatar shape="square" className="properties-icon" aria-hidden>
            🗂️
          </Avatar>
          <div>
            <Typography.Title level={2}>
              {t('ui.designer.propertiesPanel.groupBox')}
            </Typography.Title>
            <Typography.Text type="secondary">
              {t('ui.designer.propertiesPanel.itOnlyAffectsTheAppearanceOfTheCanvas')}
            </Typography.Text>
          </div>
        </Flex>
        <label className="field-label" htmlFor="group-title">
          {t('ui.designer.propertiesPanel.groupName')}
        </label>
        <UiTextArea
          id="group-title"
          className="text-input textarea"
          rows={1}
          value={group.title}
          onChange={(event) => onGroupChange(group.id, { title: event.target.value })}
        />
        <label className="field-label" htmlFor="group-color">
          {t('ui.designer.propertiesPanel.color')}
        </label>
        <Select
          id="group-color"
          value={group.color ?? 'blue'}
          onChange={(value) => onGroupChange(group.id, { color: value })}
          options={[
            { value: 'blue', label: t('ui.designer.propertiesPanel.blue') },
            { value: 'green', label: t('ui.designer.propertiesPanel.green') },
            { value: 'purple', label: t('ui.designer.propertiesPanel.purple') },
            { value: 'gray', label: t('ui.designer.propertiesPanel.gray') },
          ]}
        />
        <div className="advanced-grid">
          <label>
            {t('ui.designer.propertiesPanel.width')}
            <UiTextArea
              className="text-input textarea"
              rows={1}
              inputMode="numeric"
              value={group.width}
              onChange={(event) =>
                onGroupChange(group.id, {
                  width: Math.min(3000, Math.max(260, Number(event.target.value) || 520)),
                })
              }
            />
          </label>
          <label>
            {t('ui.designer.propertiesPanel.height')}
            <UiTextArea
              className="text-input textarea"
              rows={1}
              inputMode="numeric"
              value={group.height}
              onChange={(event) =>
                onGroupChange(group.id, {
                  height: Math.min(3000, Math.max(180, Number(event.target.value) || 340)),
                })
              }
            />
          </label>
        </div>
        <Space className="properties-actions">
          <UiButton type="button" className="danger small" onClick={() => onDeleteGroup(group.id)}>
            {t('ui.designer.propertiesPanel.deleteGroup')}
          </UiButton>
        </Space>
      </aside>
    );
  }

  if (!step) {
    return (
      <aside className="properties-panel empty">
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={t('ui.designer.propertiesPanel.clickAStepOnTheCanvasToEnter')}
        />
      </aside>
    );
  }

  const action = stepAction(step);
  const lifecycle = nodeLifecycle(action.nodeType);
  const index = draft.steps.findIndex((item) => item.id === step.id);
  const ioPreview = stepIoPreview(draft, step);
  const selectedSubflow = step.answers.workflowId ?? '';
  const subflowEntries = Object.entries(workflowLibrary).sort(([, left], [, right]) =>
    left.name.localeCompare(right.name, 'zh-CN'),
  );
  const isBrowserAction = action.nodeType.startsWith('browser.');
  const isDesktopAction = action.nodeType.startsWith('desktop.');
  const isMobileAction = action.nodeType.startsWith('mobile.');
  const isPluginAction = action.nodeType === 'code.pluginAction';
  const isConnectorAction = action.nodeType === 'integration.connector';
  const pluginInfo = pluginCatalog.find((item) => item.id === (step.answers.pluginId ?? ''));
  const pluginOptions = pluginCatalog.map((item) => ({
    value: item.id,
    label: item.version
      ? `${item.name}（${item.id}）· ${item.version}`
      : `${item.name}（${item.id}）`,
  }));
  if (step.answers.pluginId && !pluginCatalog.some((item) => item.id === step.answers.pluginId)) {
    pluginOptions.push({ value: step.answers.pluginId, label: step.answers.pluginId });
  }
  const pluginActionOptions = (pluginInfo?.actions ?? []).map((actionId) => ({
    value: actionId,
    label: actionId,
  }));
  if (
    step.answers.actionId &&
    !pluginActionOptions.some((item) => item.value === step.answers.actionId)
  ) {
    pluginActionOptions.push({ value: step.answers.actionId, label: step.answers.actionId });
  }
  const connectorInfo = connectorCatalog.find(
    (item) => item.id === (step.answers.connectorId ?? ''),
  );
  const connectorOptions = connectorCatalog.map((item) => ({
    value: item.id,
    label: `${item.name}（${item.id}）`,
  }));
  if (
    step.answers.connectorId &&
    !connectorCatalog.some((item) => item.id === step.answers.connectorId)
  ) {
    connectorOptions.push({ value: step.answers.connectorId, label: step.answers.connectorId });
  }
  const connectorOperationOptions = (connectorInfo?.operations ?? []).map((operation) => ({
    value: operation.id,
    label: `${operation.id} · ${operation.method} ${operation.path}`,
  }));
  if (
    step.answers.operationId &&
    !connectorOperationOptions.some((item) => item.value === step.answers.operationId)
  ) {
    connectorOperationOptions.push({
      value: step.answers.operationId,
      label: step.answers.operationId,
    });
  }
  const elementKind: ElementKind = isDesktopAction ? 'desktop' : isMobileAction ? 'mobile' : 'web';
  const matchingElements = elements.filter((element) => element.kind === elementKind);
  const variableNames = variableOptions.map((option) => option.name);

  const focusIssue = (issue: ValidationIssue): void => {
    const key = /\/params\/([^/]+)$/.exec(issue.path)?.[1];
    if (!key) return;
    const element = document.getElementById(`${step.id}-${key}`);
    const formItem =
      element?.closest('.ant-form-item') ??
      document.querySelector<HTMLElement>(`[data-field-key="${CSS.escape(key)}"]`);
    formItem?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    const focusable = element ?? formItem?.querySelector<HTMLElement>('textarea, input, button');
    focusable?.focus();
  };

  const insertAnswer = (key: string, value: string, kind: string, append: boolean): void => {
    const current = step.answers[key] ?? '';
    const last = lastFieldRef.current;
    const cursorKinds = new Set(['text', 'longText', 'path', 'number', 'tableVariable']);
    const element = document.getElementById(`${step.id}-${key}`) as
      HTMLInputElement | HTMLTextAreaElement | null;
    if (cursorKinds.has(kind) && last?.key === key && element) {
      const start = Math.max(0, Math.min(last.start, current.length));
      const end = Math.max(start, Math.min(last.end, current.length));
      onAnswer(step.id, key, `${current.slice(0, start)}${value}${current.slice(end)}`);
      const cursor = start + value.length;
      window.setTimeout(() => {
        const field = document.getElementById(`${step.id}-${key}`) as
          HTMLInputElement | HTMLTextAreaElement | null;
        field?.focus();
        field?.setSelectionRange(cursor, cursor);
      }, 0);
      return;
    }
    onAnswer(step.id, key, append && current.trim() ? `${current} ${value}` : value);
  };

  const advancedLabel = (label: string, key: string): JSX.Element => (
    <span className="field-label-row">
      <span className="field-label-text">{label}</span>
      <VariablePicker
        compact
        showWhenEmpty
        options={variableOptions}
        onInsert={(value) => insertAnswer(key, value, 'text', false)}
      />
    </span>
  );

  const renderElementAssist = (): JSX.Element => (
    <div className="element-assist">
      <div className="element-assist-row">
        <Select
          value={undefined}
          placeholder={t('ui.designer.propertiesPanel.selectFromTheElementLibrary')}
          style={{ flex: 1, minWidth: 0 }}
          showSearch
          optionFilterProp="label"
          disabled={matchingElements.length === 0}
          onChange={(elementId) => {
            const element = matchingElements.find((item) => item.id === elementId);
            if (element) {
              onAnswer(step.id, 'target', targetFromElement(element));
              message.success(
                t('ui.designer.propertiesPanel.elementApplied', { name: element.name }),
              );
            }
          }}
          options={matchingElements.map((element) => ({
            value: element.id,
            label: `${element.name}（${element.strategies.map(strategyLabel).join(' → ')}）`,
          }))}
        />
        <UiButton
          type="button"
          className="secondary small"
          disabled={!step.answers.target?.trim()}
          onClick={() => {
            setPendingElement({
              target: step.answers.target ?? '',
              kind: elementKind,
            });
            setPendingElementName(`${tData(action.titleKey)} · ${step.title}`);
          }}
        >
          {t('ui.designer.propertiesPanel.saveAsElement')}
        </UiButton>
      </div>
    </div>
  );

  return (
    <aside className="properties-panel" aria-label={t('ui.designer.propertiesPanel.stepSettings')}>
      <Flex className="properties-head" align="flex-start" gap={10}>
        <Avatar shape="square" className="properties-icon" aria-hidden>
          {action.icon}
        </Avatar>
        <div>
          <Typography.Title level={2}>{tData(action.titleKey)}</Typography.Title>
          <Typography.Text type="secondary">
            {t('ui.designer.propertiesPanel.step')} {index + 1}{' '}
            {t('ui.designer.propertiesPanel.steps')}
          </Typography.Text>
        </div>
        <Tag color={action.risk === 'high' ? 'red' : action.risk === 'medium' ? 'orange' : 'green'}>
          {action.risk === 'high'
            ? t('ui.designer.propertiesPanel.needToConfirmBeforeRunning')
            : action.risk === 'medium'
              ? action.category === 'code'
                ? t('ui.designer.propertiesPanel.willExecuteCustomCode')
                : t('ui.designer.propertiesPanel.willChangeTheFile')
              : t('ui.designer.propertiesPanel.security')}
        </Tag>
      </Flex>

      <label className="field-label" htmlFor="step-title">
        {t('ui.designer.propertiesPanel.whatIsThisStepCalled')}
      </label>
      <UiTextArea
        id="step-title"
        className="text-input textarea"
        rows={1}
        value={step.title}
        onChange={(event) => onTitle(step.id, event.target.value)}
        placeholder={tData(action.titleKey)}
      />

      <div className="properties-meta-row">
        <Popover
          title={t('ui.designer.propertiesPanel.howToFillIn')}
          content={<div className="properties-help-text">{tData(action.helpKey)}</div>}
          trigger="click"
          placement="bottomLeft"
        >
          <UiButton className="properties-help-chip">
            <InfoCircleOutlined /> {t('ui.designer.propertiesPanel.howToFillIn')}
          </UiButton>
        </Popover>
        {action.nodeType !== 'desktop.launchApp' && variableNames.length > 0 ? (
          <Popover
            title={t('ui.designer.propertiesPanel.availableVariables')}
            content={
              <Space wrap>
                {variableNames.map((name) => (
                  <Tag key={name}>{`{{${name}}}`}</Tag>
                ))}
              </Space>
            }
            trigger="click"
            placement="bottomLeft"
          >
            <UiButton className="properties-help-chip">
              <TagOutlined /> {t('ui.designer.propertiesPanel.availableVariables')}
            </UiButton>
          </Popover>
        ) : null}
      </div>

      {lifecycle ? (
        <Alert
          type="warning"
          showIcon
          title={t('ui.designer.propertiesPanel.nodeLifecycleWarning', {
            status: lifecycle.status,
          })}
          description={
            <>
              {lifecycle.message}
              {lifecycle.replacement
                ? ` ${t('ui.designer.propertiesPanel.nodeLifecycleReplacement', {
                    replacement: lifecycle.replacement,
                  })}`
                : ''}
            </>
          }
        />
      ) : null}

      {isLoopStep(step) ? (
        <Alert
          type="info"
          showIcon
          title={t('ui.designer.propertiesPanel.loopBody')}
          description={
            <>
              <Typography.Paragraph type="secondary">
                {t('ui.designer.propertiesPanel.afterSelectingThisLoopClickTheActionOn')}
              </Typography.Paragraph>
              {directBodySteps(draft, step.id).length === 0 ? (
                <Typography.Text type="secondary">
                  {t('ui.designer.propertiesPanel.thereAreNoStepsYetAndTheLoop')}
                </Typography.Text>
              ) : (
                <List
                  size="small"
                  dataSource={directBodySteps(draft, step.id)}
                  renderItem={(child) => <List.Item>{child.title}</List.Item>}
                />
              )}
            </>
          }
        />
      ) : isTryStep(step) ? (
        <Alert
          type="info"
          showIcon
          title={t('ui.designer.propertiesPanel.exceptionHandlingPartition')}
          description={
            <>
              <Typography.Paragraph type="secondary">
                {t('ui.designer.propertiesPanel.afterSelectingThisContainerClickTheActionOn')}
              </Typography.Paragraph>
              <List
                size="small"
                dataSource={
                  [
                    ['try', t('ui.designer.propertiesPanel.tryToExecute')],
                    ['catch', t('ui.designer.propertiesPanel.executeOnError')],
                    ['finally', t('ui.designer.propertiesPanel.mustBeExecutedInTheEnd')],
                  ] as const
                }
                renderItem={([region, label]) => (
                  <List.Item extra={<Tag>{label}</Tag>}>
                    {directTrySteps(draft, step.id, region)
                      .map((child) => child.title)
                      .join('、') || t('ui.designer.propertiesPanel.noStepsYet')}
                  </List.Item>
                )}
              />
            </>
          }
        />
      ) : step.tryId ? (
        <Alert
          type="info"
          showIcon
          title={t('ui.designer.propertiesPanel.thisStepIsInTheExceptionHandlingSection', {
            value:
              step.tryRegion === 'try'
                ? t('ui.designer.propertiesPanel.tryToExecute')
                : step.tryRegion === 'catch'
                  ? t('ui.designer.propertiesPanel.executeOnError')
                  : t('ui.designer.propertiesPanel.mustBeExecutedInTheEnd'),
          })}
        />
      ) : step.loopId ? (
        <Alert
          type="info"
          showIcon
          title={t('ui.designer.propertiesPanel.thisStepIsInsideTheLoopBodyAnd')}
        />
      ) : null}

      {isTableTransformNode(action.nodeType) ? (
        <Alert
          type="info"
          showIcon
          title={t('ui.designer.tableTransformDialog.entryTitle')}
          description={t('ui.designer.tableTransformDialog.entryHint')}
          action={
            <UiButton
              type="button"
              className="primary small"
              onClick={() => setTableDialogOpen(true)}
            >
              {t('ui.designer.tableTransformDialog.open')}
            </UiButton>
          }
        />
      ) : null}

      <Form layout="vertical" component={false} className="question-list">
        {[...action.questions]
          .filter((question) => question.key !== 'output')
          .sort((left, right) => Number(right.kind === 'device') - Number(left.kind === 'device'))
          .map((question, questionIndex) => {
            const placeholder = question.placeholderKey
              ? tData(question.placeholderKey)
              : question.placeholder;
            const controlPlaceholder =
              question.key === 'target' && !isDesktopAction
                ? targetPlaceholder(placeholder)
                : placeholder;
            const labelText = `${questionIndex + 1}. ${tData(question.labelKey)}`;
            const canInsertVariable =
              !CUSTOM_VARIABLE_EDITORS.has(question.kind) &&
              !isCatalogSelectorKey(action.nodeType, question.key) &&
              !isConditionQuestion(action.nodeType, question.key);
            const appendVariable = question.kind === 'longText';
            const labelNode =
              question.kind === 'jsonObject' ? (
                <span className="field-label-row">
                  <span className="field-label-text">{labelText}</span>
                  <UiButton
                    type="button"
                    className="secondary"
                    size="small"
                    disabled={!jsonToggle || (jsonToggle.raw && !jsonToggle.pairable)}
                    onClick={() => jsonToggle?.toggle()}
                  >
                    {jsonToggle?.raw
                      ? t('ui.designer.jsonObjectEditor.pairMode')
                      : t('ui.designer.jsonObjectEditor.rawMode')}
                  </UiButton>
                </span>
              ) : canInsertVariable ? (
                <span className="field-label-row">
                  <span className="field-label-text">{labelText}</span>
                  <VariablePicker
                    compact
                    showWhenEmpty
                    options={variableOptions}
                    onInsert={(value) =>
                      insertAnswer(question.key, value, question.kind, appendVariable)
                    }
                  />
                </span>
              ) : (
                labelText
              );
            return (
              <Form.Item
                key={question.key}
                htmlFor={`${step.id}-${question.key}`}
                label={labelNode}
                required={question.required}
                data-field-key={question.key}
                tooltip={question.helpKey ? tData(question.helpKey) : question.help}
              >
                {question.key === 'pluginId' && isPluginAction ? (
                  <Select
                    id={`${step.id}-${question.key}`}
                    value={step.answers.pluginId || undefined}
                    onChange={(value) => onAnswers(step.id, { pluginId: value, actionId: '' })}
                    options={pluginOptions}
                    loading={pluginCatalogLoading}
                    showSearch
                    optionFilterProp="label"
                    placeholder={t('ui.designer.propertiesPanel.selectPlugin')}
                    notFoundContent={t('ui.designer.propertiesPanel.noInstalledPlugins')}
                  />
                ) : question.key === 'actionId' && isPluginAction ? (
                  <Select
                    id={`${step.id}-${question.key}`}
                    value={step.answers.actionId || undefined}
                    onChange={(value) => onAnswer(step.id, 'actionId', value)}
                    options={pluginActionOptions}
                    disabled={!step.answers.pluginId}
                    showSearch
                    optionFilterProp="label"
                    placeholder={
                      step.answers.pluginId
                        ? t('ui.designer.propertiesPanel.selectPluginAction')
                        : t('ui.designer.propertiesPanel.selectPluginFirst')
                    }
                    notFoundContent={t('ui.designer.propertiesPanel.noInstalledPlugins')}
                  />
                ) : question.key === 'connectorId' && isConnectorAction ? (
                  <Select
                    id={`${step.id}-${question.key}`}
                    value={step.answers.connectorId || undefined}
                    onChange={(value) =>
                      onAnswers(step.id, { connectorId: value, operationId: '' })
                    }
                    options={connectorOptions}
                    loading={connectorCatalogLoading}
                    showSearch
                    optionFilterProp="label"
                    placeholder={t('ui.designer.propertiesPanel.selectConnector')}
                    notFoundContent={t('ui.designer.propertiesPanel.noInstalledConnectors')}
                  />
                ) : question.key === 'operationId' && isConnectorAction ? (
                  <Select
                    id={`${step.id}-${question.key}`}
                    value={step.answers.operationId || undefined}
                    onChange={(value) => onAnswer(step.id, 'operationId', value)}
                    options={connectorOperationOptions}
                    disabled={!step.answers.connectorId}
                    showSearch
                    optionFilterProp="label"
                    placeholder={
                      step.answers.connectorId
                        ? t('ui.designer.propertiesPanel.selectConnectorOperation')
                        : t('ui.designer.propertiesPanel.selectConnectorFirst')
                    }
                    notFoundContent={t('ui.designer.propertiesPanel.noInstalledConnectors')}
                  />
                ) : question.key === 'target' && isDesktopAction ? (
                  <div className="desktop-target">
                    <div className="target-method-card">
                      <div className="target-summary">
                        <span className="target-summary-label">
                          {t('ui.designer.propertiesPanel.currentControl')}
                        </span>
                        <span
                          className={`target-summary-value ${
                            step.answers.target?.trim() ? 'selected' : 'empty'
                          }`}
                        >
                          {step.answers.target?.trim() ? (
                            <CheckCircleFilled />
                          ) : (
                            <ExclamationCircleFilled />
                          )}
                          <span className="target-summary-text">
                            {step.answers.target?.trim()
                              ? targetSummary(step.answers.target)
                              : t('ui.designer.propertiesPanel.noControlSelected')}
                          </span>
                        </span>
                      </div>
                      <Tabs
                        size="small"
                        className="target-method-tabs"
                        defaultActiveKey="pick"
                        items={[
                          {
                            key: 'pick',
                            label: t('ui.designer.propertiesPanel.pickTab'),
                            children: (
                              <DesktopControlPicker
                                onPick={(windowTitle, targetValue, screenshot) => {
                                  onAnswers(step.id, { window: windowTitle, target: targetValue });
                                  setPickedElement({ target: targetValue, screenshot });
                                }}
                              />
                            ),
                          },
                          {
                            key: 'library',
                            label: t('ui.designer.propertiesPanel.elementTab'),
                            children: renderElementAssist(),
                          },
                          {
                            key: 'manual',
                            label: t('ui.designer.propertiesPanel.manualTab'),
                            children: (
                              <div className="target-advanced-body">
                                <UiTextArea
                                  id={`${step.id}-target`}
                                  className="text-input textarea"
                                  rows={1}
                                  value={step.answers.target ?? ''}
                                  onChange={(event) =>
                                    onAnswer(step.id, 'target', event.target.value)
                                  }
                                  placeholder={targetPlaceholder(placeholder)}
                                />
                                {action.nodeType === 'desktop.click' ||
                                action.nodeType === 'desktop.rightClick' ? (
                                  <CoordinatePicker
                                    current={step.answers.target ?? ''}
                                    onPick={(coordinates) =>
                                      onAnswer(step.id, 'target', coordinates)
                                    }
                                  />
                                ) : null}
                              </div>
                            ),
                          },
                        ]}
                      />
                    </div>
                  </div>
                ) : action.nodeType === 'logic.subflow' && question.key === 'workflowId' ? (
                  <div className="subflow-picker">
                    <Select
                      id={`${step.id}-${question.key}`}
                      value={selectedSubflow}
                      onChange={(value) => onAnswer(step.id, question.key, value)}
                      options={[
                        { value: '', label: t('ui.designer.propertiesPanel.selectAPublishedTask') },
                        ...subflowEntries.map(([workflowId, workflow]) => ({
                          value: workflowId,
                          label: `${workflow.name}（${workflowId}）`,
                        })),
                        ...(selectedSubflow && !workflowLibrary[selectedSubflow]
                          ? [
                              {
                                value: selectedSubflow,
                                label: t('ui.designer.propertiesPanel.unpublished', {
                                  selectedSubflow: selectedSubflow,
                                }),
                              },
                            ]
                          : []),
                      ]}
                    />
                    <UiButton
                      type="button"
                      className="secondary small"
                      disabled={!selectedSubflow}
                      onClick={() => onOpenSubflow(selectedSubflow)}
                    >
                      {t('ui.designer.propertiesPanel.openSubProcess')}
                    </UiButton>
                    {subflowEntries.length === 0 ? (
                      <small>
                        {t('ui.designer.propertiesPanel.thereIsNoPublishedTaskYetYouMust')}
                      </small>
                    ) : null}
                  </div>
                ) : question.kind === 'select' ? (
                  <Select
                    id={`${step.id}-${question.key}`}
                    value={step.answers[question.key] ?? question.defaultValue ?? ''}
                    onChange={(value) => onAnswer(step.id, question.key, value)}
                    options={withCurrentOption(
                      (question.options ?? []).map((option) => ({
                        value: option.value,
                        label: option.labelKey ? tData(option.labelKey) : (option.label ?? ''),
                      })),
                      step.answers[question.key] ?? question.defaultValue ?? '',
                    )}
                  />
                ) : question.kind === 'excelSheet' ? (
                  <ExcelSheetSelect
                    id={`${step.id}-${question.key}`}
                    value={step.answers[question.key] ?? question.defaultValue ?? ''}
                    path={step.answers.path ?? ''}
                    variables={variableOptions.filter((option) =>
                      ['string', 'unknown'].includes(option.type),
                    )}
                    onChange={(value) => onAnswer(step.id, question.key, value)}
                    placeholder={
                      question.placeholderKey
                        ? tData(question.placeholderKey)
                        : question.placeholder
                    }
                  />
                ) : question.kind === 'app' ? (
                  <MobileAppSelect
                    value={step.answers[question.key] ?? ''}
                    onChange={(value) => onAnswer(step.id, question.key, value)}
                    device={step.answers.device ?? ''}
                    variables={variableOptions.filter((option) =>
                      ['string', 'unknown'].includes(option.type),
                    )}
                  />
                ) : question.kind === 'desktopApp' ? (
                  <DesktopAppSelect
                    value={step.answers[question.key] ?? ''}
                    onChange={(value) => onAnswer(step.id, question.key, value)}
                    variables={variableOptions.filter((option) =>
                      ['string', 'unknown'].includes(option.type),
                    )}
                  />
                ) : question.kind === 'desktopWindow' ? (
                  <DesktopWindowSelect
                    id={`${step.id}-${question.key}`}
                    value={step.answers[question.key] ?? ''}
                    onChange={(value) => onAnswer(step.id, question.key, value)}
                    placeholder={
                      question.placeholderKey
                        ? tData(question.placeholderKey)
                        : question.placeholder
                    }
                    variables={variableNames}
                  />
                ) : question.kind === 'device' ? (
                  <MobileDeviceSelect
                    value={step.answers[question.key] ?? ''}
                    onChange={(value) => onAnswer(step.id, question.key, value)}
                    variables={variableOptions.filter((option) =>
                      ['string', 'unknown'].includes(option.type),
                    )}
                  />
                ) : question.kind === 'tableVariable' ? (
                  <UiTextArea
                    id={`${step.id}-${question.key}`}
                    className="text-input textarea"
                    rows={1}
                    value={step.answers[question.key] ?? ''}
                    onChange={(event) => onAnswer(step.id, question.key, event.target.value)}
                    placeholder={controlPlaceholder}
                  />
                ) : isConditionQuestion(action.nodeType, question.key) ? (
                  <ConditionBuilder
                    key={`${step.id}-${question.key}`}
                    value={step.answers[question.key] ?? ''}
                    options={variableOptions}
                    onChange={(value) => onAnswer(step.id, question.key, value)}
                    placeholder={controlPlaceholder}
                  />
                ) : question.kind === 'httpRequestLine' ? (
                  <HttpRequestLineInput
                    value={step.answers[question.key] ?? ''}
                    onChange={(value) => onAnswer(step.id, question.key, value)}
                    placeholder={controlPlaceholder}
                  />
                ) : question.kind === 'httpOptions' ? (
                  <HttpOptionsEditor
                    value={step.answers[question.key] ?? ''}
                    options={variableOptions}
                    onChange={(value) => onAnswer(step.id, question.key, value)}
                  />
                ) : question.kind === 'subflowIo' ? (
                  <SubflowIoEditor
                    value={step.answers[question.key] ?? ''}
                    options={variableOptions}
                    onChange={(value) => onAnswer(step.id, question.key, value)}
                  />
                ) : question.kind === 'excelSheets' ? (
                  <ExcelSheetsInput
                    value={step.answers[question.key] ?? ''}
                    variables={variableOptions.filter(
                      (option) => option.type === 'table' || option.type === 'unknown',
                    )}
                    onChange={(value) => onAnswer(step.id, question.key, value)}
                  />
                ) : question.kind === 'jsonObject' ? (
                  <JsonObjectEditor
                    value={step.answers[question.key] ?? ''}
                    onChange={(value) => onAnswer(step.id, question.key, value)}
                    onToggleReady={onJsonToggleReady}
                  />
                ) : question.kind === 'keyValueLines' ? (
                  <KeyValueLinesEditor
                    value={step.answers[question.key] ?? ''}
                    onChange={(value) => onAnswer(step.id, question.key, value)}
                  />
                ) : question.kind === 'browserStorage' ? (
                  <BrowserStorageInput
                    value={step.answers[question.key] ?? ''}
                    action={step.answers.action ?? 'get'}
                    onChange={(value) => onAnswer(step.id, question.key, value)}
                  />
                ) : question.kind === 'longText' ? (
                  <UiTextArea
                    id={`${step.id}-${question.key}`}
                    className="text-input textarea"
                    rows={1}
                    value={step.answers[question.key] ?? ''}
                    onChange={(event) => onAnswer(step.id, question.key, event.target.value)}
                    placeholder={
                      question.placeholderKey
                        ? tData(question.placeholderKey)
                        : question.placeholder
                    }
                  />
                ) : question.kind === 'path' ? (
                  <PathInput
                    id={`${step.id}-${question.key}`}
                    value={step.answers[question.key] ?? ''}
                    onChange={(value) => onAnswer(step.id, question.key, value)}
                    kind={question.pathKind ?? 'file'}
                    multiple={question.multiple}
                    title={tData(question.labelKey)}
                    placeholder={
                      question.placeholderKey
                        ? tData(question.placeholderKey)
                        : question.placeholder
                    }
                  />
                ) : question.kind === 'number' ? (
                  <UiTextArea
                    id={`${step.id}-${question.key}`}
                    className="text-input textarea"
                    rows={1}
                    value={step.answers[question.key] ?? ''}
                    onChange={(event) => onAnswer(step.id, question.key, event.target.value)}
                    placeholder={controlPlaceholder}
                  />
                ) : (
                  <UiTextArea
                    id={`${step.id}-${question.key}`}
                    className="text-input textarea"
                    rows={1}
                    value={step.answers[question.key] ?? ''}
                    onChange={(event) => onAnswer(step.id, question.key, event.target.value)}
                    placeholder={controlPlaceholder}
                  />
                )}
                {question.key === 'target' && !isDesktopAction ? renderElementAssist() : null}
                {question.key === 'target' && isBrowserAction ? (
                  <BrowserElementPicker
                    url={step.answers.url ?? ''}
                    target={step.answers.target ?? ''}
                    onPick={(targetValue, details) => {
                      onAnswer(step.id, 'target', targetValue);
                      setPickedElement({
                        target: targetValue,
                        screenshot: details.screenshot,
                      });
                    }}
                  />
                ) : null}
                {question.key === 'target' && isMobileAction ? (
                  <MobileElementPicker
                    key={step.id}
                    defaultDevice={mobileContext.device}
                    defaultApp={mobileContext.app}
                    onPick={(targetValue, screenshot, pickedDevice) => {
                      onAnswer(step.id, 'target', targetValue);
                      if (pickedDevice && !(step.answers.device ?? '').trim()) {
                        onAnswer(step.id, 'device', pickedDevice);
                      }
                      setPickedElement({ target: targetValue, screenshot });
                    }}
                  />
                ) : null}
                {question.key === 'y' &&
                isMobileAction &&
                ['mobile.tapAt', 'mobile.longPressAt', 'mobile.doubleTapAt'].includes(
                  action.nodeType,
                ) ? (
                  <MobileCoordinatePicker
                    key={step.id}
                    mode="point"
                    defaultDevice={mobileContext.device}
                    defaultApp={mobileContext.app}
                    current={
                      step.answers.x?.trim() && step.answers.y?.trim()
                        ? `${step.answers.x.trim()}, ${step.answers.y.trim()}`
                        : ''
                    }
                    onPick={({ start }, pickedDevice) => {
                      onAnswers(step.id, {
                        x: String(start.x),
                        y: String(start.y),
                        ...(pickedDevice && !(step.answers.device ?? '').trim()
                          ? { device: pickedDevice }
                          : {}),
                      });
                    }}
                  />
                ) : null}
                {question.key === 'end' &&
                isMobileAction &&
                ['mobile.swipe', 'mobile.drag'].includes(action.nodeType) ? (
                  <MobileCoordinatePicker
                    key={step.id}
                    mode="path"
                    defaultDevice={mobileContext.device}
                    defaultApp={mobileContext.app}
                    current={
                      step.answers.start?.trim() && step.answers.end?.trim()
                        ? `${step.answers.start.trim()} → ${step.answers.end.trim()}`
                        : ''
                    }
                    onPick={({ start, end }, pickedDevice) => {
                      if (!end) return;
                      onAnswers(step.id, {
                        start: `${start.x}, ${start.y}`,
                        end: `${end.x}, ${end.y}`,
                        ...(pickedDevice && !(step.answers.device ?? '').trim()
                          ? { device: pickedDevice }
                          : {}),
                      });
                    }}
                  />
                ) : null}
                {question.key === 'target' && action.nodeType === 'desktop.screenshot' ? (
                  <RegionPicker
                    current={step.answers.region ?? ''}
                    onPick={(region) => onAnswer(step.id, 'region', region)}
                  />
                ) : null}
              </Form.Item>
            );
          })}
      </Form>

      {action.nodeType === 'integration.http' ? (
        <Collapse
          size="small"
          className="http-advanced"
          items={[
            {
              key: 'advanced',
              label: t('ui.designer.propertiesPanel.formsAndAuthenticationOptional'),
              children: (
                <Form layout="vertical" component={false}>
                  <Form.Item
                    label={advancedLabel(t('ui.designer.propertiesPanel.formFieldsA1B2'), 'form')}
                  >
                    <UiTextArea
                      className="text-input textarea"
                      rows={1}
                      value={step.answers.form ?? ''}
                      onChange={(event) => onAnswer(step.id, 'form', event.target.value)}
                      placeholder="orderNo=A-1&status=new"
                    />
                  </Form.Item>
                  <Form.Item label={advancedLabel('Cookie（name=value; name2=value2）', 'cookies')}>
                    <UiTextArea
                      className="text-input textarea"
                      rows={1}
                      value={step.answers.cookies ?? ''}
                      onChange={(event) => onAnswer(step.id, 'cookies', event.target.value)}
                      placeholder="token=abc123"
                    />
                  </Form.Item>
                  <Form.Item
                    label={advancedLabel(t('ui.designer.propertiesPanel.username'), 'username')}
                  >
                    <UiTextArea
                      className="text-input textarea"
                      rows={1}
                      value={step.answers.username ?? ''}
                      onChange={(event) => onAnswer(step.id, 'username', event.target.value)}
                      autoComplete="off"
                    />
                  </Form.Item>
                  <Form.Item
                    label={advancedLabel(t('ui.designer.propertiesPanel.password'), 'password')}
                  >
                    <UiInput
                      className="text-input"
                      type="password"
                      value={step.answers.password ?? ''}
                      onChange={(event) => onAnswer(step.id, 'password', event.target.value)}
                      autoComplete="new-password"
                    />
                  </Form.Item>
                  <Form.Item
                    label={advancedLabel(
                      t('ui.designer.propertiesPanel.customRequestHeaderJson'),
                      'headers',
                    )}
                  >
                    <UiTextArea
                      className="text-input textarea"
                      rows={3}
                      value={step.answers.headers ?? ''}
                      onChange={(event) => onAnswer(step.id, 'headers', event.target.value)}
                      placeholder='{"X-Trace-Id": "demo-1"}'
                    />
                  </Form.Item>
                  <Form.Item label={advancedLabel('Bearer Token', 'bearerToken')}>
                    <UiInput
                      className="text-input"
                      type="password"
                      value={step.answers.bearerToken ?? ''}
                      onChange={(event) => onAnswer(step.id, 'bearerToken', event.target.value)}
                      placeholder="eyJhbGciOi…"
                      autoComplete="new-password"
                    />
                  </Form.Item>
                  <Form.Item
                    label={advancedLabel(t('ui.designer.propertiesPanel.apiKeyName'), 'apiKeyName')}
                  >
                    <UiTextArea
                      className="text-input textarea"
                      rows={1}
                      value={step.answers.apiKeyName ?? 'X-API-Key'}
                      onChange={(event) => onAnswer(step.id, 'apiKeyName', event.target.value)}
                      placeholder="X-API-Key"
                    />
                  </Form.Item>
                  <Form.Item label={t('ui.designer.propertiesPanel.apiKeyLocation')}>
                    <Select
                      value={step.answers.apiKeyIn ?? 'header'}
                      onChange={(value) => onAnswer(step.id, 'apiKeyIn', value)}
                      options={[
                        { value: 'header', label: t('ui.designer.propertiesPanel.requestHeader') },
                        { value: 'query', label: t('ui.designer.propertiesPanel.urlParameters') },
                      ]}
                    />
                  </Form.Item>
                  <Form.Item
                    label={advancedLabel(
                      t('ui.designer.propertiesPanel.apiKeyValue'),
                      'apiKeyValue',
                    )}
                  >
                    <UiInput
                      className="text-input"
                      type="password"
                      value={step.answers.apiKeyValue ?? ''}
                      onChange={(event) => onAnswer(step.id, 'apiKeyValue', event.target.value)}
                      autoComplete="new-password"
                    />
                  </Form.Item>
                  <Form.Item
                    label={advancedLabel(
                      t('ui.designer.propertiesPanel.oauth2TokenAddress'),
                      'oauthTokenUrl',
                    )}
                  >
                    <UiTextArea
                      className="text-input textarea"
                      rows={1}
                      value={step.answers.oauthTokenUrl ?? ''}
                      onChange={(event) => onAnswer(step.id, 'oauthTokenUrl', event.target.value)}
                      placeholder="https://api.example.com/oauth/token"
                    />
                  </Form.Item>
                  <Form.Item label={advancedLabel('OAuth2 Client ID', 'oauthClientId')}>
                    <UiTextArea
                      className="text-input textarea"
                      rows={1}
                      value={step.answers.oauthClientId ?? ''}
                      onChange={(event) => onAnswer(step.id, 'oauthClientId', event.target.value)}
                      autoComplete="off"
                    />
                  </Form.Item>
                  <Form.Item label={advancedLabel('OAuth2 Client Secret', 'oauthClientSecret')}>
                    <UiInput
                      className="text-input"
                      type="password"
                      value={step.answers.oauthClientSecret ?? ''}
                      onChange={(event) =>
                        onAnswer(step.id, 'oauthClientSecret', event.target.value)
                      }
                      autoComplete="new-password"
                    />
                  </Form.Item>
                  <Form.Item
                    label={advancedLabel(
                      t('ui.designer.propertiesPanel.oauth2ScopeOptional'),
                      'oauthScope',
                    )}
                  >
                    <UiTextArea
                      className="text-input textarea"
                      rows={1}
                      value={step.answers.oauthScope ?? ''}
                      onChange={(event) => onAnswer(step.id, 'oauthScope', event.target.value)}
                      placeholder="orders.read"
                    />
                  </Form.Item>
                </Form>
              ),
            },
          ]}
        />
      ) : null}

      {action.nodeType === 'data.excel.template' ? (
        <Collapse
          size="small"
          className="http-advanced"
          items={[
            {
              key: 'template',
              label: t('ui.designer.propertiesPanel.templateOptions'),
              children: (
                <Space orientation="vertical">
                  <Checkbox
                    checked={step.answers.includeValues === 'true'}
                    onChange={(event) =>
                      onAnswer(step.id, 'includeValues', event.target.checked ? 'true' : 'false')
                    }
                  >
                    {t('ui.designer.propertiesPanel.alsoCopiesValuesAndFormulasFromTheTemplate')}
                  </Checkbox>
                  <Checkbox
                    checked={step.answers.copyLayout !== 'false'}
                    onChange={(event) =>
                      onAnswer(step.id, 'copyLayout', event.target.checked ? 'true' : 'false')
                    }
                  >
                    {t('ui.designer.propertiesPanel.copyRowHeightAndColumnWidth')}
                  </Checkbox>
                  <Checkbox
                    checked={step.answers.copyMerged !== 'false'}
                    onChange={(event) =>
                      onAnswer(step.id, 'copyMerged', event.target.checked ? 'true' : 'false')
                    }
                  >
                    {t('ui.designer.propertiesPanel.copyMergedCells')}
                  </Checkbox>
                  <Checkbox
                    checked={step.answers.copyConditional !== 'false'}
                    onChange={(event) =>
                      onAnswer(step.id, 'copyConditional', event.target.checked ? 'true' : 'false')
                    }
                  >
                    {t('ui.designer.propertiesPanel.copyConditionalFormatting')}
                  </Checkbox>
                </Space>
              ),
            },
          ]}
        />
      ) : null}

      <Collapse
        size="small"
        className="advanced-settings"
        items={[
          {
            key: 'advanced',
            label: t('ui.designer.propertiesPanel.advancedSettingsWhatToDoAfterATimeout'),
            children: (
              <Form layout="vertical" component={false}>
                <Form.Item label={t('ui.designer.propertiesPanel.waitAFewSecondsAtMost')}>
                  <UiTextArea
                    className="text-input textarea"
                    rows={1}
                    inputMode="numeric"
                    value={Math.round((step.timeoutMs ?? 0) / 1000)}
                    onChange={(event) =>
                      onStepOptions(step.id, {
                        timeoutMs: Math.max(0, Number(event.target.value) || 0) * 1000,
                      })
                    }
                  />
                </Form.Item>
                <Form.Item label={t('ui.designer.propertiesPanel.retryAttemptsAfterFailure')}>
                  <UiTextArea
                    className="text-input textarea"
                    rows={1}
                    inputMode="numeric"
                    value={step.retry ?? 0}
                    onChange={(event) =>
                      onStepOptions(step.id, {
                        retry: Math.min(10, Math.max(0, Number(event.target.value) || 0)),
                      })
                    }
                  />
                </Form.Item>
                <Form.Item label={t('ui.designer.propertiesPanel.retryIntervalSeconds')}>
                  <UiTextArea
                    className="text-input textarea"
                    rows={1}
                    inputMode="numeric"
                    value={Math.round((step.retryDelayMs ?? 0) / 1000)}
                    onChange={(event) =>
                      onStepOptions(step.id, {
                        retryDelayMs: Math.max(0, Number(event.target.value) || 0) * 1000,
                      })
                    }
                  />
                </Form.Item>
                <Form.Item label={t('ui.designer.propertiesPanel.whenRetryingStillFails')}>
                  <Select
                    value={step.onError ?? 'stop'}
                    onChange={(value) =>
                      onStepOptions(step.id, {
                        onError: value as 'stop' | 'continue' | 'skip',
                      })
                    }
                    options={[
                      { value: 'stop', label: t('ui.designer.propertiesPanel.stopTask') },
                      {
                        value: 'continue',
                        label: t('ui.designer.propertiesPanel.logTheProblemAndContinue'),
                      },
                      { value: 'skip', label: t('ui.designer.propertiesPanel.skipThisStep') },
                    ]}
                  />
                </Form.Item>
                <Form.Item
                  label={t('ui.designer.propertiesPanel.executeOnlyIfConditionsAreMetOptional')}
                >
                  <ConditionBuilder
                    key={`${step.id}-run-if`}
                    value={step.runIf ?? ''}
                    options={variableOptions}
                    onChange={(value) => onStepOptions(step.id, { runIf: value })}
                    placeholder={t('ui.designer.propertiesPanel.forExample1000')}
                  />
                </Form.Item>
                <Space orientation="vertical">
                  <Checkbox
                    checked={step.breakpoint === true}
                    onChange={(event) =>
                      onStepOptions(step.id, { breakpoint: event.target.checked })
                    }
                  >
                    {t('ui.designer.propertiesPanel.pauseHereDebugBreakpoint')}
                  </Checkbox>
                  <Checkbox
                    checked={step.disabled === true}
                    onChange={(event) => onStepOptions(step.id, { disabled: event.target.checked })}
                  >
                    {t('ui.designer.propertiesPanel.disableThisStepSkipAtRuntime')}
                  </Checkbox>
                </Space>
                <Typography.Paragraph type="secondary" style={{ marginTop: 8, marginBottom: 0 }}>
                  {t('ui.designer.propertiesPanel.text0SecondsIndicatesNoTimeoutLimitRetryingWill')}
                </Typography.Paragraph>
              </Form>
            ),
          },
        ]}
      />

      {action.nodeType === 'data.excel.read' ? (
        <ExcelSheetPreview path={step.answers.path ?? ''} sheet={step.answers.sheet} />
      ) : null}

      <div className="properties-summary">
        <div className="properties-summary-block">
          <div className="properties-summary-label">
            {t('ui.designer.propertiesPanel.willDoThis')}
          </div>
          <div className="properties-summary-value">{stepDescription(step)}</div>
        </div>
        <div className="properties-summary-block">
          <div className="properties-summary-label">{t('ui.designer.propertiesPanel.input')}</div>
          <div className="properties-summary-value">
            {ioPreview.inputs.length === 0 ? (
              <span className="properties-summary-empty">
                {t('ui.designer.propertiesPanel.noVariables')}
              </span>
            ) : (
              <Space wrap size={[6, 6]}>
                {ioPreview.inputs.map((name) => (
                  <Tag key={name}>{`{{${name}}}`}</Tag>
                ))}
              </Space>
            )}
          </div>
        </div>
        <div className="properties-summary-block">
          <div className="properties-summary-label">{t('ui.designer.propertiesPanel.output')}</div>
          <div className="properties-summary-value">
            {ioPreview.outputs.length === 0 ? (
              <span className="properties-summary-empty">
                {t('ui.designer.propertiesPanel.none')}
              </span>
            ) : (
              <Space wrap size={[6, 6]}>
                {ioPreview.outputs.map((item) => (
                  <Tag key={item.name} title={item.type}>
                    {`{{${item.name}}}`}
                  </Tag>
                ))}
              </Space>
            )}
          </div>
        </div>
      </div>

      {issues.length > 0 ? (
        <div className="properties-issues">
          <div className="properties-issues-title">
            <ExclamationCircleFilled />
            {t('ui.designer.propertiesPanel.stillNeedsToBeImproved')}
          </div>
          <ul className="properties-issues-list">
            {Array.from(
              new Map(issues.map((issue) => [`${issue.path}:${issue.message}`, issue])).values(),
            ).map((issue) => (
              <li key={`${issue.path}:${issue.message}`}>
                <button
                  type="button"
                  className="properties-issue"
                  onClick={() => focusIssue(issue)}
                >
                  {issue.message}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <Modal
        open={pendingElement !== null}
        title={t('ui.designer.propertiesPanel.saveToElementLibrary')}
        okText={t('ui.designer.propertiesPanel.save')}
        cancelText={t('ui.designer.propertiesPanel.cancel')}
        onOk={savePendingElement}
        onCancel={() => {
          setPendingElement(null);
          setPendingElementName('');
        }}
        destroyOnHidden
      >
        <Typography.Paragraph type="secondary">
          {t('ui.designer.propertiesPanel.currentPosition')}
          <Typography.Text code>
            {splitStrategyTarget(pendingElement?.target ?? '')
              .map(strategyLabel)
              .join(' → ')}
          </Typography.Text>
        </Typography.Paragraph>
        <UiTextArea
          rows={1}
          value={pendingElementName}
          onChange={(event) => setPendingElementName(event.target.value)}
          placeholder={t('ui.designer.propertiesPanel.elementName')}
          aria-label={t('ui.designer.propertiesPanel.elementName')}
        />
        <div style={{ marginTop: 12 }}>
          <ElementImageCapture
            label={t('ui.designer.propertiesPanel.takeAScreenshotAndAddAnImageTo')}
            onCapture={(dataUrl, width, height) => {
              setPendingElement((current) =>
                current ? { ...current, target: `${current.target} || image=${dataUrl}` } : current,
              );
              message.success(
                t('ui.designer.propertiesPanel.addedImageFallbackStrategy', {
                  width: width,
                  height: height,
                }),
              );
            }}
          />
        </div>
      </Modal>

      <TableTransformDialog
        open={tableDialogOpen}
        draft={draft}
        stepId={step.id}
        nodeType={action.nodeType}
        answers={step.answers ?? {}}
        runtimeVariables={previewVariables}
        onSave={(next) => onAnswers(step.id, next)}
        onClose={() => setTableDialogOpen(false)}
      />

      <Space wrap className="properties-actions">
        <UiButton
          type="button"
          className="secondary small"
          disabled={index <= 0}
          onClick={() => onMove(step.id, -1)}
        >
          {t('ui.designer.propertiesPanel.moveUp')}
        </UiButton>
        <UiButton
          type="button"
          className="secondary small"
          disabled={index >= draft.steps.length - 1}
          onClick={() => onMove(step.id, 1)}
        >
          {t('ui.designer.propertiesPanel.moveDown')}
        </UiButton>
        <UiButton type="button" className="primary small" onClick={() => onRunTo(step.id)}>
          {t('ui.designer.propertiesPanel.runToThisStep')}
        </UiButton>
        <UiButton type="button" className="secondary small" onClick={() => onDuplicate(step.id)}>
          {t('ui.designer.propertiesPanel.copy')}
        </UiButton>
        <UiButton type="button" className="danger small" onClick={() => onRemove(step.id)}>
          {t('ui.designer.propertiesPanel.delete')}
        </UiButton>
      </Space>
    </aside>
  );
}
