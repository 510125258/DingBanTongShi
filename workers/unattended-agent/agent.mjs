#!/usr/bin/env node
/**
 * DingBanTongShi Windows service unattended agent.
 *
 * Reads config/session from %LOCALAPPDATA%\DingBanTongShi\unattended, polls the
 * configured work queue and executes inline or locally published workflows.
 */
import { spawn } from 'node:child_process';
import { appendFile, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { advanceAfterRun, isDue } from './local-scheduler.js';

const agentDir = dirname(fileURLToPath(import.meta.url));
const runtimeRoot = process.argv[2] ? resolve(process.argv[2]) : resolve(agentDir, '..');
const configDir =
  process.env.DINGBANTONGSHI_UNATTENDED_DIR ||
  join(
    process.env.LOCALAPPDATA || join(process.env.USERPROFILE || '.', 'AppData', 'Local'),
    'DingBanTongShi',
    'unattended',
  );

const CONFIG_PATH = join(configDir, 'config.json');
const SESSION_PATH = join(configDir, 'session.json');
const STATUS_PATH = join(configDir, 'status.json');
const CANCEL_PATH = join(configDir, 'cancel.json');
const CONTROL_PATH = join(configDir, 'control.json');
const CLIPBOARD_PATH = join(configDir, 'clipboard.json');
const SCHEDULES_PATH = join(configDir, 'schedules.json');
const LIVE_SHOT_PATH = join(configDir, 'live.png');
const LIVE_SHOT_TMP = join(configDir, 'live.next.png');
const RUNS_PATH = join(configDir, 'runs.jsonl');
const LOG_PATH = join(configDir, 'agent.log');
const MAX_LOG_BYTES = 2 * 1024 * 1024;
const MAX_RUNS_BYTES = 5 * 1024 * 1024;
const appendSizes = new Map();
const serviceStartedAt = Date.now();
const NODE_PATH = join(runtimeRoot, 'node', 'node.exe');
const RUN_WORKFLOW_PATH = join(runtimeRoot, 'workers', 'browser-worker', 'bin', 'run-workflow.mjs');

let stopping = false;
let processed = 0;
const lastAlertByKey = new Map();
let status = {
  phase: 'starting',
  queueId: '',
  robotId: null,
  currentItem: null,
  lastPollAt: null,
  lastError: null,
  processed: 0,
  updatedAt: new Date().toISOString(),
};

function sleep(ms) {
  return new Promise((done) => setTimeout(done, ms));
}

async function readJson(path) {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch {
    return null;
  }
}

async function writeJsonAtomic(path, value) {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  await writeFile(temporary, JSON.stringify(value, null, 2), 'utf8');
  await rename(temporary, path);
}

async function appendRotating(path, text, maxBytes) {
  await mkdir(dirname(path), { recursive: true });
  let size = appendSizes.get(path);
  if (size === undefined) {
    size = await stat(path)
      .then((value) => value.size)
      .catch(() => 0);
  }
  const bytes = Buffer.byteLength(text);
  if (size > 0 && size + bytes > maxBytes) {
    try {
      await rm(`${path}.1`, { force: true });
      await rename(path, `${path}.1`);
      size = 0;
    } catch {
      // If rotation fails, keep appending rather than losing the line.
    }
  }
  await appendFile(path, text, 'utf8');
  appendSizes.set(path, size + bytes);
}

async function log(line) {
  const text = `[${new Date().toISOString()}] ${line}\n`;
  try {
    await appendRotating(LOG_PATH, text, MAX_LOG_BYTES);
  } catch {
    // Logging must never stop the agent.
  }
}

async function appendRunRecord(record) {
  await appendRotating(RUNS_PATH, `${JSON.stringify(record)}\n`, MAX_RUNS_BYTES);
}

async function setStatus(patch) {
  status = { ...status, ...patch, processed, updatedAt: new Date().toISOString() };
  try {
    await writeJsonAtomic(STATUS_PATH, status);
  } catch {
    // Status is best-effort.
  }
}

function normalizeBaseUrl(value) {
  return String(value || '')
    .trim()
    .replace(/\/+$/, '');
}

class CloudError extends Error {
  constructor(message, statusCode) {
    super(message);
    this.name = 'CloudError';
    this.statusCode = statusCode;
  }
}

async function rawRequest(baseUrl, path, { method = 'GET', token, body } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(30000),
  });
  if (response.status === 204) {
    return null;
  }
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new CloudError(
      payload?.error?.message || `云端请求失败（${response.status}）`,
      response.status,
    );
  }
  return payload;
}

