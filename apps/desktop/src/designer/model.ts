import {
  BUSINESS_ACTION_MAP,
  defaultAnswers,
  findActionByNodeType,
  type BusinessAction,
} from '@dingbantongshi/business-actions';
import type { Schedule } from '@dingbantongshi/local-scheduler';
import {
  migrateWorkflow,
  validateWorkflow,
  type ValidationIssue,
  type Workflow,
  type WorkflowNode,
  type WorkflowVariable,
} from '@dingbantongshi/workflow-schema';
import { t, tData } from '../i18n';
import { getCustomNodeAction } from './customNodes';

export type TryRegion = 'try' | 'catch' | 'finally';

export interface DesignerStep {
  id: string;
  actionId: string;
  title: string;
  answers: Record<string, string>;
  collapsed: boolean;
  /** Loop container that directly owns this step. */
  loopId?: string;
  /** Try/catch container that directly owns this step. */
  tryId?: string;
  tryRegion?: TryRegion;
  /** Optional per-step error handling, serialized onto the workflow node. */
  retry?: number;
  retryDelayMs?: number;
  timeoutMs?: number;
  onError?: 'stop' | 'continue' | 'skip';
  runIf?: string;
  breakpoint?: boolean;
  disabled?: boolean;
}

export type DraftStatus = 'draft' | 'enabled';

export interface DraftEdge {
  id: string;
  from: string;
  to: string;
  condition?: string;
}

export interface DraftVariable {
  type: 'string' | 'number' | 'boolean' | 'date' | 'table';
  value?: string;
  description?: string;
  input?: boolean;
  /** Display-only alias shown in variable pickers and search. */
  alias?: string;
}

export interface DraftAnnotation {
  id: string;
  text: string;
  position: { x: number; y: number };
  color?: string;
}

export interface DraftComment {
  id: string;
  author: string;
  text: string;
  stepId?: string;
  edgeId?: string;
  createdAt: string;
  resolved: boolean;
}

export interface DraftLock {
  owner: string;
  lockedAt: string;
}

export interface DraftGroup {
  id: string;
  title: string;
  position: { x: number; y: number };
  width: number;
  height: number;
  color?: string;
}

export interface WorkflowDraft {
  id: string;
  name: string;
  steps: DesignerStep[];
  edges?: DraftEdge[];
  positions?: Record<string, { x: number; y: number }>;
  variables?: Record<string, DraftVariable>;
  tags?: string[];
  folder?: string;
  groups?: DraftGroup[];
  annotations?: DraftAnnotation[];
  comments?: DraftComment[];
  lock?: DraftLock;
  schedule?: Schedule;
  status: DraftStatus;
  version: number;
  createdAt: string;
  updatedAt: string;
  /** Last cloud version this draft was synced with. */
  cloudVersion?: number;
  /** Cloud updatedAt at the last successful sync. */
  cloudSyncedAt?: string;
}

export interface DraftVersion {
  version: number;
  savedAt: string;
  draft: WorkflowDraft;
}

export interface WorkspaceStore {
  drafts: WorkflowDraft[];
  versions: Record<string, DraftVersion[]>;
}

export interface DraftValidation {
  valid: boolean;
  issues: ValidationIssue[];
  workflow: Workflow;
}

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function now(): string {
  return new Date().toISOString();
}

export function resolveBusinessAction(actionId: string): BusinessAction | undefined {
  return BUSINESS_ACTION_MAP.get(actionId) ?? getCustomNodeAction(actionId);
}

export function createStep(
  actionId: string,
  answers?: Record<string, string>,
  loopId?: string,
): DesignerStep {
  const action = resolveBusinessAction(actionId);
  if (!action) {
    throw new Error(`unknown business action: ${actionId}`);
  }
  return {
    id: makeId('step'),
    actionId,
    title: tData(action.titleKey),
    answers: { ...defaultAnswers(action), ...answers },
    collapsed: false,
    ...(loopId ? { loopId } : {}),
  };
}

/** Workflow nodes are serialized as step-1, step-2…; map them back to canvas steps. */
export function designerStepIdForNode(steps: DesignerStep[], nodeId: string): string | undefined {
  const match = /^step-(\d+)$/.exec(nodeId);
  if (!match) {
    return steps.some((step) => step.id === nodeId) ? nodeId : undefined;
  }
  return steps[Number(match[1]) - 1]?.id;
}

export function stepNodeType(step: DesignerStep): string {
  return resolveBusinessAction(step.actionId)?.nodeType ?? '';
}

export function isLoopStep(step: DesignerStep): boolean {
  return stepNodeType(step) === 'logic.forEach' || stepNodeType(step) === 'logic.while';
}

export function isTryStep(step: DesignerStep): boolean {
  return stepNodeType(step) === 'logic.try';
}

export function stepParentId(step: DesignerStep): string | undefined {
  return step.tryId ?? step.loopId;
}

export function directBodySteps(draft: WorkflowDraft, loopId: string): DesignerStep[] {
  return draft.steps.filter((step) => step.loopId === loopId && step.tryId === undefined);
}

export function directTrySteps(
  draft: WorkflowDraft,
  tryId: string,
  region?: TryRegion,
): DesignerStep[] {
  return draft.steps.filter(
    (step) => step.tryId === tryId && (region ? step.tryRegion === region : true),
  );
}

export function directChildSteps(draft: WorkflowDraft, containerId: string): DesignerStep[] {
  return draft.steps.filter((step) => stepParentId(step) === containerId);
}

export function descendantSteps(draft: WorkflowDraft, containerId: string): DesignerStep[] {
  const descendants: DesignerStep[] = [];
  const queue = [containerId];
  const seen = new Set<string>([containerId]);
  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const step of directChildSteps(draft, current)) {
      if (seen.has(step.id)) {
        continue;
      }
      seen.add(step.id);
      descendants.push(step);
      queue.push(step.id);
    }
  }
  return descendants;
}

export function loopDescendantSteps(draft: WorkflowDraft, loopId: string): DesignerStep[] {
  return descendantSteps(draft, loopId);
}

export function tryDescendantSteps(draft: WorkflowDraft, tryId: string): DesignerStep[] {
  return descendantSteps(draft, tryId);
}

export function stepContainerDepth(draft: WorkflowDraft, step: DesignerStep): number {
  const seen = new Set<string>();
  let depth = 0;
  let current = stepParentId(step);
  while (current && !seen.has(current)) {
    seen.add(current);
    depth += 1;
    const parent = draft.steps.find((item) => item.id === current);
    current = parent ? stepParentId(parent) : undefined;
  }
  return depth;
}

const NODE_WIDTH = 300;
const NODE_GAP = 150;
const LOOP_HEADER = 34;
const LOOP_PADDING = 24;

export function stepNodeHeight(step: DesignerStep): number {
  return step.collapsed ? 78 : 158;
}

function distanceToSegment(
  point: { x: number; y: number },
  start: { x: number; y: number },
  end: { x: number; y: number },
): number {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) {
    return Math.hypot(point.x - start.x, point.y - start.y);
  }
  const t = Math.max(
    0,
    Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared),
  );
  return Math.hypot(point.x - (start.x + t * dx), point.y - (start.y + t * dy));
}

/** Find the closest draft edge to a canvas point, for drop-to-insert behavior. */
export function edgeAtPosition(
  draft: WorkflowDraft,
  point: { x: number; y: number },
  threshold = 70,
): string | undefined {
  if (!draft.edges || draft.edges.length === 0) {
    return undefined;
  }
  const boxes = new Map<string, { x: number; y: number; width: number; height: number }>();
  draft.steps.forEach((step, index) => {
    const position = draft.positions?.[step.id] ?? { x: 0, y: index * 180 };
    boxes.set(step.id, {
      x: position.x,
      y: position.y,
      width: 300,
      height: stepNodeHeight(step),
    });
  });

  let best: { id: string; distance: number } | undefined;
  for (const edge of draft.edges) {
    const from = boxes.get(edge.from);
    const to = boxes.get(edge.to);
    if (!from || !to) {
      continue;
    }
    let start = { x: from.x + from.width / 2, y: from.y + from.height };
    let end = { x: to.x + to.width / 2, y: to.y };
    if (to.y < from.y + from.height) {
      const right = to.x >= from.x;
      start = { x: right ? from.x + from.width : from.x, y: from.y + from.height / 2 };
      end = { x: right ? to.x : to.x + to.width, y: to.y + to.height / 2 };
    }
    const distance = distanceToSegment(point, start, end);
    if (distance <= threshold && (!best || distance < best.distance)) {
      best = { id: edge.id, distance };
    }
  }
  return best?.id;
}

export interface StepClipboard {
  steps: DesignerStep[];
  edges: DraftEdge[];
}

export function copyStepsPayload(draft: WorkflowDraft, stepIds: string[]): StepClipboard {
  const selected = new Set(stepIds);
  return {
    steps: draft.steps
      .filter((step) => selected.has(step.id))
      .map((step) => ({ ...step, answers: { ...step.answers } })),
    edges: (draft.edges ?? [])
      .filter((edge) => selected.has(edge.from) && selected.has(edge.to))
      .map((edge) => ({ ...edge })),
  };
}

