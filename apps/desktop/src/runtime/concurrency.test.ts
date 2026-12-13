import type { Workflow } from '@dingbantongshi/workflow-schema';
import { describe, expect, it } from 'vitest';

import {
  addImportedTask,
  completeRun,
  createInitialState,
  enqueueTask,
  makeRunId,
  retryRun,
  setParallelLimit,
  setTaskBrowserProfile,
  setTaskMobileDevices,
  startNext,
  type RuntimeState,
} from './model';

function workflow(
  id: string,
  nodes: Workflow['nodes'] = [{ id: 'open', type: 'browser.open', params: { url: 'about:blank' } }],
): Workflow {
  return {
    schemaVersion: '0.1',
    workflowId: id,
    name: id,
    startNodeId: nodes[0]?.id,
    nodes,
    edges: [],
  };
}

function stateWithTasks(
  tasks: Array<{ name: string; profile: string; workflow?: Workflow }>,
): RuntimeState {
  let state = createInitialState();
  for (const task of tasks) {
    state = addImportedTask(state, {
      name: task.name,
      workflow: task.workflow ?? workflow(`wf-${task.name}`),
    });
    const created = state.tasks[0]!;
    state = setTaskBrowserProfile(state, created.id, task.profile);
  }
  return state;
}

function enqueueAll(state: RuntimeState): RuntimeState {
  let next = state;
  for (const task of state.tasks) {
    next = enqueueTask(next, task.id, 'manual');
  }
  return next;
}

describe('mobile device pool', () => {
  function devicePoolState(devices: string[], parallel = 2): RuntimeState {
    let state = stateWithTasks([
      {
        name: '巡检',
        profile: 'A',
        workflow: workflow('wf-mobile', [
          { id: 'launch', type: 'mobile.launch', params: { packageName: 'com.example.app' } },
        ]),
      },
    ]);
    state = setTaskMobileDevices(state, state.tasks[0]!.id, devices);
    state = enqueueTask(state, state.tasks[0]!.id, 'manual');
    return setParallelLimit(state, parallel);
  }

  it('fans out one queued run per selected device', () => {
    const state = devicePoolState(['emulator-5554', 'R58M123ABC']);
    expect(state.queue.map((item) => item.mobileDevice)).toEqual(['emulator-5554', 'R58M123ABC']);
    expect(state.queue.map((item) => item.inputs?.device)).toEqual(['emulator-5554', 'R58M123ABC']);
  });

  it('runs different devices in parallel but never the same device twice', () => {
    let state = devicePoolState(['emulator-5554', 'R58M123ABC']);
    state = startNext(state);
    expect(state.running.map((item) => item.mobileDevice).sort()).toEqual([
      'R58M123ABC',
      'emulator-5554',
    ]);

    let same = stateWithTasks([
      {
        name: '任务A',
        profile: 'A',
        workflow: workflow('wf-mobile-a', [
          { id: 'launch', type: 'mobile.launch', params: { packageName: 'com.example.app' } },
        ]),
      },
      {
        name: '任务B',
        profile: 'B',
        workflow: workflow('wf-mobile-b', [
          { id: 'launch', type: 'mobile.launch', params: { packageName: 'com.example.app' } },
        ]),
      },
    ]);
    for (const task of same.tasks) {
      same = setTaskMobileDevices(same, task.id, ['emulator-5554']);
      same = enqueueTask(same, task.id, 'manual');
    }
    same = startNext(setParallelLimit(same, 2));
    expect(same.running).toHaveLength(1);
    expect(same.queue).toHaveLength(1);
  });

  it('does not enqueue the same task and device twice', () => {
    let state = devicePoolState(['emulator-5554']);
    state = enqueueTask(state, state.tasks[0]!.id, 'manual');
    expect(state.queue).toHaveLength(1);
  });

  it('keeps retries on the device that failed', () => {
    let state = devicePoolState(['emulator-5554', 'R58M123ABC'], 1);
    state = startNext(state);
    const running = state.running[0]!;
    state = completeRun(state, {
      id: running.runId ?? makeRunId(),
      taskId: running.taskId,
      taskName: running.taskName,
      trigger: 'manual',
      mobileDevice: running.mobileDevice,
      status: 'failed',
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      durationMs: 1,
      steps: [],
    });
    const retried = retryRun({ ...state, queue: [] }, state.runs[0]!.id, 'retry');
    expect(retried.queue.map((item) => item.mobileDevice)).toEqual([running.mobileDevice]);
  });
});

describe('concurrent local runs', () => {
  it('starts up to the parallel limit when browser profiles differ', () => {
    let state = stateWithTasks([
      { name: '账号A', profile: 'A' },
      { name: '账号B', profile: 'B' },
      { name: '账号C', profile: 'C' },
    ]);
    state = enqueueAll(state);
    state = setParallelLimit(state, 2);

    const next = startNext(state);

    expect(next.running).toHaveLength(2);
    expect(next.queue).toHaveLength(1);
    expect(new Set(next.running.map((item) => item.runId)).size).toBe(2);
  });

  it('never runs two tasks with the same browser profile at once', () => {
    let state = stateWithTasks([
      { name: '账号A1', profile: 'A' },
      { name: '账号A2', profile: 'A' },
    ]);
    state = enqueueAll(state);
    state = setParallelLimit(state, 2);

    const next = startNext(state);

    expect(next.running).toHaveLength(1);
    expect(next.queue).toHaveLength(1);
  });

  it('restricts concurrent execution when a workflow needs human interaction', () => {
    let state = stateWithTasks([
      {
        name: '人工任务',
        profile: 'H',
        workflow: workflow('wf-human', [
          { id: 'human', type: 'human.confirm', params: { prompt: '确认' } },
        ]),
      },
      { name: '自动任务', profile: 'B' },
    ]);
    state = enqueueAll(state);
    state = setParallelLimit(state, 2);

    const next = startNext(state);

    expect(next.running).toHaveLength(1);
    expect(next.queue).toHaveLength(1);
  });

  it('frees a slot when a run completes and starts the next queued task', () => {
    let state = stateWithTasks([
      { name: '账号A', profile: 'A' },
      { name: '账号A任务2', profile: 'A' },
    ]);
    state = enqueueAll(state);
    state = setParallelLimit(state, 2);
    state = startNext(state);
    const running = state.running[0]!;

    const completed = completeRun(state, {
      id: running.runId ?? makeRunId(),
      taskId: running.taskId,
      taskName: running.taskName,
      trigger: 'manual',
      status: 'success',
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      durationMs: 1,
      steps: [],
    });
    const next = startNext(completed);

    expect(next.running.map((item) => item.taskName)).toEqual(['账号A']);
  });
});