async function loadSession() {
  const session = await readJson(SESSION_PATH);
  if (!session?.token || !session?.baseUrl) {
    return null;
  }
  return session;
}

async function saveSession(session) {
  await writeJsonAtomic(SESSION_PATH, session);
}

async function refreshSession(session) {
  if (!session.refreshToken) {
    throw new Error('云端会话已过期，请在客户端重新连接企业云端。');
  }
  const response = await rawRequest(session.baseUrl, '/v1/auth/refresh', {
    method: 'POST',
    body: { refreshToken: session.refreshToken },
  });
  session.token = response.token;
  session.refreshToken = response.refreshToken;
  await saveSession(session);
}

async function authedRequest(session, path, options = {}) {
  try {
    return await rawRequest(session.baseUrl, path, { ...options, token: session.token });
  } catch (error) {
    if (!(error instanceof CloudError) || error.statusCode !== 401) {
      throw error;
    }
    await refreshSession(session);
    return rawRequest(session.baseUrl, path, { ...options, token: session.token });
  }
}

function runtimeExecutable(relative) {
  const path = join(runtimeRoot, relative);
  return existsSync(path) ? path : undefined;
}

function workflowEnvironment(config, libraryPath, initialVariables) {
  const env = {
    ...process.env,
    DINGBANTONGSHI_HEADLESS: config.showBrowser === true ? '0' : '1',
    DINGBANTONGSHI_BROWSER_CHANNEL: config.browserChannel || 'msedge',
    DINGBANTONGSHI_KEEP_BROWSER: '0',
    DINGBANTONGSHI_SCREENSHOT_DIR: config.screenshotDir || join(configDir, 'screenshots'),
  };
  if (libraryPath) {
    env.DINGBANTONGSHI_WORKFLOW_LIBRARY = libraryPath;
  }
  if (config.ai) {
    env.DINGBANTONGSHI_AI_CONFIG = JSON.stringify(config.ai);
  }
  if (initialVariables) {
    env.DINGBANTONGSHI_INITIAL_VARIABLES = JSON.stringify(initialVariables);
  }
  for (const [name, relative] of [
    [
      'DINGBANTONGSHI_DESKTOP_WORKER_EXE',
      'workers/desktop-worker/dingbantongshi-desktop-worker.exe',
    ],
    ['DINGBANTONGSHI_DATA_WORKER_EXE', 'workers/data-worker/dingbantongshi-data-worker.exe'],
    ['DINGBANTONGSHI_OCR_WORKER_EXE', 'workers/ocr-worker/dingbantongshi-ocr-worker.exe'],
  ]) {
    const executable = runtimeExecutable(relative);
    if (executable) {
      env[name] = executable;
    }
  }
  return env;
}

function parseWorkflow(value) {
  if (!value) return undefined;
  if (typeof value === 'object') {
    return Array.isArray(value.nodes) ? value : undefined;
  }
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed?.nodes) ? parsed : undefined;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

function resolveWorkflow(config, item) {
  const payload = item.payload && typeof item.payload === 'object' ? item.payload : {};
  const inline = parseWorkflow(payload.workflow) || parseWorkflow(payload.workflowJson);
  if (inline) {
    return {
      workflow: inline,
      taskName:
        typeof payload.taskName === 'string' && payload.taskName
          ? payload.taskName
          : inline.name || `队列项 ${item.id.slice(-8)}`,
    };
  }
  const taskId = typeof payload.taskId === 'string' ? payload.taskId : '';
  const workflowId = typeof payload.workflowId === 'string' ? payload.workflowId : '';
  const byTask = config.workflowsByTaskId || {};
  const byWorkflow = config.workflowsByWorkflowId || {};
  const workflow =
    (workflowId && parseWorkflow(byWorkflow[workflowId])) ||
    (taskId && parseWorkflow(byTask[taskId])) ||
    undefined;
  if (!workflow) {
    throw new Error('队列项没有内联 workflow，服务配置中也没有对应的本地任务。');
  }
  return { workflow, taskName: workflow.name || taskId || workflowId || '无人值守任务' };
}