export function pasteSteps(
  draft: WorkflowDraft,
  clipboard: StepClipboard,
): { draft: WorkflowDraft; stepIds: string[] } {
  const idMap = new Map(clipboard.steps.map((step) => [step.id, makeId('step')]));
  const copies = clipboard.steps.map((step) => ({
    ...step,
    id: idMap.get(step.id)!,
    answers: { ...step.answers },
    loopId: step.loopId ? (idMap.get(step.loopId) ?? step.loopId) : undefined,
    tryId: step.tryId ? (idMap.get(step.tryId) ?? step.tryId) : undefined,
  }));
  if (copies.length === 0) {
    return { draft, stepIds: [] };
  }
  const positions = { ...(draft.positions ?? {}) };
  const fallbackY = Math.max(
    0,
    ...draft.steps.map((step, index) => positions[step.id]?.y ?? index * 180),
  );
  copies.forEach((step, index) => {
    const sourcePosition = positions[clipboard.steps[index]!.id];
    positions[step.id] = sourcePosition
      ? { x: sourcePosition.x + 340, y: sourcePosition.y }
      : { x: 340, y: fallbackY + 180 + index * 180 };
  });
  const edges = [
    ...(draft.edges ?? []),
    ...clipboard.edges.map((edge) => ({
      ...edge,
      id: makeId('edge'),
      from: idMap.get(edge.from)!,
      to: idMap.get(edge.to)!,
    })),
  ];
  return {
    draft: {
      ...draft,
      steps: [...draft.steps, ...copies],
      edges,
      positions,
      updatedAt: now(),
    },
    stepIds: copies.map((step) => step.id),
  };
}

export interface InsertStepResult {
  draft: WorkflowDraft;
  stepId: string;
}

/** Create a step and splice it into an existing edge, preserving the edge condition. */
export function insertStepIntoEdge(
  draft: WorkflowDraft,
  actionId: string,
  edgeId: string,
  position?: { x: number; y: number },
): InsertStepResult | undefined {
  const edge = (draft.edges ?? []).find((item) => item.id === edgeId);
  if (!edge) {
    return undefined;
  }
  const toStep = draft.steps.find((step) => step.id === edge.to);
  const target: AddStepOptions = position ? { position } : {};
  if (toStep?.tryId && toStep.tryRegion) {
    target.tryTarget = { tryId: toStep.tryId, region: toStep.tryRegion };
  } else if (toStep?.loopId) {
    target.loopId = toStep.loopId;
  }

  const beforeEdgeIds = new Set((draft.edges ?? []).map((item) => item.id));
  const next = addStep(draft, actionId, undefined, target);
  const newStep = next.steps[next.steps.length - 1];
  if (!newStep) {
    return undefined;
  }
  const edges = (next.edges ?? []).filter(
    (item) => beforeEdgeIds.has(item.id) && item.id !== edgeId,
  );
  edges.push(createEdge(edge.from, newStep.id));
  edges.push({
    ...createEdge(newStep.id, edge.to),
    ...(edge.condition ? { condition: edge.condition } : {}),
  });
  return {
    draft: {
      ...next,
      edges,
      positions: {
        ...(next.positions ?? {}),
        ...(position ? { [newStep.id]: position } : {}),
      },
      updatedAt: now(),
    },
    stepId: newStep.id,
  };
}

export interface LoopFrame {
  x: number;
  y: number;
  width: number;
  height: number;
  childCount: number;
  depth: number;
}

function frameFromMembers(
  draft: WorkflowDraft,
  members: DesignerStep[],
  childCount: number,
  depth: number,
  emptyFrame?: LoopFrame,
  sizes?: Record<string, { width: number; height: number }>,
  extras?: ReadonlyArray<{ x: number; y: number; width: number; height: number }>,
): LoopFrame {
  if (members.length === 0) {
    return (
      emptyFrame ?? {
        x: 0,
        y: 0,
        width: NODE_WIDTH + LOOP_PADDING * 2,
        height: 220,
        childCount,
        depth,
      }
    );
  }
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const step of members) {
    const position = draft.positions?.[step.id] ?? { x: 0, y: 0 };
    minX = Math.min(minX, position.x);
    minY = Math.min(minY, position.y);
    maxX = Math.max(maxX, position.x + (sizes?.[step.id]?.width ?? NODE_WIDTH));
    maxY = Math.max(maxY, position.y + (sizes?.[step.id]?.height ?? stepNodeHeight(step)));
  }
  for (const extra of extras ?? []) {
    minX = Math.min(minX, extra.x);
    minY = Math.min(minY, extra.y);
    maxX = Math.max(maxX, extra.x + extra.width);
    maxY = Math.max(maxY, extra.y + extra.height);
  }
  return {
    x: minX - LOOP_PADDING,
    y: minY - LOOP_HEADER - LOOP_PADDING,
    width: Math.max(NODE_WIDTH + LOOP_PADDING * 2, maxX - minX + LOOP_PADDING * 2),
    height: Math.max(220, maxY - minY + LOOP_HEADER + LOOP_PADDING * 2),
    childCount,
    depth,
  };
}

export function loopFrameMeasured(
  draft: WorkflowDraft,
  loopId: string,
  sizes: Record<string, { width: number; height: number }>,
): LoopFrame {
  const loop = draft.steps.find((step) => step.id === loopId);
  const descendants = loopDescendantSteps(draft, loopId);
  const members = loop ? [loop, ...descendants] : descendants;
  const childCount = directBodySteps(draft, loopId).length;
  const extras: Array<{ x: number; y: number; width: number; height: number }> = [];
  for (const member of descendants) {
    if (isLoopStep(member)) {
      extras.push(loopFrameMeasured(draft, member.id, sizes));
    } else if (isTryStep(member)) {
      extras.push(...tryRegionFrames(draft, member.id));
    }
  }
  const frame = frameFromMembers(
    draft,
    members,
    childCount,
    loop ? stepContainerDepth(draft, loop) : 0,
    undefined,
    sizes,
    extras,
  );
  return childCount === 0 ? { ...frame, height: frame.height + 44 } : frame;
}

export function loopFrame(draft: WorkflowDraft, loopId: string): LoopFrame {
  const loop = draft.steps.find((step) => step.id === loopId);
  const descendants = loopDescendantSteps(draft, loopId);
  const members = loop ? [loop, ...descendants] : descendants;
  const childCount = directBodySteps(draft, loopId).length;
  const frame = frameFromMembers(
    draft,
    members,
    childCount,
    loop ? stepContainerDepth(draft, loop) : 0,
  );
  return childCount === 0 ? { ...frame, height: frame.height + 44 } : frame;
}

export interface TryRegionFrame extends LoopFrame {
  region: TryRegion;
}

function tryRegionMembers(draft: WorkflowDraft, tryId: string, region: TryRegion): DesignerStep[] {
  const direct = directTrySteps(draft, tryId, region);
  return direct.flatMap((step) => [step, ...descendantSteps(draft, step.id)]);
}

export function tryRegionFrames(draft: WorkflowDraft, tryId: string): TryRegionFrame[] {
  const tryStep = draft.steps.find((step) => step.id === tryId);
  const depth = tryStep ? stepContainerDepth(draft, tryStep) : 0;
  const tryMembers = tryStep
    ? [tryStep, ...tryRegionMembers(draft, tryId, 'try')]
    : tryRegionMembers(draft, tryId, 'try');
  const tryFrame = frameFromMembers(
    draft,
    tryMembers,
    directTrySteps(draft, tryId, 'try').length,
    depth,
  );
  const frames: TryRegionFrame[] = [{ ...tryFrame, region: 'try' }];
  let previous = tryFrame;

  for (const region of ['catch', 'finally'] as const) {
    const members = tryRegionMembers(draft, tryId, region);
    const frame =
      members.length > 0
        ? frameFromMembers(draft, members, directTrySteps(draft, tryId, region).length, depth)
        : {
            x: previous.x,
            y: previous.y + previous.height + 12,
            width: previous.width,
            height: 220,
            childCount: 0,
            depth,
          };
    frames.push({ ...frame, region });
    previous = frame;
  }

  return frames;
}

export type ContainerTarget =
  { kind: 'loop'; id: string } | { kind: 'try'; id: string; region: TryRegion };

export function containerAtPosition(
  draft: WorkflowDraft,
  position: { x: number; y: number },
  margin = 0,
): ContainerTarget | undefined {
  const tryTargets = draft.steps
    .filter(isTryStep)
    .flatMap((step) => tryRegionFrames(draft, step.id).map((frame) => ({ tryId: step.id, frame })))
    .sort((left, right) => right.frame.depth - left.frame.depth);
  for (const { tryId, frame } of tryTargets) {
    if (
      position.x >= frame.x - margin &&
      position.x <= frame.x + frame.width + margin &&
      position.y >= frame.y - margin &&
      position.y <= frame.y + frame.height + margin
    ) {
      return { kind: 'try', id: tryId, region: frame.region };
    }
  }

  const loops = draft.steps
    .filter(isLoopStep)
    .map((step) => ({ id: step.id, frame: loopFrame(draft, step.id) }))
    .sort((left, right) => right.frame.depth - left.frame.depth);
  for (const loop of loops) {
    const { frame } = loop;
    if (
      position.x >= frame.x - margin &&
      position.x <= frame.x + frame.width + margin &&
      position.y >= frame.y - margin &&
      position.y <= frame.y + frame.height + margin
    ) {
      return { kind: 'loop', id: loop.id };
    }
  }
  return undefined;
}

export function loopIdAtPosition(
  draft: WorkflowDraft,
  position: { x: number; y: number },
): string | undefined {
  const target = containerAtPosition(draft, position);
  return target?.kind === 'loop' ? target.id : undefined;
}

