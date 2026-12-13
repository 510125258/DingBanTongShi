import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  App as AntdApp,
  Button,
  Descriptions,
  Drawer,
  Dropdown,
  Empty,
  List,
  Menu,
  Space,
  Tag,
  Typography,
} from 'antd';
import {
  ApartmentOutlined,
  AppstoreOutlined,
  CloudOutlined,
  CommentOutlined,
  CopyOutlined,
  DownOutlined,
  EllipsisOutlined,
  FormOutlined,
  FunctionOutlined,
  GroupOutlined,
  HistoryOutlined,
  LockOutlined,
  PictureOutlined,
  RedoOutlined,
  ScheduleOutlined,
  ThunderboltOutlined,
  UndoOutlined,
  UnlockOutlined,
} from '@ant-design/icons';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

import { BUSINESS_ACTIONS } from '@dingbantongshi/business-actions';
import { scheduleText } from '../runtime/scheduleText';
import type { Workflow } from '@dingbantongshi/workflow-schema';

import {
  fetchCloudDrafts,
  loadCloudSession,
  openDraftStream,
  pushCloudDraft,
  type CloudDraft,
} from '../cloud/cloudClient';
import { ScheduleDialog } from '../runtime/ScheduleDialog';
import {
  assessSelectorRisks,
  collectBrowserSelectorTargets,
  type SelectorHealth,
  type SelectorRisk,
} from '../runtime/selectorHealth';
import {
  addComment,
  addDraftEdge,
  addStep,
  appendGeneratedSteps,
  autoLayoutPositions,
  cloneDraft,
  containerAtPosition,
  copyStepsPayload,
  createAnnotation,
  createGroup,
  designerStepIdForNode,
  diffDrafts,
  draftMarkdown,
  duplicateStep,
  edgeAtPosition,
  insertStepIntoEdge,
  highRiskSteps,
  isLoopStep,
  isTryStep,
  loopFrame,
  issuesByStep,
  mergeCloudDraft,
  moveStep,
  moveStepPosition,
  pasteSteps,
  reconnectDraftEdge,
  removeAnnotation,
  removeComment,
  removeDraftEdge,
  removeGroup,
  removeStep,
  renameDraft,
  setDraftLock,
  stepAction,
  toggleCommentResolved,
  toWorkflow,
  tryRegionFrames,
  toWorkflowUntil,
  updateAnnotation,
  updateAnswer,
  updateDraftEdge,
  updateGroup,
  updateDraftSchedule,
  updateStep,
  validateDraft,
  type ContainerTarget,
  type DraftDiff,
  type DraftVersion,
  type StepClipboard,
  type WorkflowDraft,
} from './model';
import { ActionPalette } from './ActionPalette';
import { UiButton, UiCard, UiInput, UiTextArea } from '../ui/antd';
import { downloadDataUrl, flowPng } from './exportImage';
import { generateSteps, type GenerationResult } from './generate';
import { FlowCanvas, type FlowViewport } from './FlowCanvas';
import { PropertiesPanel } from './PropertiesPanel';
import { ElementLibraryPanel } from './ElementLibraryPanel';
import { DeviceTrialDialog } from './DeviceTrialDialog';
import { RiskDialog } from './RiskDialog';
import { RunPanel, type TrialResult } from './RunPanel';
import { saveTrialTablePreview } from './TableTransformDialog';
import { analyzeVariables } from './variableAnalysis';
import { loadRuntimePreview, saveRuntimePreview } from './runtimePreviewStore';
import { VariableLibraryPopover } from './VariableLibraryPopover';
import { VariablesPanel } from './VariablesPanel';
import { t, tData } from '../i18n';

interface DesignerPageProps {
  draft: WorkflowDraft;
  versions: DraftVersion[];
  workflowLibrary: Record<string, Workflow>;
  onOpenSubflow: (workflowId: string) => void;
  onDraftChange: (draft: WorkflowDraft) => void;
  onSave: (draft: WorkflowDraft) => void;
  onPublish: (draft: WorkflowDraft) => void;
  onRollback: (version: number) => void;
}

