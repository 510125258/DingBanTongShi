import {
  buildRecordedWorkflow,
  type RecordedEvent,
  type RecordedWorkflowOptions,
  type RecordedWorkflowResult,
} from '@dingbantongshi/recorder-core';

import { t } from '../i18n';

export interface MobileRecordedStep {
  type: string;
  params: Record<string, number | string>;
}

function numberParam(step: MobileRecordedStep, key: string, fallback = 0): number {
  const value = step.params[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function textParam(step: MobileRecordedStep, key: string): string {
  const value = step.params[key];
  return typeof value === 'string' ? value : '';
}

/** Converts the mobile recorder's step list into the shared recorder event model. */
export function mobileStepsToEvents(steps: MobileRecordedStep[]): RecordedEvent[] {
  const events: RecordedEvent[] = [];
  for (const step of steps) {
    if (step.type === 'mobile.tap' && textParam(step, 'target')) {
      events.push({ kind: 'mobile.tap', target: textParam(step, 'target') });
    } else if (step.type === 'mobile.tapAt') {
      events.push({
        kind: 'mobile.tapAt',
        x: numberParam(step, 'x'),
        y: numberParam(step, 'y'),
      });
    } else if (step.type === 'mobile.longPress' && textParam(step, 'target')) {
      events.push({
        kind: 'mobile.longPress',
        target: textParam(step, 'target'),
        durationMs: numberParam(step, 'durationMs', 800),
      });
    } else if (step.type === 'mobile.longPressAt') {
      events.push({
        kind: 'mobile.longPressAt',
        x: numberParam(step, 'x'),
        y: numberParam(step, 'y'),
        durationMs: numberParam(step, 'durationMs', 800),
      });
    } else if (step.type === 'mobile.doubleTap' && textParam(step, 'target')) {
      events.push({ kind: 'mobile.doubleTap', target: textParam(step, 'target') });
    } else if (step.type === 'mobile.doubleTapAt') {
      events.push({
        kind: 'mobile.doubleTapAt',
        x: numberParam(step, 'x'),
        y: numberParam(step, 'y'),
      });
    } else if (step.type === 'mobile.swipe') {
      events.push({
        kind: 'mobile.swipe',
        fromX: numberParam(step, 'fromX'),
        fromY: numberParam(step, 'fromY'),
        toX: numberParam(step, 'toX'),
        toY: numberParam(step, 'toY'),
        durationMs: numberParam(step, 'durationMs', 300),
      });
    } else if (step.type === 'mobile.pinch') {
      events.push({
        kind: 'mobile.pinch',
        x: numberParam(step, 'x'),
        y: numberParam(step, 'y'),
        scale: numberParam(step, 'scale', 2),
        durationMs: numberParam(step, 'durationMs', 400),
      });
    } else if (step.type === 'mobile.input' && textParam(step, 'text')) {
      events.push({ kind: 'mobile.input', value: textParam(step, 'text') });
    }
  }
  return events;
}

/** Human-readable label for the live recording list. */
export function describeMobileStep(step: MobileRecordedStep): string {
  const target = textParam(step, 'target');
  const short = target.length > 60 ? `${target.slice(0, 60)}…` : target;
  if (step.type === 'mobile.tap') return t('ui.designer.mobileRecorder.stepTap', { value: short });
  if (step.type === 'mobile.tapAt')
    return t('ui.designer.mobileRecorder.stepTapAt', {
      x: numberParam(step, 'x'),
      y: numberParam(step, 'y'),
    });
  if (step.type === 'mobile.longPress')
    return t('ui.designer.mobileRecorder.stepLongPress', { value: short });
  if (step.type === 'mobile.longPressAt')
    return t('ui.designer.mobileRecorder.stepLongPressAt', {
      x: numberParam(step, 'x'),
      y: numberParam(step, 'y'),
    });
  if (step.type === 'mobile.doubleTap')
    return t('ui.designer.mobileRecorder.stepDoubleTap', { value: short });
  if (step.type === 'mobile.doubleTapAt')
    return t('ui.designer.mobileRecorder.stepDoubleTapAt', {
      x: numberParam(step, 'x'),
      y: numberParam(step, 'y'),
    });
  if (step.type === 'mobile.swipe')
    return t('ui.designer.mobileRecorder.stepSwipe', {
      fromX: numberParam(step, 'fromX'),
      fromY: numberParam(step, 'fromY'),
      toX: numberParam(step, 'toX'),
      toY: numberParam(step, 'toY'),
    });
  if (step.type === 'mobile.pinch')
    return t('ui.designer.mobileRecorder.stepPinch', {
      x: numberParam(step, 'x'),
      y: numberParam(step, 'y'),
      scale: numberParam(step, 'scale', 2),
    });
  if (step.type === 'mobile.input')
    return t('ui.designer.mobileRecorder.stepInput', { value: textParam(step, 'text') });
  return step.type;
}

export function buildMobileRecordedWorkflow(
  steps: MobileRecordedStep[],
  options: RecordedWorkflowOptions = {},
): RecordedWorkflowResult {
  const { name, description, ...rest } = options;
  return buildRecordedWorkflow(mobileStepsToEvents(steps), {
    ...rest,
    name: name ?? t('ui.designer.mobileRecorder.defaultWorkflowName'),
    description: description ?? t('ui.designer.mobileRecorder.defaultWorkflowDescription'),
  });
}