export function autoLayoutPositions(
  draft: WorkflowDraft,
): Record<string, { x: number; y: number }> {
  const positions: Record<string, { x: number; y: number }> = {};
  const containerIds = new Set(
    draft.steps.filter((step) => isLoopStep(step) || isTryStep(step)).map((step) => step.id),
  );
  const parentOf = (step: DesignerStep): string | undefined => {
    const parentId = stepParentId(step);
    return parentId && containerIds.has(parentId) ? parentId : undefined;
  };

  function layoutSequence(
    select: (step: DesignerStep) => boolean,
    x: number,
    startY: number,
  ): number {
    let y = startY;
    for (const step of draft.steps.filter(select)) {
      positions[step.id] = { x, y };
      y += NODE_GAP;
      if (isLoopStep(step)) {
        y = layoutSequence((child) => parentOf(child) === step.id, x, y + 10) + 10;
      } else if (isTryStep(step)) {
        for (const region of ['try', 'catch', 'finally'] as const) {
          y =
            layoutSequence(
              (child) => child.tryId === step.id && child.tryRegion === region,
              x + 80,
              y + 10,
            ) + 10;
        }
      }
    }
    return y;
  }

  layoutSequence((step) => parentOf(step) === undefined, 0, 0);
  for (const step of draft.steps) {
    if (!positions[step.id]) {
      positions[step.id] = { x: 0, y: Object.keys(positions).length * NODE_GAP };
    }
  }
  return positions;
}