export function DesignerPage({
  draft,
  versions,
  workflowLibrary,
  onOpenSubflow,
  onDraftChange,
  onSave,
  onPublish,
  onRollback,
}: DesignerPageProps) {
  const { message: toast, modal } = AntdApp.useApp();
  const [selectedStepId, setSelectedStepId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [selectedAnnotationId, setSelectedAnnotationId] = useState<string | null>(null);
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [elementsOpen, setElementsOpen] = useState(false);
  const [diffVersion, setDiffVersion] = useState<DraftVersion | null>(null);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [commentText, setCommentText] = useState('');
  const [message, setMessage] = useState('');
  const [trial, setTrial] = useState<TrialResult | null>(null);
  const [trialError, setTrialError] = useState<string | null>(null);
  const [deviceTrialOpen, setDeviceTrialOpen] = useState(false);
  const [liveVariables, setLiveVariables] = useState<Record<string, unknown> | null>(null);
  const [trialStepMode, setTrialStepMode] = useState(false);
  const [running, setRunning] = useState(false);
  const [liveStatuses, setLiveStatuses] = useState<
    Record<string, 'running' | 'success' | 'failed' | 'skipped'>
  >({});
  const liveWorkflowId = useRef<string | null>(null);
  const trialRunId = useRef<string | null>(null);
  const trialCancelled = useRef(false);
  const [riskOpen, setRiskOpen] = useState(false);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [variablesOpen, setVariablesOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [generateOpen, setGenerateOpen] = useState(false);
  const [generateText, setGenerateText] = useState('');
  const [generated, setGenerated] = useState<GenerationResult | null>(null);
  const [aiGenerating, setAiGenerating] = useState(false);
  const [cloudOpen, setCloudOpen] = useState(false);
  const [cloudBusy, setCloudBusy] = useState(false);
  const [cloudRemote, setCloudRemote] = useState<CloudDraft | null>(null);
  const [cloudError, setCloudError] = useState('');
  const [contextMenu, setContextMenu] = useState<{
    stepId?: string;
    x: number;
    y: number;
  } | null>(null);
  const undoStack = useRef<WorkflowDraft[]>([]);
  const redoStack = useRef<WorkflowDraft[]>([]);
  const draftRef = useRef(draft);
  const lastCommit = useRef<{ key: string; at: number } | null>(null);
  const flowRef = useRef<FlowViewport | null>(null);
  const clipboardRef = useRef<StepClipboard | null>(null);
  const trialActionRef = useRef<() => void>(() => {});
  draftRef.current = draft;

  function commit(next: WorkflowDraft, coalesceKey?: string, force = false): void {
    if (next === draftRef.current) {
      return;
    }
    if (draftRef.current.lock && !force) {
      setMessage(
        t('ui.designer.designerPage.theProcessIsLockedByUnlockItBefore', {
          owner: draftRef.current.lock.owner,
        }),
      );
      return;
    }
    const nowMs = Date.now();
    const shouldCoalesce =
      coalesceKey && lastCommit.current?.key === coalesceKey && nowMs - lastCommit.current.at < 700;
    if (!shouldCoalesce) {
      undoStack.current.push(cloneDraft(draftRef.current));
      if (undoStack.current.length > 60) {
        undoStack.current.shift();
      }
      redoStack.current = [];
    }
    lastCommit.current = coalesceKey ? { key: coalesceKey, at: nowMs } : null;
    onDraftChange(next);
  }

  function undo(): void {
    if (draftRef.current.lock) {
      setMessage(t('ui.designer.designerPage.theProcessIsLockedAndCannotBeUndone'));
      return;
    }
    const previous = undoStack.current.pop();
    if (!previous) {
      return;
    }
    redoStack.current.push(cloneDraft(draftRef.current));
    lastCommit.current = null;
    onDraftChange(previous);
    setMessage(t('ui.designer.designerPage.previousStepHasBeenUndone'));
  }

  function redo(): void {
    if (draftRef.current.lock) {
      setMessage(t('ui.designer.designerPage.theProcessIsLockedAndCannotBeRedone'));
      return;
    }
    const next = redoStack.current.pop();
    if (!next) {
      return;
    }
    undoStack.current.push(cloneDraft(draftRef.current));
    lastCommit.current = null;
    onDraftChange(next);
    setMessage(t('ui.designer.designerPage.hasBeenRedone'));
  }

  useEffect(() => {
    if (!message) return;
    toast.info(message);
    setMessage('');
  }, [message, toast]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent): void {
      if (!(event.ctrlKey || event.metaKey)) {
        return;
      }
      const target = event.target as HTMLElement | null;
      if (
        target?.closest(
          'input, textarea, select, [contenteditable="true"], [contenteditable=""], [role="textbox"], [role="combobox"], [role="searchbox"]',
        )
      ) {
        return;
      }
      const inCanvas = Boolean(target?.closest('.designer-canvas'));
      if (!inCanvas && target?.closest('button, a[href], [role="button"], [role="menuitem"]')) {
        return;
      }
      const selection = window.getSelection();
      const hasTextSelection = Boolean(
        selection && !selection.isCollapsed && selection.toString().trim(),
      );
      if (hasTextSelection && ['c', 'v', 'x'].includes(event.key.toLowerCase())) {
        return;
      }
      if (event.key.toLowerCase() === 'z' && !event.shiftKey) {
        event.preventDefault();
        undo();
      } else if (
        (event.key.toLowerCase() === 'z' && event.shiftKey) ||
        event.key.toLowerCase() === 'y'
      ) {
        event.preventDefault();
        redo();
      } else if (event.key.toLowerCase() === 'c') {
        const ids = flowRef.current?.getSelectedNodeIds() ?? [];
        const payload = copyStepsPayload(draftRef.current, ids);
        if (payload.steps.length > 0) {
          event.preventDefault();
          clipboardRef.current = payload;
          setMessage(t('ui.designer.designerPage.copiedSteps', { length: payload.steps.length }));
        }
      } else if (event.key.toLowerCase() === 'v') {
        if (!clipboardRef.current) {
          return;
        }
        event.preventDefault();
        const pasted = pasteSteps(draftRef.current, clipboardRef.current);
        commit(pasted.draft);
        selectStep(pasted.stepIds[0] ?? null);
        setMessage(
          t('ui.designer.designerPage.pastedStepsYouCanContinueConnectingOrDragging', {
            length: pasted.stepIds.length,
          }),
        );
      } else if (event.key.toLowerCase() === 's') {
        event.preventDefault();
        onSave(draftRef.current);
        setMessage(t('ui.designer.designerPage.theDraftHasBeenSavedToThisComputer'));
      } else if (event.key === 'Enter') {
        event.preventDefault();
        trialActionRef.current();
      } else if (event.key.toLowerCase() === 'f' || event.key.toLowerCase() === 'k') {
        event.preventDefault();
        document.getElementById('action-search')?.focus();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    const session = loadCloudSession();
    if (!session) {
      setCloudRemote(null);
      return;
    }
    let active = true;
    const poll = async (): Promise<void> => {
      try {
        const list = await fetchCloudDrafts(session);
        if (!active) {
          return;
        }
        setCloudRemote(list.items.find((item) => item.id === draftRef.current.id) ?? null);
        setCloudError('');
      } catch (cause) {
        if (active) {
          setCloudError(
            t('ui.designer.designerPage.cloudCollaborationConnectionFailed', {
              value: String(cause),
            }),
          );
        }
      }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 60_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [draft.id, cloudOpen]);

  useEffect(() => {
    const session = loadCloudSession();
    if (!session) {
      return;
    }
    const controller = new AbortController();
    let active = true;
    let retryTimer: number | undefined;
    const connect = async (): Promise<void> => {
      while (active) {
        try {
          await openDraftStream(
            session,
            (remote) => {
              if (!active || remote.id !== draftRef.current.id) {
                return;
              }
              setCloudRemote(remote);
              setCloudError('');
            },
            controller.signal,
          );
        } catch {
          // Polling remains as a fallback while the stream reconnects.
        }
        if (!active) {
          return;
        }
        await new Promise<void>((resolve) => {
          retryTimer = window.setTimeout(resolve, 3000);
        });
      }
    };
    void connect();
    return () => {
      active = false;
      controller.abort();
      if (retryTimer !== undefined) {
        window.clearTimeout(retryTimer);
      }
    };
  }, [draft.id, cloudOpen]);

  useEffect(() => {
    if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) {
      return;
    }
    let unlisten: (() => void) | undefined;
    void listen<{
      type: string;
      workflowId?: string;
      nodeId?: string;
      status?: 'running' | 'success' | 'failed' | 'skipped';
      variables?: Record<string, unknown>;
    }>('dingbantongshi-run-progress', (event) => {
      const { type, workflowId, nodeId, status, variables } = event.payload;
      if (!workflowId || !nodeId || workflowId !== liveWorkflowId.current) {
        return;
      }
      if (type === 'step-finish' && variables) {
        setLiveVariables(variables);
      }
      const canvasStepId = designerStepIdForNode(draftRef.current.steps, nodeId);
      if (!canvasStepId) {
        return;
      }
      if (type === 'step-start') {
        setLiveStatuses((current) => ({ ...current, [canvasStepId]: 'running' }));
      } else if (type === 'step-finish' && status && status !== 'running') {
        setLiveStatuses((current) => ({ ...current, [canvasStepId]: status }));
      }
    })
      .then((stop) => {
        unlisten = stop;
      })
      .catch(() => {
        // Progress events are only available in the packaged desktop app.
      });
    return () => {
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    if (!contextMenu) {
      return;
    }
    const close = (): void => setContextMenu(null);
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [contextMenu]);

  const validation = useMemo(() => validateDraft(draft), [draft]);
  const variableAnalysis = useMemo(() => analyzeVariables(draft), [draft]);
  const persistedRuntime = useMemo(() => loadRuntimePreview(draft.id), [draft.id, trial]);
  const previewRuntime = liveVariables ?? trial?.variables ?? persistedRuntime;
  const groupedIssues = useMemo(
    () => issuesByStep(draft, validation.issues),
    [draft, validation.issues],
  );
  const errorCounts = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(groupedIssues).map(([stepId, issues]) => [stepId, issues.length]),
      ),
    [groupedIssues],
  );
  const selectedStep = draft.steps.find((step) => step.id === selectedStepId) ?? null;
  const selectedEdge = (draft.edges ?? []).find((edge) => edge.id === selectedEdgeId) ?? null;
  const selectedAnnotation =
    (draft.annotations ?? []).find((annotation) => annotation.id === selectedAnnotationId) ?? null;
  const selectedGroup = (draft.groups ?? []).find((group) => group.id === selectedGroupId) ?? null;
  const hasMobileSteps = useMemo(
    () => draft.steps.some((step) => stepAction(step).nodeType.startsWith('mobile.')),
    [draft.steps],
  );
  const risks = highRiskSteps(draft);
  const locked = Boolean(draft.lock);
  const openCommentCount = (draft.comments ?? []).filter((comment) => !comment.resolved).length;
  const stepStatuses = useMemo<Record<string, 'running' | 'success' | 'failed' | 'skipped'>>(() => {
    const statuses: Record<string, 'running' | 'success' | 'failed' | 'skipped'> = {
      ...liveStatuses,
    };
    for (const step of trial?.steps ?? []) {
      const canvasStepId = designerStepIdForNode(draft.steps, step.nodeId) ?? step.nodeId;
      statuses[canvasStepId] = step.status;
    }
    return statuses;
  }, [trial, liveStatuses, draft.steps]);

  useEffect(() => {
    if (selectedStepId && !draft.steps.some((step) => step.id === selectedStepId)) {
      setSelectedStepId(null);
    }
  }, [draft.steps, selectedStepId]);

  useEffect(() => {
    if (
      selectedAnnotationId &&
      !(draft.annotations ?? []).some((annotation) => annotation.id === selectedAnnotationId)
    ) {
      setSelectedAnnotationId(null);
    }
  }, [draft.annotations, selectedAnnotationId]);

  useEffect(() => {
    if (selectedGroupId && !(draft.groups ?? []).some((group) => group.id === selectedGroupId)) {
      setSelectedGroupId(null);
    }
  }, [draft.groups, selectedGroupId]);

  function selectStep(stepId: string | null): void {
    setSelectedStepId(stepId);
    setSelectedEdgeId(null);
    setSelectedAnnotationId(null);
    setSelectedGroupId(null);
  }

  function selectEdge(edgeId: string): void {
    setSelectedEdgeId(edgeId);
    setSelectedStepId(null);
    setSelectedAnnotationId(null);
    setSelectedGroupId(null);
  }

  function selectAnnotation(annotationId: string | null): void {
    setSelectedAnnotationId(annotationId);
    setSelectedStepId(null);
    setSelectedEdgeId(null);
    setSelectedGroupId(null);
  }

  function selectGroup(groupId: string | null): void {
    setSelectedGroupId(groupId);
    setSelectedStepId(null);
    setSelectedEdgeId(null);
    setSelectedAnnotationId(null);
  }

  function addAction(
    actionId: string,
    position?: { x: number; y: number },
    targetOverride?: ContainerTarget | null,
  ): void {
    const selectedTarget: ContainerTarget | undefined = selectedStep
      ? selectedStep.tryId && selectedStep.tryRegion
        ? { kind: 'try', id: selectedStep.tryId, region: selectedStep.tryRegion }
        : isTryStep(selectedStep)
          ? { kind: 'try', id: selectedStep.id, region: 'try' }
          : selectedStep.loopId
            ? { kind: 'loop', id: selectedStep.loopId }
            : isLoopStep(selectedStep)
              ? { kind: 'loop', id: selectedStep.id }
              : undefined
      : undefined;
    const centerTarget =
      targetOverride === undefined && !selectedTarget
        ? containerAtPosition(draft, flowRef.current?.centerFlowPosition() ?? { x: 0, y: 0 })
        : undefined;
    const target =
      targetOverride === null ? undefined : (targetOverride ?? selectedTarget ?? centerTarget);
    const next = addStep(
      draft,
      actionId,
      undefined,
      target?.kind === 'try'
        ? { tryTarget: { tryId: target.id, region: target.region }, position }
        : { loopId: target?.kind === 'loop' ? target.id : undefined, position },
    );
    const newStepId = next.steps[next.steps.length - 1]?.id;
    const withLaunchVariable =
      actionId === 'desktop-launch-app' && !next.variables?.windowTitle
        ? {
            ...next,
            variables: {
              ...(next.variables ?? {}),
              windowTitle: { type: 'string' as const, value: '' },
            },
          }
        : next;
    commit(withLaunchVariable);
    selectStep(newStepId ?? null);
    if (target?.kind === 'loop') {
      setMessage(t('ui.designer.designerPage.addedToTheBodyOfTheLoopThe'));
    } else if (target?.kind === 'try') {
      const label =
        target.region === 'try'
          ? t('ui.designer.designerPage.trySection')
          : target.region === 'catch'
            ? t('ui.designer.designerPage.executeOnErrorArea')
            : t('ui.designer.designerPage.lastExecutionArea');
      setMessage(t('ui.designer.designerPage.addedToExceptionHandling', { label: label }));
    }
  }

  function handleAddAnnotation(): void {
    const center = flowRef.current?.centerFlowPosition() ?? { x: 0, y: 0 };
    const annotation = createAnnotation({ x: center.x + 40, y: center.y - 40 });
    commit({ ...draft, annotations: [...(draft.annotations ?? []), annotation] });
    selectAnnotation(annotation.id);
    setMessage(t('ui.designer.designerPage.canvasAnnotationHasBeenAddedAndTheDescription'));
  }

  function handleAddGroup(): void {
    const center = flowRef.current?.centerFlowPosition() ?? { x: 0, y: 0 };
    const selectedIds = flowRef.current?.getSelectedNodeIds() ?? [];
    let bounds =
      selectedIds.length > 0 ? (flowRef.current?.getNodeBounds(selectedIds) ?? null) : null;
    if (bounds) {
      const include = (frame: { x: number; y: number; width: number; height: number }) => {
        const left = Math.min(bounds!.x, frame.x);
        const top = Math.min(bounds!.y, frame.y);
        const right = Math.max(bounds!.x + bounds!.width, frame.x + frame.width);
        const bottom = Math.max(bounds!.y + bounds!.height, frame.y + frame.height);
        bounds = { x: left, y: top, width: right - left, height: bottom - top };
      };
      for (const stepId of selectedIds) {
        const step = draft.steps.find((item) => item.id === stepId);
        if (!step) continue;
        if (isLoopStep(step)) {
          include(loopFrame(draft, stepId));
        } else if (isTryStep(step)) {
          tryRegionFrames(draft, stepId).forEach(include);
        }
      }
    }
    const group = bounds
      ? createGroup(
          { x: bounds.x - 24, y: bounds.y - 56 },
          {
            width: Math.max(320, bounds.width + 48),
            height: Math.max(220, bounds.height + 80),
          },
        )
      : createGroup({ x: center.x - 260, y: center.y - 120 });
    commit({ ...draft, groups: [...(draft.groups ?? []), group] });
    selectGroup(group.id);
    setMessage(
      selectedIds.length > 0
        ? t('ui.designer.designerPage.groupingStepsHasBeenAdded', { count: selectedIds.length })
        : t('ui.designer.designerPage.groupingHasBeenAddedAndCanBeDragged'),
    );
  }

  function handleMoveAnnotation(annotationId: string, position: { x: number; y: number }): void {
    commit(
      updateAnnotation(draft, annotationId, { position }),
      `annotation-position:${annotationId}`,
    );
  }

  function handleMoveGroup(groupId: string, position: { x: number; y: number }): void {
    const current = draftRef.current;
    const group = (current.groups ?? []).find((item) => item.id === groupId);
    if (!group) return;
    const dx = position.x - group.position.x;
    const dy = position.y - group.position.y;
    let next = updateGroup(current, groupId, { position });
    if (dx !== 0 || dy !== 0) {
      for (const step of current.steps) {
        const stepPosition = current.positions?.[step.id];
        if (!stepPosition) continue;
        const centerX = stepPosition.x + 150;
        const centerY = stepPosition.y + 60;
        const inside =
          centerX >= group.position.x &&
          centerX <= group.position.x + group.width &&
          centerY >= group.position.y &&
          centerY <= group.position.y + group.height;
        if (inside) {
          next = moveStepPosition(next, step.id, {
            x: stepPosition.x + dx,
            y: stepPosition.y + dy,
          });
        }
      }
    }
    commit(next, `group-position:${groupId}`);
  }

  function handleDeleteNodes(nodes: Array<{ id: string; type: string }>): void {
    let next = draft;
    const removedSteps: string[] = [];
    for (const node of nodes) {
      if (node.type === 'annotation') {
        next = removeAnnotation(next, node.id);
      } else if (node.type === 'group') {
        next = removeGroup(next, node.id);
      } else {
        next = removeStep(next, node.id);
        removedSteps.push(node.id);
      }
    }
    commit(next);
    if (selectedStepId && removedSteps.includes(selectedStepId)) {
      setSelectedStepId(null);
    }
    if (selectedAnnotationId && nodes.some((node) => node.id === selectedAnnotationId)) {
      setSelectedAnnotationId(null);
    }
    if (selectedGroupId && nodes.some((node) => node.id === selectedGroupId)) {
      setSelectedGroupId(null);
    }
    if (nodes.length > 0) {
      setMessage(t('ui.designer.designerPage.deletedCanvasElements', { length: nodes.length }));
    }
  }

  function handleDuplicate(stepId: string): void {
    const next = duplicateStep(draft, stepId);
    commit(next);
    const index = next.steps.findIndex((step) => step.id === stepId);
    setSelectedStepId(next.steps[index + 1]?.id ?? stepId);
    setMessage(t('ui.designer.designerPage.theStepHasBeenCopiedAndCanBe'));
  }

  function handleRemove(stepId: string): void {
    commit(removeStep(draft, stepId));
    if (selectedStepId === stepId) {
      setSelectedStepId(null);
    }
    setMessage(t('ui.designer.designerPage.stepDeleted'));
  }

  function handleMove(stepId: string, offset: number): void {
    commit(moveStep(draft, stepId, offset));
  }

  function handleMoveNode(stepId: string, position: { x: number; y: number }): void {
    commit(moveStepPosition(draft, stepId, position), `position:${stepId}`);
  }

  function handleAutoLayout(): void {
    commit({
      ...draft,
      positions: autoLayoutPositions(draft),
    });
    setMessage(t('ui.designer.designerPage.theCanvasHasBeenOrganizedInOrderOf'));
  }

  function handleConnect(from: string, to: string, condition?: string): void {
    commit(addDraftEdge(draft, from, to, condition));
    setMessage(t('ui.designer.designerPage.connectionAdded'));
  }

  function handleReconnect(from: string, to: string, edgeId: string, condition?: string): void {
    commit(reconnectDraftEdge(draftRef.current, edgeId, from, to, condition));
    setSelectedEdgeId(edgeId);
    setMessage(t('ui.designer.designerPage.theWireHasBeenChangedToTheNew'));
  }

  function handleDeleteEdges(edgeIds: string[]): void {
    let next = draft;
    for (const edgeId of edgeIds) {
      next = removeDraftEdge(next, edgeId);
    }
    commit(next);
    setMessage(t('ui.designer.designerPage.deletedConnections', { length: edgeIds.length }));
  }

  function handleToggle(stepId: string): void {
    const step = draft.steps.find((item) => item.id === stepId);
    if (step) {
      commit(updateStep(draft, stepId, { collapsed: !step.collapsed }));
    }
  }

  async function handlePublish(): Promise<void> {
    if (!validation.valid) {
      setMessage(
        t('ui.designer.designerPage.issuesRemainToBeResolvedBeforePublishing', {
          length: validation.issues.length,
        }),
      );
      return;
    }
    const publish = (): void => {
      onPublish(draft);
      setMessage(t('ui.designer.designerPage.aNewVersionHasBeenReleasedAndCan'));
    };
    let risks: SelectorRisk[];
    try {
      const health = await invoke<SelectorHealth>('get_selector_health');
      risks = assessSelectorRisks(
        collectBrowserSelectorTargets(toWorkflow(draft).nodes),
        health.entries,
      );
    } catch {
      risks = [];
    }
    if (risks.length === 0) {
      publish();
      return;
    }
    modal.confirm({
      title: t('ui.designer.designerPage.selectorHealthCheckTitle'),
      width: 560,
      content: (
        <div>
          <Typography.Paragraph>
            {t('ui.designer.designerPage.selectorHealthCheckIntro')}
          </Typography.Paragraph>
          <ul className="selector-health-risk-list">
            {risks.slice(0, 8).map((risk) => (
              <li key={`${risk.target}\u0000${risk.strategy}`}>
                {t('ui.designer.designerPage.selectorHealthCheckItem', {
                  target: risk.target.slice(0, 80),
                  strategy: risk.strategy,
                  rate: Math.round(risk.successRate * 100),
                  attempts: risk.attempts,
                })}
              </li>
            ))}
          </ul>
        </div>
      ),
      okText: t('ui.designer.designerPage.publishAnyway'),
      cancelText: t('ui.designer.designerPage.returnToEdit'),
      onOk: publish,
    });
  }

  async function handleCopyDescription(): Promise<void> {
    const text = draftMarkdown(draft);
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const textarea = document.createElement('textarea');
        textarea.value = text;
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        textarea.remove();
      }
      setMessage(t('ui.designer.designerPage.theProcessDescriptionHasBeenCopiedToThe'));
    } catch (cause) {
      setMessage(
        t('ui.designer.designerPage.failedToCopyProcessDescription', { value: String(cause) }),
      );
    }
  }

  async function handleExportImage(): Promise<void> {
    setExporting(true);
    try {
      const { dataUrl } = await flowPng(draftRef.current);
      const fileName = `dingbantongshi-flow-${Date.now()}`;
      if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
        const pngBase64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
        const path = await invoke<string>('save_flow_image', {
          fileName,
          pngBase64,
        });
        setMessage(t('ui.designer.designerPage.canvasImageExportedTo', { path: path }));
      } else {
        downloadDataUrl(dataUrl, `${fileName}.png`);
        setMessage(t('ui.designer.designerPage.canvasImageDownloaded'));
      }
    } catch (cause) {
      setMessage(t('ui.designer.designerPage.failedToExportCanvasImage', { value: String(cause) }));
    } finally {
      setExporting(false);
    }
  }

  function draftPayload(source: WorkflowDraft): Record<string, unknown> {
    const payload = { ...source } as Record<string, unknown>;
    delete payload.cloudVersion;
    delete payload.cloudSyncedAt;
    return payload;
  }

  async function handleCloudPull(): Promise<void> {
    const session = loadCloudSession();
    if (!session) {
      setCloudError(t('ui.designer.designerPage.notConnectedToTheCloudYetPleaseActivate'));
      return;
    }
    setCloudBusy(true);
    setCloudError('');
    try {
      const list = await fetchCloudDrafts(session);
      const remote = list.items.find((item) => item.id === draftRef.current.id) ?? null;
      setCloudRemote(remote);
      if (!remote) {
        setMessage(t('ui.designer.designerPage.thereIsNoSuchProcessInTheCloud'));
        return;
      }
      const payload = remote.payload as unknown as WorkflowDraft;
      if (!payload || !Array.isArray(payload.steps)) {
        setCloudError(t('ui.designer.designerPage.theCloudDraftFormatIsInvalidAndOverwriting'));
        return;
      }
      onDraftChange({
        ...payload,
        id: draftRef.current.id,
        updatedAt: remote.updatedAt,
        cloudVersion: remote.version,
        cloudSyncedAt: remote.updatedAt,
      });
      setMessage(
        t('ui.designer.designerPage.pulledCloudVUpdatedBy', {
          version: remote.version,
          updatedBy: remote.updatedBy,
        }),
      );
    } catch (cause) {
      setCloudError(t('ui.designer.designerPage.failedToPullCloudDraft', { value: String(cause) }));
    } finally {
      setCloudBusy(false);
    }
  }

  async function handleCloudPush(force = false, merge = false): Promise<void> {
    const session = loadCloudSession();
    if (!session) {
      setCloudError(t('ui.designer.designerPage.notConnectedToTheCloudYetPleaseActivate'));
      return;
    }
    let source = draftRef.current;
    if (merge && cloudRemote) {
      const remotePayload = cloudRemote.payload as unknown as WorkflowDraft;
      if (remotePayload && Array.isArray(remotePayload.steps)) {
        source = mergeCloudDraft(source, remotePayload);
      }
    }
    const baseVersion =
      force && cloudRemote ? cloudRemote.version : (draftRef.current.cloudVersion ?? 0);
    setCloudBusy(true);
    setCloudError('');
    try {
      const result = await pushCloudDraft(
        session,
        { id: source.id, name: source.name, payload: draftPayload(source) },
        baseVersion,
      );
      if (result.conflict) {
        setCloudRemote(result.draft);
        setMessage(
          result.draft
            ? t('ui.designer.designerPage.cloudAlreadyHasVUpdatedByChooseTo', {
                version: result.draft.version,
                updatedBy: result.draft.updatedBy,
              })
            : t('ui.designer.designerPage.theCloudDraftHasBeenDeletedAndCan'),
        );
        return;
      }
      onDraftChange({
        ...source,
        cloudVersion: result.draft.version,
        cloudSyncedAt: result.draft.updatedAt,
      });
      setCloudRemote(result.draft);
      setMessage(t('ui.designer.designerPage.syncedToCloudV', { version: result.draft.version }));
    } catch (cause) {
      setCloudError(
        t('ui.designer.designerPage.failedToUploadCloudDraft', { value: String(cause) }),
      );
    } finally {
      setCloudBusy(false);
    }
  }

  function handleContextCopy(stepId: string): void {
    const payload = copyStepsPayload(draftRef.current, [stepId]);
    if (payload.steps.length > 0) {
      clipboardRef.current = payload;
      setMessage(t('ui.designer.designerPage.theStepsHaveBeenCopiedAndCanBe'));
    }
    setContextMenu(null);
  }

  function handleContextPaste(): void {
    if (!clipboardRef.current) {
      setMessage(t('ui.designer.designerPage.thereIsNoCopyStepInTheClipboard'));
      setContextMenu(null);
      return;
    }
    const pasted = pasteSteps(draftRef.current, clipboardRef.current);
    commit(pasted.draft);
    selectStep(pasted.stepIds[0] ?? null);
    setMessage(t('ui.designer.designerPage.pastedSteps', { length: pasted.stepIds.length }));
    setContextMenu(null);
  }

  function handleGenerateSteps(): void {
    const result = generateSteps(generateText);
    setGenerated(result);
    if (result.steps.length === 0) {
      setMessage(t('ui.designer.designerPage.noStepsThatCanBeAddedAreIdentified'));
    }
  }

  async function handleAiGenerateSteps(): Promise<void> {
    if (!generateText.trim() || aiGenerating) {
      return;
    }
    setAiGenerating(true);
    setMessage('');
    try {
      const result = await invoke<{
        steps: Array<{
          actionId: string;
          answers: Record<string, string>;
          source: string;
        }>;
        warnings: string[];
      }>('generate_workflow_steps', { description: generateText });
      setGenerated({
        steps: result.steps.map((step) => ({
          actionId: step.actionId,
          answers: step.answers,
          source: step.source,
        })),
        warnings: result.warnings,
      });
      setMessage(
        result.steps.length > 0
          ? t('ui.designer.designerPage.aiGeneratedStepsReviewThemBeforeInsertingInto', {
              length: result.steps.length,
            })
          : t('ui.designer.designerPage.theAiGeneratedNoUsableStepsPleaseSee'),
      );
    } catch (cause) {
      setMessage(t('ui.designer.designerPage.aiGenerationFailed', { value: String(cause) }));
    } finally {
      setAiGenerating(false);
    }
  }

  function handleInsertGenerated(): void {
    const steps = generated?.steps ?? [];
    if (steps.length === 0) {
      setMessage(t('ui.designer.designerPage.firstClickRecognitionStepToConfirmThatThe'));
      return;
    }
    if (draftRef.current.lock) {
      setMessage(
        t('ui.designer.designerPage.theFlowIsLockedByUnlockItBefore', {
          owner: draftRef.current.lock.owner,
        }),
      );
      return;
    }
    const next = appendGeneratedSteps(draftRef.current, steps).draft;
    commit(next, undefined, true);
    setMessage(
      t('ui.designer.designerPage.generatedStepsFromTheTextCheckTheParameters', {
        length: steps.length,
      }),
    );
    setGenerateOpen(false);
    setGenerated(null);
  }

  function handleAddComment(): void {
    const text = commentText.trim();
    if (!text) {
      setMessage(t('ui.designer.designerPage.writeACommentFirst'));
      return;
    }
    commit(
      addComment(draftRef.current, text, {
        stepId: selectedStepId ?? undefined,
        edgeId: selectedEdgeId ?? undefined,
      }),
      undefined,
      true,
    );
    setCommentText('');
  }

  function handleToggleLock(): void {
    const locked = Boolean(draftRef.current.lock);
    commit(
      setDraftLock(draftRef.current, locked ? null : t('ui.designer.designerPage.localUser')),
      undefined,
      true,
    );
    // Locking already shows the persistent lock banner, so avoid a duplicate message.
    setMessage(locked ? t('ui.designer.designerPage.unlockedForEditing') : '');
  }

  function handleTrial(stepMode = false): void {
    setTrialStepMode(stepMode);
    if (draft.steps.length === 0) {
      setMessage(t('ui.designer.designerPage.startByAddingAtLeastOneStep'));
      return;
    }
    if (!validation.valid) {
      setMessage(
        t('ui.designer.designerPage.issuesRemainBeforeYouCanTestRun', {
          length: validation.issues.length,
        }),
      );
      return;
    }
    const proceed = (): void => {
      if (risks.length > 0) {
        setRiskOpen(true);
        return;
      }
      void runTrial(undefined, stepMode);
    };
    const variableIssues = [...variableAnalysis.undefined, ...variableAnalysis.typeMismatches];
    if (variableIssues.length > 0) {
      modal.confirm({
        title: t('ui.designer.variableAnalysis.warningTitle', {
          count: variableIssues.length,
        }),
        content: (
          <div>
            {variableIssues.slice(0, 5).map((issue, index) => (
              <div key={`${issue.kind}:${issue.variable}:${index}`}>{issue.message}</div>
            ))}
            {variableIssues.length > 5 ? (
              <div>
                {t('ui.designer.variableAnalysis.warningMore', {
                  count: variableIssues.length - 5,
                })}
              </div>
            ) : null}
          </div>
        ),
        okText: t('ui.designer.variableAnalysis.continue'),
        cancelText: t('common.cancel'),
        onOk: proceed,
      });
      return;
    }
    proceed();
  }
  trialActionRef.current = () => handleTrial();

  function openDeviceTrial(): void {
    if (risks.length > 0) {
      modal.confirm({
        title: t('ui.designer.deviceTrial.button'),
        content: t('ui.designer.deviceTrial.riskConfirm'),
        okText: t('ui.designer.designerPage.continueRunning'),
        cancelText: t('ui.designer.designerPage.cancel'),
        onOk: () => setDeviceTrialOpen(true),
      });
      return;
    }
    setDeviceTrialOpen(true);
  }

  function handleRunTo(stepId: string): void {
    const target = draft.steps.find((step) => step.id === stepId);
    if (!target) {
      return;
    }
    if (risks.length > 0) {
      modal.confirm({
        title: t('ui.designer.designerPage.runTo', { title: target.title }),
        content: t('ui.designer.designerPage.thePreviousStepsArePerformedIncludingActionsThat'),
        okText: t('ui.designer.designerPage.continueRunning'),
        cancelText: t('ui.designer.designerPage.cancel'),
        onOk: () => runTrial(toWorkflowUntil(draft, stepId), false),
      });
      return;
    }
    void runTrial(toWorkflowUntil(draft, stepId), false);
  }

  function stopTrial(): void {
    const runId = trialRunId.current;
    if (!runId) {
      return;
    }
    trialCancelled.current = true;
    setMessage(t('ui.designer.designerPage.stoppingTestRun'));
    void invoke<boolean>('cancel_run', { clientRunId: runId })
      .then((stopped) => {
        if (!stopped) {
          trialCancelled.current = false;
          setMessage(t('ui.designer.designerPage.testRunEnded'));
        }
      })
      .catch((cause: unknown) => {
        trialCancelled.current = false;
        setTrialError(t('ui.designer.designerPage.failedToStopTestRun', { value: String(cause) }));
      });
  }

  async function runTrial(workflow = toWorkflow(draft), stepMode = trialStepMode): Promise<void> {
    setRiskOpen(false);
    setRunning(true);
    setTrial(null);
    setTrialError(null);
    setMessage('');
    setLiveStatuses({});
    setLiveVariables(null);
    liveWorkflowId.current = workflow.workflowId;
    const runId = `trial-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    trialRunId.current = runId;
    trialCancelled.current = false;

    try {
      const library = { ...workflowLibrary, [workflow.workflowId]: workflow };
      const text = await invoke<string>('run_workflow', {
        workflowJson: JSON.stringify(workflow),
        workflowLibraryJson: JSON.stringify(library),
        pauseOnBreakpoints: true,
        debugStepMode: stepMode,
        // The workflow controls the browser lifecycle via open/close nodes.
        keepBrowserOpen: true,
        clientRunId: runId,
      });
      const result = JSON.parse(text) as TrialResult;
      setTrial(result);
      saveTrialTablePreview(workflow.workflowId, result.variables);
      saveRuntimePreview(workflow.workflowId, result.variables);
    } catch (cause) {
      if (trialCancelled.current) {
        setMessage(t('ui.designer.designerPage.testRunStopped'));
      } else {
        setTrialError(
          t('ui.designer.designerPage.testRunDidNotComplete', { value: String(cause) }),
        );
      }
    } finally {
      trialRunId.current = null;
      trialCancelled.current = false;
      const finishedWorkflowId = workflow.workflowId;
      window.setTimeout(() => {
        if (liveWorkflowId.current === finishedWorkflowId) {
          liveWorkflowId.current = null;
        }
      }, 1500);
      setRunning(false);
    }
  }

  const issuesForSelected = selectedStep ? (groupedIssues[selectedStep.id] ?? []) : [];
  const draftNameWidth = Math.min(420, Math.max(120, draft.name.length * 19 + 28));

  return (
    <div className="designer-page">
      <header className="designer-head">
        <div className="designer-head-main">
          <div className="designer-title">
            <UiInput
              className="draft-name"
              style={{ width: draftNameWidth }}
              value={draft.name}
              onChange={(event) => commit(renameDraft(draft, event.target.value), 'draft-name')}
              aria-label={t('ui.designer.designerPage.taskName')}
            />
            <div className="designer-meta">
              <Tag color={draft.status === 'enabled' ? 'blue' : 'default'}>
                {draft.status === 'enabled'
                  ? t('ui.designer.designerPage.publishedV', { version: draft.version })
                  : t('ui.designer.designerPage.draft')}
              </Tag>
              <Tag color={validation.valid ? 'green' : 'orange'}>
                {validation.valid
                  ? t('ui.designer.designerPage.canTestRun')
                  : t('ui.designer.designerPage.issues', { length: validation.issues.length })}
              </Tag>
              <Tag color="purple">{scheduleText(draft.schedule ?? { type: 'manual' })}</Tag>
            </div>
          </div>

          <div className="designer-primary-actions">
            <UiButton
              type="button"
              className="secondary small"
              onClick={() => {
                onSave(draft);
                setMessage(t('ui.designer.designerPage.theDraftHasBeenSavedToThisComputer'));
              }}
            >
              {t('ui.designer.designerPage.saveDraft')}
            </UiButton>
            <UiButton type="button" className="secondary small" onClick={handlePublish}>
              {t('ui.designer.designerPage.releaseVersion')}
            </UiButton>
            <span className="designer-action-divider" aria-hidden="true" />
            <UiButton
              type="button"
              className="secondary small"
              onClick={() => handleTrial(true)}
              disabled={running}
            >
              {t('ui.designer.designerPage.singleStepTestRun')}
            </UiButton>
            {running ? (
              <UiButton type="button" danger onClick={stopTrial}>
                {t('ui.designer.designerPage.stopTestRun')}
              </UiButton>
            ) : (
              <UiButton type="button" className="primary small" onClick={() => handleTrial()}>
                {t('ui.designer.designerPage.testRun')}
              </UiButton>
            )}
            {hasMobileSteps ? (
              <UiButton
                type="button"
                className="secondary small"
                disabled={running}
                onClick={openDeviceTrial}
              >
                {t('ui.designer.deviceTrial.button')}
              </UiButton>
            ) : null}
          </div>
        </div>

        <div className="designer-actions">
          <UiButton
            type="button"
            className="secondary small"
            icon={<UndoOutlined />}
            onClick={undo}
            title="Ctrl+Z"
          >
            {t('ui.designer.designerPage.revoke')}
          </UiButton>
          <UiButton
            type="button"
            className="secondary small"
            icon={<RedoOutlined />}
            onClick={redo}
            title="Ctrl+Y"
          >
            {t('ui.designer.designerPage.redo')}
          </UiButton>
          <UiButton
            type="button"
            className="dashed small"
            icon={<ApartmentOutlined />}
            onClick={handleAutoLayout}
          >
            {t('ui.designer.designerPage.automaticSorting')}
          </UiButton>
          <UiButton
            type="button"
            className="dashed small"
            icon={<GroupOutlined />}
            onClick={handleAddGroup}
          >
            {t('ui.designer.designerPage.group')}
          </UiButton>
          <UiButton
            type="button"
            className="dashed small"
            icon={<FormOutlined />}
            onClick={handleAddAnnotation}
          >
            {t('ui.designer.designerPage.comment')}
          </UiButton>
          <UiButton
            type="button"
            className="dashed small"
            icon={<CommentOutlined />}
            onClick={() => setCommentsOpen((open) => !open)}
          >
            {`${t('ui.designer.designerPage.discussion')}${
              openCommentCount > 0 ? ` (${openCommentCount})` : ''
            }`}
          </UiButton>
          <VariableLibraryPopover
            draft={draft}
            runtimeVariables={previewRuntime}
            onManage={() => setVariablesOpen(true)}
          >
            <UiButton type="button" className="dashed secondary small" icon={<FunctionOutlined />}>
              {t('ui.designer.designerPage.variable')}
            </UiButton>
          </VariableLibraryPopover>
          <UiButton
            type="button"
            className="dashed secondary small"
            icon={<AppstoreOutlined />}
            onClick={() => setElementsOpen((open) => !open)}
          >
            {t('ui.designer.designerPage.elementLibrary')}
          </UiButton>
          <span className="designer-toolbar-spacer" aria-hidden="true" />
          <UiButton
            type="button"
            className="secondary small"
            icon={<ThunderboltOutlined />}
            onClick={() => setGenerateOpen((open) => !open)}
          >
            {t('ui.designer.designerPage.textGeneration')}
          </UiButton>
          <UiButton
            type="button"
            className="secondary small"
            icon={locked ? <UnlockOutlined /> : <LockOutlined />}
            onClick={handleToggleLock}
          >
            {locked
              ? t('ui.designer.designerPage.unlockEditing')
              : t('ui.designer.designerPage.lockEditing')}
          </UiButton>
          <UiButton
            type="button"
            className="secondary small"
            icon={<ScheduleOutlined />}
            onClick={() => setScheduleOpen(true)}
          >
            {t('ui.designer.designerPage.runPlan')}
          </UiButton>
          <Dropdown
            trigger={['click']}
            placement="bottomRight"
            menu={{
              items: [
                {
                  key: 'copy',
                  icon: <CopyOutlined />,
                  label: t('ui.designer.designerPage.copyProcessDescription'),
                },
                {
                  key: 'export',
                  icon: <PictureOutlined />,
                  label: exporting
                    ? t('ui.designer.designerPage.exporting')
                    : t('ui.designer.designerPage.exportImage'),
                  disabled: exporting,
                },
                { type: 'divider' },
                {
                  key: 'cloud',
                  icon: <CloudOutlined />,
                  label: t('ui.designer.designerPage.cloudCollaboration'),
                },
                {
                  key: 'history',
                  icon: <HistoryOutlined />,
                  label: `${t('ui.designer.designerPage.historicalVersion')}${
                    versions.length > 0 ? ` (${versions.length})` : ''
                  }`,
                },
              ],
              onClick: ({ key }) => {
                if (key === 'copy') void handleCopyDescription();
                else if (key === 'export') void handleExportImage();
                else if (key === 'cloud') setCloudOpen((open) => !open);
                else if (key === 'history') setHistoryOpen((open) => !open);
              },
            }}
          >
            <Button className="designer-more-trigger">
              <EllipsisOutlined />
              {t('ui.designer.designerPage.moreActions')}
              <DownOutlined />
            </Button>
          </Dropdown>
        </div>
      </header>

      {locked ? (
        <Alert
          className="designer-lock-banner"
          type="warning"
          showIcon
          title={t('ui.designer.designerPage.theFlowHasBeenLockedByEditingIs', {
            owner: draft.lock?.owner,
          })}
          action={
            <UiButton type="button" className="secondary small" onClick={handleToggleLock}>
              {t('ui.designer.designerPage.unlockEditing')}
            </UiButton>
          }
        />
      ) : null}

      {commentsOpen ? (
        <Drawer
          open
          size={430}
          title={t('ui.designer.designerPage.discussionAndComments')}
          onClose={() => setCommentsOpen(false)}
          destroyOnHidden
        >
          <Typography.Paragraph type="secondary">
            {selectedStep
              ? t('ui.designer.designerPage.forStep', { title: selectedStep.title })
              : selectedEdge
                ? t('ui.designer.designerPage.forConnection', {
                    from: selectedEdge.from,
                    to: selectedEdge.to,
                  })
                : t('ui.designer.designerPage.forTheEntireProcess')}
          </Typography.Paragraph>
          <Space orientation="vertical" style={{ width: '100%' }}>
            <UiTextArea
              className="text-input textarea"
              rows={3}
              value={commentText}
              onChange={(event) => setCommentText(event.target.value)}
              placeholder={t('ui.designer.designerPage.writeDownWhatNeedsToBeConfirmedOr')}
            />
            <UiButton type="button" className="primary" onClick={handleAddComment}>
              {t('ui.designer.designerPage.addComment')}
            </UiButton>
          </Space>
          <List
            className="comment-list"
            dataSource={draft.comments ?? []}
            locale={{ emptyText: t('ui.designer.designerPage.thereAreNoCommentsYetSelectStepsOr') }}
            renderItem={(comment) => {
              const target = comment.stepId
                ? draft.steps.find((step) => step.id === comment.stepId)?.title
                : comment.edgeId
                  ? t('ui.designer.designerPage.wiredComments')
                  : t('ui.designer.designerPage.processComments');
              return (
                <List.Item
                  className={comment.resolved ? 'resolved' : ''}
                  actions={[
                    <UiButton
                      key="resolve"
                      type="button"
                      className="secondary"
                      onClick={() =>
                        commit(toggleCommentResolved(draft, comment.id), undefined, true)
                      }
                    >
                      {comment.resolved
                        ? t('ui.designer.designerPage.reopen')
                        : t('ui.designer.designerPage.solve')}
                    </UiButton>,
                    <UiButton
                      key="delete"
                      type="button"
                      className="danger"
                      onClick={() => commit(removeComment(draft, comment.id), undefined, true)}
                    >
                      {t('ui.designer.designerPage.delete')}
                    </UiButton>,
                  ]}
                >
                  <List.Item.Meta
                    title={
                      <Space>
                        <Typography.Text strong>{comment.author}</Typography.Text>
                        <Tag>{target}</Tag>
                        {comment.resolved ? (
                          <Tag color="green">{t('ui.designer.designerPage.resolved')}</Tag>
                        ) : null}
                      </Space>
                    }
                    description={
                      <>
                        <Typography.Paragraph>{comment.text}</Typography.Paragraph>
                        <Typography.Text type="secondary">
                          {new Date(comment.createdAt).toLocaleString('zh-CN')}
                        </Typography.Text>
                      </>
                    }
                  />
                </List.Item>
              );
            }}
          />
        </Drawer>
      ) : null}

      {cloudOpen ? (
        <Drawer
          open
          size={480}
          title={t('ui.designer.designerPage.cloudCollaboration')}
          onClose={() => setCloudOpen(false)}
          destroyOnHidden
        >
          {(() => {
            const session = loadCloudSession();
            if (!session) {
              return (
                <Empty
                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                  description={t(
                    'ui.designer.designerPage.notConnectedToTheCloudYetPleaseActivate2',
                  )}
                />
              );
            }
            const dirty = !draft.cloudSyncedAt || draft.updatedAt > draft.cloudSyncedAt;
            const behind = Boolean(cloudRemote && cloudRemote.version > (draft.cloudVersion ?? 0));
            return (
              <>
                <Typography.Paragraph type="secondary">
                  {session.tenantName}{' '}
                  {t('ui.designer.designerPage.inRealTimeConnectionFallbackPollingEvery60')}
                </Typography.Paragraph>
                <Descriptions
                  column={1}
                  size="small"
                  items={[
                    {
                      key: 'local',
                      label: t('ui.designer.designerPage.localSyncVersion'),
                      children: draft.cloudVersion
                        ? `v${draft.cloudVersion}`
                        : t('ui.designer.designerPage.notSynced'),
                    },
                    {
                      key: 'remote',
                      label: t('ui.designer.designerPage.cloudVersion'),
                      children: cloudRemote ? `v${cloudRemote.version}` : '—',
                    },
                    {
                      key: 'last',
                      label: t('ui.designer.designerPage.lastSync'),
                      children: draft.cloudSyncedAt
                        ? new Date(draft.cloudSyncedAt).toLocaleString('zh-CN')
                        : t('ui.designer.designerPage.never'),
                    },
                    ...(cloudRemote
                      ? [
                          {
                            key: 'updated',
                            label: t('ui.designer.designerPage.cloudLastUpdate'),
                            children: `${cloudRemote.updatedBy} · ${new Date(
                              cloudRemote.updatedAt,
                            ).toLocaleString('zh-CN')}`,
                          },
                        ]
                      : []),
                  ]}
                />
                {behind ? (
                  <Alert
                    type="error"
                    showIcon
                    title={t('ui.designer.designerPage.aNewVersionIsAvailableOnTheCloud')}
                  />
                ) : null}
                <Typography.Paragraph type="secondary">
                  {dirty
                    ? t('ui.designer.designerPage.thereAreUnuploadedChangesOnTheLocalMachine')
                    : t('ui.designer.designerPage.theLocalVersionIsTheSameAsThe')}
                </Typography.Paragraph>
                {cloudError ? <Alert type="error" showIcon title={cloudError} /> : null}
                <Space wrap className="cloud-sync-actions">
                  <UiButton
                    type="button"
                    className="primary"
                    disabled={cloudBusy}
                    onClick={() => void handleCloudPush()}
                  >
                    {cloudBusy
                      ? t('ui.designer.designerPage.syncing')
                      : t('ui.designer.designerPage.uploadToCloud')}
                  </UiButton>
                  <UiButton
                    type="button"
                    className="secondary"
                    disabled={cloudBusy}
                    onClick={() => void handleCloudPull()}
                  >
                    {t('ui.designer.designerPage.pullFromCloud')}
                  </UiButton>
                  {behind ? (
                    <UiButton
                      type="button"
                      className="secondary"
                      disabled={cloudBusy}
                      onClick={() => void handleCloudPush(true, true)}
                    >
                      {t('ui.designer.designerPage.mergeAndUpload')}
                    </UiButton>
                  ) : null}
                  {behind ? (
                    <UiButton
                      type="button"
                      className="danger"
                      disabled={cloudBusy}
                      onClick={() => void handleCloudPush(true)}
                    >
                      {t('ui.designer.designerPage.coverTheCloudWithThisMachine')}
                    </UiButton>
                  ) : null}
                </Space>
                <Typography.Paragraph type="secondary">
                  {t('ui.designer.designerPage.uploadAfterMergingWillRetainTheLocalSteps')}
                </Typography.Paragraph>
              </>
            );
          })()}
        </Drawer>
      ) : null}

      {generateOpen ? (
        <Drawer
          open
          size={460}
          title={t('ui.designer.designerPage.generateProcessWithText')}
          onClose={() => setGenerateOpen(false)}
          destroyOnHidden
        >
          <Typography.Paragraph type="secondary">
            {t('ui.designer.designerPage.useNaturalLanguageToDescribeTheStepsAnd')}
          </Typography.Paragraph>
          <UiTextArea
            className="text-input textarea"
            rows={5}
            value={generateText}
            onChange={(event) => {
              setGenerateText(event.target.value);
              setGenerated(null);
            }}
            placeholder={t('ui.designer.designerPage.openWebpageClickLogInWait2Seconds')}
          />
          <Space wrap className="generate-actions">
            <UiButton
              type="button"
              className="secondary"
              onClick={handleGenerateSteps}
              disabled={!generateText.trim() || aiGenerating}
            >
              {t('ui.designer.designerPage.ruleIdentification')}
            </UiButton>
            <UiButton
              type="button"
              className="secondary"
              onClick={() => void handleAiGenerateSteps()}
              disabled={!generateText.trim() || aiGenerating}
            >
              {aiGenerating
                ? t('ui.designer.designerPage.aiGenerating')
                : t('ui.designer.designerPage.aiGenerated')}
            </UiButton>
            <UiButton
              type="button"
              className="primary"
              onClick={handleInsertGenerated}
              disabled={!generated || generated.steps.length === 0}
            >
              {t('ui.designer.designerPage.insertCanvas')}
            </UiButton>
          </Space>
          {generated ? (
            <>
              {generated.steps.length > 0 ? (
                <List
                  size="small"
                  className="generate-preview"
                  dataSource={generated.steps}
                  renderItem={(step, index) => (
                    <List.Item>
                      <List.Item.Meta
                        avatar={<Tag color="blue">{index + 1}</Tag>}
                        title={(() => {
                          const action = BUSINESS_ACTIONS.find((item) => item.id === step.actionId);
                          return action ? tData(action.titleKey) : step.actionId;
                        })()}
                        description={`${step.group !== undefined ? t('ui.designer.designerPage.loopBody') : ''}${
                          step.source
                        }`}
                      />
                    </List.Item>
                  )}
                />
              ) : null}
              {generated.warnings.length > 0 ? (
                <Alert
                  type="warning"
                  showIcon
                  title={t('ui.designer.designerPage.generatePrompt')}
                  description={
                    <List
                      size="small"
                      dataSource={generated.warnings}
                      renderItem={(warning) => <List.Item>{warning}</List.Item>}
                    />
                  }
                />
              ) : null}
              {generated.steps.length > 0 ? (
                <Typography.Paragraph type="secondary">
                  {t('ui.designer.designerPage.generatedActionsAreAppendedToTheEndOf')}{' '}
                  {t('ui.designer.designerPage.text')}{' '}
                  {t('ui.designer.designerPage.processLineByLineEndLoopToGenerate')}
                </Typography.Paragraph>
              ) : null}
            </>
          ) : null}
        </Drawer>
      ) : null}

      {historyOpen ? (
        <Drawer
          open
          size={480}
          title={t('ui.designer.designerPage.historicalVersion')}
          onClose={() => {
            setHistoryOpen(false);
            setDiffVersion(null);
          }}
          destroyOnHidden
        >
          {versions.length === 0 ? (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={t('ui.designer.designerPage.afterTheFirstVersionIsReleasedAVersion')}
            />
          ) : (
            <List
              dataSource={versions}
              renderItem={(version) => (
                <List.Item
                  actions={[
                    <UiButton
                      key="diff"
                      type="button"
                      className="secondary"
                      onClick={() => setDiffVersion(version)}
                    >
                      {t('ui.designer.designerPage.compareWithCurrent')}
                    </UiButton>,
                    <UiButton
                      key="rollback"
                      type="button"
                      className="secondary"
                      onClick={() => {
                        if (locked) {
                          setMessage(
                            t('ui.designer.designerPage.theProcessIsLockedAndTheVersionCan'),
                          );
                          return;
                        }
                        onRollback(version.version);
                        setHistoryOpen(false);
                        setDiffVersion(null);
                        setMessage(
                          t('ui.designer.designerPage.rolledBackToV', { version: version.version }),
                        );
                      }}
                    >
                      {t('ui.designer.designerPage.rollBackToThisVersion')}
                    </UiButton>,
                  ]}
                >
                  <List.Item.Meta
                    title={`v${version.version}`}
                    description={new Date(version.savedAt).toLocaleString('zh-CN')}
                  />
                </List.Item>
              )}
            />
          )}
          {diffVersion ? (
            <DraftDiffSummary
              version={diffVersion}
              diff={diffDrafts(diffVersion.draft, draft)}
              onClose={() => setDiffVersion(null)}
            />
          ) : null}
        </Drawer>
      ) : null}

      <ElementLibraryPanel
        open={elementsOpen}
        onClose={() => setElementsOpen(false)}
        draft={draft}
      />

      <div className="designer-body">
        <ActionPalette onAdd={addAction} />

        <div
          className="designer-canvas"
          onDragOver={(event) => {
            event.preventDefault();
            event.dataTransfer.dropEffect = 'copy';
          }}
          onDrop={(event) => {
            event.preventDefault();
            const actionId = event.dataTransfer.getData('application/dingbantongshi-action');
            if (actionId) {
              const position = flowRef.current?.screenToFlowPosition({
                x: event.clientX,
                y: event.clientY,
              });
              if (position) {
                const edgeId = edgeAtPosition(draft, position);
                if (edgeId) {
                  const inserted = insertStepIntoEdge(draft, actionId, edgeId, position);
                  if (inserted) {
                    commit(inserted.draft);
                    selectStep(inserted.stepId);
                    setMessage(t('ui.designer.designerPage.theActionHasBeenInsertedIntoTheMiddle'));
                    return;
                  }
                }
              }
              const target = position ? containerAtPosition(draft, position, 64) : undefined;
              addAction(actionId, position, target ?? null);
            }
          }}
        >
          {draft.steps.length === 0 ? (
            <div className="canvas-empty">
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={t('ui.designer.designerPage.dragAnActionInFromTheLeftFor')}
              />
            </div>
          ) : null}
          <FlowCanvas
            draft={draft}
            selectedStepId={selectedStepId}
            selectedEdgeId={selectedEdgeId}
            selectedAnnotationId={selectedAnnotationId}
            selectedGroupId={selectedGroupId}
            errorCounts={errorCounts}
            stepStatuses={stepStatuses}
            onSelect={selectStep}
            onAnnotationSelect={selectAnnotation}
            onGroupSelect={selectGroup}
            onAnnotationText={(annotationId, text) =>
              commit(updateAnnotation(draft, annotationId, { text }), `annotation:${annotationId}`)
            }
            onAnnotationMove={handleMoveAnnotation}
            onGroupMove={handleMoveGroup}
            onEdgeSelect={selectEdge}
            onToggle={handleToggle}
            onDuplicate={handleDuplicate}
            onRemove={handleRemove}
            onMoveNode={handleMoveNode}
            onConnect={handleConnect}
            onReconnect={(edgeId, from, to, condition) =>
              handleReconnect(from, to, edgeId, condition)
            }
            onDeleteEdges={handleDeleteEdges}
            onDeleteNodes={handleDeleteNodes}
            onNodeContext={(stepId, x, y) => setContextMenu({ stepId, x, y })}
            onPaneContext={(x, y) => setContextMenu({ x, y })}
            onReady={(instance) => {
              flowRef.current = instance;
            }}
          />
        </div>

        <PropertiesPanel
          draft={draft}
          step={selectedStep}
          workflowLibrary={workflowLibrary}
          edge={selectedEdge}
          annotation={selectedAnnotation}
          group={selectedGroup}
          issues={issuesForSelected}
          previewVariables={previewRuntime}
          onAnnotationChange={(annotationId, patch) =>
            commit(updateAnnotation(draft, annotationId, patch), `annotation:${annotationId}`)
          }
          onGroupChange={(groupId, patch) =>
            commit(updateGroup(draft, groupId, patch), `group:${groupId}`)
          }
          onDeleteAnnotation={(annotationId) => {
            commit(removeAnnotation(draft, annotationId));
            setSelectedAnnotationId(null);
          }}
          onDeleteGroup={(groupId) => {
            commit(removeGroup(draft, groupId));
            setSelectedGroupId(null);
          }}
          onAnswer={(stepId, key, value) =>
            commit(updateAnswer(draft, stepId, key, value), `answer:${stepId}:${key}`)
          }
          onAnswers={(stepId, answers) => {
            let next = draftRef.current;
            for (const [key, value] of Object.entries(answers)) {
              next = updateAnswer(next, stepId, key, value);
            }
            commit(next);
          }}
          onTitle={(stepId, title) =>
            commit(updateStep(draft, stepId, { title }), `title:${stepId}`)
          }
          onStepOptions={(stepId, patch) =>
            commit(updateStep(draft, stepId, patch), `options:${stepId}`)
          }
          onMove={handleMove}
          onDuplicate={handleDuplicate}
          onRemove={handleRemove}
          onRunTo={handleRunTo}
          onOpenSubflow={onOpenSubflow}
          onEdgeCondition={(edgeId, condition) =>
            commit(updateDraftEdge(draft, edgeId, { condition }), `edge:${edgeId}`)
          }
          onRemoveEdge={(edgeId) => {
            commit(removeDraftEdge(draft, edgeId));
            setSelectedEdgeId(null);
          }}
        />
      </div>

      <VariablesPanel
        open={variablesOpen}
        draft={draft}
        runtimeVariables={previewRuntime}
        analysis={variableAnalysis}
        variables={draft.variables ?? {}}
        onChange={(variables) => commit({ ...draft, variables })}
        onJump={(stepId) => {
          setSelectedStepId(stepId);
          setVariablesOpen(false);
        }}
        onClose={() => setVariablesOpen(false)}
      />

      <RunPanel
        running={running}
        result={trial}
        error={trialError}
        liveVariables={liveVariables}
        onStop={stopTrial}
        onClose={() => {
          setTrial(null);
          setTrialError(null);
        }}
      />

      {deviceTrialOpen ? (
        <DeviceTrialDialog
          open
          workflow={toWorkflow(draft)}
          workflowLibrary={workflowLibrary}
          onClose={() => setDeviceTrialOpen(false)}
        />
      ) : null}

      {riskOpen ? (
        <RiskDialog
          steps={risks}
          onConfirm={() => void runTrial(undefined, trialStepMode)}
          onCancel={() => {
            setRiskOpen(false);
            setMessage(t('ui.designer.designerPage.trialRunCanceledStepsToModifyTheFile'));
          }}
        />
      ) : null}

      {scheduleOpen ? (
        <ScheduleDialog
          title={t('ui.designer.designerPage.whenDoesRun', { name: draft.name })}
          schedule={draft.schedule ?? { type: 'manual' }}
          onSave={(schedule) => {
            commit(updateDraftSchedule(draft, schedule));
            setScheduleOpen(false);
            setMessage(
              t('ui.designer.designerPage.runScheduleChangedTo', {
                value: scheduleText(schedule),
              }),
            );
          }}
          onClose={() => setScheduleOpen(false)}
        />
      ) : null}

      {contextMenu ? (
        <Menu
          className="canvas-context-menu"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          mode="vertical"
          selectable={false}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={({ key }) => {
            const stepId = contextMenu.stepId;
            if (key === 'run' && stepId) {
              handleRunTo(stepId);
              setContextMenu(null);
              return;
            }
            if (key === 'insert') {
              document.getElementById('action-search')?.focus();
              setContextMenu(null);
              return;
            }
            if (key === 'copy' && stepId) {
              handleContextCopy(stepId);
              return;
            }
            if (key === 'toggle' && stepId) {
              const step = draftRef.current.steps.find((item) => item.id === stepId);
              if (step) {
                commit(updateStep(draftRef.current, step.id, { disabled: !step.disabled }));
              }
              setContextMenu(null);
              return;
            }
            if (key === 'delete' && stepId) {
              handleRemove(stepId);
              setContextMenu(null);
              return;
            }
            if (key === 'paste') {
              handleContextPaste();
              return;
            }
            if (key === 'annotation') {
              handleAddAnnotation();
              setContextMenu(null);
              return;
            }
            if (key === 'group') {
              handleAddGroup();
              setContextMenu(null);
            }
          }}
          items={[
            ...(contextMenu.stepId
              ? [
                  { key: 'run', label: t('ui.designer.designerPage.runToThisPoint') },
                  { key: 'insert', label: t('ui.designer.designerPage.insertAction') },
                  { key: 'copy', label: t('ui.designer.designerPage.copyStep') },
                  {
                    key: 'toggle',
                    label: draft.steps.find((item) => item.id === contextMenu.stepId)?.disabled
                      ? t('ui.designer.designerPage.enableSteps')
                      : t('ui.designer.designerPage.disableSteps'),
                  },
                  { key: 'delete', label: t('ui.designer.designerPage.deleteStep'), danger: true },
                  { type: 'divider' as const },
                ]
              : []),
            {
              key: 'paste',
              label: t('ui.designer.designerPage.pasteSteps'),
              disabled: !clipboardRef.current,
            },
            { key: 'annotation', label: t('ui.designer.designerPage.addComment2') },
            { key: 'group', label: t('ui.designer.designerPage.addGroup') },
          ]}
        />
      ) : null}
    </div>
  );
}

function DraftDiffSummary({
  version,
  diff,
  onClose,
}: {
  version: DraftVersion;
  diff: DraftDiff;
  onClose: () => void;
}) {
  const unchanged =
    diff.added.length === 0 &&
    diff.removed.length === 0 &&
    diff.changed.length === 0 &&
    !diff.orderChanged &&
    !diff.edgesChanged &&
    !diff.variablesChanged;

  const changes = [
    ...(diff.added.length > 0
      ? [
          {
            key: 'added',
            label: t('ui.designer.designerPage.new'),
            text: diff.added.map((step) => step.title).join('、'),
          },
        ]
      : []),
    ...(diff.removed.length > 0
      ? [
          {
            key: 'removed',
            label: t('ui.designer.designerPage.delete'),
            text: diff.removed.map((step) => step.title).join('、'),
          },
        ]
      : []),
    ...(diff.changed.length > 0
      ? [
          {
            key: 'changed',
            label: t('ui.designer.designerPage.modify'),
            text: diff.changed
              .map(({ before, after }) =>
                before.title === after.title ? after.title : `${before.title} → ${after.title}`,
              )
              .join('、'),
          },
        ]
      : []),
    ...(diff.orderChanged
      ? [
          {
            key: 'order',
            label: t('ui.designer.designerPage.stepOrder'),
            text: t('ui.designer.designerPage.changed'),
          },
        ]
      : []),
    ...(diff.edgesChanged
      ? [
          {
            key: 'edges',
            label: t('ui.designer.designerPage.connect'),
            text: t('ui.designer.designerPage.changed'),
          },
        ]
      : []),
    ...(diff.variablesChanged
      ? [
          {
            key: 'variables',
            label: t('ui.designer.designerPage.variableDefinition'),
            text: t('ui.designer.designerPage.changed'),
          },
        ]
      : []),
  ];

  return (
    <UiCard
      size="small"
      className="draft-diff"
      title={t('ui.designer.designerPage.vCurrentDraft', { version: version.version })}
      extra={
        <UiButton
          type="button"
          className="icon-button"
          onClick={onClose}
          aria-label={t('ui.designer.designerPage.closeDiff')}
        >
          ✕
        </UiButton>
      }
    >
      {unchanged ? (
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={t('ui.designer.designerPage.thereAreNoNodeWireOrVariableDifferences')}
        />
      ) : (
        <Descriptions
          column={1}
          size="small"
          items={changes.map((change) => ({
            key: change.key,
            label: change.label,
            children: change.text,
          }))}
        />
      )}
    </UiCard>
  );
}
