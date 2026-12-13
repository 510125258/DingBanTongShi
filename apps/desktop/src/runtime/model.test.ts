import { describe, expect, it } from 'vitest';

import type { Workflow } from '@dingbantongshi/workflow-schema';

import {
  activeEmailWatches,
  activeFileWatches,
  activeHotkeyAccelerators,
  activeWebhooks,
  addImportedTask,
  applyMissedRunPolicy,
  addNotification,
  completeRun,
  enqueueTaskCompleteDependents,
  createInitialState,
  createTask,
  enqueueDueTasks,
  enqueueTask,
  makeRunId,
  markAllNotificationsRead,
  markNotificationRead,
  matchEmailTasks,
  matchFileWatchTasks,
  matchHotkeyTasks,
  matchWebhookTasks,
  markSummariesSynced,
  pendingSummaryCount,
  removeTask,
  replaySnapshot,
  retryRun,
  setOffline,
  setTaskCompensationWorkflow,
  setTaskEnabled,
  setTaskFolder,
  setTaskMobileDevices,
  setTaskReleaseEnvironment,
  setTaskTags,
  skipFailedStep,
  startNext,
  startupTasks,
  stopAfterRun,
  taskCompleteDependents,
  unreadCount,
  updateTaskSchedule,
  upsertTaskFromDraft,
  type RuntimeState,
} from './model';

const workflow: Workflow = {
  schemaVersion: '0.1',
  workflowId: 'task-workflow',
  name: '测试任务',
  nodes: [{ id: 'n1', type: 'browser.open', params: { url: 'https://example.com' } }],
};

function stateWithTask(): RuntimeState {
  const state = createInitialState();
  return { ...state, tasks: [createTask({ draftId: 'draft-1', name: '测试任务', workflow })] };
}

function failedRun(taskId: string, failedNodeId = 'n1') {
  return {
    id: makeRunId(),
    taskId,
    taskName: '测试任务',
    trigger: 'manual' as const,
    status: 'failed' as const,
    startedAt: new Date().toISOString(),
    finishedAt: new Date().toISOString(),
    durationMs: 1000,
    steps: [
      {
        nodeId: failedNodeId,
        nodeType: 'browser.open',
        status: 'failed' as const,
        attempts: 1,
        durationMs: 1000,
        error: { code: 'ELEMENT_NOT_FOUND', businessMessage: '找不到页面', message: 'not found' },
      },
    ],
    error: { code: 'ELEMENT_NOT_FOUND', businessMessage: '找不到页面', message: 'not found' },
  };
}