export function createDraft(name = t('ui.designer.modelTs.unnamedTask')): WorkflowDraft {
  const timestamp = now();
  return {
    id: makeId('task'),
    name,
    steps: [],
    edges: [],
    positions: {},
    variables: {},
    groups: [],
    annotations: [],
    schedule: { type: 'manual' },
    status: 'draft',
    version: 0,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

export function createAnnotation(
  position: { x: number; y: number },
  text = t('ui.designer.modelTs.writeProcessDescriptionHere'),
): DraftAnnotation {
  return { id: makeId('note'), text, position, color: 'yellow' };
}

export function createGroup(
  position: { x: number; y: number },
  size?: { width?: number; height?: number },
): DraftGroup {
  return {
    id: makeId('group'),
    title: t('ui.designer.modelTs.group'),
    position,
    width: size?.width ?? 520,
    height: size?.height ?? 340,
    color: 'blue',
  };
}

export function addComment(
  draft: WorkflowDraft,
  text: string,
  target?: { stepId?: string; edgeId?: string },
  author = t('ui.designer.modelTs.localUser'),
): WorkflowDraft {
  const comment: DraftComment = {
    id: makeId('comment'),
    author,
    text: text.trim(),
    stepId: target?.stepId,
    edgeId: target?.edgeId,
    createdAt: new Date().toISOString(),
    resolved: false,
  };
  return {
    ...draft,
    comments: [...(draft.comments ?? []), comment],
    updatedAt: new Date().toISOString(),
  };
}

export function toggleCommentResolved(draft: WorkflowDraft, commentId: string): WorkflowDraft {
  return {
    ...draft,
    comments: (draft.comments ?? []).map((comment) =>
      comment.id === commentId ? { ...comment, resolved: !comment.resolved } : comment,
    ),
    updatedAt: new Date().toISOString(),
  };
}

export function removeComment(draft: WorkflowDraft, commentId: string): WorkflowDraft {
  return {
    ...draft,
    comments: (draft.comments ?? []).filter((comment) => comment.id !== commentId),
    updatedAt: new Date().toISOString(),
  };
}

export function setDraftLock(draft: WorkflowDraft, owner: string | null): WorkflowDraft {
  const rest: WorkflowDraft = { ...draft };
  delete rest.lock;
  return {
    ...rest,
    ...(owner ? { lock: { owner, lockedAt: new Date().toISOString() } } : {}),
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Merge collaboration metadata from the cloud copy into a local draft before
 * uploading. Steps and layout stay local; comments are unioned, variables keep
 * local values, and the newest lock wins.
 */
export function mergeCloudDraft(local: WorkflowDraft, remote: WorkflowDraft): WorkflowDraft {
  const comments = [...(local.comments ?? [])];
  const commentIds = new Set(comments.map((comment) => comment.id));
  for (const comment of remote.comments ?? []) {
    if (!commentIds.has(comment.id)) {
      comments.push(comment);
    }
  }
  const variables = { ...(remote.variables ?? {}), ...(local.variables ?? {}) };
  let lock = local.lock;
  if (!lock || (remote.lock && remote.lock.lockedAt > lock.lockedAt)) {
    lock = remote.lock;
  }
  const rest: WorkflowDraft = { ...local };
  delete rest.lock;
  return {
    ...rest,
    ...(Object.keys(variables).length > 0 ? { variables } : {}),
    ...(comments.length > 0 ? { comments } : {}),
    ...(lock ? { lock } : {}),
  };
}

export function setDraftFolder(draft: WorkflowDraft, folder: string): WorkflowDraft {
  return {
    ...draft,
    ...(folder.trim() ? { folder: folder.trim() } : { folder: undefined }),
    updatedAt: new Date().toISOString(),
  };
}

export function setDraftTags(draft: WorkflowDraft, tags: string[]): WorkflowDraft {
  return {
    ...draft,
    ...(tags.length > 0 ? { tags } : { tags: undefined }),
    updatedAt: new Date().toISOString(),
  };
}

export function updateAnnotation(
  draft: WorkflowDraft,
  annotationId: string,
  patch: Partial<Pick<DraftAnnotation, 'text' | 'position' | 'color'>>,
): WorkflowDraft {
  return {
    ...draft,
    annotations: (draft.annotations ?? []).map((annotation) =>
      annotation.id === annotationId ? { ...annotation, ...patch } : annotation,
    ),
    updatedAt: now(),
  };
}

export function updateGroup(
  draft: WorkflowDraft,
  groupId: string,
  patch: Partial<Pick<DraftGroup, 'title' | 'position' | 'width' | 'height' | 'color'>>,
): WorkflowDraft {
  return {
    ...draft,
    groups: (draft.groups ?? []).map((group) =>
      group.id === groupId ? { ...group, ...patch } : group,
    ),
    updatedAt: now(),
  };
}

export function removeAnnotation(draft: WorkflowDraft, annotationId: string): WorkflowDraft {
  return {
    ...draft,
    annotations: (draft.annotations ?? []).filter((annotation) => annotation.id !== annotationId),
    updatedAt: now(),
  };
}

export function removeGroup(draft: WorkflowDraft, groupId: string): WorkflowDraft {
  return {
    ...draft,
    groups: (draft.groups ?? []).filter((group) => group.id !== groupId),
    updatedAt: now(),
  };
}

export function createEdge(from: string, to: string, condition?: string): DraftEdge {
  return {
    id: makeId('edge'),
    from,
    to,
    ...(condition ? { condition } : {}),
  };
}

function resolveRecordedValue(value: string, variables: Workflow['variables'] | undefined): string {
  if (!variables) {
    return value;
  }
  return value.replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (match, name: string) => {
    const variable = variables[name];
    return variable?.value === undefined ? match : String(variable.value);
  });
}

export function draftFromRecordedWorkflow(
  workflow: Workflow,
  name = workflow.name || t('ui.designer.modelTs.recordedNewTasks'),
): WorkflowDraft {
  const draft = createDraft(name);
  const steps: DesignerStep[] = [];

  for (const node of workflow.nodes) {
    const action = findActionByNodeType(node.type);
    if (!action) {
      continue;
    }
    const params = (node.params ?? {}) as Record<string, unknown>;
    const answers: Record<string, string> = {};
    for (const question of action.questions) {
      const raw = params[question.key];
      if (typeof raw === 'string') {
        answers[question.key] = resolveRecordedValue(raw, workflow.variables);
      } else if (typeof raw === 'number' || typeof raw === 'boolean') {
        answers[question.key] = String(raw);
      }
    }
    for (const [key, raw] of Object.entries(params)) {
      if (answers[key] !== undefined) {
        continue;
      }
      if (typeof raw === 'string') {
        answers[key] = resolveRecordedValue(raw, workflow.variables);
      } else if (typeof raw === 'number' || typeof raw === 'boolean') {
        answers[key] = String(raw);
      }
    }
    const step = createStep(action.id, answers);
    step.title = node.title || tData(action.titleKey);
    if (typeof node.retry === 'number') {
      step.retry = node.retry;
    }
    if (typeof node.retryDelayMs === 'number') {
      step.retryDelayMs = node.retryDelayMs;
    }
    if (typeof node.timeoutMs === 'number') {
      step.timeoutMs = node.timeoutMs;
    }
    if (node.onError === 'continue' || node.onError === 'skip' || node.onError === 'stop') {
      step.onError = node.onError;
    }
    if (node.runIf) {
      step.runIf = node.runIf;
    }
    if (node.breakpoint === true) {
      step.breakpoint = true;
    }
    steps.push(step);
  }

  return {
    ...draft,
    name,
    steps,
    edges: steps.slice(1).map((step, index) => createEdge(steps[index]!.id, step.id)),
    positions: Object.fromEntries(steps.map((step, index) => [step.id, { x: 0, y: index * 180 }])),
  };
}

function linearWorkflowNodes(workflow: Workflow): {
  nodes: Workflow['nodes'];
  linear: boolean;
} {
  if (workflow.nodes.some((node) => node.body || node.catchBody || node.finallyBody)) {
    return { nodes: workflow.nodes, linear: false };
  }
  const outgoing = new Map<string, string[]>();
  const incoming = new Map<string, number>();
  for (const node of workflow.nodes) {
    incoming.set(node.id, 0);
  }
  for (const edge of workflow.edges ?? []) {
    outgoing.set(edge.from, [...(outgoing.get(edge.from) ?? []), edge.to]);
    incoming.set(edge.to, (incoming.get(edge.to) ?? 0) + 1);
  }
  if (
    [...outgoing.values()].some((targets) => targets.length > 1) ||
    [...incoming.values()].some((count) => count > 1)
  ) {
    return { nodes: workflow.nodes, linear: false };
  }
  const byId = new Map(workflow.nodes.map((node) => [node.id, node]));
  let current = workflow.startNodeId ? byId.get(workflow.startNodeId) : workflow.nodes[0];
  const ordered: Workflow['nodes'] = [];
  const seen = new Set<string>();
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    ordered.push(current);
    const nextId = (outgoing.get(current.id) ?? [])[0];
    current = nextId ? byId.get(nextId) : undefined;
  }
  if (ordered.length !== workflow.nodes.length) {
    return { nodes: workflow.nodes, linear: false };
  }
  return { nodes: ordered, linear: true };
}

export function draftFromImportedWorkflow(
  input: Workflow,
  name = input.name || t('ui.designer.modelTs.importedProcess'),
): { draft: WorkflowDraft; warnings: string[] } {
  const migration = migrateWorkflow(input);
  const workflow = migration.workflow;
  const { nodes, linear } = linearWorkflowNodes(workflow);
  const draft = draftFromRecordedWorkflow({ ...workflow, nodes }, name);
  const warnings: string[] = migration.issues.map((issue) => issue.message);
  if (!linear) {
    warnings.push(t('ui.designer.modelTs.processesContainingBranchesLoopsOrExceptionConta'));
  }
  const unsupported = nodes.filter((node) => !findActionByNodeType(node.type));
  if (unsupported.length > 0) {
    warnings.push(
      t('ui.designer.modelTs.nodesHaveNoEditableBusinessCardsAndWill', {
        length: unsupported.length,
      }),
    );
  }
  const variables: Record<string, DraftVariable> = {};
  for (const [variableName, variable] of Object.entries(workflow.variables ?? {})) {
    if (variable.type === 'secretRef') {
      continue;
    }
    variables[variableName] = {
      type: variable.type,
      value:
        variable.value === undefined || variable.value === null
          ? ''
          : typeof variable.value === 'string'
            ? variable.value
            : JSON.stringify(variable.value),
      description: variable.description,
      ...(variable.input ? { input: true } : {}),
    };
  }
  if (
    draft.steps.some((step) => step.actionId === 'desktop-launch-app') &&
    !variables.windowTitle
  ) {
    variables.windowTitle = { type: 'string', value: '' };
  }
  return {
    draft: {
      ...draft,
      ...(Object.keys(variables).length > 0 ? { variables } : {}),
    },
    warnings,
  };
}

export interface AddStepOptions {
  loopId?: string;
  tryTarget?: { tryId: string; region: TryRegion };
  position?: { x: number; y: number };
}

export function addStep(
  draft: WorkflowDraft,
  actionId: string,
  answers?: Record<string, string>,
  options: AddStepOptions = {},
): WorkflowDraft {
  const tryStep =
    options.tryTarget &&
    draft.steps.some((item) => item.id === options.tryTarget?.tryId && isTryStep(item))
      ? draft.steps.find((item) => item.id === options.tryTarget?.tryId)
      : undefined;
  const loop =
    !tryStep &&
    options.loopId &&
    draft.steps.some((item) => item.id === options.loopId && isLoopStep(item))
      ? draft.steps.find((item) => item.id === options.loopId)
      : undefined;
  const step = createStep(actionId, answers, loop?.id);
  if (tryStep && options.tryTarget) {
    step.tryId = tryStep.id;
    step.tryRegion = options.tryTarget.region;
  }
  const edges = [...(draft.edges ?? [])];

  if (tryStep && options.tryTarget) {
    const region = options.tryTarget.region;
    const siblings = directTrySteps(draft, tryStep.id, region);
    const previous = siblings[siblings.length - 1];
    if (previous) {
      edges.push(createEdge(previous.id, step.id));
    } else if (region === 'try') {
      edges.push(createEdge(tryStep.id, step.id));
    }
  } else if (loop) {
    const body = directBodySteps(draft, loop.id);
    const previous = body[body.length - 1];
    edges.push(createEdge(previous?.id ?? loop.id, step.id));
  } else {
    const rootSteps = draft.steps.filter((item) => !item.loopId && !item.tryId);
    const previous = rootSteps[rootSteps.length - 1];
    if (previous) {
      edges.push(createEdge(previous.id, step.id));
    }
  }

  const maxY = Math.max(0, ...draft.steps.map((item) => draft.positions?.[item.id]?.y ?? 0));
  const loopPosition = loop ? draft.positions?.[loop.id] : undefined;
  const bodyPositions = loop
    ? directBodySteps(draft, loop.id).map((item) => draft.positions?.[item.id])
    : [];
  const lastBodyY = Math.max(
    ...bodyPositions.map((position) => position?.y ?? Number.NEGATIVE_INFINITY),
    loopPosition?.y ?? 0,
  );
  const tryFrame =
    tryStep && options.tryTarget
      ? tryRegionFrames(draft, tryStep.id).find(
          (frame) => frame.region === options.tryTarget?.region,
        )
      : undefined;
  const trySiblings =
    tryStep && options.tryTarget ? directTrySteps(draft, tryStep.id, options.tryTarget.region) : [];
  const lastTryY = Math.max(
    ...trySiblings.map((item) => draft.positions?.[item.id]?.y ?? Number.NEGATIVE_INFINITY),
  );
  const tryPosition = tryStep ? draft.positions?.[tryStep.id] : undefined;

  const position =
    options.position ??
    (tryStep && options.tryTarget
      ? {
          x: (tryFrame?.x ?? 0) + 60,
          y:
            trySiblings.length > 0 && Number.isFinite(lastTryY)
              ? lastTryY + 180
              : options.tryTarget.region === 'try'
                ? (tryPosition?.y ?? 0) + 180
                : (tryFrame?.y ?? 0) + LOOP_HEADER + LOOP_PADDING,
        }
      : loop
        ? {
            x: loopPosition?.x ?? 0,
            y: Number.isFinite(lastBodyY) ? lastBodyY + 180 : (loopPosition?.y ?? 0) + 220,
          }
        : { x: 0, y: maxY + 180 });

  return syncWriteTableSources({
    ...draft,
    steps: [...draft.steps, step],
    edges,
    positions: {
      ...(draft.positions ?? {}),
      [step.id]: position,
    },
    updatedAt: now(),
  });
}

export interface GeneratedStepInput {
  actionId: string;
  answers: Record<string, string>;
  group?: number;
  tryGroup?: number;
  tryRegion?: 'try' | 'catch';
  branchGroup?: number;
  branchRegion?: 'then' | 'else' | 'switch';
  switchCase?: number;
}

/**
 * Appends generated steps, including try/catch regions and if/else branches.
 * Branch steps are wired with the engine's `__lastCondition` edge conditions.
 */
export function appendGeneratedSteps(
  draft: WorkflowDraft,
  steps: GeneratedStepInput[],
): { draft: WorkflowDraft; stepIds: string[] } {
  let next = draft;
  const stepIds: string[] = [];
  const branches = new Map<number, { ifId: string; then: string[]; else: string[] }>();
  const switchBranches = new Map<number, Map<number, string[]>>();
  for (const step of steps) {
    const tryId = step.tryGroup === undefined ? undefined : stepIds[step.tryGroup];
    const loopId = step.group === undefined ? undefined : stepIds[step.group];
    next = addStep(
      next,
      step.actionId,
      step.answers,
      tryId && step.tryRegion
        ? { tryTarget: { tryId, region: step.tryRegion } }
        : loopId
          ? { loopId }
          : {},
    );
    const added = next.steps[next.steps.length - 1];
    const id = added?.id ?? '';
    stepIds.push(id);
    if (step.branchRegion === 'switch' && step.branchGroup !== undefined && id) {
      const group = switchBranches.get(step.branchGroup) ?? new Map<number, string[]>();
      const caseIndex = step.switchCase ?? 0;
      group.set(caseIndex, [...(group.get(caseIndex) ?? []), id]);
      switchBranches.set(step.branchGroup, group);
    } else if (
      (step.branchRegion === 'then' || step.branchRegion === 'else') &&
      step.branchGroup !== undefined &&
      id
    ) {
      const group = branches.get(step.branchGroup) ?? {
        ifId: stepIds[step.branchGroup] ?? '',
        then: [],
        else: [],
      };
      group[step.branchRegion].push(id);
      branches.set(step.branchGroup, group);
    }
  }

  for (const [groupIndex, group] of branches) {
    const ifId = group.ifId || stepIds[groupIndex] || '';
    if (!ifId) continue;
    const branchIds = new Set([ifId, ...group.then, ...group.else]);
    const branchIndexes = [...group.then, ...group.else]
      .map((id) => stepIds.indexOf(id))
      .filter((index) => index >= 0);
    const lastBranchIndex = branchIndexes.length > 0 ? Math.max(...branchIndexes) : groupIndex;
    let nextRoot = '';
    for (let index = lastBranchIndex + 1; index < steps.length; index += 1) {
      const candidate = stepIds[index];
      if (candidate && !branchIds.has(candidate)) {
        nextRoot = candidate;
        break;
      }
    }
    next = {
      ...next,
      edges: (next.edges ?? []).filter(
        (edge) =>
          (edge.to === ifId && !branchIds.has(edge.from)) ||
          (!branchIds.has(edge.from) && !branchIds.has(edge.to)),
      ),
    };
    const link = (from: string, to: string, condition?: string): void => {
      if (!from || !to) return;
      const exists = (next.edges ?? []).some(
        (edge) => edge.from === from && edge.to === to && edge.condition === condition,
      );
      if (!exists) next = addDraftEdge(next, from, to, condition);
    };
    if (group.then.length > 0) {
      link(ifId, group.then[0]!, '{{__lastCondition}} == true');
      for (let index = 1; index < group.then.length; index += 1) {
        link(group.then[index - 1]!, group.then[index]!);
      }
      if (nextRoot) link(group.then[group.then.length - 1]!, nextRoot);
    }
    if (group.else.length > 0) {
      link(ifId, group.else[0]!, '{{__lastCondition}} == false');
      for (let index = 1; index < group.else.length; index += 1) {
        link(group.else[index - 1]!, group.else[index]!);
      }
      if (nextRoot) link(group.else[group.else.length - 1]!, nextRoot);
    }
    if (group.else.length === 0 && nextRoot) {
      link(ifId, nextRoot, '{{__lastCondition}} == false');
    }
    if (group.then.length === 0 && nextRoot) {
      link(ifId, nextRoot, '{{__lastCondition}} == true');
    }
  }

  for (const [groupIndex, cases] of switchBranches) {
    const switchId = stepIds[groupIndex];
    if (!switchId) continue;
    const branchIds = new Set<string>([switchId]);
    for (const caseSteps of cases.values()) {
      for (const id of caseSteps) branchIds.add(id);
    }
    const branchIndexes = [...branchIds]
      .map((id) => stepIds.indexOf(id))
      .filter((index) => index >= 0);
    const lastBranchIndex = branchIndexes.length > 0 ? Math.max(...branchIndexes) : groupIndex;
    let nextRoot = '';
    for (let index = lastBranchIndex + 1; index < steps.length; index += 1) {
      const candidate = stepIds[index];
      if (candidate && !branchIds.has(candidate)) {
        nextRoot = candidate;
        break;
      }
    }
    next = {
      ...next,
      edges: (next.edges ?? []).filter(
        (edge) => !branchIds.has(edge.from) && !branchIds.has(edge.to),
      ),
    };
    const link = (from: string, to: string, condition?: string): void => {
      if (!from || !to) return;
      const exists = (next.edges ?? []).some(
        (edge) => edge.from === from && edge.to === to && edge.condition === condition,
      );
      if (!exists) next = addDraftEdge(next, from, to, condition);
    };
    for (const [caseIndex, caseSteps] of [...cases.entries()].sort(
      (left, right) => left[0] - right[0],
    )) {
      if (caseSteps.length === 0) continue;
      link(switchId, caseSteps[0]!, `{{__switchCase}} == ${caseIndex}`);
      for (let index = 1; index < caseSteps.length; index += 1) {
        link(caseSteps[index - 1]!, caseSteps[index]!);
      }
      if (nextRoot) link(caseSteps[caseSteps.length - 1]!, nextRoot);
    }
  }

  return { draft: next, stepIds };
}

function repairLoopBodyEdges(draft: WorkflowDraft): DraftEdge[] {
  const edges = [...(draft.edges ?? [])];
  for (const loop of draft.steps.filter(isLoopStep)) {
    const first = directBodySteps(draft, loop.id)[0];
    if (!first) {
      continue;
    }
    const exists = edges.some((edge) => edge.from === loop.id && edge.to === first.id);
    if (!exists) {
      edges.push(createEdge(loop.id, first.id));
    }
  }
  return edges;
}

export function removeStep(draft: WorkflowDraft, stepId: string): WorkflowDraft {
  const step = draft.steps.find((item) => item.id === stepId);
  if (!step) {
    return draft;
  }
  const removed = new Set<string>([
    stepId,
    ...loopDescendantSteps(draft, stepId).map((item) => item.id),
  ]);
  const incoming = (draft.edges ?? []).filter(
    (edge) => edge.to === stepId && !removed.has(edge.from),
  );
  const outgoing = (draft.edges ?? []).filter(
    (edge) => edge.from === stepId && !removed.has(edge.to),
  );
  let edges = (draft.edges ?? []).filter(
    (edge) => !removed.has(edge.from) && !removed.has(edge.to),
  );
  if (
    incoming.length === 1 &&
    outgoing.length === 1 &&
    !incoming[0]?.condition &&
    !outgoing[0]?.condition
  ) {
    const duplicate = edges.some(
      (edge) => edge.from === incoming[0]!.from && edge.to === outgoing[0]!.to,
    );
    if (!duplicate) {
      edges = [...edges, createEdge(incoming[0]!.from, outgoing[0]!.to)];
    }
  }
  const positions = { ...(draft.positions ?? {}) };
  for (const id of removed) {
    delete positions[id];
  }
  const steps = draft.steps.filter((item) => !removed.has(item.id));
  const next = { ...draft, steps, edges, positions };
  return { ...next, edges: repairLoopBodyEdges(next), updatedAt: now() };
}

export function duplicateStep(draft: WorkflowDraft, stepId: string): WorkflowDraft {
  const index = draft.steps.findIndex((step) => step.id === stepId);
  if (index < 0) {
    return draft;
  }
  const source = draft.steps[index]!;
  const subtree = [source, ...loopDescendantSteps(draft, stepId)];
  const idMap = new Map(subtree.map((step) => [step.id, makeId('step')]));
  const copies = subtree.map((step) => ({
    ...step,
    id: idMap.get(step.id)!,
    answers: { ...step.answers },
    title:
      step.id === source.id ? t('ui.designer.modelTs.copy', { title: step.title }) : step.title,
    loopId: step.loopId ? (idMap.get(step.loopId) ?? step.loopId) : undefined,
    tryId: step.tryId ? (idMap.get(step.tryId) ?? step.tryId) : undefined,
  }));
  const copyById = new Map(copies.map((copy) => [copy.id, copy]));
  const copyRoot = copyById.get(idMap.get(source.id)!)!;

  const steps = [...draft.steps];
  steps.splice(index + 1, 0, ...copies);

  const subtreeIds = new Set(subtree.map((step) => step.id));
  const edges: DraftEdge[] = [];
  for (const edge of draft.edges ?? []) {
    if (subtreeIds.has(edge.from) && subtreeIds.has(edge.to)) {
      edges.push({ ...edge });
      edges.push({
        id: makeId('edge'),
        from: idMap.get(edge.from)!,
        to: idMap.get(edge.to)!,
        ...(edge.condition ? { condition: edge.condition } : {}),
      });
      continue;
    }
    if (edge.from === stepId && !subtreeIds.has(edge.to)) {
      edges.push({ ...edge, id: makeId('edge'), from: copyRoot.id });
      continue;
    }
    edges.push({ ...edge });
  }
  edges.push(createEdge(stepId, copyRoot.id));

  const positions = { ...(draft.positions ?? {}) };
  for (const step of subtree) {
    const sourcePosition = draft.positions?.[step.id];
    if (sourcePosition) {
      positions[idMap.get(step.id)!] = {
        x: sourcePosition.x + 60,
        y: sourcePosition.y + 100,
      };
    }
  }
  if (!positions[copyRoot.id]) {
    positions[copyRoot.id] = { x: 60, y: index * 180 };
  }

  return {
    ...draft,
    steps,
    edges,
    positions,
    updatedAt: now(),
  };
}

export function moveStep(draft: WorkflowDraft, stepId: string, offset: number): WorkflowDraft {
  const index = draft.steps.findIndex((step) => step.id === stepId);
  const target = index + offset;
  if (index < 0 || target < 0 || target >= draft.steps.length) {
    return draft;
  }
  const steps = [...draft.steps];
  const [step] = steps.splice(index, 1);
  steps.splice(target, 0, step!);
  return { ...draft, steps, updatedAt: now() };
}

export function updateStep(
  draft: WorkflowDraft,
  stepId: string,
  patch: Partial<
    Pick<
      DesignerStep,
      | 'title'
      | 'collapsed'
      | 'answers'
      | 'retry'
      | 'retryDelayMs'
      | 'timeoutMs'
      | 'onError'
      | 'runIf'
      | 'breakpoint'
      | 'disabled'
    >
  >,
): WorkflowDraft {
  return {
    ...draft,
    steps: draft.steps.map((step) => (step.id === stepId ? { ...step, ...patch } : step)),
    updatedAt: now(),
  };
}

export function updateAnswer(
  draft: WorkflowDraft,
  stepId: string,
  key: string,
  value: string,
): WorkflowDraft {
  return {
    ...draft,
    steps: draft.steps.map((step) =>
      step.id === stepId ? { ...step, answers: { ...step.answers, [key]: value } } : step,
    ),
    updatedAt: now(),
  };
}

export function renameDraft(draft: WorkflowDraft, name: string): WorkflowDraft {
  return { ...draft, name, updatedAt: now() };
}

export function updateDraftSchedule(draft: WorkflowDraft, schedule: Schedule): WorkflowDraft {
  return { ...draft, schedule, updatedAt: now() };
}

export function moveStepPosition(
  draft: WorkflowDraft,
  stepId: string,
  position: { x: number; y: number },
): WorkflowDraft {
  return {
    ...draft,
    positions: { ...(draft.positions ?? {}), [stepId]: position },
    updatedAt: now(),
  };
}

export function addDraftEdge(
  draft: WorkflowDraft,
  from: string,
  to: string,
  condition?: string,
): WorkflowDraft {
  if (from === to) {
    return draft;
  }
  const edges = draft.edges ?? [];
  const duplicate = edges.some(
    (edge) => edge.from === from && edge.to === to && (edge.condition ?? '') === (condition ?? ''),
  );
  if (duplicate) {
    return draft;
  }
  return {
    ...draft,
    edges: [...edges, createEdge(from, to, condition)],
    updatedAt: now(),
  };
}

export function reconnectDraftEdge(
  draft: WorkflowDraft,
  edgeId: string,
  from: string,
  to: string,
  condition?: string,
): WorkflowDraft {
  if (from === to) {
    return draft;
  }
  const edge = (draft.edges ?? []).find((item) => item.id === edgeId);
  if (!edge) {
    return draft;
  }
  const duplicate = (draft.edges ?? []).some(
    (item) =>
      item.id !== edgeId &&
      item.from === from &&
      item.to === to &&
      (condition !== undefined ? item.condition === condition : item.condition === edge.condition),
  );
  if (duplicate) {
    return draft;
  }
  return {
    ...draft,
    edges: (draft.edges ?? []).map((item) =>
      item.id === edgeId
        ? {
            ...item,
            from,
            to,
            ...(condition !== undefined
              ? condition
                ? { condition }
                : { condition: undefined }
              : {}),
          }
        : item,
    ),
    updatedAt: now(),
  };
}

export function removeDraftEdge(draft: WorkflowDraft, edgeId: string): WorkflowDraft {
  return {
    ...draft,
    edges: (draft.edges ?? []).filter((edge) => edge.id !== edgeId),
    updatedAt: now(),
  };
}

export function stepAction(step: DesignerStep): BusinessAction {
  const action = resolveBusinessAction(step.actionId);
  if (!action) {
    throw new Error(`unknown business action: ${step.actionId}`);
  }
  return action;
}

export function stepDescription(step: DesignerStep): string {
  const action = stepAction(step);
  return action.describe(action.buildParams(step.answers));
}

export interface StepIoPreview {
  inputs: string[];
  outputs: Array<{ name: string; type: string }>;
}

function collectVariableNames(value: unknown, names: Set<string>): void {
  if (typeof value === 'string') {
    for (const match of value.matchAll(/\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g)) {
      if (match[1]) {
        names.add(match[1]);
      }
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      collectVariableNames(item, names);
    }
    return;
  }
  if (value !== null && typeof value === 'object') {
    for (const item of Object.values(value)) {
      collectVariableNames(item, names);
    }
  }
}

export function stepIoPreview(draft: WorkflowDraft, step: DesignerStep): StepIoPreview {
  const action = stepAction(step);
  const index = Math.max(
    0,
    draft.steps.findIndex((item) => item.id === step.id),
  );
  const params = action.buildParams(step.answers);
  const names = new Set<string>();
  collectVariableNames(params, names);
  const inputs = [...names];
  const outputs: Array<{ name: string; type: string }> = [];

  const output = actionOutputInfo(action, params, index);
  if (output.name) {
    outputs.push({ name: output.name, type: output.type });
  }
  outputs.push(...extraOutputNames(action, params));
  if (action.nodeType === 'logic.if') {
    outputs.push({ name: '__lastCondition', type: 'boolean' });
  } else if (action.nodeType === 'logic.switch') {
    outputs.push(
      { name: '__switchValue', type: 'string' },
      { name: '__switchCase', type: 'number' },
    );
  } else if (action.nodeType === 'logic.try') {
    outputs.push(
      { name: '__lastError', type: 'object' },
      { name: '__lastErrorMessage', type: 'string' },
      { name: '__lastErrorCode', type: 'string' },
    );
  }

  return { inputs, outputs };
}

export type VariableSource = 'draft' | 'step' | 'runtime';

export interface VariableOption {
  name: string;
  type: string;
  source: VariableSource;
  description?: string;
  alias?: string;
}

function runtimeVariableType(value: unknown): string {
  if (Array.isArray(value)) return 'table';
  if (value === null) return 'unknown';
  return typeof value;
}

/**
 * Variables a step can reference: declared draft variables, outputs from
 * earlier steps, and values observed in the latest run.
 */
export function draftVariableOptions(
  draft: WorkflowDraft,
  stepId?: string,
  runtimeVariables?: Record<string, unknown> | null,
): VariableOption[] {
  const options = new Map<string, VariableOption>();
  for (const [name, variable] of Object.entries(draft.variables ?? {})) {
    options.set(name, {
      name,
      type: variable.type,
      source: 'draft',
      description: variable.description,
      alias: variable.alias,
    });
  }

  const currentIndex = stepId ? draft.steps.findIndex((step) => step.id === stepId) : -1;
  const limit = currentIndex < 0 ? draft.steps.length : currentIndex;
  for (const step of draft.steps.slice(0, limit)) {
    try {
      const action = stepAction(step);
      const description = step.title || tData(action.titleKey);
      for (const output of stepIoPreview(draft, step).outputs) {
        if (options.has(output.name)) continue;
        options.set(output.name, {
          name: output.name,
          type: output.type,
          source: 'step',
          description,
        });
      }
    } catch {
      // A malformed step should not hide the remaining variables.
    }
  }

  for (const [name, value] of Object.entries(runtimeVariables ?? {})) {
    if (options.has(name)) continue;
    options.set(name, {
      name,
      type: runtimeVariableType(value),
      source: 'runtime',
    });
  }
  return [...options.values()];
}

export function highRiskSteps(draft: WorkflowDraft): DesignerStep[] {
  return draft.steps.filter((step) => stepAction(step).risk === 'high');
}

function outputVariableType(type: string): WorkflowVariable['type'] {
  return type as WorkflowVariable['type'];
}

/** Output bases that hold a table when the card has no `output` declaration. */
const TABLE_OUTPUT_BASES = new Set([
  'tableResult',
  'fileMatches',
  'browserTabs',
  'consoleLogs',
  'accessibilitySnapshot',
  'emulators',
  'apps',
  'contacts',
  'calendarEvents',
  'services',
  'scheduledTasks',
  'attachments',
  'ocrFields',
]);

/** Cards that always produce a table, even when the output question is custom. */
const ALWAYS_TABLE_NODE_TYPES = new Set(['data.group']);

export interface StepOutputInfo {
  name: string;
  base: string;
  type: 'table' | 'string';
}

/**
 * Resolve a step's output variable. The base name comes from the card's
 * `output` declaration or from the output name in `buildParams`; the step
 * index makes it unique (`excel_1`, `sshResult_3`, ...).
 */
export function actionOutputInfo(
  action: BusinessAction,
  params: Record<string, unknown>,
  index: number,
): StepOutputInfo {
  const base =
    action.output?.defaultName ??
    (typeof params.output === 'string' && params.output.trim() && !params.output.includes('{{')
      ? params.output.trim()
      : '');
  if (!base) return { name: '', base: '', type: 'string' };
  const type =
    action.output?.variableType ??
    (TABLE_OUTPUT_BASES.has(base) || ALWAYS_TABLE_NODE_TYPES.has(action.nodeType)
      ? 'table'
      : 'string');
  return { name: `${base}_${index + 1}`, base, type };
}

export function stepOutputInfo(step: DesignerStep, index: number): StepOutputInfo {
  const action = stepAction(step);
  return actionOutputInfo(action, action.buildParams(step.answers ?? {}), index);
}

function extraOutputNames(
  action: BusinessAction,
  params: Record<string, unknown>,
): Array<{ name: string; type: string }> {
  const outputs: Array<{ name: string; type: string }> = [];
  if (action.nodeType === 'logic.subflow' || action.nodeType === 'logic.retry') {
    const requested = Array.isArray(params.outputs) ? params.outputs : [];
    for (const name of requested) {
      if (typeof name === 'string' && /^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
        outputs.push({ name, type: 'string' });
      }
    }
  }
  if (action.nodeType === 'logic.setVariable') {
    const name = typeof params.name === 'string' ? params.name.trim() : '';
    if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
      outputs.push({ name, type: 'string' });
    }
  }
  if (action.nodeType === 'logic.forEach') {
    const itemVariable =
      typeof params.itemVariable === 'string' &&
      /^[A-Za-z_][A-Za-z0-9_]*$/.test(params.itemVariable)
        ? params.itemVariable
        : 'row';
    outputs.push({ name: itemVariable, type: 'string' });
    outputs.push({ name: `${itemVariable}Index`, type: 'number' });
  }
  return outputs;
}

/**
 * Fill a missing table source on write steps from the nearest earlier table
 * output. Explicit user selections are preserved.
 */
export function syncWriteTableSources(draft: WorkflowDraft): WorkflowDraft {
  let lastTable = '';
  let changed = false;
  const steps = draft.steps.map((step, index) => {
    const action = stepAction(step);
    let next = step;
    if (action.usesTable && !(step.answers.table ?? '').trim() && lastTable) {
      next = {
        ...step,
        answers: { ...step.answers, table: `{{${lastTable}}}` },
      };
      changed = true;
    }
    const nextAction = stepAction(next);
    const output = actionOutputInfo(nextAction, nextAction.buildParams(next.answers ?? {}), index);
    if (output.type === 'table' && output.name) lastTable = output.name;
    return next;
  });
  return changed ? { ...draft, steps } : draft;
}

export function toWorkflow(draft: WorkflowDraft): Workflow {
  const nodes: WorkflowNode[] = [];
  const variables: Record<string, WorkflowVariable> = {};
  let lastTable: string | undefined;
  const nodeIdByStep = new Map<string, string>();

  for (const [name, variable] of Object.entries(draft.variables ?? {})) {
    variables[name] = {
      type: variable.type,
      value: variable.value,
      description: variable.description,
      ...(variable.input ? { input: true } : {}),
    };
  }

  draft.steps.forEach((step, index) => {
    nodeIdByStep.set(step.id, `step-${index + 1}`);
  });

  draft.steps.forEach((step, index) => {
    const action = stepAction(step);
    const params = action.buildParams(step.answers);
    const nodeId = nodeIdByStep.get(step.id)!;

    const output = actionOutputInfo(action, params, index);
    if (output.name) {
      params.output = output.name;
      variables[output.name] = {
        type: outputVariableType(output.type),
        description: step.title || tData(action.titleKey),
      };
      if (output.type === 'table') lastTable = output.name;
    }
    for (const extra of extraOutputNames(action, params)) {
      variables[extra.name] ??= {
        type: outputVariableType(extra.type as 'table' | 'string'),
        description: step.title || tData(action.titleKey),
      };
    }

    if (action.usesTable) {
      const selected = typeof params.values === 'string' ? params.values.trim() : '';
      params.values = selected || (lastTable ? `{{${lastTable}}}` : []);
    }

    const node: WorkflowNode = {
      id: nodeId,
      type: action.nodeType,
      title: step.title || tData(action.titleKey),
      params,
      ...(step.retry !== undefined ? { retry: step.retry } : {}),
      ...(step.retryDelayMs !== undefined ? { retryDelayMs: step.retryDelayMs } : {}),
      ...(step.timeoutMs !== undefined ? { timeoutMs: step.timeoutMs } : {}),
      ...(step.onError ? { onError: step.onError } : {}),
      ...(step.disabled ? { runIf: 'false' } : step.runIf ? { runIf: step.runIf } : {}),
      ...(step.breakpoint ? { breakpoint: true } : {}),
    };
    if (isLoopStep(step)) {
      const body = directBodySteps(draft, step.id)
        .map((child) => nodeIdByStep.get(child.id))
        .filter((id): id is string => Boolean(id));
      if (body.length > 0) {
        node.body = body;
      }
    } else if (isTryStep(step)) {
      const body = directTrySteps(draft, step.id, 'try')
        .map((child) => nodeIdByStep.get(child.id))
        .filter((id): id is string => Boolean(id));
      const catchBody = directTrySteps(draft, step.id, 'catch')
        .map((child) => nodeIdByStep.get(child.id))
        .filter((id): id is string => Boolean(id));
      const finallyBody = directTrySteps(draft, step.id, 'finally')
        .map((child) => nodeIdByStep.get(child.id))
        .filter((id): id is string => Boolean(id));
      if (body.length > 0) node.body = body;
      if (catchBody.length > 0) node.catchBody = catchBody;
      if (finallyBody.length > 0) node.finallyBody = finallyBody;
    }
    nodes.push(node);
  });

  const sourceEdges: DraftEdge[] =
    draft.edges ??
    draft.steps.slice(1).map((step, index) => ({
      id: `legacy-edge-${index}`,
      from: draft.steps[index]!.id,
      to: step.id,
    }));
  const edges = sourceEdges
    .map((edge) => {
      const from = nodeIdByStep.get(edge.from);
      const to = nodeIdByStep.get(edge.to);
      if (!from || !to) {
        return undefined;
      }
      return {
        from,
        to,
        ...(edge.condition ? { condition: edge.condition } : {}),
      };
    })
    .filter((edge): edge is NonNullable<typeof edge> => Boolean(edge));

  return {
    schemaVersion: '0.1',
    workflowId: draft.id,
    name: draft.name,
    description: t('ui.designer.modelTs.tasksOrchestratedInTheDingBanTongShiClient'),
    variables,
    startNodeId: nodeIdByStep.get(
      (draft.steps.find((step) => !step.loopId && !step.tryId) ?? draft.steps[0])?.id ?? '',
    ),
    nodes,
    edges,
  };
}

export function toWorkflowUntil(draft: WorkflowDraft, targetStepId: string): Workflow {
  const start = draft.steps.find((step) => !step.loopId && !step.tryId) ?? draft.steps[0];
  if (!start) {
    return toWorkflow(draft);
  }
  const edges: DraftEdge[] =
    draft.edges ??
    draft.steps.slice(1).map((step, index) => ({
      id: `legacy-edge-${index}`,
      from: draft.steps[index]!.id,
      to: step.id,
    }));
  const reachable = new Set<string>([start.id, targetStepId]);
  const queue = [start.id, targetStepId];
  while (queue.length > 0) {
    const current = queue.shift()!;
    const step = draft.steps.find((item) => item.id === current);
    for (const parentId of [step?.tryId, step?.loopId]) {
      if (parentId && !reachable.has(parentId)) {
        reachable.add(parentId);
        queue.push(parentId);
      }
    }
    if (step && (isLoopStep(step) || isTryStep(step))) {
      for (const child of descendantSteps(draft, step.id)) {
        if (!reachable.has(child.id)) {
          reachable.add(child.id);
          queue.push(child.id);
        }
      }
    }
    if (current === targetStepId) {
      continue;
    }
    for (const edge of edges.filter((item) => item.from === current)) {
      if (!reachable.has(edge.to)) {
        reachable.add(edge.to);
        queue.push(edge.to);
      }
    }
  }
  const steps = draft.steps.filter((step) => reachable.has(step.id));
  const selectedEdges = edges
    .filter((edge) => reachable.has(edge.from) && reachable.has(edge.to))
    .map((edge) => ({ ...edge }));
  return toWorkflow({ ...draft, steps, edges: selectedEdges });
}

export function updateDraftEdge(
  draft: WorkflowDraft,
  edgeId: string,
  patch: Partial<Pick<DraftEdge, 'condition'>>,
): WorkflowDraft {
  return {
    ...draft,
    edges: (draft.edges ?? []).map((edge) => (edge.id === edgeId ? { ...edge, ...patch } : edge)),
    updatedAt: now(),
  };
}

function findEdgeCycle(draft: WorkflowDraft): string[] | undefined {
  const known = new Set(draft.steps.map((step) => step.id));
  const adjacency = new Map<string, string[]>();
  for (const edge of draft.edges ?? []) {
    if (!known.has(edge.from) || !known.has(edge.to)) {
      continue;
    }
    const list = adjacency.get(edge.from) ?? [];
    list.push(edge.to);
    adjacency.set(edge.from, list);
  }
  const state = new Map<string, 'visiting' | 'done'>();
  const stack: string[] = [];

  const visit = (id: string): string[] | undefined => {
    const current = state.get(id);
    if (current === 'visiting') {
      const start = stack.indexOf(id);
      return [...stack.slice(Math.max(0, start)), id];
    }
    if (current === 'done') {
      return undefined;
    }
    state.set(id, 'visiting');
    stack.push(id);
    for (const next of adjacency.get(id) ?? []) {
      const cycle = visit(next);
      if (cycle) {
        return cycle;
      }
    }
    stack.pop();
    state.set(id, 'done');
    return undefined;
  };

  for (const step of draft.steps) {
    const cycle = visit(step.id);
    if (cycle) {
      return cycle;
    }
  }
  return undefined;
}

export function validateDraft(draft: WorkflowDraft): DraftValidation {
  const workflow = toWorkflow(draft);
  const result = validateWorkflow(workflow);
  const issues = [...result.issues];

  const cycle = findEdgeCycle(draft);
  if (cycle) {
    const titles = cycle.map((id) => draft.steps.find((step) => step.id === id)?.title ?? id);
    issues.push({
      path: '/edges',
      message: t('ui.designer.modelTs.theConnectionFormsALoopUseALoop', {
        value: titles.join(' → '),
      }),
    });
  }

  if (draft.steps.length > 1) {
    const connectivity =
      draft.edges ??
      draft.steps.slice(1).map((step, index) => ({
        from: draft.steps[index]!.id,
        to: step.id,
      }));
    const connected = new Set(connectivity.flatMap((edge) => [edge.from, edge.to]));
    draft.steps.forEach((step, index) => {
      if (!connected.has(step.id) && !step.loopId && !step.tryId) {
        issues.push({
          path: `/nodes/${index}`,
          message: t('ui.designer.modelTs.thisStepIsNotConnectedToTheProcess'),
        });
      }
    });
  }

  const singleVariable = /^\{\{[^}]+\}\}$/;
  draft.steps.forEach((step, index) => {
    const action = stepAction(step);
    for (const question of action.questions) {
      const path = `/nodes/${index}/params/${question.key}`;
      const answer = (step.answers[question.key] ?? '').trim();
      if (question.required && answer.length === 0) {
        const friendly = {
          path,
          message: t('ui.designer.modelTs.pleaseFillIn', { label: tData(question.labelKey) }),
        };
        const existing = issues.findIndex((issue) => issue.path === path);
        if (existing >= 0) {
          issues[existing] = friendly;
        } else {
          issues.push(friendly);
        }
        continue;
      }
      if (!answer || singleVariable.test(answer)) {
        continue;
      }
      if (question.kind === 'jsonObject') {
        let validJson = true;
        try {
          JSON.parse(answer);
        } catch {
          validJson = false;
        }
        if (!validJson) {
          issues.push({
            path,
            message: t('ui.designer.modelTs.jsonValueMustBeValid', {
              label: tData(question.labelKey),
            }),
          });
        }
      } else if (question.kind === 'number' && !Number.isFinite(Number(answer))) {
        issues.push({
          path,
          message: t('ui.designer.modelTs.numberValueMustBeNumeric', {
            label: tData(question.labelKey),
          }),
        });
      } else if (
        question.kind === 'select' &&
        !(question.options ?? []).some((option) => option.value === answer)
      ) {
        issues.push({
          path,
          message: t('ui.designer.modelTs.selectValueMustBeOption', {
            label: tData(question.labelKey),
          }),
        });
      }
      if (
        (action.nodeType === 'code.pluginAction' &&
          (question.key === 'pluginId' || question.key === 'actionId')) ||
        (action.nodeType === 'integration.connector' &&
          (question.key === 'connectorId' || question.key === 'operationId')) ||
        (action.nodeType === 'logic.subflow' && question.key === 'workflowId')
      ) {
        if (/\s/.test(answer)) {
          issues.push({
            path,
            message: t('ui.designer.modelTs.catalogIdMustBeSingle', {
              label: tData(question.labelKey),
            }),
          });
        }
      }
    }

    if (isLoopStep(step) && directBodySteps(draft, step.id).length === 0) {
      issues.push({
        path: `/nodes/${index}/body`,
        message: t('ui.designer.modelTs.pleasePutAtLeastOneStepIntoThe'),
      });
    }

    if (isTryStep(step)) {
      if (directTrySteps(draft, step.id, 'try').length === 0) {
        issues.push({
          path: `/nodes/${index}/body`,
          message: t('ui.designer.modelTs.pleasePutAtLeastOneStepIntoThe2'),
        });
      }
      if (
        directTrySteps(draft, step.id, 'catch').length === 0 &&
        directTrySteps(draft, step.id, 'finally').length === 0
      ) {
        issues.push({
          path: `/nodes/${index}/catchBody`,
          message: t('ui.designer.modelTs.itIsRecommendedToAtLeastSetUp'),
        });
      }
    }

    if (step.tryId) {
      const tryStep = draft.steps.find((item) => item.id === step.tryId);
      if (!tryStep || !isTryStep(tryStep)) {
        issues.push({
          path: `/nodes/${index}/tryId`,
          message: t('ui.designer.modelTs.theExceptionHandlingContainerToWhichThisStep'),
        });
      }
      if (!step.tryRegion) {
        issues.push({
          path: `/nodes/${index}/tryRegion`,
          message: t('ui.designer.modelTs.itHasNotBeenSpecifiedWhetherThisStep'),
        });
      }
    }

    if (step.loopId) {
      const loop = draft.steps.find((item) => item.id === step.loopId);
      if (!loop || !isLoopStep(loop)) {
        issues.push({
          path: `/nodes/${index}/loopId`,
          message: t('ui.designer.modelTs.theLoopToWhichThisStepBelongsNo'),
        });
      }
    }

    const parent = draft.steps.find((item) => item.id === stepParentId(step));
    if (parent) {
      const seen = new Set<string>([step.id]);
      let current: DesignerStep | undefined = parent;
      while (current) {
        if (seen.has(current.id)) {
          issues.push({
            path: `/nodes/${index}/${step.tryId ? 'tryId' : 'loopId'}`,
            message: t('ui.designer.modelTs.containersCannotBeNestedWithinThemselves'),
          });
          break;
        }
        seen.add(current.id);
        const parentId = stepParentId(current);
        current = parentId ? draft.steps.find((item) => item.id === parentId) : undefined;
      }
    }
  });

  const schemaRequired =
    /must NOT have fewer than 1 characters|must have at least 1 character|is a required property/i;
  for (let index = issues.length - 1; index >= 0; index -= 1) {
    const issue = issues[index]!;
    if (schemaRequired.test(issue.message) && /^\/nodes\/\d+\/params/.test(issue.path)) {
      issues.splice(index, 1);
    }
  }

  return {
    valid: issues.length === 0,
    issues,
    workflow,
  };
}

