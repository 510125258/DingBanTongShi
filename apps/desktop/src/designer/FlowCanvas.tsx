import { useEffect, useMemo, useRef, useState } from 'react';

import { Space } from 'antd';
import {
  CheckCircleOutlined,
  FolderOutlined,
  FormOutlined,
  SafetyCertificateOutlined,
  SyncOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import {
  Background,
  Panel,
  ReactFlow,
  useReactFlow,
  type Connection,
  type Edge,
  type Node,
  type NodeChange,
  type NodeProps,
  type NodeTypes,
  type ReactFlowInstance,
  getBezierPath,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';

import { UiButton, UiTextArea } from '../ui/antd';
import { ActionNode, type ActionNodeData } from './ActionNode';
import {
  directBodySteps,
  directTrySteps,
  isLoopStep,
  isTryStep,
  loopFrameMeasured,
  stepAction,
  stepDescription,
  stepIoPreview,
  tryRegionFrames,
  type DesignerStep,
  type DraftEdge,
  type TryRegion,
  type WorkflowDraft,
} from './model';
import { t, tData } from '../i18n';

function CanvasControls() {
  const flow = useReactFlow();
  return (
    <Panel position="bottom-left" className="canvas-controls">
      <Space orientation="vertical" size={4}>
        <UiButton
          type="button"
          className="node-icon"
          aria-label={t('ui.designer.flowCanvas.zoomIn')}
          title={t('ui.designer.flowCanvas.zoomIn')}
          onClick={() => flow.zoomIn({ duration: 150 })}
        >
          ＋
        </UiButton>
        <UiButton
          type="button"
          className="node-icon"
          aria-label={t('ui.designer.flowCanvas.zoomOut')}
          title={t('ui.designer.flowCanvas.zoomOut')}
          onClick={() => flow.zoomOut({ duration: 150 })}
        >
          －
        </UiButton>
        <UiButton
          type="button"
          className="node-icon"
          aria-label={t('ui.designer.flowCanvas.fitToCanvas')}
          title={t('ui.designer.flowCanvas.fitToCanvas')}
          onClick={() => flow.fitView({ duration: 200 })}
        >
          ⛶
        </UiButton>
      </Space>
    </Panel>
  );
}

function ConnectionLine({
  fromX,
  fromY,
  toX,
  toY,
  isValid,
}: {
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  isValid?: boolean | null;
}) {
  const [path] = getBezierPath({
    sourceX: fromX,
    sourceY: fromY,
    targetX: toX,
    targetY: toY,
  });
  return (
    <g className={`flow-connection ${isValid === false ? 'invalid' : ''}`}>
      <path className="flow-connection-path" d={path} />
      <circle className="flow-connection-origin" cx={fromX} cy={fromY} r={4} />
      <circle className="flow-connection-target" cx={toX} cy={toY} r={3} />
    </g>
  );
}

interface LoopContainerData extends Record<string, unknown> {
  title: string;
  childCount: number;
}

function LoopContainerNode({ data }: NodeProps) {
  const container = data as LoopContainerData;
  return (
    <div className="loop-container-node">
      <div className="loop-container-head">
        <span className="loop-container-icon" aria-hidden="true">
          <SyncOutlined />
        </span>
        <strong>{container.title}</strong>
        <span className="loop-container-count">
          {container.childCount > 0
            ? t('ui.designer.flowCanvas.loopBodySteps', { childCount: container.childCount })
            : t('ui.designer.flowCanvas.theLoopBodyIsEmpty')}
        </span>
      </div>
      {container.childCount === 0 ? (
        <p className="loop-container-hint">
          {t('ui.designer.flowCanvas.dragTheActionOnTheLeftIntoThis')}
        </p>
      ) : null}
    </div>
  );
}

interface TryContainerData extends Record<string, unknown> {
  region: TryRegion;
  childCount: number;
}

const TRY_REGION_LABELS: Record<TryRegion, string> = {
  try: 'ui.designer.flowCanvas.tryToExecute',
  catch: 'ui.designer.flowCanvas.executeOnError',
  finally: 'ui.designer.flowCanvas.mustBeExecutedInTheEnd',
};

function TryContainerNode({ data }: NodeProps) {
  const container = data as TryContainerData;
  return (
    <div className={`try-container-node ${container.region}`}>
      <div className="try-container-head">
        <span className="try-container-icon" aria-hidden="true">
          {container.region === 'try' ? (
            <SafetyCertificateOutlined />
          ) : container.region === 'catch' ? (
            <WarningOutlined />
          ) : (
            <CheckCircleOutlined />
          )}
        </span>
        <strong>{tData(TRY_REGION_LABELS[container.region])}</strong>
        <span className="try-container-count">
          {container.childCount > 0
            ? t('ui.designer.flowCanvas.steps', { childCount: container.childCount })
            : t('ui.designer.flowCanvas.dragAbleActions')}
        </span>
      </div>
    </div>
  );
}

interface AnnotationData extends Record<string, unknown> {
  text: string;
  color?: string;
  onText: (annotationId: string, text: string) => void;
}

function AnnotationNode({ id, data, selected }: NodeProps) {
  const annotation = data as AnnotationData;
  return (
    <div
      className={`annotation-node ${annotation.color ?? 'yellow'} ${selected ? 'selected' : ''}`}
    >
      <div className="annotation-head">
        <span className="annotation-head-icon" aria-hidden="true">
          <FormOutlined />
        </span>
        <span>{t('ui.designer.flowCanvas.description')}</span>
      </div>
      <UiTextArea
        className="annotation-text nodrag nowheel"
        value={annotation.text}
        onChange={(event) => annotation.onText(id, event.target.value)}
        onPointerDown={(event) => event.stopPropagation()}
        autoSize={{ minRows: 3, maxRows: 8 }}
        aria-label={t('ui.designer.flowCanvas.canvasAnnotation')}
      />
    </div>
  );
}

interface GroupData extends Record<string, unknown> {
  title: string;
  color?: string;
}

function GroupNode({ data, selected }: NodeProps) {
  const group = data as GroupData;
  return (
    <div className={`group-node ${group.color ?? 'blue'} ${selected ? 'selected' : ''}`}>
      <div className="group-node-head">
        <span className="group-node-icon" aria-hidden="true">
          <FolderOutlined />
        </span>
        <strong>{group.title}</strong>
      </div>
    </div>
  );
}

const nodeTypes = {
  action: ActionNode,
  loopContainer: LoopContainerNode,
  tryContainer: TryContainerNode,
  annotation: AnnotationNode,
  group: GroupNode,
} as NodeTypes;

export interface FlowViewport {
  screenToFlowPosition(position: { x: number; y: number }): { x: number; y: number };
  centerFlowPosition(): { x: number; y: number };
  getSelectedNodeIds(): string[];
  getNodeBounds(nodeIds: string[]): { x: number; y: number; width: number; height: number } | null;
}

interface FlowCanvasProps {
  draft: WorkflowDraft;
  selectedStepId: string | null;
  selectedEdgeId: string | null;
  selectedAnnotationId: string | null;
  selectedGroupId: string | null;
  errorCounts: Record<string, number>;
  stepStatuses: Record<string, 'running' | 'success' | 'failed' | 'skipped'>;
  onSelect: (stepId: string | null) => void;
  onAnnotationSelect: (annotationId: string | null) => void;
  onGroupSelect: (groupId: string | null) => void;
  onAnnotationText: (annotationId: string, text: string) => void;
  onAnnotationMove: (annotationId: string, position: { x: number; y: number }) => void;
  onGroupMove: (groupId: string, position: { x: number; y: number }) => void;
  onEdgeSelect: (edgeId: string) => void;
  onToggle: (stepId: string) => void;
  onDuplicate: (stepId: string) => void;
  onRemove: (stepId: string) => void;
  onMoveNode: (stepId: string, position: { x: number; y: number }) => void;
  onConnect: (from: string, to: string, condition?: string) => void;
  onReconnect: (edgeId: string, from: string, to: string, condition?: string) => void;
  onDeleteEdges: (edgeIds: string[]) => void;
  onDeleteNodes: (nodes: Array<{ id: string; type: string }>) => void;
  onNodeContext: (stepId: string, x: number, y: number) => void;
  onPaneContext: (x: number, y: number) => void;
  onReady: (instance: FlowViewport) => void;
}

function conditionForHandle(handle: string | null | undefined): string | undefined {
  if (handle === 'true') return '{{__lastCondition}} == true';
  if (handle === 'false') return '{{__lastCondition}} == false';
  if (handle === 'default') return '{{__switchCase}} == -1';
  if (handle?.startsWith('case:')) {
    const index = Number(handle.slice('case:'.length));
    return Number.isFinite(index) ? `{{__switchCase}} == ${index}` : undefined;
  }
  return undefined;
}

function switchCasesForStep(step: DesignerStep): string[] {
  const action = stepAction(step);
  if (action.nodeType !== 'logic.switch') {
    return [];
  }
  const params = action.buildParams(step.answers);
  return Array.isArray(params.cases) ? params.cases.map(String) : [];
}

function edgeLabel(edge: DraftEdge, stepsById: Map<string, DesignerStep>): string | undefined {
  if (!edge.condition) {
    return undefined;
  }
  if (edge.condition.includes('__switchCase')) {
    const match = /__switchCase\s*\}\}?\s*==\s*(-?\d+)/.exec(edge.condition);
    if (match) {
      const index = Number(match[1]);
      const cases = stepsById.get(edge.from) ? switchCasesForStep(stepsById.get(edge.from)!) : [];
      return index >= 0 && index < cases.length
        ? t('ui.designer.flowCanvas.case', { value: cases[index] })
        : t('ui.designer.flowCanvas.others');
    }
  }
  if (edge.condition.includes('true')) {
    return t('ui.designer.flowCanvas.yes');
  }
  if (edge.condition.includes('false')) {
    return t('ui.designer.flowCanvas.no');
  }
  return edge.condition;
}