describe('runtime model', () => {
  it('creates manual tasks without a next run', () => {
    const task = createTask({ draftId: 'draft-1', name: '手动任务', workflow });

    expect(task.schedule.type).toBe('manual');
    expect(task.nextRunAt).toBeNull();
    expect(task.enabled).toBe(true);
  });

  it('stores a portable failure compensation workflow on a task', () => {
    const base = stateWithTask();
    const task = base.tasks[0]!;
    const rollback: Workflow = {
      schemaVersion: '0.1',
      workflowId: 'rollback',
      name: '撤销订单',
      nodes: [
        { id: 'c1', type: 'logic.assert', params: { condition: '{{__lastErrorCode}} != ""' } },
      ],
    };
    const state: RuntimeState = {
      ...base,
      tasks: [
        ...base.tasks,
        createTask({ draftId: 'draft-rollback', name: '撤销', workflow: rollback }),
      ],
    };

    const withCompensation = setTaskCompensationWorkflow(state, task.id, 'rollback');
    const updated = withCompensation.tasks.find((item) => item.id === task.id)!;
    expect(updated.workflow.onFailure).toEqual({ workflowId: 'rollback' });
    expect(updated.workflowLibrary?.rollback?.workflowId).toBe('rollback');

    const cleared = setTaskCompensationWorkflow(withCompensation, task.id, '');
    expect(cleared.tasks.find((item) => item.id === task.id)?.workflow.onFailure).toBeUndefined();
  });

  it('creates scheduled tasks with a next run', () => {
    const task = createTask({
      draftId: 'draft-1',
      name: '每日任务',
      workflow,
      schedule: { type: 'daily', time: '09:00' },
    });

    expect(task.nextRunAt).toBeTruthy();
  });

  it('creates hotkey tasks without a scheduled next run', () => {
    const task = createTask({
      draftId: 'draft-hotkey',
      name: '热键任务',
      workflow,
      schedule: { type: 'hotkey', accelerator: 'Ctrl+Alt+F1' },
    });
    const state = { ...createInitialState(), tasks: [task] };

    expect(task.nextRunAt).toBeNull();
    expect(enqueueDueTasks(state, new Date()).queue).toHaveLength(0);

    const queued = enqueueTask(state, task.id, 'hotkey');
    expect(queued.queue[0]?.trigger).toBe('hotkey');
  });

  it('collects enabled startup triggers', () => {
    const enabled = createTask({
      draftId: 'startup-a',
      name: '启动任务',
      workflow,
      schedule: { type: 'startup', delaySeconds: 5 },
    });
    const disabled = {
      ...createTask({
        draftId: 'startup-b',
        name: '停用启动任务',
        workflow,
        schedule: { type: 'startup', delaySeconds: 0 },
      }),
      enabled: false,
    };

    expect(startupTasks([enabled, disabled])).toEqual([enabled]);
  });

  it('collects and matches active hotkey accelerators', () => {
    const first = createTask({
      draftId: 'draft-a',
      name: '热键 A',
      workflow,
      schedule: { type: 'hotkey', accelerator: 'ctrl+alt+f1' },
    });
    const second = createTask({
      draftId: 'draft-b',
      name: '热键 B',
      workflow,
      schedule: { type: 'hotkey', accelerator: 'Ctrl+Alt+F1' },
    });
    const disabled = {
      ...createTask({
        draftId: 'draft-c',
        name: '热键 C',
        workflow,
        schedule: { type: 'hotkey', accelerator: 'Ctrl+Alt+F2' },
      }),
      enabled: false,
    };
    const tasks = [first, second, disabled];

    expect(activeHotkeyAccelerators(tasks)).toEqual(['Ctrl+Alt+F1']);
    expect(matchHotkeyTasks(tasks, 'ctrl+alt+f1').map((task) => task.id)).toEqual([
      first.id,
      second.id,
    ]);
    expect(matchHotkeyTasks(tasks, 'Ctrl+Alt+F2')).toEqual([]);
  });

  it('collects and matches file watch and webhook triggers', () => {
    const fileTask = createTask({
      draftId: 'draft-file',
      name: '文件任务',
      workflow,
      schedule: {
        type: 'fileWatch',
        path: 'C:\\DingBanTongShi\\in\\order.xlsx',
        event: 'appeared',
      },
    });
    const webhookTask = createTask({
      draftId: 'draft-webhook',
      name: 'Webhook 任务',
      workflow,
      schedule: {
        type: 'webhook',
        port: 8789,
        path: '/dingbantongshi/orders',
        method: 'POST',
        secret: 'token',
      },
    });
    const tasks = [fileTask, webhookTask];

    expect(activeFileWatches(tasks)).toEqual([
      { path: 'C:\\DingBanTongShi\\in\\order.xlsx', event: 'appeared' },
    ]);
    expect(
      matchFileWatchTasks(tasks, {
        path: 'c:/dingbantongshi/in/order.xlsx',
        event: 'appeared',
      }),
    ).toEqual([fileTask]);
    expect(
      matchFileWatchTasks(tasks, {
        path: 'C:\\DingBanTongShi\\in\\order.xlsx',
        event: 'changed',
      }),
    ).toEqual([]);

    expect(activeWebhooks(tasks)).toEqual([
      { port: 8789, path: '/dingbantongshi/orders', method: 'POST', secret: 'token' },
    ]);
    expect(
      matchWebhookTasks(tasks, {
        port: 8789,
        path: '/dingbantongshi/orders',
        method: 'post',
      }),
    ).toEqual([webhookTask]);
    expect(
      matchWebhookTasks(tasks, {
        port: 8790,
        path: '/dingbantongshi/orders',
        method: 'POST',
      }),
    ).toEqual([]);
  });

  it('collects and matches email triggers', () => {
    const emailTask = createTask({
      draftId: 'draft-email',
      name: '邮件任务',
      workflow,
      schedule: {
        type: 'email',
        host: 'imap.example.com',
        port: 993,
        username: 'ops@example.com',
        password: 'secret',
        mailbox: 'INBOX',
        fromContains: 'orders@',
        attachmentContains: 'orders',
        attachmentExtension: '.xlsx',
        attachmentDir: 'C:\\DingBanTongShi\\邮件附件',
      },
    });
    const tasks = [emailTask];

    const watches = activeEmailWatches(tasks);
    expect(watches).toHaveLength(1);
    expect(watches[0]?.host).toBe('imap.example.com');
    expect(watches[0]?.attachmentContains).toBe('orders');
    expect(watches[0]?.attachmentExtension).toBe('.xlsx');
    expect(watches[0]?.attachmentDir).toBe('C:\\DingBanTongShi\\邮件附件');
    expect(
      matchEmailTasks(tasks, {
        watchId: watches[0]!.id,
        from: 'orders@example.com',
        subject: '新订单',
        messageId: '<mail-1@example.com>',
        attachments: [
          {
            name: 'orders.xlsx',
            mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            size: 1024,
            path: 'C:\\DingBanTongShi\\邮件附件\\1-orders.xlsx',
          },
        ],
      }),
    ).toEqual([emailTask]);
    expect(
      matchEmailTasks(tasks, {
        watchId: 'missing',
        from: '',
        subject: '',
      }),
    ).toEqual([]);
  });

  it('enqueues task-complete dependents and avoids cycles', () => {
    const source = createTask({
      draftId: 'draft-source',
      name: '源任务',
      workflow,
    });
    const dependent = createTask({
      draftId: 'draft-dependent',
      name: '后续任务',
      workflow,
      schedule: { type: 'taskComplete', taskId: source.id, on: 'success' },
    });
    const failureOnly = createTask({
      draftId: 'draft-failure',
      name: '失败处理',
      workflow,
      schedule: { type: 'taskComplete', taskId: source.id, on: 'failure' },
    });
    const state = { ...createInitialState(), tasks: [source, dependent, failureOnly] };

    expect(
      enqueueTaskCompleteDependents(state, source.id, 'success').queue.map((item) => item.taskId),
    ).toEqual([dependent.id]);
    expect(taskCompleteDependents(state.tasks, source.id, 'failed')).toEqual([failureOnly]);

    const loopA = createTask({
      draftId: 'loop-a',
      name: '循环 A',
      workflow,
      schedule: { type: 'taskComplete', taskId: 'pending', on: 'any' },
    });
    const loopB = createTask({
      draftId: 'loop-b',
      name: '循环 B',
      workflow,
      schedule: { type: 'taskComplete', taskId: loopA.id, on: 'any' },
    });
    loopA.schedule = { type: 'taskComplete', taskId: loopB.id, on: 'any' };
    expect(taskCompleteDependents([loopA, loopB], loopA.id, 'success')).toEqual([]);
  });

  it('updates an existing task by draft id', () => {
    const state = stateWithTask();
    const updated = upsertTaskFromDraft(state, {
      draftId: 'draft-1',
      name: '改名后',
      workflow,
      schedule: { type: 'interval', everyMinutes: 30 },
    });

    expect(updated.tasks).toHaveLength(1);
    expect(updated.tasks[0]?.name).toBe('改名后');
    expect(updated.tasks[0]?.schedule.type).toBe('interval');
    expect(updated.tasks[0]?.nextRunAt).toBeTruthy();
  });

  it('updates schedules and enable state', () => {
    let state = stateWithTask();
    const taskId = state.tasks[0]!.id;

    state = updateTaskSchedule(state, taskId, { type: 'weekly', weekday: 1, time: '08:00' });
    expect(state.tasks[0]?.schedule.type).toBe('weekly');
    expect(state.tasks[0]?.nextRunAt).toBeTruthy();

    state = setTaskEnabled(state, taskId, false);
    expect(state.tasks[0]?.enabled).toBe(false);
    expect(state.tasks[0]?.nextRunAt).toBeNull();
  });

  it('enqueues each task once', () => {
    let state = stateWithTask();
    const taskId = state.tasks[0]!.id;

    state = enqueueTask(state, taskId, 'manual');
    state = enqueueTask(state, taskId, 'manual');

    expect(state.queue).toHaveLength(1);
  });

  it('starts one task at a time', () => {
    let state = stateWithTask();
    state = enqueueTask(state, state.tasks[0]!.id, 'manual');
    state = startNext(state);
    state = startNext(state);

    expect(state.running[0]?.taskName).toBe('测试任务');
    expect(state.queue).toHaveLength(0);
  });

  it('enqueues due tasks and advances their next run', () => {
    let state = createInitialState();
    const task = createTask({
      draftId: 'draft-1',
      name: '到点任务',
      workflow,
      schedule: { type: 'daily', time: '09:00' },
    });
    state = {
      ...state,
      tasks: [{ ...task, nextRunAt: '2026-01-01T00:00:00.000Z' }],
    };

    const next = enqueueDueTasks(state, new Date('2026-12-07T08:00:00.000Z'));

    expect(next.queue).toHaveLength(1);
    expect(next.tasks[0]?.nextRunAt).not.toBe('2026-01-01T00:00:00.000Z');
  });

  it('records a successful run and advances the schedule', () => {
    let state = stateWithTask();
    const task = state.tasks[0]!;
    state = {
      ...state,
      running: [
        {
          id: 'q1',
          taskId: task.id,
          taskName: task.name,
          trigger: 'manual',
          requestedAt: new Date().toISOString(),
        },
      ],
    };

    const next = completeRun(state, {
      id: makeRunId(),
      taskId: task.id,
      taskName: task.name,
      trigger: 'manual',
      status: 'success',
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      durationMs: 1200,
      steps: [],
    });

    expect(next.runs).toHaveLength(1);
    expect(next.running).toHaveLength(0);
    expect(next.pausedByRunId).toBeNull();
    expect(next.notifications[0]?.type).toBe('success');
    expect(next.tasks[0]?.lastRunAt).toBeTruthy();
  });

  it('pauses the queue after a failed run', () => {
    const state = stateWithTask();
    const task = state.tasks[0]!;
    const run = failedRun(task.id);

    const next = completeRun(state, run);

    expect(next.pausedByRunId).toBe(run.id);
    expect(next.notifications[0]?.type).toBe('error');
  });

  it('retries a failed task and clears the pause', () => {
    const state = stateWithTask();
    const task = state.tasks[0]!;
    const run = failedRun(task.id);
    const failed = completeRun(state, run);

    const retried = retryRun(failed, run.id, 'retry');

    expect(retried.pausedByRunId).toBeNull();
    expect(retried.queue).toHaveLength(1);
    expect(retried.runs[0]?.recovery).toBe('retried');
  });

  it('adds an imported task with its subflow library', () => {
    const sub = { ...workflow, workflowId: 'sub-flow', name: '子流程' };
    const next = addImportedTask(createInitialState(), {
      name: '导入任务',
      workflow,
      workflowLibrary: { 'sub-flow': sub },
    });

    expect(next.tasks[0]?.name).toBe('导入任务');
    expect(next.tasks[0]?.schedule.type).toBe('manual');
    expect(next.tasks[0]?.workflowLibrary?.['sub-flow']?.name).toBe('子流程');
  });

  it('uses schedule input presets for triggered runs only', () => {
    const base = stateWithTask();
    const task = base.tasks[0]!;
    const state = {
      ...base,
      tasks: [{ ...task, scheduleInputs: { orderNo: 'S-1' } }],
    };

    const triggered = enqueueTask(state, task.id, 'hotkey');
    expect(triggered.queue[0]?.inputs).toEqual({ orderNo: 'S-1' });

    const manual = enqueueTask(state, task.id, 'manual');
    expect(manual.queue[0]?.inputs).toBeUndefined();
  });

  it('carries manual run inputs through queue, run record and retry', () => {
    const state = stateWithTask();
    const task = state.tasks[0]!;
    const queued = enqueueTask(state, task.id, 'manual', undefined, undefined, {
      orderNo: 'A-1',
    });
    expect(queued.queue[0]?.inputs).toEqual({ orderNo: 'A-1' });

    const run = { ...failedRun(task.id), inputs: { orderNo: 'A-1' } };
    const failed = completeRun(state, run);
    expect(failed.runs[0]?.inputs).toEqual({ orderNo: 'A-1' });

    const retried = retryRun(failed, run.id, 'retry');
    expect(retried.queue[0]?.inputs).toEqual({ orderNo: 'A-1' });
  });

  it('replays the workflow and subflow snapshots from a run', () => {
    const state = stateWithTask();
    const task = state.tasks[0]!;
    const parentSnapshot: Workflow = { ...workflow, workflowId: 'snapshot-parent' };
    const childSnapshot: Workflow = { ...workflow, workflowId: 'snapshot-child' };
    const run = {
      ...failedRun(task.id),
      workflowSnapshot: parentSnapshot,
      subflowSnapshots: { 'snapshot-child': childSnapshot },
    };
    const failed = completeRun(state, run);

    const replayed = replaySnapshot(failed, run.id);

    expect(replayed.queue).toHaveLength(1);
    expect(replayed.queue[0]?.workflow?.workflowId).toBe('snapshot-parent');
    expect(replayed.queue[0]?.workflowLibrary?.['snapshot-child']?.workflowId).toBe(
      'snapshot-child',
    );
  });

  it('skips the failed step by turning it into continue-on-error', () => {
    const state = stateWithTask();
    const task = state.tasks[0]!;
    const run = failedRun(task.id);
    const failed = completeRun(state, run);

    const skipped = skipFailedStep(failed, run.id);

    expect(skipped.pausedByRunId).toBeNull();
    expect(skipped.queue[0]?.workflow?.nodes[0]?.onError).toBe('continue');
    expect(skipped.runs[0]?.recovery).toBe('skipped');
  });

  it('stops a failed task and clears its queue', () => {
    const state = stateWithTask();
    const task = state.tasks[0]!;
    const run = failedRun(task.id);
    let failed = completeRun(state, run);
    failed = enqueueTask(failed, task.id, 'recovery');

    const stopped = stopAfterRun(failed, run.id);

    expect(stopped.pausedByRunId).toBeNull();
    expect(stopped.queue).toHaveLength(0);
    expect(stopped.runs[0]?.recovery).toBe('stopped');
  });

  it('keeps summaries pending offline and syncs when online', () => {
    const state = stateWithTask();
    const task = state.tasks[0]!;
    const run = completeRun(state, {
      id: makeRunId(),
      taskId: task.id,
      taskName: task.name,
      trigger: 'schedule',
      status: 'success',
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      durationMs: 500,
      steps: [],
    });

    expect(pendingSummaryCount(run)).toBe(1);
    expect(pendingSummaryCount(setOffline(run, false))).toBe(0);
  });

  it('marks uploaded summaries as synced', () => {
    const state = stateWithTask();
    const task = state.tasks[0]!;
    const run = completeRun(state, {
      id: makeRunId(),
      taskId: task.id,
      taskName: task.name,
      trigger: 'manual',
      status: 'success',
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      durationMs: 500,
      steps: [],
    });

    const synced = markSummariesSynced(run);
    expect(pendingSummaryCount(run)).toBe(1);
    expect(pendingSummaryCount(synced)).toBe(0);
  });

  it('tracks unread notifications', () => {
    let state = addNotification(createInitialState(), 'info', '标题', '内容');
    expect(unreadCount(state)).toBe(1);

    const noticeId = state.notifications[0]!.id;
    state = markNotificationRead(state, noticeId);
    expect(unreadCount(state)).toBe(0);

    state = addNotification(state, 'success', '第二条', '内容');
    state = markAllNotificationsRead(state);
    expect(unreadCount(state)).toBe(0);
  });

  it('skips overdue schedules when the missed-run policy is skip', () => {
    const base = stateWithTask();
    const task = base.tasks[0]!;
    const state = {
      ...base,
      tasks: [
        {
          ...task,
          schedule: { type: 'daily' as const, time: '09:00' },
          nextRunAt: '2026-12-01T01:00:00.000Z',
          missedRunPolicy: 'skip' as const,
        },
      ],
    };
    const now = new Date('2026-12-08T10:00:00.000Z');
    const applied = applyMissedRunPolicy(state, now);

    expect(new Date(applied.tasks[0]!.nextRunAt!).getTime()).toBeGreaterThan(now.getTime());

    const runState = {
      ...state,
      tasks: [{ ...state.tasks[0]!, missedRunPolicy: 'run' as const }],
    };
    expect(applyMissedRunPolicy(runState, now).tasks[0]?.nextRunAt).toBe(
      '2026-12-01T01:00:00.000Z',
    );
  });

  it('orders the local run queue by task priority', () => {
    const base = createInitialState();
    const low = createTask({ draftId: 'low', name: '低优先级', workflow });
    const high = createTask({
      draftId: 'high',
      name: '高优先级',
      workflow,
      priority: 10,
    });
    let state = { ...base, tasks: [low, high] };
    state = enqueueTask(state, low.id, 'manual');
    state = enqueueTask(state, high.id, 'manual');

    expect(startNext(state).running[0]?.taskId).toBe(high.id);
  });

  it('sets and clears task folders', () => {
    const state = stateWithTask();
    const taskId = state.tasks[0]!.id;

    const filed = setTaskFolder(state, taskId, '财务');
    expect(filed.tasks[0]?.folder).toBe('财务');
    expect(setTaskFolder(filed, taskId, '  ').tasks[0]?.folder).toBeUndefined();
  });

  it('sets and clears task tags', () => {
    const state = stateWithTask();
    const taskId = state.tasks[0]!.id;

    const tagged = setTaskTags(state, taskId, ['财务', '每日']);
    expect(tagged.tasks[0]?.tags).toEqual(['财务', '每日']);

    const cleared = setTaskTags(tagged, taskId, []);
    expect(cleared.tasks[0]?.tags).toBeUndefined();
  });

  it('normalizes the mobile device pool and clears it when empty', () => {
    const state = stateWithTask();
    const taskId = state.tasks[0]!.id;

    const configured = setTaskMobileDevices(state, taskId, [
      ' emulator-5554 ',
      'R58M123ABC',
      'emulator-5554',
      '',
    ]);
    expect(configured.tasks[0]?.mobileDevices).toEqual(['emulator-5554', 'R58M123ABC']);

    const cleared = setTaskMobileDevices(configured, taskId, []);
    expect(cleared.tasks[0]?.mobileDevices).toBeUndefined();
  });

  it('binds queued runs to the selected release environment', () => {
    let state = stateWithTask();
    const taskId = state.tasks[0]!.id;
    state = setTaskReleaseEnvironment(state, taskId, 'prod');
    state = enqueueTask(state, taskId, 'manual');
    expect(state.queue[0]?.releaseEnvironment).toBe('prod');

    const cleared = setTaskReleaseEnvironment(state, taskId, undefined);
    expect(cleared.tasks[0]?.releaseEnvironment).toBeUndefined();
  });

  it('removes tasks and their queued items', () => {
    let state = stateWithTask();
    const taskId = state.tasks[0]!.id;
    state = enqueueTask(state, taskId, 'manual');

    const removed = removeTask(state, taskId);

    expect(removed.tasks).toHaveLength(0);
    expect(removed.queue).toHaveLength(0);
  });
});