export function issuesByStep(
  draft: WorkflowDraft,
  issues: ValidationIssue[],
): Record<string, ValidationIssue[]> {
  const grouped: Record<string, ValidationIssue[]> = {};

  for (const issue of issues) {
    const match = /^\/nodes\/(\d+)/.exec(issue.path);
    if (!match) {
      continue;
    }
    const index = Number(match[1]);
    const step = draft.steps[index];
    if (!step) {
      continue;
    }
    grouped[step.id] = [...(grouped[step.id] ?? []), issue];
  }

  return grouped;
}

export interface DraftDiff {
  added: DesignerStep[];
  removed: DesignerStep[];
  changed: Array<{ before: DesignerStep; after: DesignerStep }>;
  orderChanged: boolean;
  edgesChanged: boolean;
  variablesChanged: boolean;
}

function comparableStep(step: DesignerStep): string {
  return JSON.stringify({
    actionId: step.actionId,
    title: step.title,
    answers: step.answers,
    loopId: step.loopId,
    tryId: step.tryId,
    tryRegion: step.tryRegion,
    retry: step.retry,
    retryDelayMs: step.retryDelayMs,
    timeoutMs: step.timeoutMs,
    onError: step.onError,
    runIf: step.runIf,
    breakpoint: step.breakpoint,
    disabled: step.disabled,
  });
}