export function FlowCanvas({
  draft,
  selectedStepId,
  selectedEdgeId,
  selectedAnnotationId,
  selectedGroupId,
  errorCounts,
  stepStatuses,
  onSelect,
  onAnnotationSelect,
  onGroupSelect,
  onAnnotationText,
  onAnnotationMove,
  onGroupMove,
  onEdgeSelect,
  onToggle,
  onDuplicate,
  onRemove,
  onMoveNode,
  onConnect,
  onReconnect,
  onDeleteEdges,
  onDeleteNodes,
  onNodeContext,
  onPaneContext,
  onReady,
}: FlowCanvasProps) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const instanceRef = useRef<ReactFlowInstance | null>(null);
  const [draggingNode, setDraggingNode] = useState(false);
  const [dragPositions, setDragPositions] = useState<Record<string, { x: number; y: number }>>({});
  const [nodeSizes, setNodeSizes] = useState<Record<string, { width: number; height: number }>>({});

  useEffect(() => {
    if (!draggingNode) {
      setDragPositions((current) => (Object.keys(current).length === 0 ? current : {}));
    }
  }, [draft, draggingNode]);

  const nodes = useMemo<Node[]>(() => {
    const measured = (id: string) => (nodeSizes[id] ? { measured: nodeSizes[id] } : {});
    const loopContainers: Node[] = draft.steps.filter(isLoopStep).map((step) => {
      const frame = loopFrameMeasured(draft, step.id, nodeSizes);
      const childCount = directBodySteps(draft, step.id).length;
      return {
        id: `loop-container-${step.id}`,
        ...measured(`loop-container-${step.id}`),
        type: 'loopContainer',
        position: { x: frame.x, y: frame.y },
        data: {
          title: step.title || t('ui.designer.flowCanvas.lineByLineProcessing'),
          childCount,
        } satisfies LoopContainerData,
        style: { width: frame.width, height: frame.height },
        draggable: false,
        selectable: false,
        deletable: false,
        connectable: false,
        focusable: false,
        zIndex: -100 + frame.depth * 2,
      };
    });

    const tryContainers: Node[] = draft.steps.filter(isTryStep).flatMap((step) =>
      tryRegionFrames(draft, step.id).map((frame) => ({
        id: `try-container-${step.id}-${frame.region}`,
        type: 'tryContainer',
        position: { x: frame.x, y: frame.y },
        data: {
          region: frame.region,
          childCount: directTrySteps(draft, step.id, frame.region).length,
        } satisfies TryContainerData,
        style: { width: frame.width, height: frame.height },
        draggable: false,
        selectable: false,
        deletable: false,
        connectable: false,
        focusable: false,
        zIndex: -99 + frame.depth * 2,
      })),
    );

    const containers = [...tryContainers, ...loopContainers].sort(
      (left, right) => (left.zIndex ?? 0) - (right.zIndex ?? 0),
    );

    const groups: Node[] = (draft.groups ?? []).map((group) => ({
      id: group.id,
      ...measured(group.id),
      type: 'group',
      position: dragPositions[group.id] ?? group.position,
      selected: group.id === selectedGroupId,
      data: { title: group.title, color: group.color } satisfies GroupData,
      style: { width: group.width, height: group.height },
      draggable: true,
      selectable: true,
      deletable: true,
      connectable: false,
      zIndex: -300,
    }));

    const annotations: Node[] = (draft.annotations ?? []).map((annotation) => ({
      id: annotation.id,
      ...measured(annotation.id),
      type: 'annotation',
      position: dragPositions[annotation.id] ?? annotation.position,
      selected: annotation.id === selectedAnnotationId,
      data: {
        text: annotation.text,
        color: annotation.color,
        onText: onAnnotationText,
      } satisfies AnnotationData,
      draggable: true,
      selectable: true,
      deletable: true,
      connectable: false,
      zIndex: 5,
    }));

    const actions: Node<ActionNodeData>[] = draft.steps.map((step, index) => ({
      id: step.id,
      ...measured(step.id),
      type: 'action',
      position: dragPositions[step.id] ?? draft.positions?.[step.id] ?? { x: 0, y: index * 180 },
      selected: step.id === selectedStepId,
      data: {
        step,
        action: stepAction(step),
        index,
        description: stepDescription(step),
        errorCount: errorCounts[step.id] ?? 0,
        loopChildCount: isLoopStep(step) ? directBodySteps(draft, step.id).length : 0,
        switchCases: switchCasesForStep(step),
        ioPreview: stepIoPreview(draft, step),
        runStatus: stepStatuses[step.id],
        onSelect,
        onToggle,
        onDuplicate,
        onRemove,
      },
    }));

    return [...groups, ...containers, ...annotations, ...actions];
  }, [
    draft,
    selectedStepId,
    selectedAnnotationId,
    selectedGroupId,
    errorCounts,
    stepStatuses,
    dragPositions,
    nodeSizes,
    onSelect,
    onAnnotationText,
    onToggle,
    onDuplicate,
    onRemove,
  ]);

  const edges = useMemo<Edge[]>(() => {
    const source: DraftEdge[] =
      draft.edges ??
      draft.steps.slice(1).map((step, index) => ({
        id: `legacy-edge-${index}`,
        from: draft.steps[index]!.id,
        to: step.id,
      }));
    const stepsById = new Map(draft.steps.map((step) => [step.id, step]));
    return source.map((edge) => ({
      id: edge.id,
      source: edge.from,
      target: edge.to,
      type: 'smoothstep',
      selected: edge.id === selectedEdgeId,
      selectable: true,
      deletable: true,
      reconnectable: true,
      interactionWidth: 24,
      label: edgeLabel(edge, stepsById),
      labelStyle: { fontSize: 10, fill: '#475569' },
      labelBgStyle: { fill: '#ffffff', fillOpacity: 0.85 },
      style: { strokeWidth: 1.8 },
      animated: Boolean(edge.condition),
    }));
  }, [draft.edges, draft.steps, selectedEdgeId]);

  function handleConnect(connection: Connection): void {
    if (!connection.source || !connection.target) {
      return;
    }
    onConnect(connection.source, connection.target, conditionForHandle(connection.sourceHandle));
  }

  function handleInit(instance: ReactFlowInstance): void {
    instanceRef.current = instance;
    onReady({
      screenToFlowPosition: (position) => instance.screenToFlowPosition(position),
      centerFlowPosition: () => {
        const rect = wrapperRef.current?.getBoundingClientRect();
        if (!rect) {
          return { x: 0, y: 0 };
        }
        return instance.screenToFlowPosition({
          x: rect.left + rect.width / 2,
          y: rect.top + rect.height / 2,
        });
      },
      getSelectedNodeIds: () =>
        instance
          .getNodes()
          .filter((node) => node.selected && node.type === 'action')
          .map((node) => node.id),
      getNodeBounds: (nodeIds) => {
        const targets = instance.getNodes().filter((node) => nodeIds.includes(node.id));
        if (targets.length === 0) return null;
        const left = Math.min(...targets.map((node) => node.position.x));
        const top = Math.min(...targets.map((node) => node.position.y));
        const right = Math.max(
          ...targets.map(
            (node) => node.position.x + Math.max(300, Number(node.measured?.width) || 0),
          ),
        );
        const bottom = Math.max(
          ...targets.map((node) => node.position.y + (Number(node.measured?.height) || 120)),
        );
        return { x: left, y: top, width: right - left, height: bottom - top };
      },
    });
  }

  function handleNodeClick(node: Node): void {
    if (node.type === 'annotation') {
      onAnnotationSelect(node.id);
    } else if (node.type === 'group') {
      onGroupSelect(node.id);
    } else {
      onSelect(node.id);
    }
  }

  function handleNodesChange(changes: NodeChange[]): void {
    const updates: Record<string, { x: number; y: number }> = {};
    const sizes: Record<string, { width: number; height: number }> = {};
    for (const change of changes) {
      if (change.type === 'dimensions' && change.dimensions) {
        sizes[change.id] = {
          width: change.dimensions.width,
          height: change.dimensions.height,
        };
      } else if (
        change.type === 'position' &&
        change.position &&
        Number.isFinite(change.position.x) &&
        Number.isFinite(change.position.y)
      ) {
        updates[change.id] = change.position;
      }
    }
    if (Object.keys(sizes).length > 0) {
      setNodeSizes((current) => {
        let changed = false;
        const next = { ...current };
        for (const [id, size] of Object.entries(sizes)) {
          const previous = current[id];
          if (!previous || previous.width !== size.width || previous.height !== size.height) {
            next[id] = size;
            changed = true;
          }
        }
        return changed ? next : current;
      });
    }
    if (Object.keys(updates).length > 0) {
      setDragPositions((current) => ({ ...current, ...updates }));
    }
  }

  function handleNodeDragStop(node: Node): void {
    if (!Number.isFinite(node.position?.x) || !Number.isFinite(node.position?.y)) {
      return;
    }
    const position = node.position;
    if (node.type === 'annotation') {
      onAnnotationMove(node.id, position);
    } else if (node.type === 'group') {
      onGroupMove(node.id, position);
    } else if (node.type === 'action') {
      onMoveNode(node.id, position);
    }
  }

  function clearSelection(): void {
    onSelect(null);
    onAnnotationSelect(null);
    onGroupSelect(null);
  }

  return (
    <div className="flow-wrap" ref={wrapperRef}>
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        nodesDraggable
        nodeDragThreshold={0}
        snapToGrid={false}
        nodesConnectable
        nodesFocusable
        edgesFocusable
        edgesReconnectable
        elementsSelectable
        selectionOnDrag
        elevateNodesOnSelect={false}
        multiSelectionKeyCode={['Control', 'Meta']}
        deleteKeyCode={['Backspace', 'Delete']}
        connectionRadius={30}
        connectionLineComponent={ConnectionLine}
        reconnectRadius={24}
        defaultEdgeOptions={{ interactionWidth: 24 }}
        minZoom={0.2}
        maxZoom={1.6}
        onNodesChange={handleNodesChange}
        onNodeClick={(_event, node) => handleNodeClick(node)}
        onEdgeClick={(_event, edge) => onEdgeSelect(edge.id)}
        onNodeContextMenu={(event, node) => {
          if (node.type === 'action') {
            event.preventDefault();
            onNodeContext(node.id, event.clientX, event.clientY);
          }
        }}
        onPaneContextMenu={(event) => {
          event.preventDefault();
          onPaneContext(event.clientX, event.clientY);
        }}
        onPaneClick={clearSelection}
        onNodeDragStart={() => setDraggingNode(true)}
        onNodeDragStop={(_event, node) => {
          setDraggingNode(false);
          handleNodeDragStop(node);
        }}
        onConnect={handleConnect}
        onReconnectEnd={(_event, edge, _handleType, connectionState) => {
          if (!connectionState.toNode) {
            onDeleteEdges([edge.id]);
          }
        }}
        onReconnect={(oldEdge, connection) => {
          if (!connection.source || !connection.target) {
            return;
          }
          onReconnect(
            oldEdge.id,
            connection.source,
            connection.target,
            conditionForHandle(connection.sourceHandle),
          );
        }}
        onInit={handleInit}
        onEdgesDelete={(deleted) => onDeleteEdges(deleted.map((edge) => edge.id))}
        onNodesDelete={(deleted) =>
          onDeleteNodes(deleted.map((node) => ({ id: node.id, type: node.type ?? 'action' })))
        }
        proOptions={{ hideAttribution: true }}
      >
        <Background gap={20} size={1} color="#cfdbea" />
        <CanvasControls />
      </ReactFlow>
    </div>
  );
}

export function stepErrorCounts(
  steps: DesignerStep[],
  grouped: Record<string, unknown[]>,
): Record<string, number> {
  return Object.fromEntries(steps.map((step) => [step.id, grouped[step.id]?.length ?? 0]));
}