function workflowLibrary(config, workflow) {
  const library = {};
  for (const [key, value] of Object.entries(config.workflowsByWorkflowId || {})) {
    const parsed = parseWorkflow(value);
    if (parsed) library[key] = parsed;
  }
  for (const value of Object.values(config.workflowsByTaskId || {})) {
    const parsed = parseWorkflow(value);
    if (parsed) library[parsed.workflowId] = parsed;
  }
  if (workflow) {
    library[workflow.workflowId] = workflow;
  }
  return library;
}

let liveCaptureBusy = false;
let controlBusy = false;
let lockCache = { at: 0, locked: false };
let lastLockLogAt = 0;

function workflowNeedsDesktop(workflow) {
  return Boolean(
    workflow &&
    Array.isArray(workflow.nodes) &&
    workflow.nodes.some(
      (node) => typeof node?.type === 'string' && node.type.startsWith('desktop.'),
    ),
  );
}

async function desktopLocked() {
  if (Date.now() - lockCache.at < 2000) return lockCache.locked;
  try {
    const stdout = await sendDesktopCommand({ action: 'session_state' });
    const response = parseWorkerResponse(stdout);
    const locked = response?.ok === true && response.result?.locked === true;
    lockCache = { at: Date.now(), locked };
    return locked;
  } catch {
    lockCache = { at: Date.now(), locked: false };
    return false;
  }
}

async function releaseQueueItem(session, itemId) {
  await authedRequest(session, `/v1/org/queue-items/${itemId}/release`, {
    method: 'POST',
    body: {},
  });
}

async function sendDesktopCommand(command) {
  const executable = runtimeExecutable('workers/desktop-worker/dingbantongshi-desktop-worker.exe');
  if (!executable) {
    throw new Error('desktop worker is not available');
  }
  return new Promise((resolve, reject) => {
    const child = spawn(executable, [], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    let settled = false;
    let stdout = '';
    const finish = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        child.kill();
      } catch {
        // Best effort.
      }
      if (error) reject(error);
      else resolve(stdout);
    };
    const timer = setTimeout(() => finish(new Error('desktop command timed out')), 8000);
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
      if (/"id"\s*:\s*1/.test(stdout)) {
        finish();
      }
    });
    child.on('error', (error) => finish(error));
    try {
      child.stdin.write(`${JSON.stringify({ id: 1, ...command })}
`);
      child.stdin.end();
    } catch (error) {
      finish(error);
    }
  });
}

function parseWorkerResponse(stdout) {
  for (const line of String(stdout).trim().split('\n').reverse()) {
    if (!line.trim().startsWith('{')) continue;
    try {
      const parsed = JSON.parse(line);
      if (parsed && parsed.id === 1) {
        return parsed;
      }
    } catch {
      // Ignore partial output.
    }
  }
  return null;
}

async function captureLiveScreenshot() {
  if (liveCaptureBusy) {
    return;
  }
  liveCaptureBusy = true;
  try {
    await sendDesktopCommand({
      action: 'screenshot',
      params: { path: LIVE_SHOT_TMP, allScreens: false },
    });
    await rename(LIVE_SHOT_TMP, LIVE_SHOT_PATH).catch(() => undefined);
  } catch {
    // A frame may not be available while the desktop is locked.
  } finally {
    liveCaptureBusy = false;
  }
}