export function diffDrafts(before: WorkflowDraft, after: WorkflowDraft): DraftDiff {
  const beforeMap = new Map(before.steps.map((step) => [step.id, step]));
  const afterMap = new Map(after.steps.map((step) => [step.id, step]));
  const added = after.steps.filter((step) => !beforeMap.has(step.id));
  const removed = before.steps.filter((step) => !afterMap.has(step.id));
  const changed: DraftDiff['changed'] = [];

  for (const step of after.steps) {
    const previous = beforeMap.get(step.id);
    if (previous && comparableStep(previous) !== comparableStep(step)) {
      changed.push({ before: previous, after: step });
    }
  }

  return {
    added,
    removed,
    changed,
    orderChanged:
      before.steps
        .map((step) => step.id)
        .filter((stepId) => afterMap.has(stepId))
        .join('|') !==
      after.steps
        .map((step) => step.id)
        .filter((stepId) => beforeMap.has(stepId))
        .join('|'),
    edgesChanged: JSON.stringify(before.edges ?? []) !== JSON.stringify(after.edges ?? []),
    variablesChanged:
      JSON.stringify(before.variables ?? {}) !== JSON.stringify(after.variables ?? {}),
  };
}

export function draftMarkdown(draft: WorkflowDraft): string {
  const lines = [
    `# ${draft.name}`,
    '',
    t('ui.designer.modelTs.versionV', { version: draft.version }),
    '',
    t('ui.designer.modelTs.steps'),
    '',
  ];
  draft.steps.forEach((step, index) => {
    lines.push(`${index + 1}. **${step.title}** — ${stepDescription(step)}`);
  });
  const variables = Object.entries(draft.variables ?? {});
  if (variables.length > 0) {
    lines.push('', t('ui.designer.modelTs.variables'), '');
    for (const [name, variable] of variables) {
      lines.push(`- \`{{${name}}}\`（${variable.type}）${variable.description ?? ''}`);
    }
  }
  const edges = draft.edges ?? [];
  if (edges.length > 0) {
    lines.push('', t('ui.designer.modelTs.connections'), '');
    for (const edge of edges) {
      const from = draft.steps.find((step) => step.id === edge.from)?.title ?? edge.from;
      const to = draft.steps.find((step) => step.id === edge.to)?.title ?? edge.to;
      lines.push(`- ${from} → ${to}${edge.condition ? `（${edge.condition}）` : ''}`);
    }
  }
  return lines.join('\n');
}

export function cloneDraft(draft: WorkflowDraft): WorkflowDraft {
  return {
    ...draft,
    steps: draft.steps.map((step) => ({
      ...step,
      answers: { ...step.answers },
    })),
    edges: (draft.edges ?? []).map((edge) => ({ ...edge })),
    positions: Object.fromEntries(
      Object.entries(draft.positions ?? {}).map(([key, value]) => [key, { ...value }]),
    ),
    variables: Object.fromEntries(
      Object.entries(draft.variables ?? {}).map(([key, value]) => [key, { ...value }]),
    ),
    groups: (draft.groups ?? []).map((group) => ({ ...group, position: { ...group.position } })),
    annotations: (draft.annotations ?? []).map((annotation) => ({
      ...annotation,
      position: { ...annotation.position },
    })),
    comments: (draft.comments ?? []).map((comment) => ({ ...comment })),
    ...(draft.lock ? { lock: { ...draft.lock } } : {}),
  };
}