async function processRemoteControl() {
  if (controlBusy) {
    return;
  }
  const command = await readJson(CONTROL_PATH);
  if (!command || typeof command.action !== 'string') {
    return;
  }
  controlBusy = true;
  try {
    await rm(CONTROL_PATH, { force: true });
    const action = command.action;
    let workerCommand;
    if (action === 'click' || action === 'rightClick') {
      workerCommand = {
        action: 'click_at',
        params: {
          x: Number(command.x),
          y: Number(command.y),
          button: action === 'rightClick' ? 'right' : 'left',
        },
      };
    } else if (action === 'doubleClick') {
      workerCommand = {
        action: 'double_click_at',
        params: { x: Number(command.x), y: Number(command.y) },
      };
    } else if (action === 'scroll') {
      const delta = Number(command.delta);
      if (!Number.isInteger(delta) || delta === 0 || Math.abs(delta) > 20) {
        await log(`remote input ignored invalid scroll delta: ${String(command.delta)}`);
        return;
      }
      workerCommand = {
        action: 'scroll_at',
        params: { x: Number(command.x), y: Number(command.y), delta },
      };
    } else if (action === 'drag') {
      workerCommand = {
        action: 'drag_at',
        params: {
          x: Number(command.x),
          y: Number(command.y),
          x2: Number(command.x2),
          y2: Number(command.y2),
        },
      };
    } else if (action === 'keys') {
      const keys = typeof command.keys === 'string' ? command.keys : '';
      if (!keys) {
        return;
      }
      workerCommand = { action: 'keys', params: { keys } };
    } else if (action === 'clipboardSet') {
      const text = typeof command.text === 'string' ? command.text : '';
      if (!text || text.length > 1_000_000) {
        await log('remote clipboard set ignored: empty or oversized text');
        return;
      }
      workerCommand = { action: 'set_clipboard', params: { text } };
    } else if (action === 'clipboardGet') {
      const stdout = await sendDesktopCommand({ action: 'read_clipboard' });
      const response = parseWorkerResponse(stdout);
      if (!response || response.ok !== true) {
        await log(
          `remote clipboard read failed: ${response?.error?.message ?? 'no worker response'}`,
        );
        return;
      }
      await writeJsonAtomic(CLIPBOARD_PATH, {
        text: String(response.result ?? ''),
        at: new Date().toISOString(),
      });
      await log('remote clipboard read');
      return;
    } else {
      await log(`unsupported remote input action: ${action}`);
      return;
    }
    const coordinates = ['x', 'y', 'x2', 'y2']
      .map((key) => workerCommand.params?.[key])
      .filter((value) => value !== undefined);
    if (coordinates.some((value) => !Number.isFinite(value))) {
      await log(`remote input ignored invalid coordinates: ${action}`);
      return;
    }
    await sendDesktopCommand(workerCommand);
    await log(`remote input ${action}`);
  } catch (error) {
    await log(`remote input failed: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    controlBusy = false;
  }
}

function runWorkflowProcess(workflow, config, libraryPath, initialVariables, cancelInfo) {
  return new Promise((done) => {
    const executable = existsSync(NODE_PATH) ? NODE_PATH : process.execPath;
    const timeoutMs = Math.max(30, Number(config.runTimeoutSeconds) || 600) * 1000;
    const startedMs = Date.now();
    const child = spawn(executable, [RUN_WORKFLOW_PATH, workflow.path], {
      cwd: runtimeRoot,
      env: workflowEnvironment(config, libraryPath, initialVariables),
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let settled = false;
    let cancelTimer;
    const killTree = () => {
      try {
        spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
          windowsHide: true,
          stdio: 'ignore',
        });
      } catch {
        child.kill();
      }
    };
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearInterval(liveTimer);
      clearInterval(controlTimer);
      if (cancelTimer) clearInterval(cancelTimer);
      done(result);
    };
    const liveTimer = setInterval(() => {
      void captureLiveScreenshot();
    }, 2500);
    void captureLiveScreenshot();
    const controlTimer = setInterval(() => {
      void processRemoteControl();
    }, 800);
    const timer = setTimeout(() => {
      killTree();
      finish({
        status: 'failed',
        durationMs: timeoutMs,
        error: { code: 'TIMEOUT', message: `工作流执行超过 ${timeoutMs / 1000} 秒。` },
      });
    }, timeoutMs);

    if (cancelInfo) {
      cancelTimer = setInterval(async () => {
        if (settled) return;
        const request = await readJson(CANCEL_PATH);
        if (!request) return;
        const matches =
          (request.runId && request.runId === cancelInfo.runId) ||
          (request.itemId && request.itemId === cancelInfo.itemId);
        if (!matches) return;
        killTree();
        finish({
          status: 'cancelled',
          durationMs: Date.now() - startedMs,
          steps: [],
          error: {
            code: 'CANCELLED',
            businessMessage: '任务已被用户停止。',
            message: 'cancelled by user',
          },
        });
      }, 1000);
    }

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
      if (stdout.length > 4_000_000) stdout = stdout.slice(-2_000_000);
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
      if (stderr.length > 1_000_000) stderr = stderr.slice(-500_000);
    });
    child.on('error', (error) => {
      finish({
        status: 'failed',
        error: { code: 'SPAWN_FAILED', message: String(error) },
      });
    });
    child.on('exit', (code) => {
      if (settled) return;
      try {
        const parsed = JSON.parse(stdout.trim());
        finish(parsed);
      } catch {
        finish({
          status: 'failed',
          error: {
            code: code === 0 ? 'INVALID_OUTPUT' : 'WORKFLOW_FAILED',
            message: (stderr || stdout || `工作流进程退出码 ${code}`).slice(-2000),
          },
        });
      }
    });
  });
}

async function recordFailure(item, robotId, message) {
  const now = new Date().toISOString();
  const record = {
    runId: `svc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    source: 'service',
    queueId: item.queueId,
    itemId: item.id,
    robotId,
    taskName: item.reference || `队列项 ${item.id.slice(-8)}`,
    status: 'failed',
    startedAt: now,
    finishedAt: now,
    durationMs: 0,
    steps: [],
    error: { code: 'WORKFLOW_RESOLVE_FAILED', message },
    variables: {},
  };
  try {
    await appendRunRecord(record);
  } catch {
    // Run history is best-effort.
  }
  await log(`run ${record.runId} failed item=${item.id}: ${message}`);
  return record;
}

function alertMessage(record) {
  const lines = [
    '【DingBanTongShi 任务失败】',
    `任务：${record.taskName || record.itemId || '无人值守任务'}`,
  ];
  if (record.error?.code) lines.push(`错误码：${record.error.code}`);
  if (record.error?.businessMessage || record.error?.message) {
    lines.push(`错误：${record.error.businessMessage || record.error.message}`);
  }
  if (record.startedAt) {
    lines.push(`开始时间：${new Date(record.startedAt).toLocaleString('zh-CN')}`);
  }
  if (typeof record.durationMs === 'number') {
    lines.push(`耗时：${(record.durationMs / 1000).toFixed(1)} 秒`);
  }
  if (record.runId) lines.push(`运行：${record.runId}`);
  if (record.itemId) lines.push(`队列项：${record.itemId}`);
  lines.push('来源：Windows 服务');
  return lines.join('\n');
}

async function maybeSendAlert(config, record) {
  const alert = config.alert;
  if (!alert?.enabled || !alert.webhookUrl || record.status !== 'failed') {
    return;
  }
  const key = `${record.taskName || record.itemId}:${record.error?.code || 'UNKNOWN'}`;
  const last = lastAlertByKey.get(key) ?? 0;
  const cooldownMs = Math.max(0, Number(alert.cooldownMinutes) || 0) * 60_000;
  if (Date.now() - last < cooldownMs) {
    return;
  }
  lastAlertByKey.set(key, Date.now());
  const message = alertMessage(record);
  let body;
  if (alert.provider === 'feishu') {
    body = { msg_type: 'text', content: { text: message } };
  } else if (alert.provider === 'wecom' || alert.provider === 'dingtalk') {
    body = { msgtype: 'text', text: { content: message } };
  } else {
    body = {
      event: 'dingbantongshi.task.failed',
      level: 'error',
      title: `DingBanTongShi 任务失败：${record.taskName}`,
      message,
      details: record,
      sentAt: new Date().toISOString(),
    };
  }
  try {
    const response = await fetch(alert.webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) {
      await log(`failure alert failed: HTTP ${response.status}`);
    }
  } catch (error) {
    await log(`failure alert failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}

async function executeItem(item, config, robotId) {
  const { workflow, taskName } = resolveWorkflow(config, item);
  const runId = `svc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const startedAt = new Date().toISOString();
  const startedMs = Date.now();
  await setStatus({
    phase: 'running',
    currentItem: { id: item.id, reference: item.reference || null, runId },
  });
  const tmpDir = join(configDir, 'tmp');
  await mkdir(tmpDir, { recursive: true });
  const workflowPath = join(tmpDir, `${runId}.json`);
  const libraryPath = join(tmpDir, `${runId}.library.json`);
  await writeFile(workflowPath, JSON.stringify(workflow), 'utf8');
  await writeFile(libraryPath, JSON.stringify(workflowLibrary(config, workflow)), 'utf8');

  const initialVariables =
    item.payload?.variables && typeof item.payload.variables === 'object'
      ? item.payload.variables
      : item.payload?.inputs && typeof item.payload.inputs === 'object'
        ? item.payload.inputs
        : undefined;
  let result;
  try {
    result = await runWorkflowProcess(
      { ...workflow, path: workflowPath },
      config,
      libraryPath,
      initialVariables,
      { itemId: item.id, runId },
    );
  } catch (error) {
    result = {
      status: 'failed',
      error: { code: 'EXECUTION_FAILED', message: String(error) },
    };
  }
  try {
    await rm(CANCEL_PATH, { force: true });
  } catch {
    // A stale cancel file does not block the next run.
  }
  const durationMs = Number(result?.durationMs) || Date.now() - startedMs;
  const finishedAt = new Date().toISOString();
  const record = {
    runId,
    source: 'service',
    queueId: item.queueId,
    itemId: item.id,
    robotId,
    taskName,
    workflowId: workflow.workflowId,
    status:
      result?.status === 'success'
        ? 'success'
        : result?.status === 'cancelled'
          ? 'cancelled'
          : 'failed',
    startedAt,
    finishedAt,
    durationMs,
    steps: Array.isArray(result?.steps) ? result.steps : [],
    error: result?.error ?? null,
    variables: result?.variables ?? {},
  };
  try {
    await appendRunRecord(record);
  } catch {
    // Run history is best-effort.
  }
  await log(`run ${runId} ${record.status} item=${item.id} duration=${durationMs}ms`);
  return { record, result };
}

async function readScheduleState() {
  const value = await readJson(SCHEDULES_PATH);
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

async function writeScheduleState(state) {
  await writeJsonAtomic(SCHEDULES_PATH, state);
}

function scheduledWorkflow(task, config) {
  return config.workflowsByTaskId?.[task.id] ?? config.workflowsByWorkflowId?.[task.workflowId];
}

async function executeScheduledTask(task, config) {
  const workflow = scheduledWorkflow(task, config);
  if (!workflow || !Array.isArray(workflow.nodes)) {
    throw new Error(
      `运行计划任务「${task.name || task.id}」没有可执行的工作流，请在客户端重新同步服务配置。`,
    );
  }
  const runId = `svc-sched-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const startedAt = new Date().toISOString();
  const startedMs = Date.now();
  const tmpDir = join(configDir, 'tmp');
  await mkdir(tmpDir, { recursive: true });
  const workflowPath = join(tmpDir, `${runId}.json`);
  const libraryPath = join(tmpDir, `${runId}.library.json`);
  await writeFile(workflowPath, JSON.stringify(workflow), 'utf8');
  await writeFile(libraryPath, JSON.stringify(workflowLibrary(config, workflow)), 'utf8');
  const inputs =
    task.inputs && typeof task.inputs === 'object' && !Array.isArray(task.inputs)
      ? task.inputs
      : undefined;
  await setStatus({
    phase: 'running',
    currentItem: { id: task.id, reference: task.name || null, runId },
  });
  let result;
  try {
    result = await runWorkflowProcess(
      { ...workflow, path: workflowPath },
      config,
      libraryPath,
      inputs,
      { itemId: task.id, runId },
    );
  } catch (error) {
    result = {
      status: 'failed',
      error: { code: 'EXECUTION_FAILED', message: String(error) },
    };
  }
  try {
    await rm(CANCEL_PATH, { force: true });
    await rm(workflowPath, { force: true });
    await rm(libraryPath, { force: true });
  } catch {
    // Temporary files are best effort.
  }
  const durationMs = Number(result?.durationMs) || Date.now() - startedMs;
  const record = {
    runId,
    source: 'schedule',
    taskId: task.id,
    taskName: task.name || task.id,
    workflowId: workflow.workflowId,
    status:
      result?.status === 'success'
        ? 'success'
        : result?.status === 'cancelled'
          ? 'cancelled'
          : 'failed',
    startedAt,
    finishedAt: new Date().toISOString(),
    durationMs,
    steps: Array.isArray(result?.steps) ? result.steps : [],
    error: result?.error ?? null,
    variables: result?.variables ?? {},
  };
  try {
    await appendRunRecord(record);
  } catch {
    // Run history is best effort.
  }
  processed += 1;
  await log(`scheduled run ${runId} ${record.status} task=${task.id} duration=${durationMs}ms`);
  await maybeSendAlert(config, record);
  return record;
}

async function runDueScheduledTask(config) {
  const tasks = Array.isArray(config.scheduledTasks) ? config.scheduledTasks : [];
  if (tasks.length === 0) {
    return false;
  }
  const state = await readScheduleState();
  for (const task of tasks) {
    if (!task || !task.schedule) {
      continue;
    }
    const saved = state[task.id] ?? {};
    const nextRunAt = saved.nextRunAt ?? task.nextRunAt ?? null;
    if (!isDue({ schedule: task.schedule, enabled: true, nextRunAt })) {
      continue;
    }
    const dueAt = new Date(nextRunAt);
    const now = new Date();
    const next = advanceAfterRun(task.schedule, now);
    const missed = dueAt.getTime() < serviceStartedAt - 60_000;
    const lastRunAt = saved.lastRunAt ?? task.lastRunAt ?? null;
    if (missed && task.missedRunPolicy === 'skip') {
      state[task.id] = { taskId: task.id, lastRunAt, nextRunAt: next };
      await writeScheduleState(state);
      await log(`scheduled task skipped missed run task=${task.id} next=${next ?? 'none'}`);
      continue;
    }
    if (workflowNeedsDesktop(scheduledWorkflow(task, config)) && (await desktopLocked())) {
      await setStatus({
        phase: 'polling',
        currentItem: null,
        waitingForUnlock: true,
        lastError: '桌面已锁定，桌面任务会等到解锁后执行。',
      });
      if (Date.now() - lastLockLogAt > 60000) {
        lastLockLogAt = Date.now();
        await log(`scheduled task deferred: desktop is locked task=${task.id}`);
      }
      return false;
    }
    state[task.id] = {
      taskId: task.id,
      lastRunAt: now.toISOString(),
      nextRunAt: next,
    };
    await writeScheduleState(state);
    await executeScheduledTask(task, config);
    return true;
  }
  return false;
}

let autoUpdateStarted = false;

async function pollOnce() {
  const config = await readJson(CONFIG_PATH);
  if (!config || config.enabled !== true) {
    await setStatus({ phase: config ? 'idle' : 'waiting-config', lastError: null });
    return 5000;
  }
  const intervalMs = Math.max(3, Number(config.intervalSeconds) || 5) * 1000;
  try {
    if (await runDueScheduledTask(config)) {
      await setStatus({
        phase: 'polling',
        currentItem: null,
        lastPollAt: new Date().toISOString(),
        lastError: null,
      });
      return intervalMs;
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await log(`scheduled task failed: ${message}`);
    await setStatus({ phase: 'error', currentItem: null, lastError: message });
    return intervalMs;
  }
  if (!config.queueId) {
    await setStatus({ phase: 'polling', currentItem: null, lastPollAt: new Date().toISOString() });
    return intervalMs;
  }
  const session = await loadSession();
  if (!session) {
    await setStatus({
      phase: 'error',
      queueId: config.queueId,
      lastError: '服务尚未写入云端会话，请在客户端重新连接企业云端并同步服务配置。',
    });
    return 10000;
  }
  session.baseUrl = normalizeBaseUrl(session.baseUrl);

  try {
    await setStatus({ phase: 'connecting', queueId: config.queueId, lastError: null });
    const robot = await authedRequest(session, '/v1/org/robots/register-self', {
      method: 'POST',
      body: {
        name: config.robotName || 'DingBanTongShi 无人值守服务',
        version: config.version || '1.0.0',
        capabilities: config.capabilities || ['browser', 'desktop', 'data', 'file', 'ocr'],
        ...(config.robotGroupId ? { groupId: config.robotGroupId } : {}),
      },
    });
    const robotId = robot.id;
    if (robot.updateRequired) {
      await setStatus({
        robotId,
        phase: 'needs-upgrade',
        lastPollAt: new Date().toISOString(),
        lastError: `需要升级到 ${robot.targetVersion}（当前 ${robot.version}）`,
      });
      if (config.autoUpdate === true && config.updateCommand && !autoUpdateStarted) {
        autoUpdateStarted = true;
        await log(`starting auto-update command for target ${robot.targetVersion}`);
        spawn('powershell.exe', ['-NoProfile', '-Command', String(config.updateCommand)], {
          detached: true,
          stdio: 'ignore',
        }).unref();
      }
      return intervalMs;
    }
    await setStatus({ robotId, phase: 'polling', lastPollAt: new Date().toISOString() });
    await authedRequest(session, `/v1/org/robots/${robotId}/heartbeat`, {
      method: 'POST',
      body: {
        status: 'online',
        capabilities: robot.capabilities,
      },
    });

    const item = await authedRequest(session, `/v1/org/queues/${config.queueId}/claim`, {
      method: 'POST',
      body: { robotId },
    });
    if (!item) {
      await setStatus({ phase: 'polling', lastPollAt: new Date().toISOString() });
      return intervalMs;
    }

    const claimedWorkflow = resolveWorkflow(config, item).workflow;
    if (workflowNeedsDesktop(claimedWorkflow) && (await desktopLocked())) {
      try {
        await releaseQueueItem(session, item.id);
      } catch (error) {
        await log(
          `failed to release queue item ${item.id}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
      await setStatus({
        phase: 'polling',
        currentItem: null,
        lastPollAt: new Date().toISOString(),
        waitingForUnlock: true,
        lastError: '桌面已锁定，桌面任务已释放；解锁后会自动继续。',
      });
      await log(`desktop is locked; released queue item=${item.id}`);
      return intervalMs;
    }

    await setStatus({
      phase: 'running',
      currentItem: { id: item.id, reference: item.reference || null },
      waitingForUnlock: false,
      lastError: null,
    });
    await authedRequest(session, `/v1/org/robots/${robotId}/heartbeat`, {
      method: 'POST',
      body: { status: 'busy', capabilities: robot.capabilities },
    });

    let record;
    try {
      record = (await executeItem(item, config, robotId)).record;
    } catch (error) {
      record = await recordFailure(
        item,
        robotId,
        error instanceof Error ? error.message : String(error),
      );
    }
    await maybeSendAlert(config, record);
    await authedRequest(session, `/v1/org/queue-items/${item.id}/complete`, {
      method: 'POST',
      body: {
        status: record.status,
        result: {
          runId: record.runId,
          status: record.status,
          durationMs: record.durationMs,
          errorCode: record.error?.code ?? null,
          source: 'service',
        },
        error: record.error?.message ?? record.error?.businessMessage,
      },
    });
    processed += 1;
    await setStatus({
      phase: 'polling',
      currentItem: null,
      lastError: null,
      lastPollAt: new Date().toISOString(),
    });
    return intervalMs;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await log(`poll failed: ${message}`);
    await setStatus({
      phase: 'error',
      currentItem: null,
      lastError: message,
      lastPollAt: new Date().toISOString(),
    });
    return Math.min(60000, Math.max(10000, intervalMs * 2));
  }
}

async function main() {
  await mkdir(configDir, { recursive: true });
  await log(`service agent started, runtime=${runtimeRoot}, config=${CONFIG_PATH}`);
  await setStatus({ phase: 'starting' });
  process.on('SIGINT', () => {
    stopping = true;
  });
  process.on('SIGTERM', () => {
    stopping = true;
  });
  while (!stopping) {
    let delay = 5000;
    try {
      delay = await pollOnce();
    } catch (error) {
      await log(
        `agent loop error: ${error instanceof Error ? error.stack || error.message : String(error)}`,
      );
      await setStatus({ phase: 'error', lastError: String(error) });
    }
    await sleep(delay);
  }
  await setStatus({ phase: 'stopped', currentItem: null });
  await log('service agent stopped');
}

void main();
