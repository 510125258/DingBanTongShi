import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { basename, dirname, extname, join } from 'node:path';

import { createLogger, type Logger } from '@dingbantongshi/execution-logger';
import type { Workflow, WorkflowEdge, WorkflowNode } from '@dingbantongshi/workflow-schema';

export type ErrorCategory = 'business' | 'technical' | 'human';

const HUMAN_ERROR_CODES = new Set<ExecutionErrorCode>([
  'LOGIN_REQUIRED',
  'HUMAN_REQUIRED',
  'SESSION_LOCKED',
]);

const BUSINESS_ERROR_CODES = new Set<ExecutionErrorCode>(['BUSINESS_ERROR', 'DATA_FORMAT_ERROR']);

const RETRYABLE_ERROR_CODES = new Set<ExecutionErrorCode>([
  'BROWSER_NOT_AVAILABLE',
  'DESKTOP_NOT_AVAILABLE',
  'MOBILE_NOT_AVAILABLE',
  'DATA_NOT_AVAILABLE',
  'OCR_NOT_AVAILABLE',
  'AI_NOT_AVAILABLE',
  'CONNECTOR_NOT_AVAILABLE',
  'SESSION_LOCKED',
  'TIMEOUT',
  'ELEMENT_NOT_FOUND',
  'DESKTOP_ELEMENT_NOT_FOUND',
  'MOBILE_ELEMENT_NOT_FOUND',
  'NETWORK_ERROR',
  'FILE_LOCKED',
  'UNKNOWN',
]);

export function errorCategoryFor(code: ExecutionErrorCode): ErrorCategory {
  if (BUSINESS_ERROR_CODES.has(code)) return 'business';
  if (HUMAN_ERROR_CODES.has(code)) return 'human';
  return 'technical';
}

export function isRetryableError(code: ExecutionErrorCode): boolean {
  return RETRYABLE_ERROR_CODES.has(code);
}

export type ExecutionErrorCode =
  | 'BROWSER_NOT_AVAILABLE'
  | 'DESKTOP_NOT_AVAILABLE'
  | 'MOBILE_NOT_AVAILABLE'
  | 'DATA_NOT_AVAILABLE'
  | 'OCR_NOT_AVAILABLE'
  | 'AI_NOT_AVAILABLE'
  | 'SCRIPT_NOT_AVAILABLE'
  | 'PLUGIN_NOT_AVAILABLE'
  | 'CONNECTOR_NOT_AVAILABLE'
  | 'SESSION_LOCKED'
  | 'PARAMETER_MISSING'
  | 'VARIABLE_NOT_FOUND'
  | 'SECRET_NOT_FOUND'
  | 'CONDITION_ERROR'
  | 'CIRCULAR_REFERENCE'
  | 'TIMEOUT'
  | 'ELEMENT_NOT_FOUND'
  | 'DESKTOP_ELEMENT_NOT_FOUND'
  | 'MOBILE_ELEMENT_NOT_FOUND'
  | 'LOGIN_REQUIRED'
  | 'HUMAN_REQUIRED'
  | 'NETWORK_ERROR'
  | 'FILE_LOCKED'
  | 'PERMISSION_DENIED'
  | 'DATA_FORMAT_ERROR'
  | 'UNSUPPORTED_NODE'
  | 'BUSINESS_ERROR'
  | 'CANCELLED'
  | 'UNKNOWN';

const BUSINESS_MESSAGES: Record<ExecutionErrorCode, string> = {
  BROWSER_NOT_AVAILABLE: '浏览器还没有准备好，请重新打开任务。',
  DESKTOP_NOT_AVAILABLE: '桌面自动化还没有准备好，请重新打开任务。',
  MOBILE_NOT_AVAILABLE: '移动自动化还没有准备好，请连接设备后重试。',
  DATA_NOT_AVAILABLE: '数据处理还没有准备好，请重新打开任务。',
  OCR_NOT_AVAILABLE: '图片识别还没有准备好，请重新打开任务。',
  AI_NOT_AVAILABLE: 'AI 服务还没有配置，请先在设置中启用 AI 能力。',
  SCRIPT_NOT_AVAILABLE: '代码执行器还没有准备好，请重新打开任务。',
  PLUGIN_NOT_AVAILABLE: '插件运行时还没有准备好，请安装并启用插件后重试。',
  CONNECTOR_NOT_AVAILABLE: '连接器运行时还没有准备好，请安装连接器后重试。',
  SESSION_LOCKED: '电脑已锁屏或远程连接已断开，请解锁后继续。',
  PARAMETER_MISSING: '这个步骤缺少必要的设置。',
  VARIABLE_NOT_FOUND: '流程缺少一个需要的参数。',
  SECRET_NOT_FOUND: '找不到需要的账号凭证。',
  CONDITION_ERROR: '条件配置有误，请检查后重试。',
  CIRCULAR_REFERENCE: '流程存在循环调用，请检查子流程引用。',
  TIMEOUT: '这一步超时了，请稍后重试。',
  ELEMENT_NOT_FOUND: '页面上找不到要操作的内容，请查看截图后重试。',
  DESKTOP_ELEMENT_NOT_FOUND: '桌面软件里找不到要操作的控件，请确认目标窗口已打开，或重新拾取控件。',
  MOBILE_ELEMENT_NOT_FOUND: 'Android 界面里找不到要操作的元素，请确认应用已打开，或重新采集元素。',
  LOGIN_REQUIRED: '账号登录失效，请更新账号后继续。',
  HUMAN_REQUIRED: '这一步需要你手动处理。',
  NETWORK_ERROR: '网络连接中断，请恢复网络后继续。',
  FILE_LOCKED: '文件正在被其他程序使用。',
  PERMISSION_DENIED: '当前账号没有权限。',
  DATA_FORMAT_ERROR: '数据和预期格式不一致。',
  UNSUPPORTED_NODE: '当前版本还不支持这个步骤。',
  BUSINESS_ERROR: '任务按业务规则主动停止。',
  CANCELLED: '任务已停止。',
  UNKNOWN: '出了点问题，请重试或提交诊断。',
};

export function businessMessageFor(code: ExecutionErrorCode): string {
  return BUSINESS_MESSAGES[code];
}

export class WorkflowExecutionError extends Error {
  constructor(
    readonly code: ExecutionErrorCode,
    message: string,
    readonly nodeId?: string,
    readonly businessCode?: string,
  ) {
    super(message);
    this.name = 'WorkflowExecutionError';
  }
}

class WorkflowStopSignal extends Error {
  constructor(readonly stopMessage?: string) {
    super(stopMessage ?? 'workflow stopped');
    this.name = 'WorkflowStopSignal';
  }
}

class LoopBreakSignal extends Error {
  constructor() {
    super('break loop');
    this.name = 'LoopBreakSignal';
  }
}

class LoopContinueSignal extends Error {
  constructor() {
    super('continue loop');
    this.name = 'LoopContinueSignal';
  }
}

function isLoopSignal(error: unknown): error is LoopBreakSignal | LoopContinueSignal {
  return error instanceof LoopBreakSignal || error instanceof LoopContinueSignal;
}

export interface ExecutionErrorInfo {
  code: ExecutionErrorCode;
  category: ErrorCategory;
  retryable: boolean;
  message: string;
  businessMessage: string;
  businessCode?: string;
  nodeId?: string;
}

export interface BrowserPort {
  open(url: string): Promise<void>;
  close?(): Promise<void>;
  click(target: string): Promise<void>;
  clickAt?(x: number, y: number, button?: 'left' | 'right'): Promise<void>;
  type(target: string, value: string): Promise<void>;
  select(target: string, value: string): Promise<void>;
  download(target: string, saveTo: string): Promise<string>;
  upload(target: string, files: string[]): Promise<void>;
  readTable(target: string): Promise<string[][]>;
  waitFor(target: string, timeoutMs?: number): Promise<void>;
  waitForLoad?(timeoutMs?: number): Promise<void>;
  waitGone?(target: string, timeoutMs?: number): Promise<void>;
  history?(action: 'back' | 'forward', steps?: number): Promise<void>;
  waitForUrl?(url: string, timeoutMs?: number): Promise<void>;
  hover?(target: string): Promise<void>;
  pressKey?(key: string, target?: string): Promise<void>;
  scroll?(target: string | undefined, delta: number): Promise<void>;
  text?(target: string): Promise<string>;
  attribute?(target: string, attribute: string): Promise<string>;
  evaluate?(script: string): Promise<unknown>;
  performance?(): Promise<Record<string, unknown>>;
  cdp?(method: string, params?: Record<string, unknown>): Promise<unknown>;
  accessibilitySnapshot?(root?: string): Promise<string>;
  waitForFunction?(expression: string, timeoutMs?: number, pollingMs?: number): Promise<unknown>;
  waitForResponse?(options: {
    url?: string;
    method?: string;
    status?: number;
    timeoutMs?: number;
  }): Promise<{ status: number; url: string; headers: Record<string, string>; body: string }>;
  savePage?(path: string, format: 'pdf' | 'html', target?: string): Promise<string>;
  assert?(
    target: string,
    options: {
      kind: 'exists' | 'count' | 'text' | 'attribute';
      expected?: string;
      attribute?: string;
      timeoutMs?: number;
    },
  ): Promise<void>;
  refresh?(timeoutMs?: number): Promise<void>;
  screenshot(path: string, options?: { fullPage?: boolean; target?: string }): Promise<void>;
  rightClick?(target: string, timeoutMs?: number): Promise<void>;
  drag?(source: string, target: string, timeoutMs?: number): Promise<void>;
  fillDate?(target: string, value: string): Promise<void>;
  getCookies?(): Promise<Array<{ name: string; value: string; domain?: string; path?: string }>>;
  setCookie?(cookie: {
    name: string;
    value: string;
    url?: string;
    domain?: string;
    path?: string;
  }): Promise<void>;
  clearCookies?(): Promise<void>;
  exportCookies?(path: string): Promise<void>;
  importCookies?(path: string): Promise<void>;
  saveStorageState?(path: string): Promise<void>;
  route?(options: {
    url: string;
    action: 'mock' | 'block' | 'headers' | 'modify';
    method?: string;
    status?: number;
    body?: string;
    contentType?: string;
    headers?: Record<string, string>;
    requestHeaders?: Record<string, string>;
    requestBody?: string;
    priority?: number;
    times?: number;
  }): Promise<void>;
  clearRoutes?(): Promise<void>;
  waitDownload?(path: string, target?: string, timeoutMs?: number): Promise<string>;
  exportHar?(path: string): Promise<void>;
  trace?(action: 'start' | 'stop', path?: string): Promise<void>;
  permissions?(action: 'grant' | 'clear', permissions: string[], origin?: string): Promise<void>;
  geolocation?(latitude: number, longitude: number, accuracy?: number): Promise<void>;
  waitWebSocket?(options: {
    url?: string;
    direction?: 'sent' | 'received';
    text?: string;
    timeoutMs?: number;
  }): Promise<{ url: string; payload: string }>;
  getStorage?(
    type: 'local' | 'session',
    key?: string,
  ): Promise<Record<string, string> | string | null>;
  setStorage?(type: 'local' | 'session', key: string, value: unknown): Promise<void>;
  removeStorage?(type: 'local' | 'session', key: string): Promise<void>;
  clearStorage?(type: 'local' | 'session'): Promise<void>;
  newTab?(url?: string, timeoutMs?: number): Promise<void>;
  switchTab?(target: string, timeoutMs?: number): Promise<void>;
  closeTab?(target?: string): Promise<void>;
  listPages?(): Promise<Array<{ index: number; url: string; title: string; active: boolean }>>;
  windowControl?(
    action: string,
    options?: { x?: number; y?: number; width?: number; height?: number },
  ): Promise<Record<string, unknown> | undefined>;
  consoleLogs?(options?: {
    clear?: boolean;
    types?: string[];
    limit?: number;
  }): Promise<Array<{ type: string; text: string; time: string; url: string }>>;
  setViewport?(width: number, height: number): Promise<void>;
  setUserAgent?(userAgent: string): Promise<void>;
  setHTTPAuth?(username: string, password: string): Promise<void>;
  clearHTTPAuth?(): Promise<void>;
  readClipboard?(): Promise<string>;
  writeClipboard?(text: string): Promise<void>;
  clickPopup?(target: string, timeoutMs?: number): Promise<void>;
  switchFrame?(frame?: string): Promise<void>;
  setDialogPolicy?(accept: boolean, promptText?: string): Promise<void>;
}

export interface DesktopPort {
  window(
    action: string,
    title?: string,
    options?: { x?: number; y?: number; width?: number; height?: number },
  ): Promise<void>;
  waitProcess?(
    target: string,
    timeoutMs?: number,
  ): Promise<{ exited: boolean; exitCode?: number | null }>;
  listProcesses?(filter?: string, maxItems?: number): Promise<Array<Record<string, unknown>>>;
  runProcess?(options: {
    path: string;
    args?: string;
    env?: Record<string, string>;
    cwd?: string;
    timeoutMs?: number;
    expectPath?: string;
  }): Promise<Record<string, unknown>>;
  screenInfo?(): Promise<Record<string, unknown>>;
  trayIcons?(): Promise<Array<Record<string, unknown>>>;
  clickTray?(name: string): Promise<Record<string, unknown>>;
  windowInfo?(window: string): Promise<Record<string, unknown>>;
  systemAction?(action: string, times?: number): Promise<void>;
  environmentInfo?(): Promise<Record<string, unknown>>;
  registryAction?(options: {
    action: string;
    hive?: string;
    key: string;
    name?: string;
    value?: string;
    valueType?: string;
  }): Promise<unknown>;
  scheduledTaskAction?(options: {
    action: string;
    name?: string;
    filter?: string;
    command?: string;
    arguments?: string;
    startTime?: string;
    maxItems?: number;
  }): Promise<unknown>;
  powerAction?(options: {
    action: string;
    delaySeconds?: number;
    force?: boolean;
  }): Promise<unknown>;
  serviceAction?(
    action: string,
    name?: string,
    filter?: string,
    maxItems?: number,
  ): Promise<unknown>;
  open(path: string): Promise<void>;
  /** Open a file/app and return the title of the window it created. */
  launchApp?(path: string, timeoutMs?: number): Promise<string | undefined>;
  click(target: string, window?: string): Promise<void>;
  clickAt?(x: number, y: number, button?: 'left' | 'right'): Promise<void>;
  doubleClick(target: string, window?: string): Promise<void>;
  rightClick(target: string, window?: string): Promise<void>;
  scroll(target: string | undefined, window: string | undefined, delta: number): Promise<void>;
  drag(target: string, dx: number, dy: number, window?: string): Promise<void>;
  type(target: string, value: string, window?: string): Promise<void>;
  keys(keys: string, window?: string): Promise<void>;
  waitFor?(target: string, window?: string, timeoutMs?: number): Promise<void>;
  assert?(
    target: string,
    kind: 'exists' | 'enabled' | 'visible' | 'checked' | 'text',
    expected?: string,
    window?: string,
    timeoutMs?: number,
  ): Promise<void>;
  waitGone?(target: string, window?: string, timeoutMs?: number): Promise<void>;
  readClipboard?(): Promise<string>;
  writeClipboard?(value: string): Promise<void>;
  clearClipboard?(): Promise<void>;
  readText?(target: string, window?: string): Promise<string>;
  readTable?(target: string, window?: string): Promise<unknown[][]>;
  select?(target: string, value: string, window?: string): Promise<void>;
  setChecked?(target: string, checked: boolean, window?: string): Promise<void>;
  setExpanded?(target: string, expanded: boolean, window?: string): Promise<void>;
  hover?(target: string, window?: string): Promise<void>;
  screenshot?(path: string, target?: string, window?: string, region?: string): Promise<void>;
  listWindows?(): Promise<Array<Record<string, unknown>>>;
  listControls?(window?: string, maxItems?: number): Promise<Array<Record<string, unknown>>>;
  waitWindow?(
    title: string,
    timeoutMs?: number,
    appeared?: boolean,
    titleRe?: string,
  ): Promise<void>;
  moveMouse?(target?: string, x?: number, y?: number, window?: string): Promise<void>;
  waitIdle?(window?: string, timeoutMs?: number, stableMs?: number): Promise<void>;
  waitImage?(
    template: string,
    state?: 'appear' | 'disappear',
    timeoutMs?: number,
    threshold?: number,
  ): Promise<unknown>;
  fileDialog?(path: string, mode?: 'open' | 'save', window?: string): Promise<void>;
  startProcess?(
    path: string,
    args?: string,
    env?: Record<string, string>,
    cwd?: string,
  ): Promise<number>;
  stopProcess?(target: string): Promise<number>;
}

export interface MobilePort {
  launch(packageName: string, device?: string): Promise<void>;
  stop?(packageName: string, device?: string): Promise<void>;
  tapOn(selector: string, device?: string): Promise<void>;
  tapAt?(x: number, y: number, device?: string): Promise<void>;
  swipe(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    durationMs?: number,
    device?: string,
  ): Promise<void>;
  input(text: string, device?: string): Promise<void>;
  key(name: 'back' | 'home' | 'enter' | 'recents', device?: string): Promise<void>;
  waitText?(text: string, timeoutMs?: number, device?: string): Promise<void>;
  assert?(
    selector: string,
    kind?: 'exists' | 'absent' | 'text' | 'count' | 'enabled' | 'visible' | 'checked',
    expected?: string,
    timeoutMs?: number,
    device?: string,
  ): Promise<void>;
  dumpUi?(device?: string): Promise<unknown[]>;
  permissions?(
    packageName: string,
    device?: string,
  ): Promise<Array<{ name: string; granted: boolean }>>;
  setPermission?(
    action: 'grant' | 'revoke',
    packageName: string,
    permission: string,
    device?: string,
  ): Promise<void>;
  openSettings?(page: string, packageName?: string, device?: string): Promise<void>;
  listApps?(
    includeSystem?: boolean,
    device?: string,
  ): Promise<Array<{ package: string; label: string }>>;
  appInfo?(packageName: string, device?: string): Promise<Record<string, unknown>>;
  startActivity?(
    options: {
      action?: string;
      component?: string;
      data?: string;
      packageName?: string;
      extras?: Record<string, string>;
    },
    device?: string,
  ): Promise<void>;
  rotate?(rotation: number, device?: string): Promise<void>;
  deviceState?(device?: string): Promise<Record<string, unknown>>;
  network?(action: string, device?: string): Promise<Record<string, unknown>>;
  brightness?(
    action: 'get' | 'set' | 'auto',
    value?: number,
    device?: string,
  ): Promise<Record<string, unknown>>;
  screen?(action: string, device?: string): Promise<Record<string, unknown>>;
  phone?(
    action: 'dial' | 'call' | 'sms',
    number: string,
    text?: string,
    device?: string,
  ): Promise<void>;
  networkInfo?(device?: string): Promise<Record<string, unknown>>;
  unlock?(code?: string, device?: string): Promise<void>;
  location?(
    action: 'set' | 'clear',
    latitude?: number,
    longitude?: number,
    accuracy?: number,
    device?: string,
  ): Promise<void>;
  contacts?(limit?: number, device?: string): Promise<Array<{ name: string; number: string }>>;
  calendar?(
    limit?: number,
    device?: string,
  ): Promise<Array<{ title: string; start: string; end: string }>>;
  performance?(packageName?: string, device?: string): Promise<Record<string, unknown>>;
  sendNotification?(title: string, text: string, tag?: string, device?: string): Promise<void>;
  wireless?(
    action: 'pair' | 'connect' | 'disconnect',
    address?: string,
    pairingCode?: string,
  ): Promise<string>;
  tapNotification?(
    text?: string,
    close?: boolean,
    timeoutMs?: number,
    device?: string,
  ): Promise<{ text: string; x: number; y: number }>;
  listEmulators?(): Promise<{
    avds: string[];
    devices: Array<{ serial: string; state: string }>;
  }>;
  startEmulator?(
    avd: string,
    options?: { noWindow?: boolean; coldBoot?: boolean },
  ): Promise<{ avd: string; pid?: number }>;
  stopEmulator?(serial?: string): Promise<void>;
  webviewDebug?(
    port?: number,
    packageName?: string,
    device?: string,
  ): Promise<{ socket: string; port: number; url: string; pid?: string }>;
  webviewEval?(
    port: number,
    packageName: string | undefined,
    action: string,
    target: string,
    timeoutMs?: number,
    device?: string,
  ): Promise<Record<string, unknown>>;
  logcat?(options?: {
    packageName?: string;
    lines?: number;
    filter?: string;
    clear?: boolean;
  }): Promise<{ text: string; entries: string[] }>;
  screenshot?(path: string, device?: string): Promise<void>;
  install?(apkPath: string, reinstall?: boolean, device?: string): Promise<void>;
  uninstall?(packageName: string, device?: string): Promise<void>;
  clearApp?(packageName: string, device?: string): Promise<void>;
  pushFile?(localPath: string, remotePath: string, device?: string): Promise<void>;
  pullFile?(remotePath: string, localPath: string, device?: string): Promise<void>;
  longPress?(x: number, y: number, durationMs?: number, device?: string): Promise<void>;
  longPressOn?(selector: string, durationMs?: number, device?: string): Promise<void>;
  doubleTap?(x: number, y: number, device?: string): Promise<void>;
  doubleTapOn?(selector: string, device?: string): Promise<void>;
  drag?(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    durationMs?: number,
    device?: string,
  ): Promise<void>;
  scrollTo?(
    selector: string,
    direction?: 'up' | 'down',
    maxSwipes?: number,
    device?: string,
  ): Promise<void>;
  screenRecord?(seconds: number, path: string, device?: string): Promise<void>;
  notification?(action: 'open' | 'close', device?: string): Promise<void>;
  pinch?(x: number, y: number, scale?: number, durationMs?: number, device?: string): Promise<void>;
  openUrl?(url: string, packageName?: string, device?: string): Promise<void>;
  shell?(command: string, device?: string): Promise<string>;
  currentApp?(device?: string): Promise<{ package: string; activity: string }>;
  notifications?(device?: string): Promise<Array<{ package: string; title: string; text: string }>>;
  readClipboard?(device?: string): Promise<string>;
  writeClipboard?(text: string, device?: string): Promise<void>;
}

export interface DataPort {
  readExcel(path: string, sheet?: string, range?: string): Promise<unknown[][]>;
  writeExcel(path: string, rows: unknown[][], sheet?: string): Promise<void>;
  appendExcel(path: string, rows: unknown[][], sheet?: string): Promise<void>;
  updateExcel(path: string, cell: string, value: unknown, sheet?: string): Promise<void>;
  filterExcel(
    path: string,
    columnIndex: number,
    value: unknown,
    sheet?: string,
  ): Promise<unknown[][]>;
  saveExcelAs(path: string, saveTo: string, overwrite?: boolean): Promise<void>;
  convertImage?(options: ImageConvertOptions): Promise<void>;
  createExcel?(path: string, sheets: Record<string, unknown[][]>): Promise<void>;
  deleteExcelRows?(path: string, sheet: string, startRow: number, count: number): Promise<void>;
  sortExcel?(
    path: string,
    sheet: string,
    columnIndex: number,
    descending?: boolean,
    hasHeader?: boolean,
  ): Promise<void>;
  formatExcel?(
    path: string,
    sheet: string,
    range: string,
    options: {
      numberFormat?: string;
      bold?: boolean;
      fillColor?: string;
      fontColor?: string;
    },
  ): Promise<void>;
  applyExcelTemplate?(
    templatePath: string,
    templateSheet: string,
    templateRange: string,
    path: string,
    sheet: string,
    range: string,
    options: {
      includeValues?: boolean;
      copyLayout?: boolean;
      copyMerged?: boolean;
      copyConditional?: boolean;
    },
  ): Promise<void>;
  appendCsv?(path: string, rows: unknown[][], delimiter?: string, encoding?: string): Promise<void>;
  redisCommand?(url: string, command: string, args?: unknown[]): Promise<unknown>;
  mongoOperation?(
    url: string,
    database: string,
    collection: string,
    operation: string,
    payload?: unknown,
    limit?: number,
  ): Promise<unknown>;
  readCsv(path: string, delimiter?: string): Promise<unknown[][]>;
  writeCsv(path: string, rows: unknown[][], delimiter?: string, encoding?: string): Promise<void>;
  copyFile(source: string, target: string, overwrite?: boolean): Promise<void>;
  moveFile(source: string, target: string, overwrite?: boolean): Promise<void>;
  renameFile(path: string, newName: string): Promise<void>;
  archiveFile(path: string, archiveDir: string, rule?: string): Promise<void>;
  deleteFile(path: string, recycle?: boolean): Promise<void>;
  createDirectory(path: string): Promise<void>;
  listDirectory(path: string, pattern?: string, maxEntries?: number): Promise<unknown[][]>;
  fileInfo(path: string): Promise<FileInfo>;
  readTextFile(path: string, encoding?: string): Promise<string>;
  writeTextFile(path: string, text: string, append?: boolean, encoding?: string): Promise<void>;
  hashFile(path: string, algorithm?: string): Promise<string>;
  zipPath(source: string, destination: string, overwrite?: boolean): Promise<void>;
  unzipPath(path: string, destination: string, overwrite?: boolean): Promise<void>;
  revealFile(path: string): Promise<void>;
  resolvePath(path: string, operation: string, other?: string): Promise<string>;
  httpRequest?(options: HttpRequestOptions): Promise<HttpResponse>;
  sendEmail?(options: EmailOptions): Promise<void>;
  readEmails?(options: EmailReadOptions): Promise<unknown[][]>;
  readEmailAttachments?(options: EmailAttachmentOptions): Promise<EmailAttachmentInfo[]>;
  waitForFile?(options: FileWaitOptions): Promise<void>;
  queryDatabase?(options: DatabaseQueryOptions): Promise<DatabaseQueryResult>;
  executeDatabase?(options: DatabaseQueryOptions): Promise<DatabaseQueryResult>;
  databaseTransaction?(options: DatabaseTransactionOptions): Promise<DatabaseTransactionResult>;
  sshExec?(options: SshExecOptions): Promise<SshExecResult>;
  compareImages?(options: ImageCompareOptions): Promise<ImageCompareResult>;
  sendIm?(options: ImMessageOptions): Promise<void>;
  sftpUpload?(options: SftpUploadOptions): Promise<void>;
  sftpDownload?(options: SftpDownloadOptions): Promise<void>;
  sftpList?(options: SftpListOptions): Promise<unknown[][]>;
  sftpDelete?(options: SftpDeleteOptions): Promise<void>;
  ftpUpload?(options: FtpUploadOptions): Promise<void>;
  ftpDownload?(options: FtpDownloadOptions): Promise<void>;
  ftpList?(options: FtpListOptions): Promise<unknown[][]>;
  ftpDelete?(options: FtpDeleteOptions): Promise<void>;
  cloudUpload?(options: CloudUploadOptions): Promise<void>;
  cloudDownload?(options: CloudDownloadOptions): Promise<void>;
  cloudList?(options: CloudListOptions): Promise<unknown[][]>;
  cloudDelete?(options: CloudDeleteOptions): Promise<void>;
  sendSms?(options: SmsOptions): Promise<SmsResult>;
  sendVoice?(options: VoiceOptions): Promise<VoiceResult>;
  generateQr?(options: QrGenerateOptions): Promise<void>;
  decodeQr?(options: QrDecodeOptions): Promise<unknown[][]>;
  xmlGet?(options: XmlGetOptions): Promise<unknown>;
}

export interface XmlGetOptions {
  source: string;
  path?: string;
}

export interface VoiceOptions {
  connection: string;
  phoneNumbers: string[];
  templateCode: string;
  templateParams?: Record<string, unknown>;
  playTimes?: number;
  calledShowNumber?: string;
}

export interface VoiceResult {
  provider: string;
  requestId?: string;
  messageIds?: string[];
}

export interface QrGenerateOptions {
  text: string;
  path: string;
  size?: number;
  errorCorrection?: 'L' | 'M' | 'Q' | 'H';
  overwrite?: boolean;
}

export interface QrDecodeOptions {
  path: string;
  allowEmpty?: boolean;
  maxResults?: number;
}

export interface SmsOptions {
  connection: string;
  phoneNumbers: string[];
  signName: string;
  templateCode: string;
  templateParams?: Record<string, unknown>;
}

export interface SmsResult {
  provider: string;
  requestId?: string;
  messageIds?: string[];
}

export interface ImageConvertOptions {
  path: string;
  saveTo: string;
  format?: 'PNG' | 'JPEG' | 'WEBP';
  quality?: number;
  maxWidth?: number;
  maxHeight?: number;
  overwrite?: boolean;
}

export interface FtpUploadOptions {
  connection: string;
  localPath: string;
  remotePath: string;
  overwrite?: boolean;
}

export interface FtpDownloadOptions {
  connection: string;
  remotePath: string;
  localPath: string;
  overwrite?: boolean;
}

export interface FtpListOptions {
  connection: string;
  remotePath?: string;
  pattern?: string;
  maxEntries?: number;
}

export interface FtpDeleteOptions {
  connection: string;
  remotePath: string;
  recursive?: boolean;
}

export interface CloudUploadOptions {
  connection: string;
  localPath: string;
  remotePath: string;
  overwrite?: boolean;
}

export interface CloudDownloadOptions {
  connection: string;
  remotePath: string;
  localPath: string;
  overwrite?: boolean;
}

export interface CloudListOptions {
  connection: string;
  remotePath?: string;
  maxEntries?: number;
}

export interface CloudDeleteOptions {
  connection: string;
  remotePath: string;
  recursive?: boolean;
}

export interface SftpUploadOptions {
  connection: string;
  localPath: string;
  remotePath: string;
  overwrite?: boolean;
}

export interface SftpDownloadOptions {
  connection: string;
  remotePath: string;
  localPath: string;
  overwrite?: boolean;
}

export interface SftpListOptions {
  connection: string;
  remotePath?: string;
  pattern?: string;
  maxEntries?: number;
}

export interface SftpDeleteOptions {
  connection: string;
  remotePath: string;
  recursive?: boolean;
}

export interface FileInfo {
  path: string;
  exists: boolean;
  isDirectory: boolean;
  size: number;
  modified: string;
}

export interface HttpRequestOptions {
  method: string;
  url: string;
  headers?: Record<string, string>;
  body?: string;
  jsonBody?: unknown;
  form?: Record<string, unknown>;
  cookies?: Record<string, string>;
  username?: string;
  password?: string;
  bearerToken?: string;
  apiKey?: string;
  apiKeyName?: string;
  apiKeyIn?: 'header' | 'query';
  oauth2?: {
    tokenUrl: string;
    clientId: string;
    clientSecret: string;
    scope?: string;
  };
  timeoutMs?: number;
  saveTo?: string;
  failOnError?: boolean;
}

export interface HttpResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
  json?: unknown;
  savedTo?: string | null;
}

export interface EmailOptions {
  host: string;
  port: number;
  from: string;
  to: string[];
  subject: string;
  body: string;
  username?: string;
  password?: string;
  useTls?: boolean;
  useSsl?: boolean;
  html?: boolean;
}

export interface EmailReadOptions {
  connection: string;
  limit?: number;
  unreadOnly?: boolean;
}

export interface EmailAttachmentOptions {
  connection: string;
  saveTo: string;
  limit?: number;
  unreadOnly?: boolean;
  subjectFilter?: string;
  fromFilter?: string;
}

export interface EmailAttachmentInfo {
  emailId: string;
  from: string;
  subject: string;
  filename: string;
  path: string;
  size: number;
  contentType: string;
}

export interface FileWaitOptions {
  path: string;
  event: 'exists' | 'changed';
  timeoutMs: number;
}

export interface DatabaseQueryOptions {
  driver: 'sqlite' | 'sqlserver' | 'mysql' | 'postgres' | 'oracle';
  database: string;
  query: string;
  params?: unknown[];
}

export interface DatabaseQueryResult {
  columns: string[];
  rows: unknown[][];
  affectedRows: number;
}

export interface DatabaseTransactionOptions {
  driver: 'sqlite' | 'sqlserver' | 'mysql' | 'postgres' | 'oracle';
  database: string;
  statements: Array<{ query: string; params?: unknown[] }>;
}

export interface DatabaseTransactionResult {
  results: DatabaseQueryResult[];
  affectedRows: number;
}

export interface SshExecOptions {
  connection: string;
  command: string;
  timeoutMs?: number;
}

export interface SshExecResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export interface ImageCompareOptions {
  actual: string;
  baseline: string;
  threshold?: number;
  diffPath?: string;
}

export interface ImageCompareResult {
  match: boolean;
  reason: string;
  width: number;
  height: number;
  baselineWidth: number;
  baselineHeight: number;
  changedPixels: number;
  totalPixels: number;
  differenceRatio: number;
  meanDifference: number;
  diffPath?: string;
}

export interface ImMessageOptions {
  provider?: 'wecom' | 'dingtalk' | 'feishu';
  webhook: string;
  message: string;
  title?: string;
}

export interface OcrPort {
  recognizeText(path: string): Promise<string>;
  extractImageFields(path: string): Promise<Record<string, string | null>>;
}

export interface VisionMatchResult {
  x: number;
  y: number;
  score: number;
  width?: number;
  height?: number;
  scale?: number;
}

export interface VisionPort {
  recognizeText(path: string): Promise<string>;
  matchImage(
    imagePath: string,
    templatePath: string,
    threshold?: number,
  ): Promise<VisionMatchResult | null>;
  extractImageFields?(path: string): Promise<Record<string, string | null>>;
}

export interface AiChatRequest {
  system?: string;
  prompt: string;
  image?: string;
  json?: boolean;
  temperature?: number;
  maxTokens?: number;
}

export interface AiChatResult {
  text: string;
  model?: string;
  usage?: Record<string, number>;
}

export interface AiPort {
  chat(request: AiChatRequest): Promise<AiChatResult>;
}

export type ScriptPermissionProfile = 'standard' | 'trusted';

export interface ScriptRunRequest {
  language: 'javascript' | 'powershell' | 'python';
  code: string;
  input: unknown;
  variables: Record<string, unknown>;
  timeoutMs?: number;
  /** Standard runs JavaScript in a VM without require/process; trusted keeps host access. */
  permissionProfile?: ScriptPermissionProfile;
}

export interface ScriptRunResult {
  result: unknown;
  stdout?: string;
  stderr?: string;
}

export interface ScriptPort {
  run(request: ScriptRunRequest): Promise<ScriptRunResult>;
}

export interface PluginInvokeRequest {
  pluginId: string;
  actionId: string;
  input?: unknown;
  variables?: Record<string, unknown>;
  secretNames?: string[];
  timeoutMs?: number;
}

export interface PluginPort {
  invoke(request: PluginInvokeRequest): Promise<unknown>;
}

export interface ConnectorInvokeRequest {
  connectorId: string;
  operationId: string;
  input?: unknown;
  timeoutMs?: number;
}

export interface ConnectorPort {
  invoke(request: ConnectorInvokeRequest): Promise<unknown>;
}

export interface SecretProvider {
  get(name: string): Promise<string> | string;
}

export interface HumanConfirmationRequest {
  prompt: string;
  nodeId: string;
  title?: string;
  screenshotPath?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface HumanInputRequest extends HumanConfirmationRequest {
  defaultValue?: string;
}

export type HumanWaitRequest = HumanConfirmationRequest;

export interface HumanPort {
  confirm(request: HumanConfirmationRequest): Promise<boolean>;
  wait?(request: HumanWaitRequest): Promise<boolean>;
  input?(request: HumanInputRequest): Promise<string | null>;
}

export interface EngineOptions {
  browser?: BrowserPort;
  desktop?: DesktopPort;
  mobile?: MobilePort;
  data?: DataPort;
  ai?: AiPort;
  vision?: VisionPort;
  script?: ScriptPort;
  plugin?: PluginPort;
  connector?: ConnectorPort;
  human?: HumanPort;
  secrets?: SecretProvider;
  logger?: Logger;
  signal?: AbortSignal;
  screenshotDir?: string;
  subworkflows?: Record<string, Workflow>;
  initialVariables?: Record<string, unknown>;
  callStack?: string[];
  debugStepMode?: boolean;
  pauseOnBreakpoints?: boolean;
  onProgress?: (event: RunProgressEvent) => void;
  /** Internal: prevents a compensation workflow from triggering its own onFailure. */
  skipCompensation?: boolean;
}

export type StepStatus = 'success' | 'failed' | 'skipped';
export type RunProgressStatus = 'running' | StepStatus;

export interface RunProgressEvent {
  type: 'workflow-start' | 'step-start' | 'step-finish';
  workflowId: string;
  nodeId?: string;
  nodeType?: string;
  title?: string;
  status?: RunProgressStatus;
  durationMs?: number;
  error?: ExecutionErrorInfo;
  /** Sanitized variable snapshot after a step finishes, for live debugging. */
  variables?: Record<string, unknown>;
}

export interface StepResult {
  nodeId: string;
  nodeType: string;
  title?: string;
  status: StepStatus;
  attempts: number;
  durationMs: number;
  error?: ExecutionErrorInfo;
  screenshot?: string;
  subSteps?: StepResult[];
}

export interface CompensationResult {
  workflowId: string;
  status: 'success' | 'failed';
  durationMs: number;
  steps: StepResult[];
  error?: ExecutionErrorInfo;
}

export interface RunResult {
  workflowId: string;
  status: 'success' | 'failed';
  startedAt: string;
  durationMs: number;
  steps: StepResult[];
  variables: Record<string, unknown>;
  error?: ExecutionErrorInfo;
  compensation?: CompensationResult;
  subworkflows?: Record<string, Workflow>;
}

export function toErrorInfo(
  error: unknown,
  nodeId?: string,
  nodeType?: string,
): ExecutionErrorInfo {
  let code = error instanceof WorkflowExecutionError ? error.code : inferErrorCode(error);
  if (code === 'ELEMENT_NOT_FOUND' && nodeType) {
    if (nodeType.startsWith('desktop.')) code = 'DESKTOP_ELEMENT_NOT_FOUND';
    else if (nodeType.startsWith('mobile.')) code = 'MOBILE_ELEMENT_NOT_FOUND';
  }
  const message = error instanceof Error ? error.message : String(error);
  return {
    code,
    category: errorCategoryFor(code),
    retryable: isRetryableError(code),
    message,
    businessMessage: businessMessageFor(code),
    businessCode: error instanceof WorkflowExecutionError ? error.businessCode : undefined,
    nodeId,
  };
}

function inferErrorCode(error: unknown): ExecutionErrorCode {
  const message = error instanceof Error ? error.message : String(error);
  if (/timeout|timed out/i.test(message)) return 'TIMEOUT';
  if (/not found|no element|waiting for|locator/i.test(message)) return 'ELEMENT_NOT_FOUND';
  if (/net::|network|econn|connection/i.test(message)) return 'NETWORK_ERROR';
  if (/login|unauthorized|auth/i.test(message)) return 'LOGIN_REQUIRED';
  if (/session is locked|input desktop/i.test(message)) return 'SESSION_LOCKED';
  if (/locked|being used/i.test(message)) return 'FILE_LOCKED';
  if (/permission|access denied/i.test(message)) return 'PERMISSION_DENIED';
  return 'UNKNOWN';
}

export async function resolveVariables(
  workflow: Workflow,
  secrets?: SecretProvider,
): Promise<Record<string, unknown>> {
  const variables: Record<string, unknown> = {};

  for (const [name, definition] of Object.entries(workflow.variables ?? {})) {
    if (definition.type === 'secretRef') {
      if (!secrets) {
        throw new WorkflowExecutionError(
          'SECRET_NOT_FOUND',
          `secret provider is not configured for ${name}`,
        );
      }
      if (typeof definition.value !== 'string' || definition.value.length === 0) {
        throw new WorkflowExecutionError(
          'SECRET_NOT_FOUND',
          `secret reference is missing for ${name}`,
        );
      }
      variables[name] = await secrets.get(definition.value);
      continue;
    }

    if (definition.value !== undefined) {
      variables[name] = definition.value;
    }
  }

  return variables;
}

const FULL_VARIABLE = /^\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}$/;
const VARIABLE_REFERENCE = /\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g;

function getVariable(name: string, variables: Record<string, unknown>): unknown {
  if (!(name in variables) || variables[name] === undefined) {
    throw new WorkflowExecutionError('VARIABLE_NOT_FOUND', `variable not found: ${name}`);
  }
  return variables[name];
}

export function resolveValue(value: unknown, variables: Record<string, unknown>): unknown {
  if (typeof value === 'string') {
    const full = FULL_VARIABLE.exec(value);
    if (full?.[1]) {
      return getVariable(full[1], variables);
    }
    return value.replace(VARIABLE_REFERENCE, (_match, name: string) =>
      String(getVariable(name, variables)),
    );
  }

  if (Array.isArray(value)) {
    return value.map((item) => resolveValue(item, variables));
  }

  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, resolveValue(item, variables)]),
    );
  }

  return value;
}

interface ConditionToken {
  kind: 'var' | 'string' | 'number' | 'boolean' | 'op' | 'paren';
  value: string | number | boolean;
}

function tokenizeCondition(expression: string): ConditionToken[] {
  const tokens: ConditionToken[] = [];
  let index = 0;

  while (index < expression.length) {
    const char = expression[index]!;

    if (/\s/.test(char)) {
      index += 1;
      continue;
    }

    if (expression.startsWith('{{', index)) {
      const end = expression.indexOf('}}', index + 2);
      if (end === -1) {
        throw new WorkflowExecutionError('CONDITION_ERROR', 'unclosed variable reference');
      }
      const name = expression.slice(index + 2, end).trim();
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
        throw new WorkflowExecutionError('CONDITION_ERROR', `invalid variable name: ${name}`);
      }
      tokens.push({ kind: 'var', value: name });
      index = end + 2;
      continue;
    }

    if (char === '"' || char === "'") {
      let cursor = index + 1;
      let text = '';
      let closed = false;
      while (cursor < expression.length) {
        const next = expression[cursor]!;
        if (next === '\\') {
          const escaped = expression[cursor + 1];
          if (escaped === undefined) {
            throw new WorkflowExecutionError('CONDITION_ERROR', 'unfinished escape sequence');
          }
          text += escaped;
          cursor += 2;
          continue;
        }
        if (next === char) {
          closed = true;
          cursor += 1;
          break;
        }
        text += next;
        cursor += 1;
      }
      if (!closed) {
        throw new WorkflowExecutionError('CONDITION_ERROR', 'unclosed string literal');
      }
      tokens.push({ kind: 'string', value: text });
      index = cursor;
      continue;
    }

    if (char === '-' || /[0-9]/.test(char)) {
      const match = /^-?\d+(?:\.\d+)?/.exec(expression.slice(index));
      if (!match) {
        throw new WorkflowExecutionError('CONDITION_ERROR', `invalid number at ${index}`);
      }
      tokens.push({ kind: 'number', value: Number(match[0]) });
      index += match[0].length;
      continue;
    }

    const two = expression.slice(index, index + 2);
    if (['==', '!=', '>=', '<=', '&&', '||'].includes(two)) {
      tokens.push({ kind: 'op', value: two });
      index += 2;
      continue;
    }

    if (['>', '<', '!'].includes(char)) {
      tokens.push({ kind: 'op', value: char });
      index += 1;
      continue;
    }

    if (char === '(' || char === ')') {
      tokens.push({ kind: 'paren', value: char });
      index += 1;
      continue;
    }

    if (/[A-Za-z]/.test(char)) {
      const match = /^[A-Za-z][A-Za-z0-9]*/.exec(expression.slice(index));
      if (!match) {
        throw new WorkflowExecutionError('CONDITION_ERROR', `invalid word at ${index}`);
      }
      const word = match[0];
      if (word === 'true' || word === 'false') {
        tokens.push({ kind: 'boolean', value: word === 'true' });
      } else if (['contains', 'startsWith', 'endsWith'].includes(word)) {
        tokens.push({ kind: 'op', value: word });
      } else {
        throw new WorkflowExecutionError('CONDITION_ERROR', `unknown word: ${word}`);
      }
      index += word.length;
      continue;
    }

    throw new WorkflowExecutionError('CONDITION_ERROR', `unexpected character: ${char}`);
  }

  return tokens;
}

class ConditionParser {
  private index = 0;

  constructor(
    private readonly tokens: ConditionToken[],
    private readonly variables: Record<string, unknown>,
  ) {}

  parse(): unknown {
    if (this.tokens.length === 0) {
      throw new WorkflowExecutionError('CONDITION_ERROR', 'condition is empty');
    }
    const value = this.parseOr();
    if (this.index !== this.tokens.length) {
      throw new WorkflowExecutionError('CONDITION_ERROR', 'unexpected token in condition');
    }
    return value;
  }

  private peek(): ConditionToken | undefined {
    return this.tokens[this.index];
  }

  private consume(): ConditionToken {
    const token = this.tokens[this.index];
    if (!token) {
      throw new WorkflowExecutionError('CONDITION_ERROR', 'unexpected end of condition');
    }
    this.index += 1;
    return token;
  }

  private matchOp(value: string): boolean {
    const token = this.peek();
    if (token?.kind === 'op' && token.value === value) {
      this.index += 1;
      return true;
    }
    return false;
  }

  private matchParen(value: string): boolean {
    const token = this.peek();
    if (token?.kind === 'paren' && token.value === value) {
      this.index += 1;
      return true;
    }
    return false;
  }

  private parseOr(): unknown {
    let value = this.parseAnd();
    while (this.matchOp('||')) {
      const right = this.parseAnd();
      value = toBoolean(value) || toBoolean(right);
    }
    return value;
  }

  private parseAnd(): unknown {
    let value = this.parseComparison();
    while (this.matchOp('&&')) {
      const right = this.parseComparison();
      value = toBoolean(value) && toBoolean(right);
    }
    return value;
  }

  private parseComparison(): unknown {
    const left = this.parseUnary();
    const token = this.peek();
    if (
      token?.kind === 'op' &&
      ['==', '!=', '>', '>=', '<', '<=', 'contains', 'startsWith', 'endsWith'].includes(
        String(token.value),
      )
    ) {
      const operator = String(token.value);
      this.index += 1;
      const right = this.parseUnary();
      return compareValues(left, right, operator);
    }
    return left;
  }

  private parseUnary(): unknown {
    if (this.matchOp('!')) {
      return !toBoolean(this.parseUnary());
    }
    if (this.matchParen('(')) {
      const value = this.parseOr();
      if (!this.matchParen(')')) {
        throw new WorkflowExecutionError('CONDITION_ERROR', 'unbalanced parentheses');
      }
      return value;
    }
    return this.parsePrimary();
  }

  private parsePrimary(): unknown {
    const token = this.consume();
    switch (token.kind) {
      case 'var':
        return getVariable(String(token.value), this.variables);
      case 'string':
      case 'number':
      case 'boolean':
        return token.value;
      default:
        throw new WorkflowExecutionError(
          'CONDITION_ERROR',
          `unexpected token: ${String(token.value)}`,
        );
    }
  }
}

function toBoolean(value: unknown): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  if (typeof value === 'string') return value.length > 0;
  return value !== null && value !== undefined;
}

function valuesEqual(left: unknown, right: unknown): boolean {
  if (typeof left === 'number' && typeof right === 'number') {
    return left === right;
  }
  if (typeof left === 'boolean' && typeof right === 'boolean') {
    return left === right;
  }
  return String(left) === String(right);
}

function compareValues(left: unknown, right: unknown, operator: string): boolean {
  if (operator === '==') return valuesEqual(left, right);
  if (operator === '!=') return !valuesEqual(left, right);
  if (operator === 'contains') return String(left).includes(String(right));
  if (operator === 'startsWith') return String(left).startsWith(String(right));
  if (operator === 'endsWith') return String(left).endsWith(String(right));

  if (typeof left === 'number' && typeof right === 'number') {
    if (operator === '>') return left > right;
    if (operator === '>=') return left >= right;
    if (operator === '<') return left < right;
    return left <= right;
  }

  const compared = String(left).localeCompare(String(right));
  if (operator === '>') return compared > 0;
  if (operator === '>=') return compared >= 0;
  if (operator === '<') return compared < 0;
  return compared <= 0;
}

export function evaluateCondition(expression: string, variables: Record<string, unknown>): boolean {
  const parser = new ConditionParser(tokenizeCondition(expression), variables);
  return toBoolean(parser.parse());
}

function textValue(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function numberList(value: unknown): number[] {
  if (Array.isArray(value)) {
    return value.map((item) => Number(item)).filter((item) => Number.isFinite(item));
  }
  return textValue(value)
    .split(/[\n,，;；]/)
    .map((item) => Number(item.trim()))
    .filter((item) => Number.isFinite(item));
}

function splitJsonPath(path: string): Array<string | number> {
  return path
    .replace(/\[(\d+)\]/g, '.$1')
    .split('.')
    .map((segment) => segment.trim())
    .filter(Boolean)
    .map((segment) => (/^\d+$/.test(segment) ? Number(segment) : segment));
}

function readJsonPath(root: unknown, path: string): unknown {
  let current = root;
  for (const segment of splitJsonPath(path)) {
    if (current === null || typeof current !== 'object') return undefined;
    current = (current as Record<string | number, unknown>)[segment];
  }
  return current;
}

function writeJsonPath(root: unknown, path: string, value: unknown): unknown {
  const segments = splitJsonPath(path);
  if (segments.length === 0) return value;
  const base = root !== null && typeof root === 'object' ? root : {};
  let current = base as Record<string | number, unknown>;
  for (const segment of segments.slice(0, -1)) {
    const next = current[segment];
    if (next === null || typeof next !== 'object') {
      current[segment] = {};
    }
    current = current[segment] as Record<string | number, unknown>;
  }
  current[segments.at(-1)!] = value;
  return base;
}

function tableRows(value: unknown, node: WorkflowNode, label: string): unknown[][] {
  if (!Array.isArray(value)) {
    throw new WorkflowExecutionError(
      'PARAMETER_MISSING',
      `node ${node.id} requires a ${label} table`,
      node.id,
    );
  }
  return value.map((row) => (Array.isArray(row) ? [...row] : [row]));
}

function compareTableValue(
  left: unknown,
  right: unknown,
  compare:
    | 'equals'
    | 'notEquals'
    | 'contains'
    | 'notContains'
    | 'gt'
    | 'lt'
    | 'gte'
    | 'lte'
    | 'empty'
    | 'notEmpty',
): boolean {
  const leftText = textValue(left);
  const rightText = textValue(right);
  if (compare === 'empty') return leftText.trim() === '';
  if (compare === 'notEmpty') return leftText.trim() !== '';
  if (compare === 'contains') return leftText.includes(rightText);
  if (compare === 'notContains') return !leftText.includes(rightText);
  if (compare === 'notEquals') return leftText !== rightText;
  if (compare === 'equals') return leftText === rightText;
  const leftNumber = Number(left);
  const rightNumber = Number(right);
  const a = Number.isFinite(leftNumber) ? leftNumber : leftText;
  const b = Number.isFinite(rightNumber) ? rightNumber : rightText;
  if (typeof a === 'number' && typeof b === 'number') {
    if (compare === 'gt') return a > b;
    if (compare === 'lt') return a < b;
    if (compare === 'gte') return a >= b;
    return a <= b;
  }
  const order = String(a).localeCompare(String(b));
  if (compare === 'gt') return order > 0;
  if (compare === 'lt') return order < 0;
  if (compare === 'gte') return order >= 0;
  return order <= 0;
}

function parseArrayValue(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  const text = textValue(value).trim();
  if (!text) return [];
  try {
    const parsed = JSON.parse(text);
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    return text
      .split(/[\n,，;；]/)
      .map((item) => item.trim())
      .filter(Boolean);
  }
}

function parseOptionalJson(value: unknown): unknown {
  const text = textValue(value).trim();
  if (!text) return '';
  try {
    return JSON.parse(text);
  } catch {
    return value;
  }
}

function parseDateInput(value: unknown): Date | null {
  const text = textValue(value).trim();
  if (!text) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    const [year, month, day] = text.split('-').map(Number);
    return new Date(year!, (month ?? 1) - 1, day ?? 1);
  }
  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function formatDateValue(value: Date, format: string): string {
  const pad = (part: number, size = 2) => String(part).padStart(size, '0');
  return format
    .replace(/YYYY/g, String(value.getFullYear()))
    .replace(/MM/g, pad(value.getMonth() + 1))
    .replace(/DD/g, pad(value.getDate()))
    .replace(/HH/g, pad(value.getHours()))
    .replace(/mm/g, pad(value.getMinutes()))
    .replace(/ss/g, pad(value.getSeconds()));
}

function jsonPathGet(value: unknown, path: string): unknown {
  if (!path.trim()) return value;
  const parts = path
    .replace(/\[(\d+)\]/g, '.$1')
    .split('.')
    .map((part) => part.trim())
    .filter(Boolean);
  let current: unknown = value;
  for (const part of parts) {
    if (current === null || current === undefined) return null;
    if (Array.isArray(current)) {
      const index = Number(part);
      current = Number.isInteger(index) ? current[index] : undefined;
    } else if (typeof current === 'object') {
      current = (current as Record<string, unknown>)[part];
    } else {
      return null;
    }
  }
  return current === undefined ? null : current;
}

function requireParam(params: Record<string, unknown>, key: string, node: WorkflowNode): unknown {
  if (!(key in params) || params[key] === undefined || params[key] === null) {
    throw new WorkflowExecutionError(
      'PARAMETER_MISSING',
      `node ${node.id} (${node.type}) is missing parameter '${key}'`,
      node.id,
    );
  }
  return params[key];
}

function requireString(params: Record<string, unknown>, key: string, node: WorkflowNode): string {
  const value = requireParam(params, key, node);
  if (typeof value !== 'string' || value.length === 0) {
    throw new WorkflowExecutionError(
      'PARAMETER_MISSING',
      `node ${node.id} parameter '${key}' must be a non-empty string`,
      node.id,
    );
  }
  return value;
}

function optionalString(params: Record<string, unknown>, key: string): string | undefined {
  const value = params[key];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function timeoutFrom(
  params: Record<string, unknown>,
  node: WorkflowNode,
  fallback: number,
): number {
  if (typeof node.timeoutMs === 'number' && node.timeoutMs > 0) {
    return node.timeoutMs;
  }
  const value = Number(params.timeoutMs);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function requireStringArray(
  params: Record<string, unknown>,
  key: string,
  node: WorkflowNode,
): string[] {
  const value = requireParam(params, key, node);
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    throw new WorkflowExecutionError(
      'PARAMETER_MISSING',
      `node ${node.id} parameter '${key}' must be an array of strings`,
      node.id,
    );
  }
  return value as string[];
}

async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number | undefined,
  nodeId: string,
): Promise<T> {
  if (!timeoutMs || timeoutMs <= 0) {
    return promise;
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(
        new WorkflowExecutionError(
          'TIMEOUT',
          `node ${nodeId} timed out after ${timeoutMs}ms`,
          nodeId,
        ),
      );
    }, timeoutMs);
  });

  try {
    return await Promise.race([promise, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function mobileNodeCenter(bounds: unknown): { x: number; y: number } | undefined {
  const match = /\[(\d+),(\d+)\]\[(\d+),(\d+)\]/.exec(String(bounds ?? ''));
  if (!match) return undefined;
  return {
    x: Math.round((Number(match[1]) + Number(match[3])) / 2),
    y: Math.round((Number(match[2]) + Number(match[4])) / 2),
  };
}

interface DispatchContext {
  browser?: BrowserPort;
  desktop?: DesktopPort;
  mobile?: MobilePort;
  data?: DataPort;
  ai?: AiPort;
  script?: ScriptPort;
  plugin?: PluginPort;
  connector?: ConnectorPort;
  human?: HumanPort;
  signal?: AbortSignal;
  variables: Record<string, unknown>;
  secretNames: Set<string>;
  options: EngineOptions;
  logger: Logger;
  subStepsByNode: Map<string, StepResult[]>;
  subflowSnapshots: Map<string, Workflow>;
}

async function dispatchNode(
  node: WorkflowNode,
  params: Record<string, unknown>,
  context: DispatchContext,
): Promise<Record<string, unknown> | undefined> {
  const {
    browser,
    desktop,
    mobile,
    data,
    ai,
    script,
    plugin,
    connector,
    human,
    signal,
    variables,
    secretNames,
  } = context;

  switch (node.type) {
    case 'ocr.recognizeText': {
      const vision = context.options.vision;
      if (!vision)
        throw new WorkflowExecutionError(
          'OCR_NOT_AVAILABLE',
          'vision port is not configured',
          node.id,
        );
      const path = requireString(params, 'path', node);
      const text = await vision.recognizeText(path);
      const output = optionalString(params, 'output') ?? 'ocrText';
      return { [output]: text };
    }
    case 'ocr.matchImage': {
      const vision = context.options.vision;
      if (!vision)
        throw new WorkflowExecutionError(
          'OCR_NOT_AVAILABLE',
          'vision port is not configured',
          node.id,
        );
      const imagePath = requireString(params, 'imagePath', node);
      const templatePath = requireString(params, 'templatePath', node);
      const threshold = Number(params.threshold);
      const hit = await vision.matchImage(
        imagePath,
        templatePath,
        Number.isFinite(threshold) && threshold > 0 ? threshold : 0.85,
      );
      const output = optionalString(params, 'output') ?? 'imageMatch';
      return {
        [output]: hit ? { ...hit, found: true } : { found: false },
      };
    }
    case 'ocr.readFields': {
      const vision = context.options.vision;
      if (!vision?.extractImageFields)
        throw new WorkflowExecutionError(
          'OCR_NOT_AVAILABLE',
          'OCR field extraction is unavailable',
          node.id,
        );
      const fields = await vision.extractImageFields(requireString(params, 'path', node));
      const output = optionalString(params, 'output') ?? 'ocrFields';
      return { [output]: fields };
    }
    case 'browser.open': {
      if (!browser)
        throw new WorkflowExecutionError(
          'BROWSER_NOT_AVAILABLE',
          'browser port is not configured',
          node.id,
        );
      await browser.open(requireString(params, 'url', node));
      return undefined;
    }
    case 'browser.close': {
      if (!browser?.close)
        throw new WorkflowExecutionError(
          'BROWSER_NOT_AVAILABLE',
          'browser close is unavailable',
          node.id,
        );
      await browser.close();
      return undefined;
    }
    case 'browser.newTab': {
      if (!browser?.newTab)
        throw new WorkflowExecutionError(
          'BROWSER_NOT_AVAILABLE',
          'browser newTab is unavailable',
          node.id,
        );
      await browser.newTab(optionalString(params, 'url'), timeoutFrom(params, node, 30000));
      return undefined;
    }
    case 'browser.switchTab': {
      if (!browser?.switchTab)
        throw new WorkflowExecutionError(
          'BROWSER_NOT_AVAILABLE',
          'browser switchTab is unavailable',
          node.id,
        );
      await browser.switchTab(
        requireString(params, 'target', node),
        timeoutFrom(params, node, 15000),
      );
      return undefined;
    }
    case 'browser.closeTab': {
      if (!browser?.closeTab)
        throw new WorkflowExecutionError(
          'BROWSER_NOT_AVAILABLE',
          'browser closeTab is unavailable',
          node.id,
        );
      await browser.closeTab(optionalString(params, 'target'));
      return undefined;
    }
    case 'browser.listTabs': {
      if (!browser?.listPages)
        throw new WorkflowExecutionError(
          'BROWSER_NOT_AVAILABLE',
          'browser tab listing is unavailable',
          node.id,
        );
      const tabs = await browser.listPages();
      const output = optionalString(params, 'output') ?? 'browserTabs';
      return { [output]: tabs };
    }
    case 'browser.window': {
      if (!browser?.windowControl)
        throw new WorkflowExecutionError(
          'BROWSER_NOT_AVAILABLE',
          'browser window control is unavailable',
          node.id,
        );
      const action = requireString(params, 'action', node);
      const options: { x?: number; y?: number; width?: number; height?: number } = {};
      for (const key of ['x', 'y', 'width', 'height'] as const) {
        if (params[key] !== undefined && params[key] !== '') {
          options[key] = Number(params[key]);
        }
      }
      const result = await browser.windowControl(action, options);
      const output =
        optionalString(params, 'output') ?? (action === 'info' ? 'browserWindow' : undefined);
      return output && result !== undefined ? { [output]: result } : undefined;
    }
    case 'browser.consoleLogs': {
      if (!browser?.consoleLogs)
        throw new WorkflowExecutionError(
          'BROWSER_NOT_AVAILABLE',
          'browser console logs are unavailable',
          node.id,
        );
      const types = optionalString(params, 'types');
      const logs = await browser.consoleLogs({
        clear: params.clear === true,
        types: types
          ? types
              .split(/[,，;；\s]+/)
              .map((type) => type.trim())
              .filter(Boolean)
          : undefined,
        limit: Number(params.limit) || 200,
      });
      const output = optionalString(params, 'output') ?? 'consoleLogs';
      return { [output]: logs };
    }
    case 'browser.clipboard': {
      const action = String(requireParam(params, 'action', node));
      if (action === 'read') {
        if (!browser?.readClipboard)
          throw new WorkflowExecutionError(
            'BROWSER_NOT_AVAILABLE',
            'browser clipboard reads are unavailable',
            node.id,
          );
        const text = await browser.readClipboard();
        const output = optionalString(params, 'output') ?? 'clipboardText';
        return { [output]: text };
      }
      if (action === 'write') {
        if (!browser?.writeClipboard)
          throw new WorkflowExecutionError(
            'BROWSER_NOT_AVAILABLE',
            'browser clipboard writes are unavailable',
            node.id,
          );
        await browser.writeClipboard(requireString(params, 'text', node));
        return undefined;
      }
      throw new WorkflowExecutionError(
        'PARAMETER_MISSING',
        `unsupported clipboard action: ${action}`,
        node.id,
      );
    }
    case 'browser.viewport': {
      if (!browser?.setViewport)
        throw new WorkflowExecutionError(
          'BROWSER_NOT_AVAILABLE',
          'browser viewport changes are unavailable',
          node.id,
        );
      await browser.setViewport(
        Number(requireParam(params, 'width', node)),
        Number(requireParam(params, 'height', node)),
      );
      return undefined;
    }
    case 'browser.userAgent': {
      if (!browser?.setUserAgent)
        throw new WorkflowExecutionError(
          'BROWSER_NOT_AVAILABLE',
          'browser user agent changes are unavailable',
          node.id,
        );
      await browser.setUserAgent(requireString(params, 'value', node));
      return undefined;
    }
    case 'browser.httpAuth': {
      if (params.clear === true) {
        if (!browser?.clearHTTPAuth)
          throw new WorkflowExecutionError(
            'BROWSER_NOT_AVAILABLE',
            'browser HTTP authentication is unavailable',
            node.id,
          );
        await browser.clearHTTPAuth();
        return undefined;
      }
      if (!browser?.setHTTPAuth)
        throw new WorkflowExecutionError(
          'BROWSER_NOT_AVAILABLE',
          'browser HTTP authentication is unavailable',
          node.id,
        );
      await browser.setHTTPAuth(
        requireString(params, 'username', node),
        requireString(params, 'password', node),
      );
      return undefined;
    }
    case 'browser.clickPopup': {
      if (!browser?.clickPopup)
        throw new WorkflowExecutionError(
          'BROWSER_NOT_AVAILABLE',
          'browser clickPopup is unavailable',
          node.id,
        );
      await browser.clickPopup(
        requireString(params, 'target', node),
        timeoutFrom(params, node, 10000),
      );
      return undefined;
    }
    case 'browser.switchFrame': {
      if (!browser?.switchFrame)
        throw new WorkflowExecutionError(
          'BROWSER_NOT_AVAILABLE',
          'browser switchFrame is unavailable',
          node.id,
        );
      await browser.switchFrame(
        params.reset === true ? undefined : optionalString(params, 'frame'),
      );
      return undefined;
    }
    case 'browser.dialog': {
      if (!browser?.setDialogPolicy)
        throw new WorkflowExecutionError(
          'BROWSER_NOT_AVAILABLE',
          'browser dialog handling is unavailable',
          node.id,
        );
      const action = String(requireParam(params, 'action', node));
      if (action !== 'accept' && action !== 'dismiss') {
        throw new WorkflowExecutionError(
          'PARAMETER_MISSING',
          `node ${node.id} requires accept or dismiss`,
          node.id,
        );
      }
      await browser.setDialogPolicy(action === 'accept', optionalString(params, 'promptText'));
      return undefined;
    }
    case 'browser.click': {
      if (!browser)
        throw new WorkflowExecutionError(
          'BROWSER_NOT_AVAILABLE',
          'browser port is not configured',
          node.id,
        );
      await browser.click(requireString(params, 'target', node));
      return undefined;
    }
    case 'browser.clickAt': {
      if (!browser?.clickAt)
        throw new WorkflowExecutionError(
          'BROWSER_NOT_AVAILABLE',
          'browser coordinate clicks are unavailable',
          node.id,
        );
      const button = optionalString(params, 'button');
      await browser.clickAt(
        Number(requireParam(params, 'x', node)),
        Number(requireParam(params, 'y', node)),
        button === 'right' ? 'right' : 'left',
      );
      return undefined;
    }
    case 'browser.clickImage': {
      if (!browser)
        throw new WorkflowExecutionError(
          'BROWSER_NOT_AVAILABLE',
          'browser port is not configured',
          node.id,
        );
      const image = requireString(params, 'path', node);
      const threshold = Number(params.threshold);
      const target = `image${
        Number.isFinite(threshold) && threshold > 0 ? `@${threshold}` : ''
      }=${image}`;
      await browser.click(target);
      return undefined;
    }
    case 'browser.type': {
      if (!browser)
        throw new WorkflowExecutionError(
          'BROWSER_NOT_AVAILABLE',
          'browser port is not configured',
          node.id,
        );
      await browser.type(
        requireString(params, 'target', node),
        requireString(params, 'value', node),
      );
      return undefined;
    }
    case 'browser.select': {
      if (!browser)
        throw new WorkflowExecutionError(
          'BROWSER_NOT_AVAILABLE',
          'browser port is not configured',
          node.id,
        );
      await browser.select(
        requireString(params, 'target', node),
        requireString(params, 'value', node),
      );
      return undefined;
    }
    case 'browser.download': {
      if (!browser)
        throw new WorkflowExecutionError(
          'BROWSER_NOT_AVAILABLE',
          'browser port is not configured',
          node.id,
        );
      const target = requireString(params, 'target', node);
      const saveTo = requireString(params, 'saveTo', node);
      await browser.download(target, saveTo);
      return undefined;
    }
    case 'browser.upload': {
      if (!browser)
        throw new WorkflowExecutionError(
          'BROWSER_NOT_AVAILABLE',
          'browser port is not configured',
          node.id,
        );
      await browser.upload(
        requireString(params, 'target', node),
        requireStringArray(params, 'files', node),
      );
      return undefined;
    }
    case 'browser.readTable': {
      if (!browser)
        throw new WorkflowExecutionError(
          'BROWSER_NOT_AVAILABLE',
          'browser port is not configured',
          node.id,
        );
      const table = await browser.readTable(requireString(params, 'target', node));
      const output = params.output;
      return typeof output === 'string' && output.length > 0 ? { [output]: table } : undefined;
    }
    case 'browser.wait': {
      if (!browser)
        throw new WorkflowExecutionError(
          'BROWSER_NOT_AVAILABLE',
          'browser port is not configured',
          node.id,
        );
      const kind = String(requireParam(params, 'for', node));
      if (kind === 'networkIdle') {
        if (!browser.waitForLoad)
          throw new WorkflowExecutionError(
            'BROWSER_NOT_AVAILABLE',
            'browser network-idle wait is unavailable',
            node.id,
          );
        await browser.waitForLoad(node.timeoutMs);
        return undefined;
      }
      const target =
        typeof params.target === 'string'
          ? params.target
          : typeof params.text === 'string'
            ? params.text
            : undefined;
      if (!target) {
        throw new WorkflowExecutionError(
          'PARAMETER_MISSING',
          `node ${node.id} requires target or text for browser.wait`,
          node.id,
        );
      }
      await browser.waitFor(target, node.timeoutMs);
      return undefined;
    }
    case 'browser.waitUrl': {
      if (!browser?.waitForUrl)
        throw new WorkflowExecutionError(
          'BROWSER_NOT_AVAILABLE',
          'browser waitForUrl is unavailable',
          node.id,
        );
      await browser.waitForUrl(requireString(params, 'url', node), node.timeoutMs ?? 15000);
      return undefined;
    }
    case 'browser.history': {
      if (!browser?.history)
        throw new WorkflowExecutionError(
          'BROWSER_NOT_AVAILABLE',
          'browser history is unavailable',
          node.id,
        );
      const action = String(requireParam(params, 'action', node));
      if (action !== 'back' && action !== 'forward') {
        throw new WorkflowExecutionError(
          'PARAMETER_MISSING',
          `node ${node.id} requires back or forward`,
          node.id,
        );
      }
      await browser.history(action, Number(params.steps ?? 1) || 1);
      return undefined;
    }
    case 'browser.waitGone': {
      if (!browser?.waitGone)
        throw new WorkflowExecutionError(
          'BROWSER_NOT_AVAILABLE',
          'browser waitGone is unavailable',
          node.id,
        );
      await browser.waitGone(requireString(params, 'target', node), node.timeoutMs ?? 10000);
      return undefined;
    }
    case 'browser.waitLoad': {
      if (!browser?.waitForLoad)
        throw new WorkflowExecutionError(
          'BROWSER_NOT_AVAILABLE',
          'browser waitForLoad is unavailable',
          node.id,
        );
      await browser.waitForLoad(node.timeoutMs ?? 30000);
      return undefined;
    }
    case 'browser.hover': {
      if (!browser?.hover)
        throw new WorkflowExecutionError(
          'BROWSER_NOT_AVAILABLE',
          'browser hover is unavailable',
          node.id,
        );
      await browser.hover(requireString(params, 'target', node));
      return undefined;
    }
    case 'browser.pressKey': {
      if (!browser?.pressKey)
        throw new WorkflowExecutionError(
          'BROWSER_NOT_AVAILABLE',
          'browser pressKey is unavailable',
          node.id,
        );
      await browser.pressKey(requireString(params, 'key', node), optionalString(params, 'target'));
      return undefined;
    }
    case 'browser.scroll': {
      if (!browser?.scroll)
        throw new WorkflowExecutionError(
          'BROWSER_NOT_AVAILABLE',
          'browser scroll is unavailable',
          node.id,
        );
      const delta = Number(params.delta);
      if (!Number.isFinite(delta) || delta === 0) {
        throw new WorkflowExecutionError(
          'PARAMETER_MISSING',
          `node ${node.id} requires a non-zero delta for browser.scroll`,
          node.id,
        );
      }
      await browser.scroll(optionalString(params, 'target'), delta);
      return undefined;
    }
    case 'browser.rightClick': {
      if (!browser?.rightClick)
        throw new WorkflowExecutionError(
          'BROWSER_NOT_AVAILABLE',
          'browser right click is unavailable',
          node.id,
        );
      await browser.rightClick(
        requireString(params, 'target', node),
        timeoutFrom(params, node, 10000),
      );
      return undefined;
    }
    case 'browser.drag': {
      if (!browser?.drag)
        throw new WorkflowExecutionError(
          'BROWSER_NOT_AVAILABLE',
          'browser drag is unavailable',
          node.id,
        );
      await browser.drag(
        requireString(params, 'source', node),
        requireString(params, 'target', node),
        timeoutFrom(params, node, 10000),
      );
      return undefined;
    }
    case 'browser.screenshot': {
      if (!browser?.screenshot)
        throw new WorkflowExecutionError(
          'BROWSER_NOT_AVAILABLE',
          'browser screenshot is unavailable',
          node.id,
        );
      await browser.screenshot(requireString(params, 'path', node), {
        fullPage: params.fullPage !== false,
        target: optionalString(params, 'target'),
      });
      return undefined;
    }
    case 'browser.fillDate': {
      if (!browser?.fillDate)
        throw new WorkflowExecutionError(
          'BROWSER_NOT_AVAILABLE',
          'browser date filling is unavailable',
          node.id,
        );
      await browser.fillDate(
        requireString(params, 'target', node),
        requireString(params, 'value', node),
      );
      return undefined;
    }
    case 'browser.cookie': {
      const action = String(params.action ?? 'get');
      if (action === 'get') {
        if (!browser?.getCookies)
          throw new WorkflowExecutionError(
            'BROWSER_NOT_AVAILABLE',
            'browser cookie reading is unavailable',
            node.id,
          );
        const cookies = await browser.getCookies();
        const output = optionalString(params, 'output') ?? 'cookies';
        return { [output]: cookies };
      }
      if (action === 'set') {
        if (!browser?.setCookie)
          throw new WorkflowExecutionError(
            'BROWSER_NOT_AVAILABLE',
            'browser cookie writing is unavailable',
            node.id,
          );
        await browser.setCookie({
          name: requireString(params, 'name', node),
          value: optionalString(params, 'value') ?? '',
          url: optionalString(params, 'url'),
        });
        return undefined;
      }
      if (action === 'clear') {
        if (!browser?.clearCookies)
          throw new WorkflowExecutionError(
            'BROWSER_NOT_AVAILABLE',
            'browser cookie clearing is unavailable',
            node.id,
          );
        await browser.clearCookies();
        return undefined;
      }
      if (action === 'export') {
        if (!browser?.exportCookies)
          throw new WorkflowExecutionError(
            'BROWSER_NOT_AVAILABLE',
            'browser cookie export is unavailable',
            node.id,
          );
        await browser.exportCookies(requireString(params, 'path', node));
        return undefined;
      }
      if (action === 'import') {
        if (!browser?.importCookies)
          throw new WorkflowExecutionError(
            'BROWSER_NOT_AVAILABLE',
            'browser cookie import is unavailable',
            node.id,
          );
        await browser.importCookies(requireString(params, 'path', node));
        return undefined;
      }
      throw new WorkflowExecutionError(
        'PARAMETER_MISSING',
        `node ${node.id} has an unsupported cookie action: ${action}`,
        node.id,
      );
    }
    case 'browser.storage': {
      const scope = params.scope === 'session' ? 'session' : 'local';
      const action = String(params.action ?? 'get');
      if (action === 'get') {
        if (!browser?.getStorage)
          throw new WorkflowExecutionError(
            'BROWSER_NOT_AVAILABLE',
            'browser storage reading is unavailable',
            node.id,
          );
        const value = await browser.getStorage(scope, optionalString(params, 'key'));
        const output = optionalString(params, 'output') ?? 'storageValue';
        return { [output]: value };
      }
      if (action === 'set') {
        if (!browser?.setStorage)
          throw new WorkflowExecutionError(
            'BROWSER_NOT_AVAILABLE',
            'browser storage writing is unavailable',
            node.id,
          );
        await browser.setStorage(
          scope,
          requireString(params, 'key', node),
          requireParam(params, 'value', node),
        );
        return undefined;
      }
      if (action === 'remove') {
        if (!browser?.removeStorage)
          throw new WorkflowExecutionError(
            'BROWSER_NOT_AVAILABLE',
            'browser storage removal is unavailable',
            node.id,
          );
        await browser.removeStorage(scope, requireString(params, 'key', node));
        return undefined;
      }
      if (action === 'clear') {
        if (!browser?.clearStorage)
          throw new WorkflowExecutionError(
            'BROWSER_NOT_AVAILABLE',
            'browser storage clearing is unavailable',
            node.id,
          );
        await browser.clearStorage(scope);
        return undefined;
      }
      if (action === 'export') {
        if (!browser?.saveStorageState)
          throw new WorkflowExecutionError(
            'BROWSER_NOT_AVAILABLE',
            'browser storage export is unavailable',
            node.id,
          );
        await browser.saveStorageState(requireString(params, 'path', node));
        return undefined;
      }
      throw new WorkflowExecutionError(
        'PARAMETER_MISSING',
        `node ${node.id} has an unsupported storage action: ${action}`,
        node.id,
      );
    }
    case 'browser.route': {
      if (!browser?.route)
        throw new WorkflowExecutionError(
          'BROWSER_NOT_AVAILABLE',
          'browser request interception is unavailable',
          node.id,
        );
      const action = String(requireParam(params, 'action', node));
      if (!['mock', 'block', 'headers'].includes(action)) {
        throw new WorkflowExecutionError(
          'PARAMETER_MISSING',
          `node ${node.id} has an unsupported route action: ${action}`,
          node.id,
        );
      }
      let headers: Record<string, string> | undefined;
      const headerText = optionalString(params, 'headers');
      if (headerText) {
        try {
          const parsed: unknown = JSON.parse(headerText);
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            throw new Error('headers must be an object');
          }
          headers = Object.fromEntries(
            Object.entries(parsed as Record<string, unknown>).map(([key, value]) => [
              key,
              String(value),
            ]),
          );
        } catch {
          throw new WorkflowExecutionError(
            'DATA_FORMAT_ERROR',
            `node ${node.id} headers are not a valid JSON object`,
            node.id,
          );
        }
      }
      await browser.route({
        url: requireString(params, 'url', node),
        action: action as 'mock' | 'block' | 'headers',
        ...(optionalString(params, 'method') ? { method: optionalString(params, 'method') } : {}),
        ...(typeof params.status === 'number' ? { status: params.status } : {}),
        ...(optionalString(params, 'body') ? { body: optionalString(params, 'body') } : {}),
        ...(optionalString(params, 'contentType')
          ? { contentType: optionalString(params, 'contentType') }
          : {}),
        ...(headers ? { headers } : {}),
        ...(typeof params.times === 'number' ? { times: params.times } : {}),
      });
      return undefined;
    }
    case 'browser.clearRoutes': {
      if (!browser?.clearRoutes)
        throw new WorkflowExecutionError(
          'BROWSER_NOT_AVAILABLE',
          'browser request interception is unavailable',
          node.id,
        );
      await browser.clearRoutes();
      return undefined;
    }
    case 'browser.waitDownload': {
      if (!browser?.waitDownload)
        throw new WorkflowExecutionError(
          'BROWSER_NOT_AVAILABLE',
          'browser download waiting is unavailable',
          node.id,
        );
      await browser.waitDownload(
        requireString(params, 'path', node),
        optionalString(params, 'target'),
        timeoutFrom(params, node, 30000),
      );
      return undefined;
    }
    case 'browser.modifyRequest': {
      if (!browser?.route)
        throw new WorkflowExecutionError(
          'BROWSER_NOT_AVAILABLE',
          'browser request interception is unavailable',
          node.id,
        );
      let requestHeaders: Record<string, string> | undefined;
      const headerText = optionalString(params, 'headers');
      if (headerText) {
        try {
          const parsed: unknown = JSON.parse(headerText);
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            throw new Error('headers must be an object');
          }
          requestHeaders = Object.fromEntries(
            Object.entries(parsed as Record<string, unknown>).map(([key, value]) => [
              key,
              String(value),
            ]),
          );
        } catch {
          throw new WorkflowExecutionError(
            'DATA_FORMAT_ERROR',
            `node ${node.id} headers are not a valid JSON object`,
            node.id,
          );
        }
      }
      await browser.route({
        url: requireString(params, 'url', node),
        action: 'modify',
        ...(optionalString(params, 'method') ? { method: optionalString(params, 'method') } : {}),
        ...(requestHeaders ? { requestHeaders } : {}),
        ...(optionalString(params, 'body') ? { requestBody: optionalString(params, 'body') } : {}),
        ...(typeof params.priority === 'number' ? { priority: params.priority } : {}),
      });
      return undefined;
    }
    case 'browser.exportHar': {
      if (!browser?.exportHar)
        throw new WorkflowExecutionError(
          'BROWSER_NOT_AVAILABLE',
          'browser HAR export is unavailable',
          node.id,
        );
      await browser.exportHar(requireString(params, 'path', node));
      return undefined;
    }
    case 'browser.trace': {
      if (!browser?.trace)
        throw new WorkflowExecutionError(
          'BROWSER_NOT_AVAILABLE',
          'browser tracing is unavailable',
          node.id,
        );
      const action = params.action === 'stop' ? 'stop' : 'start';
      await browser.trace(
        action,
        action === 'stop' ? requireString(params, 'path', node) : undefined,
      );
      return undefined;
    }
    case 'browser.permissions': {
      if (!browser?.permissions)
        throw new WorkflowExecutionError(
          'BROWSER_NOT_AVAILABLE',
          'browser permissions are unavailable',
          node.id,
        );
      const action = params.action === 'clear' ? 'clear' : 'grant';
      const permissions = Array.isArray(params.permissions)
        ? params.permissions.map((permission) => String(permission))
        : [];
      await browser.permissions(action, permissions, optionalString(params, 'origin'));
      return undefined;
    }
    case 'browser.geolocation': {
      if (!browser?.geolocation)
        throw new WorkflowExecutionError(
          'BROWSER_NOT_AVAILABLE',
          'browser geolocation is unavailable',
          node.id,
        );
      await browser.geolocation(
        Number(requireParam(params, 'latitude', node)),
        Number(requireParam(params, 'longitude', node)),
        Number(params.accuracy) || 10,
      );
      return undefined;
    }
    case 'browser.waitWebSocket': {
      if (!browser?.waitWebSocket)
        throw new WorkflowExecutionError(
          'BROWSER_NOT_AVAILABLE',
          'browser WebSocket waiting is unavailable',
          node.id,
        );
      const direction = params.direction === 'sent' ? 'sent' : 'received';
      const frame = await browser.waitWebSocket({
        ...(optionalString(params, 'url') ? { url: optionalString(params, 'url') } : {}),
        direction,
        ...(optionalString(params, 'text') ? { text: optionalString(params, 'text') } : {}),
        timeoutMs: timeoutFrom(params, node, 15000),
      });
      const variable = optionalString(params, 'output') ?? 'webSocketFrame';
      return { [variable]: frame };
    }
    case 'browser.clientCert': {
      // Applied when the browser context is created; no runtime work here.
      return undefined;
    }
    case 'browser.extractText': {
      if (!browser?.text)
        throw new WorkflowExecutionError(
          'BROWSER_NOT_AVAILABLE',
          'browser text is unavailable',
          node.id,
        );
      const text = await browser.text(requireString(params, 'target', node));
      const output = optionalString(params, 'output');
      return output ? { [output]: text } : undefined;
    }
    case 'browser.attribute': {
      if (!browser?.attribute)
        throw new WorkflowExecutionError(
          'BROWSER_NOT_AVAILABLE',
          'browser attribute reading is unavailable',
          node.id,
        );
      const value = await browser.attribute(
        requireString(params, 'target', node),
        optionalString(params, 'attribute') ?? 'text',
      );
      const output = optionalString(params, 'output') ?? 'webAttribute';
      return { [output]: value };
    }
    case 'browser.evaluate': {
      if (!browser?.evaluate)
        throw new WorkflowExecutionError(
          'BROWSER_NOT_AVAILABLE',
          'browser evaluate is unavailable',
          node.id,
        );
      const value = await browser.evaluate(requireString(params, 'script', node));
      const output = optionalString(params, 'output') ?? 'evaluateResult';
      return { [output]: typeof value === 'string' ? value : JSON.stringify(value) };
    }
    case 'browser.performance': {
      if (!browser?.performance)
        throw new WorkflowExecutionError(
          'BROWSER_NOT_AVAILABLE',
          'browser performance metrics are unavailable',
          node.id,
        );
      const metrics = await browser.performance();
      const output = optionalString(params, 'output') ?? 'performance';
      return { [output]: metrics };
    }
    case 'browser.cdp': {
      if (!browser?.cdp)
        throw new WorkflowExecutionError(
          'BROWSER_NOT_AVAILABLE',
          'browser CDP commands are unavailable',
          node.id,
        );
      const cdpParams =
        params.params && typeof params.params === 'object' && !Array.isArray(params.params)
          ? (params.params as Record<string, unknown>)
          : {};
      const result = await browser.cdp(requireString(params, 'method', node), cdpParams);
      const output = optionalString(params, 'output') ?? 'cdpResult';
      return { [output]: result };
    }
    case 'browser.accessibility': {
      if (!browser?.accessibilitySnapshot)
        throw new WorkflowExecutionError(
          'BROWSER_NOT_AVAILABLE',
          'browser accessibility snapshots are unavailable',
          node.id,
        );
      const snapshot = await browser.accessibilitySnapshot(optionalString(params, 'root'));
      const output = optionalString(params, 'output') ?? 'accessibilitySnapshot';
      return { [output]: snapshot };
    }
    case 'browser.waitForFunction': {
      if (!browser?.waitForFunction)
        throw new WorkflowExecutionError(
          'BROWSER_NOT_AVAILABLE',
          'browser function waiting is unavailable',
          node.id,
        );
      const value = await browser.waitForFunction(
        requireString(params, 'script', node),
        timeoutFrom(params, node, 30000),
        Number(params.pollingMs) || 200,
      );
      const output = optionalString(params, 'output');
      return output
        ? { [output]: typeof value === 'string' ? value : JSON.stringify(value) }
        : undefined;
    }
    case 'browser.waitResponse': {
      if (!browser?.waitForResponse)
        throw new WorkflowExecutionError(
          'BROWSER_NOT_AVAILABLE',
          'browser response waiting is unavailable',
          node.id,
        );
      const status = Number(params.status);
      const result = await browser.waitForResponse({
        url: optionalString(params, 'url'),
        method: optionalString(params, 'method'),
        status: Number.isFinite(status) && status > 0 ? status : undefined,
        timeoutMs: timeoutFrom(params, node, 30000),
      });
      const output = optionalString(params, 'output') ?? 'responseBody';
      return { [output]: result.body };
    }
    case 'browser.savePage': {
      if (!browser?.savePage)
        throw new WorkflowExecutionError(
          'BROWSER_NOT_AVAILABLE',
          'browser page export is unavailable',
          node.id,
        );
      const format = optionalString(params, 'format') === 'html' ? 'html' : 'pdf';
      await browser.savePage(
        requireString(params, 'path', node),
        format,
        optionalString(params, 'target'),
      );
      return undefined;
    }
    case 'browser.assert': {
      if (!browser?.assert)
        throw new WorkflowExecutionError(
          'BROWSER_NOT_AVAILABLE',
          'browser assertions are unavailable',
          node.id,
        );
      await browser.assert(requireString(params, 'target', node), {
        kind: (optionalString(params, 'kind') ?? 'exists') as
          'exists' | 'count' | 'text' | 'attribute',
        expected: optionalString(params, 'expected'),
        attribute: optionalString(params, 'attribute'),
        timeoutMs: timeoutFrom(params, node, 10000),
      });
      return undefined;
    }
    case 'browser.refresh': {
      if (!browser?.refresh)
        throw new WorkflowExecutionError(
          'BROWSER_NOT_AVAILABLE',
          'browser refresh is unavailable',
          node.id,
        );
      await browser.refresh(timeoutFrom(params, node, 30000));
      return undefined;
    }
    case 'desktop.readText': {
      if (!desktop?.readText)
        throw new WorkflowExecutionError(
          'DESKTOP_NOT_AVAILABLE',
          'desktop readText is unavailable',
          node.id,
        );
      const text = await desktop.readText(
        requireString(params, 'target', node),
        optionalString(params, 'window'),
      );
      const output = optionalString(params, 'output');
      return output ? { [output]: text } : undefined;
    }
    case 'desktop.select': {
      if (!desktop?.select)
        throw new WorkflowExecutionError(
          'DESKTOP_NOT_AVAILABLE',
          'desktop select is unavailable',
          node.id,
        );
      await desktop.select(
        requireString(params, 'target', node),
        requireString(params, 'value', node),
        optionalString(params, 'window'),
      );
      return undefined;
    }
    case 'desktop.toggle': {
      if (!desktop?.setChecked)
        throw new WorkflowExecutionError(
          'DESKTOP_NOT_AVAILABLE',
          'desktop toggle is unavailable',
          node.id,
        );
      const checked = requireParam(params, 'checked', node);
      if (typeof checked !== 'boolean') {
        throw new WorkflowExecutionError(
          'PARAMETER_MISSING',
          `node ${node.id} requires a boolean checked value`,
          node.id,
        );
      }
      await desktop.setChecked(
        requireString(params, 'target', node),
        checked,
        optionalString(params, 'window'),
      );
      return undefined;
    }
    case 'desktop.tree': {
      if (!desktop?.setExpanded)
        throw new WorkflowExecutionError(
          'DESKTOP_NOT_AVAILABLE',
          'desktop expand/collapse is unavailable',
          node.id,
        );
      const expanded = requireParam(params, 'expanded', node);
      if (typeof expanded !== 'boolean') {
        throw new WorkflowExecutionError(
          'PARAMETER_MISSING',
          `node ${node.id} requires a boolean expanded value`,
          node.id,
        );
      }
      await desktop.setExpanded(
        requireString(params, 'target', node),
        expanded,
        optionalString(params, 'window'),
      );
      return undefined;
    }
    case 'desktop.waitGone': {
      if (!desktop?.waitGone)
        throw new WorkflowExecutionError(
          'DESKTOP_NOT_AVAILABLE',
          'desktop waitGone is unavailable',
          node.id,
        );
      await desktop.waitGone(
        requireString(params, 'target', node),
        optionalString(params, 'window'),
        timeoutFrom(params, node, 10000),
      );
      return undefined;
    }
    case 'desktop.hover': {
      if (!desktop?.hover)
        throw new WorkflowExecutionError(
          'DESKTOP_NOT_AVAILABLE',
          'desktop hover is unavailable',
          node.id,
        );
      await desktop.hover(requireString(params, 'target', node), optionalString(params, 'window'));
      return undefined;
    }
    case 'desktop.screenshot': {
      if (!desktop?.screenshot)
        throw new WorkflowExecutionError(
          'DESKTOP_NOT_AVAILABLE',
          'desktop screenshot is unavailable',
          node.id,
        );
      await desktop.screenshot(
        requireString(params, 'path', node),
        optionalString(params, 'target'),
        optionalString(params, 'window'),
        optionalString(params, 'region'),
      );
      return undefined;
    }
    case 'desktop.readTable': {
      if (!desktop?.readTable)
        throw new WorkflowExecutionError(
          'DESKTOP_NOT_AVAILABLE',
          'desktop readTable is unavailable',
          node.id,
        );
      const rows = await desktop.readTable(
        requireString(params, 'target', node),
        optionalString(params, 'window'),
      );
      const output = optionalString(params, 'output');
      return output ? { [output]: rows } : { rows };
    }
    case 'desktop.listWindows': {
      if (!desktop?.listWindows)
        throw new WorkflowExecutionError(
          'DESKTOP_NOT_AVAILABLE',
          'desktop listWindows is unavailable',
          node.id,
        );
      const filter = optionalString(params, 'filter');
      const className = optionalString(params, 'className');
      const processId =
        params.processId === undefined || params.processId === null
          ? undefined
          : Number(params.processId);
      const windows = await desktop.listWindows();
      const rows = windows
        .filter((window) => (filter ? String(window.title ?? '').includes(filter) : true))
        .filter((window) =>
          className ? String(window.class_name ?? '').includes(className) : true,
        )
        .filter((window) =>
          Number.isFinite(processId) ? Number(window.process_id) === processId : true,
        )
        .map((window) => [
          window.title ?? '',
          window.control_type ?? '',
          window.automation_id ?? '',
          window.class_name ?? '',
          window.process_id ?? '',
        ]);
      const output = optionalString(params, 'output');
      return output ? { [output]: rows } : { rows };
    }
    case 'desktop.listControls': {
      if (!desktop?.listControls)
        throw new WorkflowExecutionError(
          'DESKTOP_NOT_AVAILABLE',
          'desktop listControls is unavailable',
          node.id,
        );
      const controls = await desktop.listControls(
        optionalString(params, 'window'),
        Number(params.maxItems ?? 100) || 100,
      );
      const rows = controls.map((control) => [
        control.control_type ?? '',
        control.name ?? '',
        control.automation_id ?? '',
        control.class_name ?? '',
      ]);
      const output = optionalString(params, 'output');
      return output ? { [output]: rows } : { rows };
    }
    case 'desktop.waitWindow': {
      if (!desktop?.waitWindow)
        throw new WorkflowExecutionError(
          'DESKTOP_NOT_AVAILABLE',
          'desktop waitWindow is unavailable',
          node.id,
        );
      const state = String(params.state ?? 'appears');
      if (state !== 'appears' && state !== 'disappears') {
        throw new WorkflowExecutionError(
          'PARAMETER_MISSING',
          `node ${node.id} requires appears or disappears`,
          node.id,
        );
      }
      const title = optionalString(params, 'title');
      const titleRe = optionalString(params, 'titleRe');
      if (!title && !titleRe) {
        throw new WorkflowExecutionError(
          'PARAMETER_MISSING',
          `node ${node.id} requires title or titleRe`,
          node.id,
        );
      }
      await desktop.waitWindow(
        title ?? '',
        timeoutFrom(params, node, 15000),
        state === 'appears',
        titleRe,
      );
      return undefined;
    }
    case 'desktop.moveMouse': {
      if (!desktop?.moveMouse)
        throw new WorkflowExecutionError(
          'DESKTOP_NOT_AVAILABLE',
          'desktop moveMouse is unavailable',
          node.id,
        );
      const target = optionalString(params, 'target');
      const x = params.x === undefined ? undefined : Number(params.x);
      const y = params.y === undefined ? undefined : Number(params.y);
      if (!target && (x === undefined || y === undefined)) {
        throw new WorkflowExecutionError(
          'PARAMETER_MISSING',
          `node ${node.id} requires target or x/y coordinates`,
          node.id,
        );
      }
      await desktop.moveMouse(
        target,
        Number.isFinite(x) ? x : undefined,
        Number.isFinite(y) ? y : undefined,
        optionalString(params, 'window'),
      );
      return undefined;
    }
    case 'desktop.waitIdle': {
      if (!desktop?.waitIdle)
        throw new WorkflowExecutionError(
          'DESKTOP_NOT_AVAILABLE',
          'desktop waitIdle is unavailable',
          node.id,
        );
      await desktop.waitIdle(
        optionalString(params, 'window'),
        timeoutFrom(params, node, 10000),
        Number(params.stableMs ?? 500) || 500,
      );
      return undefined;
    }
    case 'desktop.waitImage': {
      if (!desktop?.waitImage)
        throw new WorkflowExecutionError(
          'DESKTOP_NOT_AVAILABLE',
          'desktop image waiting is unavailable',
          node.id,
        );
      const state = params.state === 'disappear' ? 'disappear' : 'appear';
      await desktop.waitImage(
        requireString(params, 'template', node),
        state,
        timeoutFrom(params, node, 10000),
        Number(params.threshold) || 0.85,
      );
      return undefined;
    }
    case 'desktop.fileDialog': {
      if (!desktop?.fileDialog)
        throw new WorkflowExecutionError(
          'DESKTOP_NOT_AVAILABLE',
          'desktop fileDialog is unavailable',
          node.id,
        );
      const mode = String(params.mode ?? 'open');
      if (mode !== 'open' && mode !== 'save') {
        throw new WorkflowExecutionError(
          'PARAMETER_MISSING',
          `node ${node.id} requires open or save mode`,
          node.id,
        );
      }
      await desktop.fileDialog(
        requireString(params, 'path', node),
        mode,
        optionalString(params, 'window'),
      );
      return undefined;
    }
    case 'desktop.process': {
      const action = String(requireParam(params, 'action', node));
      if (action === 'list') {
        if (!desktop?.listProcesses)
          throw new WorkflowExecutionError(
            'DESKTOP_NOT_AVAILABLE',
            'desktop process listing is unavailable',
            node.id,
          );
        const processes = await desktop.listProcesses(
          optionalString(params, 'filter'),
          Number(params.maxItems) || 500,
        );
        const output = optionalString(params, 'output') ?? 'processes';
        return { [output]: processes };
      }
      const target = requireString(params, 'target', node);
      if (action === 'run') {
        if (!desktop?.runProcess)
          throw new WorkflowExecutionError(
            'DESKTOP_NOT_AVAILABLE',
            'running external tools is unavailable',
            node.id,
          );
        const env =
          params.env && typeof params.env === 'object' && !Array.isArray(params.env)
            ? (params.env as Record<string, string>)
            : undefined;
        const expectPath = optionalString(params, 'expectPath');
        const result = await desktop.runProcess({
          path: target,
          args: optionalString(params, 'args'),
          env,
          cwd: optionalString(params, 'cwd'),
          timeoutMs: timeoutFrom(params, node, 120000),
          ...(expectPath ? { expectPath } : {}),
        });
        const failOnExit = params.failOnExit !== false;
        if (failOnExit) {
          if (result.timedOut === true) {
            throw new WorkflowExecutionError(
              'TIMEOUT',
              `external tool timed out: ${target}`,
              node.id,
            );
          }
          const exitCode = typeof result.exitCode === 'number' ? result.exitCode : 0;
          const stderr = typeof result.stderr === 'string' ? result.stderr.trim().slice(-500) : '';
          if (exitCode !== 0) {
            throw new WorkflowExecutionError(
              'UNKNOWN',
              `external tool exited with code ${exitCode}: ${target}${stderr ? ` — ${stderr}` : ''}`,
              node.id,
            );
          }
          if (expectPath && result.outputExists !== true) {
            throw new WorkflowExecutionError(
              'UNKNOWN',
              `external tool did not create expected output: ${expectPath}`,
              node.id,
            );
          }
        }
        const output = optionalString(params, 'output') ?? 'runResult';
        return { [output]: result };
      }
      let value: number;
      if (action === 'start') {
        if (!desktop?.startProcess)
          throw new WorkflowExecutionError(
            'DESKTOP_NOT_AVAILABLE',
            'desktop startProcess is unavailable',
            node.id,
          );
        const env =
          params.env && typeof params.env === 'object' && !Array.isArray(params.env)
            ? (params.env as Record<string, string>)
            : undefined;
        value = await desktop.startProcess(
          target,
          optionalString(params, 'args'),
          env,
          optionalString(params, 'cwd'),
        );
      } else if (action === 'stop') {
        if (!desktop?.stopProcess)
          throw new WorkflowExecutionError(
            'DESKTOP_NOT_AVAILABLE',
            'desktop stopProcess is unavailable',
            node.id,
          );
        value = await desktop.stopProcess(target);
      } else if (action === 'wait') {
        if (!desktop?.waitProcess)
          throw new WorkflowExecutionError(
            'DESKTOP_NOT_AVAILABLE',
            'desktop process waiting is unavailable',
            node.id,
          );
        const result = await desktop.waitProcess(target, timeoutFrom(params, node, 30000));
        const output = optionalString(params, 'output') ?? 'processResult';
        return { [output]: result };
      } else {
        throw new WorkflowExecutionError(
          'PARAMETER_MISSING',
          `node ${node.id} requires start, run, wait, stop or list`,
          node.id,
        );
      }
      const output = optionalString(params, 'output');
      return output ? { [output]: String(value) } : undefined;
    }
    case 'desktop.clickText': {
      if (!desktop)
        throw new WorkflowExecutionError(
          'DESKTOP_NOT_AVAILABLE',
          'desktop port is not configured',
          node.id,
        );
      await desktop.click(
        `ocr=${requireString(params, 'text', node)}`,
        optionalString(params, 'window'),
      );
      return undefined;
    }
    case 'desktop.waitFor': {
      if (!desktop?.waitFor)
        throw new WorkflowExecutionError(
          'DESKTOP_NOT_AVAILABLE',
          'desktop waitFor is unavailable',
          node.id,
        );
      await desktop.waitFor(
        requireString(params, 'target', node),
        optionalString(params, 'window'),
        node.timeoutMs ?? 10000,
      );
      return undefined;
    }
    case 'mobile.launch': {
      if (!mobile)
        throw new WorkflowExecutionError(
          'MOBILE_NOT_AVAILABLE',
          'mobile port is not configured',
          node.id,
        );
      await mobile.launch(
        requireString(params, 'packageName', node),
        optionalString(params, 'device'),
      );
      return undefined;
    }
    case 'mobile.stop': {
      if (!mobile?.stop)
        throw new WorkflowExecutionError(
          'MOBILE_NOT_AVAILABLE',
          'mobile stop is unavailable',
          node.id,
        );
      await mobile.stop(
        requireString(params, 'packageName', node),
        optionalString(params, 'device'),
      );
      return undefined;
    }
    case 'mobile.tap': {
      if (!mobile)
        throw new WorkflowExecutionError(
          'MOBILE_NOT_AVAILABLE',
          'mobile port is not configured',
          node.id,
        );
      await mobile.tapOn(requireString(params, 'target', node), optionalString(params, 'device'));
      return undefined;
    }
    case 'mobile.tapImage': {
      if (!mobile)
        throw new WorkflowExecutionError(
          'MOBILE_NOT_AVAILABLE',
          'mobile port is not configured',
          node.id,
        );
      const image = requireString(params, 'path', node);
      const threshold = Number(params.threshold);
      const target = `image${
        Number.isFinite(threshold) && threshold > 0 ? `@${threshold}` : ''
      }=${image}`;
      await mobile.tapOn(target, optionalString(params, 'device'));
      return undefined;
    }
    case 'mobile.assert': {
      if (!mobile?.assert)
        throw new WorkflowExecutionError(
          'MOBILE_NOT_AVAILABLE',
          'mobile assertions are unavailable',
          node.id,
        );
      const kind = (optionalString(params, 'kind') ?? 'exists') as
        'exists' | 'absent' | 'text' | 'count' | 'enabled' | 'visible' | 'checked';
      await mobile.assert(
        requireString(params, 'target', node),
        kind,
        optionalString(params, 'expected'),
        timeoutFrom(params, node, 10000),
        optionalString(params, 'device'),
      );
      return undefined;
    }
    case 'mobile.hierarchy': {
      if (!mobile?.dumpUi)
        throw new WorkflowExecutionError(
          'MOBILE_NOT_AVAILABLE',
          'mobile UI dumps are unavailable',
          node.id,
        );
      const nodes = await mobile.dumpUi(optionalString(params, 'device'));
      const path = optionalString(params, 'path');
      if (path) {
        await mkdir(dirname(path), { recursive: true });
        await writeFile(path, JSON.stringify(nodes, null, 2), 'utf8');
      }
      const output = optionalString(params, 'output') ?? 'mobileHierarchy';
      return { [output]: nodes };
    }
    case 'mobile.systemDialog': {
      if (!mobile?.dumpUi)
        throw new WorkflowExecutionError(
          'MOBILE_NOT_AVAILABLE',
          'mobile UI dumps are unavailable',
          node.id,
        );
      const rawAction = optionalString(params, 'action') ?? 'accept';
      const action = rawAction === 'dismiss' || rawAction === 'wait' ? rawAction : 'accept';
      const custom = optionalString(params, 'text')?.trim();
      const timeoutMs = Math.max(100, timeoutFrom(params, node, 5000));
      const device = optionalString(params, 'device');
      const acceptTexts = [
        '允许',
        '始终允许',
        '仅在使用中允许',
        '允许一次',
        '确定',
        '同意',
        'allow',
        'while using the app',
        'only this time',
        'ok',
        'continue',
        'agree',
      ];
      const dismissTexts = [
        '拒绝',
        '不允许',
        '取消',
        '稍后',
        'deny',
        "don't allow",
        'cancel',
        'not now',
      ];
      const deadline = Date.now() + timeoutMs;
      for (;;) {
        const raw = await mobile.dumpUi(device);
        const nodes = (Array.isArray(raw) ? raw : []) as Array<Record<string, unknown>>;
        const matches = nodes.filter((candidate) => {
          const text = `${String(candidate.text ?? '')} ${String(
            candidate.contentDesc ?? '',
          )}`.trim();
          const resourceId = String(candidate.resourceId ?? '');
          const packageName = String(candidate.package ?? '');
          if (
            packageName &&
            !/permissioncontroller|packageinstaller|systemui|settings|biometric/i.test(packageName)
          ) {
            return false;
          }
          if (custom) {
            const needle = custom.toLowerCase();
            return text.toLowerCase().includes(needle) || resourceId.toLowerCase().includes(needle);
          }
          if (action === 'wait') {
            return /permission|允许|拒绝|biometric|指纹|面容/i.test(`${text} ${resourceId}`);
          }
          const words = action === 'dismiss' ? dismissTexts : acceptTexts;
          return words.some((word) => text.toLowerCase().includes(word.toLowerCase()));
        });
        const target = matches.find((candidate) => candidate.enabled !== false) ?? matches[0];
        if (target) {
          if (action !== 'wait') {
            const center = mobileNodeCenter(target.bounds);
            if (!center) {
              throw new WorkflowExecutionError(
                'MOBILE_ELEMENT_NOT_FOUND',
                'system dialog button has no bounds',
                node.id,
              );
            }
            if (mobile.tapAt) {
              await mobile.tapAt(center.x, center.y, device);
            } else {
              await mobile.tapOn(`text=${String(target.text ?? target.contentDesc ?? '')}`, device);
            }
          }
          return undefined;
        }
        if (Date.now() >= deadline) {
          throw new WorkflowExecutionError(
            'MOBILE_ELEMENT_NOT_FOUND',
            `Android system dialog did not appear within ${timeoutMs}ms`,
            node.id,
          );
        }
        await sleep(250);
      }
    }
    case 'mobile.permission': {
      const action = String(requireParam(params, 'action', node));
      const packageName = requireString(params, 'packageName', node);
      const device = optionalString(params, 'device');
      if (action === 'list') {
        if (!mobile?.permissions)
          throw new WorkflowExecutionError(
            'MOBILE_NOT_AVAILABLE',
            'mobile permission listing is unavailable',
            node.id,
          );
        const permissions = await mobile.permissions(packageName, device);
        const output = optionalString(params, 'output') ?? 'mobilePermissions';
        return { [output]: permissions };
      }
      if (action !== 'grant' && action !== 'revoke') {
        throw new WorkflowExecutionError(
          'PARAMETER_MISSING',
          `unsupported permission action: ${action}`,
          node.id,
        );
      }
      if (!mobile?.setPermission)
        throw new WorkflowExecutionError(
          'MOBILE_NOT_AVAILABLE',
          'mobile permission changes are unavailable',
          node.id,
        );
      await mobile.setPermission(
        action,
        packageName,
        requireString(params, 'permission', node),
        device,
      );
      return undefined;
    }
    case 'mobile.openSettings': {
      if (!mobile?.openSettings)
        throw new WorkflowExecutionError(
          'MOBILE_NOT_AVAILABLE',
          'mobile system settings are unavailable',
          node.id,
        );
      await mobile.openSettings(
        optionalString(params, 'page') ?? 'settings',
        optionalString(params, 'packageName'),
        optionalString(params, 'device'),
      );
      return undefined;
    }
    case 'mobile.appList': {
      if (!mobile?.listApps)
        throw new WorkflowExecutionError(
          'MOBILE_NOT_AVAILABLE',
          'mobile app listing is unavailable',
          node.id,
        );
      const apps = await mobile.listApps(
        params.includeSystem === true,
        optionalString(params, 'device'),
      );
      const output = optionalString(params, 'output') ?? 'apps';
      return { [output]: apps };
    }
    case 'mobile.appInfo': {
      if (!mobile?.appInfo)
        throw new WorkflowExecutionError(
          'MOBILE_NOT_AVAILABLE',
          'mobile app information is unavailable',
          node.id,
        );
      const info = await mobile.appInfo(
        requireString(params, 'packageName', node),
        optionalString(params, 'device'),
      );
      const output = optionalString(params, 'output') ?? 'appInfo';
      return { [output]: info };
    }
    case 'mobile.startActivity': {
      if (!mobile?.startActivity)
        throw new WorkflowExecutionError(
          'MOBILE_NOT_AVAILABLE',
          'mobile activity launching is unavailable',
          node.id,
        );
      const extras =
        params.extras && typeof params.extras === 'object' && !Array.isArray(params.extras)
          ? (params.extras as Record<string, string>)
          : undefined;
      await mobile.startActivity(
        {
          action: optionalString(params, 'action'),
          component: optionalString(params, 'component'),
          data: optionalString(params, 'data'),
          packageName: optionalString(params, 'packageName'),
          extras,
        },
        optionalString(params, 'device'),
      );
      return undefined;
    }
    case 'mobile.rotate': {
      if (!mobile?.rotate)
        throw new WorkflowExecutionError(
          'MOBILE_NOT_AVAILABLE',
          'mobile screen rotation is unavailable',
          node.id,
        );
      await mobile.rotate(
        Number(requireParam(params, 'rotation', node)),
        optionalString(params, 'device'),
      );
      return undefined;
    }
    case 'mobile.deviceState': {
      if (!mobile?.deviceState)
        throw new WorkflowExecutionError(
          'MOBILE_NOT_AVAILABLE',
          'mobile device state is unavailable',
          node.id,
        );
      const state = await mobile.deviceState(optionalString(params, 'device'));
      const output = optionalString(params, 'output') ?? 'deviceState';
      return { [output]: state };
    }
    case 'mobile.network': {
      if (!mobile?.network)
        throw new WorkflowExecutionError(
          'MOBILE_NOT_AVAILABLE',
          'mobile network control is unavailable',
          node.id,
        );
      const result = await mobile.network(
        requireString(params, 'action', node),
        optionalString(params, 'device'),
      );
      const output = optionalString(params, 'output') ?? 'networkState';
      return { [output]: result };
    }
    case 'mobile.brightness': {
      if (!mobile?.brightness)
        throw new WorkflowExecutionError(
          'MOBILE_NOT_AVAILABLE',
          'mobile brightness control is unavailable',
          node.id,
        );
      const action = String(requireParam(params, 'action', node));
      if (!['get', 'set', 'auto'].includes(action)) {
        throw new WorkflowExecutionError(
          'PARAMETER_MISSING',
          `node ${node.id} has an unsupported brightness action: ${action}`,
          node.id,
        );
      }
      const result = await mobile.brightness(
        action as 'get' | 'set' | 'auto',
        params.value === undefined || params.value === '' ? undefined : Number(params.value),
        optionalString(params, 'device'),
      );
      const output = optionalString(params, 'output') ?? 'brightness';
      return { [output]: result };
    }
    case 'mobile.screen': {
      if (!mobile?.screen)
        throw new WorkflowExecutionError(
          'MOBILE_NOT_AVAILABLE',
          'mobile screen control is unavailable',
          node.id,
        );
      const result = await mobile.screen(
        requireString(params, 'action', node),
        optionalString(params, 'device'),
      );
      const output = optionalString(params, 'output') ?? 'screenState';
      return { [output]: result };
    }
    case 'mobile.phone': {
      if (!mobile?.phone)
        throw new WorkflowExecutionError(
          'MOBILE_NOT_AVAILABLE',
          'mobile phone actions are unavailable',
          node.id,
        );
      const action = requireString(params, 'action', node);
      if (!['dial', 'call', 'sms'].includes(action)) {
        throw new WorkflowExecutionError(
          'PARAMETER_MISSING',
          `node ${node.id} has an unsupported phone action: ${action}`,
          node.id,
        );
      }
      await mobile.phone(
        action as 'dial' | 'call' | 'sms',
        requireString(params, 'number', node),
        optionalString(params, 'text'),
        optionalString(params, 'device'),
      );
      return undefined;
    }
    case 'mobile.networkInfo': {
      if (!mobile?.networkInfo)
        throw new WorkflowExecutionError(
          'MOBILE_NOT_AVAILABLE',
          'mobile network information is unavailable',
          node.id,
        );
      const info = await mobile.networkInfo(optionalString(params, 'device'));
      const output = optionalString(params, 'output') ?? 'networkInfo';
      return { [output]: info };
    }
    case 'mobile.unlock': {
      if (!mobile?.unlock)
        throw new WorkflowExecutionError(
          'MOBILE_NOT_AVAILABLE',
          'mobile screen unlocking is unavailable',
          node.id,
        );
      await mobile.unlock(optionalString(params, 'code'), optionalString(params, 'device'));
      return undefined;
    }
    case 'mobile.location': {
      if (!mobile?.location)
        throw new WorkflowExecutionError(
          'MOBILE_NOT_AVAILABLE',
          'mobile mock location is unavailable',
          node.id,
        );
      const action = requireString(params, 'action', node);
      if (action !== 'set' && action !== 'clear') {
        throw new WorkflowExecutionError(
          'PARAMETER_MISSING',
          `node ${node.id} has an unsupported location action: ${action}`,
          node.id,
        );
      }
      let latitude: number | undefined;
      let longitude: number | undefined;
      if (action === 'set') {
        latitude = Number(requireParam(params, 'latitude', node));
        longitude = Number(requireParam(params, 'longitude', node));
      }
      await mobile.location(
        action,
        latitude,
        longitude,
        params.accuracy === undefined ? undefined : Number(params.accuracy),
        optionalString(params, 'device'),
      );
      return undefined;
    }
    case 'mobile.contacts': {
      if (!mobile?.contacts)
        throw new WorkflowExecutionError(
          'MOBILE_NOT_AVAILABLE',
          'mobile contacts are unavailable',
          node.id,
        );
      const rows = await mobile.contacts(
        Number(params.limit) || 200,
        optionalString(params, 'device'),
      );
      const output = optionalString(params, 'output') ?? 'contacts';
      return { [output]: rows };
    }
    case 'mobile.calendar': {
      if (!mobile?.calendar)
        throw new WorkflowExecutionError(
          'MOBILE_NOT_AVAILABLE',
          'mobile calendar events are unavailable',
          node.id,
        );
      const events = await mobile.calendar(
        Number(params.limit) || 200,
        optionalString(params, 'device'),
      );
      const output = optionalString(params, 'output') ?? 'calendarEvents';
      return { [output]: events };
    }
    case 'mobile.performance': {
      if (!mobile?.performance)
        throw new WorkflowExecutionError(
          'MOBILE_NOT_AVAILABLE',
          'mobile performance metrics are unavailable',
          node.id,
        );
      const metrics = await mobile.performance(
        optionalString(params, 'packageName'),
        optionalString(params, 'device'),
      );
      const output = optionalString(params, 'output') ?? 'mobilePerformance';
      return { [output]: metrics };
    }
    case 'mobile.notificationSend': {
      if (!mobile?.sendNotification)
        throw new WorkflowExecutionError(
          'MOBILE_NOT_AVAILABLE',
          'sending mobile notifications is unavailable',
          node.id,
        );
      await mobile.sendNotification(
        requireString(params, 'title', node),
        requireString(params, 'text', node),
        optionalString(params, 'tag'),
        optionalString(params, 'device'),
      );
      return undefined;
    }
    case 'mobile.wireless': {
      if (!mobile?.wireless)
        throw new WorkflowExecutionError(
          'MOBILE_NOT_AVAILABLE',
          'wireless debugging is unavailable',
          node.id,
        );
      const action = requireString(params, 'action', node);
      if (!['pair', 'connect', 'disconnect'].includes(action)) {
        throw new WorkflowExecutionError(
          'PARAMETER_MISSING',
          `node ${node.id} has an unsupported wireless action: ${action}`,
          node.id,
        );
      }
      const message = await mobile.wireless(
        action as 'pair' | 'connect' | 'disconnect',
        optionalString(params, 'address'),
        optionalString(params, 'pairingCode'),
      );
      const output = optionalString(params, 'output') ?? 'wirelessResult';
      return { [output]: message };
    }
    case 'mobile.notificationClick': {
      if (!mobile?.tapNotification)
        throw new WorkflowExecutionError(
          'MOBILE_NOT_AVAILABLE',
          'mobile notification taps are unavailable',
          node.id,
        );
      const hit = await mobile.tapNotification(
        optionalString(params, 'text'),
        params.close === true,
        timeoutFrom(params, node, 5000),
        optionalString(params, 'device'),
      );
      const output = optionalString(params, 'output');
      return output ? { [output]: hit } : undefined;
    }
    case 'mobile.emulator': {
      const action = String(requireParam(params, 'action', node));
      if (action === 'list') {
        if (!mobile?.listEmulators)
          throw new WorkflowExecutionError(
            'MOBILE_NOT_AVAILABLE',
            'mobile emulator listing is unavailable',
            node.id,
          );
        const result = await mobile.listEmulators();
        const output = optionalString(params, 'output') ?? 'emulators';
        return { [output]: result };
      }
      if (action === 'start') {
        if (!mobile?.startEmulator)
          throw new WorkflowExecutionError(
            'MOBILE_NOT_AVAILABLE',
            'mobile emulator start is unavailable',
            node.id,
          );
        const result = await mobile.startEmulator(requireString(params, 'avd', node), {
          noWindow: params.noWindow !== false,
          coldBoot: params.coldBoot === true,
        });
        const output = optionalString(params, 'output') ?? 'emulator';
        return { [output]: result };
      }
      if (action === 'stop') {
        if (!mobile?.stopEmulator)
          throw new WorkflowExecutionError(
            'MOBILE_NOT_AVAILABLE',
            'mobile emulator stop is unavailable',
            node.id,
          );
        await mobile.stopEmulator(optionalString(params, 'serial'));
        return undefined;
      }
      throw new WorkflowExecutionError(
        'PARAMETER_MISSING',
        `unsupported emulator action: ${action}`,
        node.id,
      );
    }
    case 'mobile.webviewDebug': {
      if (!mobile?.webviewDebug)
        throw new WorkflowExecutionError(
          'MOBILE_NOT_AVAILABLE',
          'mobile WebView debugging is unavailable',
          node.id,
        );
      const port = Number(params.port) || 9222;
      const packageName = optionalString(params, 'packageName');
      const action = optionalString(params, 'action') ?? 'forward';
      if (action !== 'forward') {
        if (!mobile.webviewEval) {
          throw new WorkflowExecutionError(
            'MOBILE_NOT_AVAILABLE',
            'mobile WebView DOM evaluation is unavailable',
            node.id,
          );
        }
        const result = await mobile.webviewEval(
          port,
          packageName,
          action,
          optionalString(params, 'target') ?? '',
          timeoutFrom(params, node, 15000),
          optionalString(params, 'device'),
        );
        const output = optionalString(params, 'output') ?? 'webviewResult';
        return { [output]: result };
      }
      const result = await mobile.webviewDebug(port, packageName, optionalString(params, 'device'));
      const output = optionalString(params, 'output') ?? 'webviewDebug';
      return { [output]: result };
    }
    case 'mobile.swipe': {
      if (!mobile)
        throw new WorkflowExecutionError(
          'MOBILE_NOT_AVAILABLE',
          'mobile port is not configured',
          node.id,
        );
      await mobile.swipe(
        Number(requireParam(params, 'fromX', node)),
        Number(requireParam(params, 'fromY', node)),
        Number(requireParam(params, 'toX', node)),
        Number(requireParam(params, 'toY', node)),
        Number(params.durationMs) || 300,
        optionalString(params, 'device'),
      );
      return undefined;
    }
    case 'mobile.tapAt': {
      if (!mobile?.tapAt)
        throw new WorkflowExecutionError(
          'MOBILE_NOT_AVAILABLE',
          'mobile coordinate taps are unavailable',
          node.id,
        );
      await mobile.tapAt(
        Number(requireParam(params, 'x', node)),
        Number(requireParam(params, 'y', node)),
        optionalString(params, 'device'),
      );
      return undefined;
    }
    case 'mobile.input': {
      if (!mobile)
        throw new WorkflowExecutionError(
          'MOBILE_NOT_AVAILABLE',
          'mobile port is not configured',
          node.id,
        );
      const device = optionalString(params, 'device');
      const target = optionalString(params, 'target');
      if (target) {
        await mobile.tapOn(target, device);
      }
      await mobile.input(requireString(params, 'text', node), device);
      return undefined;
    }
    case 'mobile.key': {
      if (!mobile)
        throw new WorkflowExecutionError(
          'MOBILE_NOT_AVAILABLE',
          'mobile port is not configured',
          node.id,
        );
      const key = String(requireParam(params, 'key', node));
      if (!['back', 'home', 'enter', 'recents'].includes(key)) {
        throw new WorkflowExecutionError(
          'PARAMETER_MISSING',
          `unsupported mobile key: ${key}`,
          node.id,
        );
      }
      await mobile.key(
        key as 'back' | 'home' | 'enter' | 'recents',
        optionalString(params, 'device'),
      );
      return undefined;
    }
    case 'mobile.waitText': {
      if (!mobile?.waitText)
        throw new WorkflowExecutionError(
          'MOBILE_NOT_AVAILABLE',
          'mobile waitText is unavailable',
          node.id,
        );
      await mobile.waitText(
        requireString(params, 'text', node),
        timeoutFrom(params, node, 15000),
        optionalString(params, 'device'),
      );
      return undefined;
    }
    case 'mobile.screenshot': {
      if (!mobile?.screenshot)
        throw new WorkflowExecutionError(
          'MOBILE_NOT_AVAILABLE',
          'mobile screenshot is unavailable',
          node.id,
        );
      await mobile.screenshot(
        requireString(params, 'path', node),
        optionalString(params, 'device'),
      );
      return undefined;
    }
    case 'mobile.install': {
      if (!mobile?.install)
        throw new WorkflowExecutionError(
          'MOBILE_NOT_AVAILABLE',
          'mobile install is unavailable',
          node.id,
        );
      await mobile.install(
        requireString(params, 'apkPath', node),
        params.reinstall !== false,
        optionalString(params, 'device'),
      );
      return undefined;
    }
    case 'mobile.uninstall': {
      if (!mobile?.uninstall)
        throw new WorkflowExecutionError(
          'MOBILE_NOT_AVAILABLE',
          'mobile uninstall is unavailable',
          node.id,
        );
      await mobile.uninstall(
        requireString(params, 'packageName', node),
        optionalString(params, 'device'),
      );
      return undefined;
    }
    case 'mobile.clearApp': {
      if (!mobile?.clearApp)
        throw new WorkflowExecutionError(
          'MOBILE_NOT_AVAILABLE',
          'mobile clearApp is unavailable',
          node.id,
        );
      await mobile.clearApp(
        requireString(params, 'packageName', node),
        optionalString(params, 'device'),
      );
      return undefined;
    }
    case 'mobile.pushFile': {
      if (!mobile?.pushFile)
        throw new WorkflowExecutionError(
          'MOBILE_NOT_AVAILABLE',
          'mobile pushFile is unavailable',
          node.id,
        );
      await mobile.pushFile(
        requireString(params, 'localPath', node),
        requireString(params, 'remotePath', node),
        optionalString(params, 'device'),
      );
      return undefined;
    }
    case 'mobile.pullFile': {
      if (!mobile?.pullFile)
        throw new WorkflowExecutionError(
          'MOBILE_NOT_AVAILABLE',
          'mobile pullFile is unavailable',
          node.id,
        );
      await mobile.pullFile(
        requireString(params, 'remotePath', node),
        requireString(params, 'localPath', node),
        optionalString(params, 'device'),
      );
      return undefined;
    }
    case 'mobile.longPress': {
      if (!mobile?.longPressOn)
        throw new WorkflowExecutionError(
          'MOBILE_NOT_AVAILABLE',
          'mobile long press is unavailable',
          node.id,
        );
      await mobile.longPressOn(
        requireString(params, 'target', node),
        Number(params.durationMs) || 800,
        optionalString(params, 'device'),
      );
      return undefined;
    }
    case 'mobile.doubleTap': {
      if (!mobile?.doubleTapOn)
        throw new WorkflowExecutionError(
          'MOBILE_NOT_AVAILABLE',
          'mobile double tap is unavailable',
          node.id,
        );
      await mobile.doubleTapOn(
        requireString(params, 'target', node),
        optionalString(params, 'device'),
      );
      return undefined;
    }
    case 'mobile.longPressAt': {
      if (!mobile?.longPress)
        throw new WorkflowExecutionError(
          'MOBILE_NOT_AVAILABLE',
          'mobile long press is unavailable',
          node.id,
        );
      await mobile.longPress(
        Number(requireParam(params, 'x', node)),
        Number(requireParam(params, 'y', node)),
        Number(params.durationMs) || 800,
        optionalString(params, 'device'),
      );
      return undefined;
    }
    case 'mobile.doubleTapAt': {
      if (!mobile?.doubleTap)
        throw new WorkflowExecutionError(
          'MOBILE_NOT_AVAILABLE',
          'mobile double tap is unavailable',
          node.id,
        );
      await mobile.doubleTap(
        Number(requireParam(params, 'x', node)),
        Number(requireParam(params, 'y', node)),
        optionalString(params, 'device'),
      );
      return undefined;
    }
    case 'mobile.drag': {
      if (!mobile?.drag)
        throw new WorkflowExecutionError(
          'MOBILE_NOT_AVAILABLE',
          'mobile drag is unavailable',
          node.id,
        );
      await mobile.drag(
        Number(requireParam(params, 'fromX', node)),
        Number(requireParam(params, 'fromY', node)),
        Number(requireParam(params, 'toX', node)),
        Number(requireParam(params, 'toY', node)),
        Number(params.durationMs) || 500,
        optionalString(params, 'device'),
      );
      return undefined;
    }
    case 'mobile.scrollTo': {
      if (!mobile?.scrollTo)
        throw new WorkflowExecutionError(
          'MOBILE_NOT_AVAILABLE',
          'mobile scrollTo is unavailable',
          node.id,
        );
      const direction = params.direction === 'down' ? 'down' : 'up';
      await mobile.scrollTo(
        requireString(params, 'target', node),
        direction,
        Number(params.maxSwipes) || 5,
        optionalString(params, 'device'),
      );
      return undefined;
    }
    case 'mobile.screenRecord': {
      if (!mobile?.screenRecord)
        throw new WorkflowExecutionError(
          'MOBILE_NOT_AVAILABLE',
          'mobile screenRecord is unavailable',
          node.id,
        );
      await mobile.screenRecord(
        Number(params.seconds) || 10,
        requireString(params, 'path', node),
        optionalString(params, 'device'),
      );
      return undefined;
    }
    case 'mobile.notification': {
      if (!mobile?.notification)
        throw new WorkflowExecutionError(
          'MOBILE_NOT_AVAILABLE',
          'mobile notification is unavailable',
          node.id,
        );
      await mobile.notification(
        params.action === 'close' ? 'close' : 'open',
        optionalString(params, 'device'),
      );
      return undefined;
    }
    case 'mobile.pinch': {
      if (!mobile?.pinch)
        throw new WorkflowExecutionError(
          'MOBILE_NOT_AVAILABLE',
          'mobile pinch is unavailable',
          node.id,
        );
      await mobile.pinch(
        Number(requireParam(params, 'x', node)),
        Number(requireParam(params, 'y', node)),
        Number(params.scale) || 2,
        Number(params.durationMs) || 400,
        optionalString(params, 'device'),
      );
      return undefined;
    }
    case 'mobile.openUrl': {
      if (!mobile?.openUrl)
        throw new WorkflowExecutionError(
          'MOBILE_NOT_AVAILABLE',
          'mobile deep links are unavailable',
          node.id,
        );
      await mobile.openUrl(
        requireString(params, 'url', node),
        optionalString(params, 'packageName'),
        optionalString(params, 'device'),
      );
      return undefined;
    }
    case 'mobile.shell': {
      if (!mobile?.shell)
        throw new WorkflowExecutionError(
          'MOBILE_NOT_AVAILABLE',
          'mobile shell commands are unavailable',
          node.id,
        );
      const output = await mobile.shell(
        requireString(params, 'command', node),
        optionalString(params, 'device'),
      );
      const variable = optionalString(params, 'output') ?? 'shellOutput';
      return { [variable]: output };
    }
    case 'mobile.currentApp': {
      if (!mobile?.currentApp)
        throw new WorkflowExecutionError(
          'MOBILE_NOT_AVAILABLE',
          'mobile current app is unavailable',
          node.id,
        );
      const app = await mobile.currentApp(optionalString(params, 'device'));
      const variable = optionalString(params, 'output') ?? 'currentApp';
      return { [variable]: app };
    }
    case 'mobile.notifications': {
      if (!mobile?.notifications)
        throw new WorkflowExecutionError(
          'MOBILE_NOT_AVAILABLE',
          'mobile notifications are unavailable',
          node.id,
        );
      const items = await mobile.notifications(optionalString(params, 'device'));
      const variable = optionalString(params, 'output') ?? 'notifications';
      return { [variable]: items };
    }
    case 'mobile.clipboard': {
      const action = String(params.action ?? 'read');
      const device = optionalString(params, 'device');
      if (action === 'write') {
        if (!mobile?.writeClipboard)
          throw new WorkflowExecutionError(
            'MOBILE_NOT_AVAILABLE',
            'mobile clipboard writing is unavailable',
            node.id,
          );
        await mobile.writeClipboard(requireString(params, 'text', node), device);
        return undefined;
      }
      if (!mobile?.readClipboard)
        throw new WorkflowExecutionError(
          'MOBILE_NOT_AVAILABLE',
          'mobile clipboard reading is unavailable',
          node.id,
        );
      const text = await mobile.readClipboard(device);
      const variable = optionalString(params, 'output') ?? 'clipboardText';
      return { [variable]: text };
    }
    case 'desktop.assert': {
      if (!desktop?.assert)
        throw new WorkflowExecutionError(
          'DESKTOP_NOT_AVAILABLE',
          'desktop assertions are unavailable',
          node.id,
        );
      await desktop.assert(
        requireString(params, 'target', node),
        (optionalString(params, 'kind') ?? 'exists') as
          'exists' | 'enabled' | 'visible' | 'checked' | 'text',
        optionalString(params, 'expected'),
        optionalString(params, 'window'),
        timeoutFrom(params, node, 10000),
      );
      return undefined;
    }
    case 'desktop.clipboard': {
      const action = String(requireParam(params, 'action', node));
      if (action === 'read') {
        if (!desktop?.readClipboard)
          throw new WorkflowExecutionError(
            'DESKTOP_NOT_AVAILABLE',
            'desktop readClipboard is unavailable',
            node.id,
          );
        const text = await desktop.readClipboard();
        const output = optionalString(params, 'output');
        return output ? { [output]: text } : undefined;
      }
      if (action === 'write') {
        if (!desktop?.writeClipboard)
          throw new WorkflowExecutionError(
            'DESKTOP_NOT_AVAILABLE',
            'desktop writeClipboard is unavailable',
            node.id,
          );
        await desktop.writeClipboard(optionalString(params, 'value') ?? '');
        return undefined;
      }
      if (action === 'clear') {
        if (!desktop?.clearClipboard)
          throw new WorkflowExecutionError(
            'DESKTOP_NOT_AVAILABLE',
            'desktop clearClipboard is unavailable',
            node.id,
          );
        await desktop.clearClipboard();
        return undefined;
      }
      throw new WorkflowExecutionError(
        'PARAMETER_MISSING',
        `node ${node.id} requires read, write or clear clipboard action`,
        node.id,
      );
    }
    case 'desktop.window': {
      if (!desktop)
        throw new WorkflowExecutionError(
          'DESKTOP_NOT_AVAILABLE',
          'desktop port is not configured',
          node.id,
        );
      const options: { x?: number; y?: number; width?: number; height?: number } = {};
      for (const key of ['x', 'y', 'width', 'height'] as const) {
        if (params[key] !== undefined && params[key] !== '') {
          options[key] = Number(params[key]);
        }
      }
      await desktop.window(
        requireString(params, 'action', node),
        optionalString(params, 'title'),
        options,
      );
      return undefined;
    }
    case 'desktop.launchApp': {
      if (!desktop)
        throw new WorkflowExecutionError(
          'DESKTOP_NOT_AVAILABLE',
          'desktop port is not configured',
          node.id,
        );
      const path = requireString(params, 'path', node);
      let title: string | undefined;
      if (desktop.launchApp) {
        title = await desktop.launchApp(path, timeoutFrom(params, node, 15000));
      } else {
        await desktop.open(path);
      }
      const output = optionalString(params, 'output') ?? 'windowTitle';
      return title ? { [output]: title } : undefined;
    }
    case 'desktop.open': {
      if (!desktop)
        throw new WorkflowExecutionError(
          'DESKTOP_NOT_AVAILABLE',
          'desktop port is not configured',
          node.id,
        );
      await desktop.open(requireString(params, 'path', node));
      return undefined;
    }
    case 'desktop.click': {
      if (!desktop)
        throw new WorkflowExecutionError(
          'DESKTOP_NOT_AVAILABLE',
          'desktop port is not configured',
          node.id,
        );
      const target = requireString(params, 'target', node);
      const coordinates = /^(-?\d+(?:\.\d+)?)\s*[,，]\s*(-?\d+(?:\.\d+)?)$/.exec(target);
      if (coordinates && desktop.clickAt) {
        await desktop.clickAt(Number(coordinates[1]), Number(coordinates[2]), 'left');
      } else {
        await desktop.click(target, optionalString(params, 'window'));
      }
      return undefined;
    }
    case 'desktop.clickAt': {
      if (!desktop?.clickAt)
        throw new WorkflowExecutionError(
          'DESKTOP_NOT_AVAILABLE',
          'desktop coordinate clicks are unavailable',
          node.id,
        );
      const button = optionalString(params, 'button') === 'right' ? 'right' : 'left';
      await desktop.clickAt(
        Number(requireParam(params, 'x', node)),
        Number(requireParam(params, 'y', node)),
        button,
      );
      return undefined;
    }
    case 'desktop.screenInfo': {
      if (!desktop?.screenInfo)
        throw new WorkflowExecutionError(
          'DESKTOP_NOT_AVAILABLE',
          'desktop screen information is unavailable',
          node.id,
        );
      const result = await desktop.screenInfo();
      const output = optionalString(params, 'output') ?? 'screenInfo';
      return { [output]: result };
    }
    case 'desktop.tray': {
      const action = optionalString(params, 'action') ?? 'list';
      if (action === 'list') {
        if (!desktop?.trayIcons)
          throw new WorkflowExecutionError(
            'DESKTOP_NOT_AVAILABLE',
            'desktop tray enumeration is unavailable',
            node.id,
          );
        const output = optionalString(params, 'output') ?? 'trayIcons';
        return { [output]: await desktop.trayIcons() };
      }
      if (action === 'click') {
        if (!desktop?.clickTray)
          throw new WorkflowExecutionError(
            'DESKTOP_NOT_AVAILABLE',
            'desktop tray clicks are unavailable',
            node.id,
          );
        const output = optionalString(params, 'output') ?? 'trayIcon';
        return {
          [output]: await desktop.clickTray(requireString(params, 'name', node)),
        };
      }
      throw new WorkflowExecutionError(
        'PARAMETER_MISSING',
        `unsupported desktop tray action: ${action}`,
        node.id,
      );
    }
    case 'desktop.system': {
      if (!desktop?.systemAction)
        throw new WorkflowExecutionError(
          'DESKTOP_NOT_AVAILABLE',
          'desktop system actions are unavailable',
          node.id,
        );
      await desktop.systemAction(requireString(params, 'action', node), Number(params.times) || 1);
      return undefined;
    }
    case 'desktop.environment': {
      if (!desktop?.environmentInfo)
        throw new WorkflowExecutionError(
          'DESKTOP_NOT_AVAILABLE',
          'desktop environment information is unavailable',
          node.id,
        );
      const info = await desktop.environmentInfo();
      const output = optionalString(params, 'output') ?? 'environment';
      return { [output]: info };
    }
    case 'desktop.registry': {
      if (!desktop?.registryAction)
        throw new WorkflowExecutionError(
          'DESKTOP_NOT_AVAILABLE',
          'desktop registry actions are unavailable',
          node.id,
        );
      const action = requireString(params, 'action', node);
      if (!['read', 'write', 'delete', 'list'].includes(action)) {
        throw new WorkflowExecutionError(
          'PARAMETER_MISSING',
          `node ${node.id} has an unsupported registry action: ${action}`,
          node.id,
        );
      }
      const result = await desktop.registryAction({
        action,
        hive: optionalString(params, 'hive'),
        key: requireString(params, 'key', node),
        name: optionalString(params, 'name'),
        value: optionalString(params, 'value'),
        valueType: optionalString(params, 'valueType'),
      });
      const output = optionalString(params, 'output') ?? 'registryResult';
      return { [output]: result };
    }
    case 'desktop.scheduledTask': {
      if (!desktop?.scheduledTaskAction)
        throw new WorkflowExecutionError(
          'DESKTOP_NOT_AVAILABLE',
          'desktop scheduled tasks are unavailable',
          node.id,
        );
      const action = requireString(params, 'action', node);
      if (!['list', 'status', 'run', 'enable', 'disable', 'create', 'delete'].includes(action)) {
        throw new WorkflowExecutionError(
          'PARAMETER_MISSING',
          `node ${node.id} has an unsupported scheduled task action: ${action}`,
          node.id,
        );
      }
      const result = await desktop.scheduledTaskAction({
        action,
        name: optionalString(params, 'name'),
        filter: optionalString(params, 'filter'),
        command: optionalString(params, 'command'),
        arguments: optionalString(params, 'arguments'),
        startTime: optionalString(params, 'startTime'),
        maxItems: Number(params.maxItems) || 500,
      });
      const output =
        optionalString(params, 'output') ??
        (action === 'list' ? 'scheduledTasks' : 'scheduledTask');
      return { [output]: result };
    }
    case 'desktop.power': {
      if (!desktop?.powerAction)
        throw new WorkflowExecutionError(
          'DESKTOP_NOT_AVAILABLE',
          'desktop power actions are unavailable',
          node.id,
        );
      const action = requireString(params, 'action', node);
      if (!['sleep', 'hibernate', 'shutdown', 'restart', 'abort'].includes(action)) {
        throw new WorkflowExecutionError(
          'PARAMETER_MISSING',
          `node ${node.id} has an unsupported power action: ${action}`,
          node.id,
        );
      }
      const result = await desktop.powerAction({
        action,
        delaySeconds: Number(params.delaySeconds) || 0,
        force: params.force === true,
      });
      const output = optionalString(params, 'output') ?? 'powerResult';
      return { [output]: result };
    }
    case 'desktop.service': {
      if (!desktop?.serviceAction)
        throw new WorkflowExecutionError(
          'DESKTOP_NOT_AVAILABLE',
          'desktop service actions are unavailable',
          node.id,
        );
      const action = requireString(params, 'action', node);
      if (!['list', 'status', 'start', 'stop', 'restart'].includes(action)) {
        throw new WorkflowExecutionError(
          'PARAMETER_MISSING',
          `node ${node.id} has an unsupported service action: ${action}`,
          node.id,
        );
      }
      const result = await desktop.serviceAction(
        action,
        optionalString(params, 'name'),
        optionalString(params, 'filter'),
        Number(params.maxItems) || 500,
      );
      const output =
        optionalString(params, 'output') ?? (action === 'list' ? 'services' : 'serviceResult');
      return { [output]: result };
    }
    case 'desktop.windowInfo': {
      if (!desktop?.windowInfo)
        throw new WorkflowExecutionError(
          'DESKTOP_NOT_AVAILABLE',
          'desktop window information is unavailable',
          node.id,
        );
      const result = await desktop.windowInfo(requireString(params, 'window', node));
      const output = optionalString(params, 'output') ?? 'windowInfo';
      return { [output]: result };
    }
    case 'desktop.clickImage': {
      if (!desktop)
        throw new WorkflowExecutionError(
          'DESKTOP_NOT_AVAILABLE',
          'desktop port is not configured',
          node.id,
        );
      const image = requireString(params, 'path', node);
      const threshold = Number(params.threshold);
      const target = `image${
        Number.isFinite(threshold) && threshold > 0 ? `@${threshold}` : ''
      }=${image}`;
      await desktop.click(target, optionalString(params, 'window'));
      return undefined;
    }
    case 'desktop.doubleClick': {
      if (!desktop)
        throw new WorkflowExecutionError(
          'DESKTOP_NOT_AVAILABLE',
          'desktop port is not configured',
          node.id,
        );
      await desktop.doubleClick(
        requireString(params, 'target', node),
        optionalString(params, 'window'),
      );
      return undefined;
    }
    case 'desktop.rightClick': {
      if (!desktop)
        throw new WorkflowExecutionError(
          'DESKTOP_NOT_AVAILABLE',
          'desktop port is not configured',
          node.id,
        );
      const target = requireString(params, 'target', node);
      const coordinates = /^(-?\d+(?:\.\d+)?)\s*[,，]\s*(-?\d+(?:\.\d+)?)$/.exec(target);
      if (coordinates && desktop.clickAt) {
        await desktop.clickAt(Number(coordinates[1]), Number(coordinates[2]), 'right');
      } else {
        await desktop.rightClick(target, optionalString(params, 'window'));
      }
      return undefined;
    }
    case 'desktop.scroll': {
      if (!desktop)
        throw new WorkflowExecutionError(
          'DESKTOP_NOT_AVAILABLE',
          'desktop port is not configured',
          node.id,
        );
      const delta = Number(params.delta);
      if (!Number.isFinite(delta) || delta === 0) {
        throw new WorkflowExecutionError(
          'PARAMETER_MISSING',
          `node ${node.id} requires a non-zero delta for desktop.scroll`,
          node.id,
        );
      }
      await desktop.scroll(
        optionalString(params, 'target'),
        optionalString(params, 'window'),
        delta,
      );
      return undefined;
    }
    case 'desktop.drag': {
      if (!desktop)
        throw new WorkflowExecutionError(
          'DESKTOP_NOT_AVAILABLE',
          'desktop port is not configured',
          node.id,
        );
      await desktop.drag(
        requireString(params, 'target', node),
        Number(params.dx ?? 0),
        Number(params.dy ?? 0),
        optionalString(params, 'window'),
      );
      return undefined;
    }
    case 'desktop.type': {
      if (!desktop)
        throw new WorkflowExecutionError(
          'DESKTOP_NOT_AVAILABLE',
          'desktop port is not configured',
          node.id,
        );
      await desktop.type(
        requireString(params, 'target', node),
        requireString(params, 'value', node),
        optionalString(params, 'window'),
      );
      return undefined;
    }
    case 'desktop.keys': {
      if (!desktop)
        throw new WorkflowExecutionError(
          'DESKTOP_NOT_AVAILABLE',
          'desktop port is not configured',
          node.id,
        );
      await desktop.keys(requireString(params, 'keys', node), optionalString(params, 'window'));
      return undefined;
    }
    case 'data.excel.read': {
      if (!data)
        throw new WorkflowExecutionError(
          'DATA_NOT_AVAILABLE',
          'data port is not configured',
          node.id,
        );
      const table = await data.readExcel(
        requireString(params, 'path', node),
        optionalString(params, 'sheet'),
        optionalString(params, 'range'),
      );
      const output = optionalString(params, 'output');
      return output ? { [output]: table } : undefined;
    }
    case 'data.excel.write': {
      if (!data)
        throw new WorkflowExecutionError(
          'DATA_NOT_AVAILABLE',
          'data port is not configured',
          node.id,
        );
      const values = params.values;
      if (!Array.isArray(values)) {
        throw new WorkflowExecutionError(
          'PARAMETER_MISSING',
          `node ${node.id} requires values for data.excel.write`,
          node.id,
        );
      }
      await data.writeExcel(
        requireString(params, 'path', node),
        values as unknown[][],
        optionalString(params, 'sheet'),
      );
      return undefined;
    }
    case 'data.excel.append': {
      if (!data)
        throw new WorkflowExecutionError(
          'DATA_NOT_AVAILABLE',
          'data port is not configured',
          node.id,
        );
      const values = params.values;
      if (!Array.isArray(values)) {
        throw new WorkflowExecutionError(
          'PARAMETER_MISSING',
          `node ${node.id} requires values for data.excel.append`,
          node.id,
        );
      }
      await data.appendExcel(
        requireString(params, 'path', node),
        values as unknown[][],
        optionalString(params, 'sheet'),
      );
      return undefined;
    }
    case 'data.excel.saveAs': {
      if (!data)
        throw new WorkflowExecutionError(
          'DATA_NOT_AVAILABLE',
          'data port is not configured',
          node.id,
        );
      await data.saveExcelAs(
        requireString(params, 'path', node),
        requireString(params, 'saveTo', node),
        params.overwrite === true,
      );
      return undefined;
    }
    case 'data.excel.create': {
      if (!data?.createExcel)
        throw new WorkflowExecutionError(
          'DATA_NOT_AVAILABLE',
          'multi-sheet Excel creation is unavailable',
          node.id,
        );
      const sheets = params.sheets;
      if (!sheets || typeof sheets !== 'object' || Array.isArray(sheets)) {
        throw new WorkflowExecutionError(
          'PARAMETER_MISSING',
          `node ${node.id} requires sheets for data.excel.create`,
          node.id,
        );
      }
      const normalized: Record<string, unknown[][]> = {};
      for (const [name, rows] of Object.entries(sheets)) {
        if (!Array.isArray(rows)) {
          throw new WorkflowExecutionError(
            'PARAMETER_MISSING',
            `node ${node.id} sheet ${name} must be a table`,
            node.id,
          );
        }
        normalized[name] = rows as unknown[][];
      }
      await data.createExcel(requireString(params, 'path', node), normalized);
      return undefined;
    }
    case 'data.excel.format': {
      if (!data?.formatExcel)
        throw new WorkflowExecutionError(
          'DATA_NOT_AVAILABLE',
          'Excel formatting is unavailable',
          node.id,
        );
      await data.formatExcel(
        requireString(params, 'path', node),
        optionalString(params, 'sheet') ?? 'Sheet1',
        requireString(params, 'range', node),
        {
          numberFormat: optionalString(params, 'numberFormat'),
          bold: params.bold === true,
          fillColor: optionalString(params, 'fillColor'),
          fontColor: optionalString(params, 'fontColor'),
        },
      );
      return undefined;
    }
    case 'data.excel.template': {
      if (!data?.applyExcelTemplate)
        throw new WorkflowExecutionError(
          'DATA_NOT_AVAILABLE',
          'Excel template formatting is unavailable',
          node.id,
        );
      await data.applyExcelTemplate(
        requireString(params, 'templatePath', node),
        optionalString(params, 'templateSheet') ?? 'Sheet1',
        requireString(params, 'templateRange', node),
        requireString(params, 'path', node),
        optionalString(params, 'sheet') ?? 'Sheet1',
        requireString(params, 'range', node),
        {
          includeValues: params.includeValues === true,
          copyLayout: params.copyLayout !== false,
          copyMerged: params.copyMerged !== false,
          copyConditional: params.copyConditional !== false,
        },
      );
      return undefined;
    }
    case 'data.redis': {
      if (!data?.redisCommand)
        throw new WorkflowExecutionError('DATA_NOT_AVAILABLE', 'Redis is unavailable', node.id);
      const args = Array.isArray(params.args) ? params.args : [];
      const result = await data.redisCommand(
        requireString(params, 'url', node),
        requireString(params, 'command', node),
        args,
      );
      const output = optionalString(params, 'output');
      return output ? { [output]: result } : undefined;
    }
    case 'data.mongo': {
      if (!data?.mongoOperation)
        throw new WorkflowExecutionError('DATA_NOT_AVAILABLE', 'MongoDB is unavailable', node.id);
      const result = await data.mongoOperation(
        requireString(params, 'url', node),
        requireString(params, 'database', node),
        requireString(params, 'collection', node),
        requireString(params, 'operation', node),
        params.payload,
        typeof params.limit === 'number' ? params.limit : undefined,
      );
      const output = optionalString(params, 'output');
      return output ? { [output]: result } : undefined;
    }
    case 'data.csv.read': {
      if (!data)
        throw new WorkflowExecutionError(
          'DATA_NOT_AVAILABLE',
          'data port is not configured',
          node.id,
        );
      const table = await data.readCsv(
        requireString(params, 'path', node),
        optionalString(params, 'delimiter'),
      );
      const output = optionalString(params, 'output');
      return output ? { [output]: table } : undefined;
    }
    case 'data.csv.write': {
      if (!data)
        throw new WorkflowExecutionError(
          'DATA_NOT_AVAILABLE',
          'data port is not configured',
          node.id,
        );
      const values = params.values;
      if (!Array.isArray(values)) {
        throw new WorkflowExecutionError(
          'PARAMETER_MISSING',
          `node ${node.id} requires values for data.csv.write`,
          node.id,
        );
      }
      await data.writeCsv(
        requireString(params, 'path', node),
        values as unknown[][],
        optionalString(params, 'delimiter'),
        optionalString(params, 'encoding'),
      );
      return undefined;
    }
    case 'data.csv.append': {
      if (!data?.appendCsv)
        throw new WorkflowExecutionError(
          'DATA_NOT_AVAILABLE',
          'CSV append is unavailable',
          node.id,
        );
      const values = params.values;
      if (!Array.isArray(values)) {
        throw new WorkflowExecutionError(
          'PARAMETER_MISSING',
          `node ${node.id} requires values for data.csv.append`,
          node.id,
        );
      }
      await data.appendCsv(
        requireString(params, 'path', node),
        values as unknown[][],
        optionalString(params, 'delimiter'),
        optionalString(params, 'encoding'),
      );
      return undefined;
    }
    case 'code.javascript':
    case 'code.powershell':
    case 'code.python': {
      if (!script)
        throw new WorkflowExecutionError(
          'SCRIPT_NOT_AVAILABLE',
          'script port is not configured',
          node.id,
        );
      const code = requireString(params, 'code', node);
      let input: unknown = params.input ?? {};
      if (typeof input === 'string') {
        if (!input.trim()) {
          input = {};
        } else {
          try {
            input = JSON.parse(input);
          } catch {
            throw new WorkflowExecutionError(
              'DATA_FORMAT_ERROR',
              `node ${node.id} parameter 'input' must be valid JSON`,
              node.id,
            );
          }
        }
      }
      const permissionProfile = params.permissionProfile === 'trusted' ? 'trusted' : 'standard';
      const scriptVariables =
        permissionProfile === 'trusted'
          ? variables
          : Object.fromEntries(
              Object.entries(variables).filter(([name]) => !secretNames.has(name)),
            );
      const result = await script.run({
        language:
          node.type === 'code.javascript'
            ? 'javascript'
            : node.type === 'code.python'
              ? 'python'
              : 'powershell',
        code,
        input,
        variables: scriptVariables,
        timeoutMs: timeoutFrom(params, node, 60_000),
        permissionProfile,
      });
      const output = optionalString(params, 'output');
      return output ? { [output]: JSON.stringify(result.result ?? null) } : undefined;
    }
    case 'code.pluginAction': {
      if (!plugin)
        throw new WorkflowExecutionError(
          'PLUGIN_NOT_AVAILABLE',
          'plugin runtime is not configured',
          node.id,
        );
      let input: unknown = params.input ?? {};
      if (typeof input === 'string') {
        if (!input.trim()) {
          input = {};
        } else {
          try {
            input = JSON.parse(input);
          } catch {
            throw new WorkflowExecutionError(
              'DATA_FORMAT_ERROR',
              `node ${node.id} parameter 'input' must be valid JSON`,
              node.id,
            );
          }
        }
      }
      const result = await plugin.invoke({
        pluginId: requireString(params, 'pluginId', node),
        actionId: requireString(params, 'actionId', node),
        input,
        variables,
        secretNames: [...secretNames],
        timeoutMs: timeoutFrom(params, node, 60_000),
      });
      const output = optionalString(params, 'output');
      return output ? { [output]: JSON.stringify(result ?? null) } : undefined;
    }
    case 'integration.connector': {
      if (!connector)
        throw new WorkflowExecutionError(
          'CONNECTOR_NOT_AVAILABLE',
          'connector runtime is not configured',
          node.id,
        );
      let input: unknown = params.input ?? {};
      if (typeof input === 'string') {
        if (!input.trim()) input = {};
        else {
          try {
            input = JSON.parse(input);
          } catch {
            throw new WorkflowExecutionError(
              'DATA_FORMAT_ERROR',
              `node ${node.id} parameter 'input' must be valid JSON`,
              node.id,
            );
          }
        }
      }
      const result = await connector.invoke({
        connectorId: requireString(params, 'connectorId', node),
        operationId: requireString(params, 'operationId', node),
        input,
        timeoutMs: timeoutFrom(params, node, 60_000),
      });
      const output = optionalString(params, 'output');
      return output ? { [output]: JSON.stringify(result ?? null) } : undefined;
    }
    case 'ai.chat': {
      if (!ai)
        throw new WorkflowExecutionError(
          'AI_NOT_AVAILABLE',
          'AI 服务未配置，请先在设置中启用 AI 能力。',
          node.id,
        );
      const result = await ai.chat({
        prompt: requireString(params, 'prompt', node),
        system: optionalString(params, 'system'),
        image: optionalString(params, 'image'),
        json: params.json === true,
        temperature: typeof params.temperature === 'number' ? params.temperature : undefined,
        maxTokens: typeof params.maxTokens === 'number' ? params.maxTokens : undefined,
      });
      const output = optionalString(params, 'output');
      return output ? { [output]: result.text } : undefined;
    }
    case 'ai.extract': {
      if (!ai)
        throw new WorkflowExecutionError(
          'AI_NOT_AVAILABLE',
          'AI 服务未配置，请先在设置中启用 AI 能力。',
          node.id,
        );
      const fields = requireString(params, 'fields', node);
      const result = await ai.chat({
        system:
          optionalString(params, 'system') ??
          '你是信息抽取助手。只输出一个 JSON 对象，不要输出 Markdown 代码块或解释。',
        prompt: `请从下面的文本中提取这些字段：${fields}。输出 JSON 对象，字段缺失时使用 null。

${requireString(params, 'text', node)}`,
        json: true,
        temperature: 0,
        maxTokens: typeof params.maxTokens === 'number' ? params.maxTokens : undefined,
      });
      const output = optionalString(params, 'output');
      return output ? { [output]: result.text.trim() } : undefined;
    }
    case 'file.copy': {
      if (!data)
        throw new WorkflowExecutionError(
          'DATA_NOT_AVAILABLE',
          'data port is not configured',
          node.id,
        );
      await data.copyFile(
        requireString(params, 'from', node),
        requireString(params, 'to', node),
        params.overwrite === true,
      );
      return undefined;
    }
    case 'file.move': {
      if (!data)
        throw new WorkflowExecutionError(
          'DATA_NOT_AVAILABLE',
          'data port is not configured',
          node.id,
        );
      await data.moveFile(
        requireString(params, 'from', node),
        requireString(params, 'to', node),
        params.overwrite === true,
      );
      return undefined;
    }
    case 'file.rename': {
      if (!data)
        throw new WorkflowExecutionError(
          'DATA_NOT_AVAILABLE',
          'data port is not configured',
          node.id,
        );
      await data.renameFile(
        requireString(params, 'path', node),
        requireString(params, 'newName', node),
      );
      return undefined;
    }
    case 'file.archive': {
      if (!data)
        throw new WorkflowExecutionError(
          'DATA_NOT_AVAILABLE',
          'data port is not configured',
          node.id,
        );
      await data.archiveFile(
        requireString(params, 'path', node),
        requireString(params, 'archiveDir', node),
        optionalString(params, 'rule'),
      );
      return undefined;
    }
    case 'file.delete': {
      if (!data)
        throw new WorkflowExecutionError(
          'DATA_NOT_AVAILABLE',
          'data port is not configured',
          node.id,
        );
      await data.deleteFile(requireString(params, 'path', node), params.recycle !== false);
      return undefined;
    }
    case 'file.mkdir': {
      if (!data)
        throw new WorkflowExecutionError(
          'DATA_NOT_AVAILABLE',
          'data port is not configured',
          node.id,
        );
      await data.createDirectory(requireString(params, 'path', node));
      return undefined;
    }
    case 'file.list': {
      if (!data)
        throw new WorkflowExecutionError(
          'DATA_NOT_AVAILABLE',
          'data port is not configured',
          node.id,
        );
      const rows = await data.listDirectory(
        requireString(params, 'path', node),
        optionalString(params, 'pattern'),
        Number(params.maxEntries ?? 2000) || 2000,
      );
      const output = optionalString(params, 'output');
      return output ? { [output]: rows } : { rows };
    }
    case 'file.search': {
      const root = requireString(params, 'path', node);
      const namePattern = optionalString(params, 'pattern');
      const content = optionalString(params, 'content');
      const contentRegexText = optionalString(params, 'contentRegex');
      let contentRegex: RegExp | undefined;
      if (contentRegexText) {
        try {
          contentRegex = new RegExp(contentRegexText, 'i');
        } catch (error) {
          throw new WorkflowExecutionError(
            'CONDITION_ERROR',
            `invalid content regular expression: ${
              error instanceof Error ? error.message : String(error)
            }`,
            node.id,
          );
        }
      }
      const maxResults = Math.min(100000, Math.max(1, Number(params.maxResults) || 1000));
      const nameMatch = (() => {
        if (!namePattern) return () => true;
        if (!/[*?]/.test(namePattern)) {
          const needle = namePattern.toLowerCase();
          return (name: string) => name.toLowerCase().includes(needle);
        }
        const regex = new RegExp(
          `^${namePattern
            .replace(/[.+^${}()|[\]\\]/g, '\\$&')
            .replace(/\*/g, '.*')
            .replace(/\?/g, '.')}$`,
          'i',
        );
        return (name: string) => regex.test(name);
      })();
      const matches: Array<{
        path: string;
        name: string;
        size: number;
        modifiedAt: string;
      }> = [];
      const walk = async (directory: string): Promise<void> => {
        if (matches.length >= maxResults) return;
        let entries;
        try {
          entries = await readdir(directory, { withFileTypes: true });
        } catch {
          return;
        }
        for (const entry of entries) {
          if (matches.length >= maxResults) return;
          if (entry.isSymbolicLink()) continue;
          const fullPath = join(directory, entry.name);
          if (entry.isDirectory()) {
            await walk(fullPath);
            continue;
          }
          if (!entry.isFile() || !nameMatch(entry.name)) continue;
          if (content || contentRegex) {
            let text: string;
            try {
              text = await readFile(fullPath, 'utf8');
            } catch {
              continue;
            }
            if (content && !text.toLowerCase().includes(content.toLowerCase())) continue;
            if (contentRegex && !contentRegex.test(text)) continue;
          }
          let info;
          try {
            info = await stat(fullPath);
          } catch {
            continue;
          }
          matches.push({
            path: fullPath,
            name: entry.name,
            size: info.size,
            modifiedAt: info.mtime.toISOString(),
          });
        }
      };
      await walk(root);
      const output = optionalString(params, 'output') ?? 'fileMatches';
      return { [output]: matches };
    }
    case 'file.compareImages': {
      if (!data?.compareImages)
        throw new WorkflowExecutionError(
          'DATA_NOT_AVAILABLE',
          'image comparison is unavailable',
          node.id,
        );
      const result = await data.compareImages({
        actual: requireString(params, 'actual', node),
        baseline: requireString(params, 'baseline', node),
        threshold: params.threshold === undefined ? undefined : Number(params.threshold),
        diffPath: optionalString(params, 'diffPath'),
      });
      if (params.failOnMismatch === true && !result.match) {
        throw new WorkflowExecutionError(
          'CONDITION_ERROR',
          `images differ (${(result.differenceRatio * 100).toFixed(2)}% pixels changed)`,
          node.id,
        );
      }
      const output = optionalString(params, 'output') ?? 'imageComparison';
      return { [output]: result };
    }
    case 'file.info': {
      if (!data)
        throw new WorkflowExecutionError(
          'DATA_NOT_AVAILABLE',
          'data port is not configured',
          node.id,
        );
      const info = await data.fileInfo(requireString(params, 'path', node));
      const output = optionalString(params, 'output');
      return output
        ? {
            [output]: info,
            [`${output}Exists`]: info.exists,
            [`${output}IsDirectory`]: info.isDirectory,
            [`${output}Size`]: info.size,
            [`${output}Modified`]: info.modified,
          }
        : { fileInfo: info };
    }
    case 'file.readText': {
      if (!data)
        throw new WorkflowExecutionError(
          'DATA_NOT_AVAILABLE',
          'data port is not configured',
          node.id,
        );
      const text = await data.readTextFile(
        requireString(params, 'path', node),
        optionalString(params, 'encoding'),
      );
      const output = optionalString(params, 'output');
      return output ? { [output]: text } : { text };
    }
    case 'file.writeText': {
      if (!data)
        throw new WorkflowExecutionError(
          'DATA_NOT_AVAILABLE',
          'data port is not configured',
          node.id,
        );
      const text = requireParam(params, 'text', node);
      if (typeof text !== 'string') {
        throw new WorkflowExecutionError(
          'PARAMETER_MISSING',
          `node ${node.id} requires text for file.writeText`,
          node.id,
        );
      }
      await data.writeTextFile(
        requireString(params, 'path', node),
        text,
        params.append === true,
        optionalString(params, 'encoding'),
      );
      return undefined;
    }
    case 'file.convert': {
      if (!desktop?.runProcess)
        throw new WorkflowExecutionError(
          'DESKTOP_NOT_AVAILABLE',
          'running an external document converter is unavailable',
          node.id,
        );
      const tool = String(params.tool ?? 'libreoffice');
      const input = requireString(params, 'input', node);
      const format = optionalString(params, 'format') ?? 'pdf';
      const outputDir = optionalString(params, 'outputDir') ?? dirname(input);
      const outputPath =
        optionalString(params, 'outputPath') ??
        join(outputDir, `${basename(input, extname(input))}.${format}`);
      const executable =
        optionalString(params, 'executable') ?? (tool === 'libreoffice' ? 'soffice' : '');
      if (!executable) {
        throw new WorkflowExecutionError(
          'PARAMETER_MISSING',
          `node ${node.id} requires an executable for custom conversion`,
          node.id,
        );
      }
      const extraArgs = optionalString(params, 'extraArgs') ?? '';
      const quoted = (value: string): string => `"${value}"`;
      const args =
        tool === 'libreoffice'
          ? `--headless --convert-to ${format} --outdir ${quoted(outputDir)} ${quoted(input)}${
              extraArgs ? ` ${extraArgs}` : ''
            }`
          : extraArgs
              .replaceAll('{input}', input)
              .replaceAll('{output}', outputPath)
              .replaceAll('{outputDir}', outputDir)
              .replaceAll('{format}', format);
      if (tool === 'custom' && !args.trim()) {
        throw new WorkflowExecutionError(
          'PARAMETER_MISSING',
          `node ${node.id} requires extraArgs placeholders for custom conversion`,
          node.id,
        );
      }
      const result = await desktop.runProcess({
        path: executable,
        args,
        timeoutMs: timeoutFrom(params, node, 120000),
        expectPath: outputPath,
      });
      if (result.outputExists !== true) {
        throw new WorkflowExecutionError(
          'UNKNOWN',
          `document conversion did not create ${outputPath}`,
          node.id,
        );
      }
      const output = optionalString(params, 'output') ?? 'convertedFile';
      return {
        [output]: {
          tool,
          input,
          format,
          outputPath,
          exitCode: result.exitCode,
          outputSize: result.outputSize,
        },
      };
    }
    case 'file.hash': {
      if (!data)
        throw new WorkflowExecutionError(
          'DATA_NOT_AVAILABLE',
          'data port is not configured',
          node.id,
        );
      const digest = await data.hashFile(
        requireString(params, 'path', node),
        optionalString(params, 'algorithm') ?? 'sha256',
      );
      const output = optionalString(params, 'output');
      return output ? { [output]: digest } : { hash: digest };
    }
    case 'file.zip': {
      if (!data)
        throw new WorkflowExecutionError(
          'DATA_NOT_AVAILABLE',
          'data port is not configured',
          node.id,
        );
      await data.zipPath(
        requireString(params, 'source', node),
        requireString(params, 'destination', node),
        params.overwrite === true,
      );
      return undefined;
    }
    case 'file.unzip': {
      if (!data)
        throw new WorkflowExecutionError(
          'DATA_NOT_AVAILABLE',
          'data port is not configured',
          node.id,
        );
      await data.unzipPath(
        requireString(params, 'path', node),
        requireString(params, 'destination', node),
        params.overwrite === true,
      );
      return undefined;
    }
    case 'file.reveal': {
      if (!data)
        throw new WorkflowExecutionError(
          'DATA_NOT_AVAILABLE',
          'data port is not configured',
          node.id,
        );
      await data.revealFile(requireString(params, 'path', node));
      return undefined;
    }
    case 'file.path': {
      if (!data)
        throw new WorkflowExecutionError(
          'DATA_NOT_AVAILABLE',
          'data port is not configured',
          node.id,
        );
      const operation = String(params.operation ?? 'dirname');
      if (!['dirname', 'basename', 'stem', 'extname', 'absolute', 'join'].includes(operation)) {
        throw new WorkflowExecutionError(
          'PARAMETER_MISSING',
          `node ${node.id} has an unsupported path operation: ${operation}`,
          node.id,
        );
      }
      const value = await data.resolvePath(
        requireString(params, 'path', node),
        operation,
        optionalString(params, 'other'),
      );
      const output = optionalString(params, 'output');
      return output ? { [output]: value } : { path: value };
    }
    case 'integration.ssh': {
      if (!data?.sshExec)
        throw new WorkflowExecutionError(
          'DATA_NOT_AVAILABLE',
          'SSH execution is unavailable',
          node.id,
        );
      const result = await data.sshExec({
        connection: requireString(params, 'connection', node),
        command: requireString(params, 'command', node),
        timeoutMs: timeoutFrom(params, node, 30000),
      });
      const output = optionalString(params, 'output') ?? 'sshResult';
      return { [output]: result };
    }
    case 'integration.databaseTransaction': {
      if (!data?.databaseTransaction)
        throw new WorkflowExecutionError(
          'DATA_NOT_AVAILABLE',
          'database transactions are unavailable',
          node.id,
        );
      const driver = String(params.driver ?? 'sqlite');
      if (!['sqlite', 'sqlserver', 'mysql', 'postgres', 'oracle'].includes(driver)) {
        throw new WorkflowExecutionError(
          'PARAMETER_MISSING',
          `node ${node.id} has an unsupported database driver: ${driver}`,
          node.id,
        );
      }
      const statements = Array.isArray(params.statements)
        ? params.statements.map((statement) => {
            const entry =
              statement && typeof statement === 'object'
                ? (statement as Record<string, unknown>)
                : {};
            return {
              query: String(entry.query ?? ''),
              params: Array.isArray(entry.params) ? entry.params : undefined,
            };
          })
        : [];
      if (statements.length === 0 || statements.some((statement) => !statement.query.trim())) {
        throw new WorkflowExecutionError(
          'PARAMETER_MISSING',
          `node ${node.id} requires at least one database statement`,
          node.id,
        );
      }
      const result = await data.databaseTransaction({
        driver: driver as 'sqlite' | 'sqlserver' | 'mysql' | 'postgres' | 'oracle',
        database: requireString(params, 'database', node),
        statements,
      });
      const output = optionalString(params, 'output') ?? 'transactionResult';
      return { [output]: result };
    }
    case 'integration.mq': {
      const protocol = String(params.protocol ?? 'amqp');
      const action = String(params.action ?? 'publish');
      const url = requireString(params, 'url', node);
      const topic = requireString(params, 'topic', node);
      const message = optionalString(params, 'message') ?? '';
      const timeoutMs = timeoutFrom(params, node, 15000);
      const output = optionalString(params, 'output') ?? 'mqResult';
      if (action !== 'publish' && action !== 'consume') {
        throw new WorkflowExecutionError(
          'PARAMETER_MISSING',
          `node ${node.id} has an unsupported MQ action: ${action}`,
          node.id,
        );
      }
      if (protocol === 'mqtt') {
        const mqtt = await import('mqtt');
        const qos = (
          Number(params.qos) === 1 || Number(params.qos) === 2 ? Number(params.qos) : 0
        ) as 0 | 1 | 2;
        const client = mqtt.connect(url);
        try {
          await new Promise<void>((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('MQTT connect timed out')), timeoutMs);
            client.once('connect', () => {
              clearTimeout(timer);
              resolve();
            });
            client.once('error', (error) => {
              clearTimeout(timer);
              reject(error);
            });
          });
          if (action === 'publish') {
            await new Promise<void>((resolve, reject) => {
              client.publish(topic, message, { qos }, (error) =>
                error ? reject(error) : resolve(),
              );
            });
            return { [output]: { protocol, action, topic, published: true } };
          }
          const received = await new Promise<{ topic: string; message: string }>(
            (resolve, reject) => {
              const timer = setTimeout(
                () => reject(new Error('MQTT message timed out')),
                timeoutMs,
              );
              client.on('message', (receivedTopic, payload) => {
                clearTimeout(timer);
                resolve({ topic: receivedTopic, message: payload.toString() });
              });
              client.subscribe(topic, { qos }, (error) => (error ? reject(error) : undefined));
            },
          );
          return { [output]: { protocol, action, ...received } };
        } finally {
          // Force-closing right after a QoS 0 publish can drop the message
          // before the broker processes it; close gracefully instead.
          await new Promise<void>((resolve) => client.end(false, {}, () => resolve()));
        }
      }
      const amqp = await import('amqplib');
      const connection = await amqp.connect(url);
      try {
        const channel = await connection.createChannel();
        try {
          const queue = optionalString(params, 'queue') ?? topic;
          const exchange = optionalString(params, 'exchange');
          if (action === 'publish') {
            if (exchange) {
              await channel.assertExchange(exchange, 'topic', { durable: true });
              channel.publish(exchange, topic, Buffer.from(message));
            } else {
              await channel.assertQueue(queue, { durable: true });
              channel.sendToQueue(queue, Buffer.from(message));
            }
            return { [output]: { protocol, action, topic, published: true } };
          }
          await channel.assertQueue(queue, { durable: true });
          const deadline = Date.now() + timeoutMs;
          for (;;) {
            const received = await channel.get(queue, { noAck: true });
            if (received) {
              return {
                [output]: {
                  protocol,
                  action,
                  queue,
                  message: received.content.toString(),
                  properties: received.properties,
                },
              };
            }
            if (Date.now() > deadline) {
              throw new WorkflowExecutionError(
                'TIMEOUT',
                `no AMQP message in queue ${queue} within ${timeoutMs}ms`,
                node.id,
              );
            }
            await sleep(200);
          }
        } finally {
          await channel.close().catch(() => undefined);
        }
      } finally {
        await connection.close().catch(() => undefined);
      }
    }
    case 'integration.webhookWait': {
      const port = Number(requireParam(params, 'port', node));
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new WorkflowExecutionError(
          'PARAMETER_MISSING',
          `node ${node.id} has an invalid webhook port: ${String(params.port)}`,
          node.id,
        );
      }
      const expectedPath = optionalString(params, 'path') ?? '/';
      const expectedMethod = (optionalString(params, 'method') ?? 'POST').toUpperCase();
      const responseStatus = Number(params.responseStatus) || 200;
      const responseBody = optionalString(params, 'responseBody') ?? 'ok';
      const timeoutMs = timeoutFrom(params, node, 60000);
      const output = optionalString(params, 'output') ?? 'webhookRequest';
      const request = await new Promise<{
        method: string;
        path: string;
        headers: Record<string, string | string[] | undefined>;
        query: Record<string, string>;
        body: string;
      }>((resolve, reject) => {
        let settled = false;
        const server = createServer((incoming, response) => {
          const path = (incoming.url ?? '/').split('?')[0] ?? '/';
          if (settled || path !== expectedPath || incoming.method !== expectedMethod) {
            response.writeHead(404);
            response.end('not found');
            return;
          }
          const chunks: Buffer[] = [];
          incoming.on('data', (chunk: Buffer) => {
            if (chunks.reduce((size, part) => size + part.length, 0) < 10_000_000) {
              chunks.push(chunk);
            }
          });
          incoming.on('end', () => {
            settled = true;
            clearTimeout(timer);
            response.writeHead(responseStatus, { 'Content-Type': 'text/plain; charset=utf-8' });
            response.end(responseBody);
            server.close();
            const parsed = new URL(incoming.url ?? '/', `http://127.0.0.1:${port}`);
            resolve({
              method: incoming.method ?? expectedMethod,
              path,
              headers: incoming.headers,
              query: Object.fromEntries(parsed.searchParams.entries()),
              body: Buffer.concat(chunks).toString('utf8'),
            });
          });
        });
        const fail = (error: Error): void => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          server.close();
          reject(error);
        };
        const timer = setTimeout(
          () =>
            fail(
              new WorkflowExecutionError(
                'TIMEOUT',
                `webhook did not arrive within ${timeoutMs}ms`,
                node.id,
              ),
            ),
          timeoutMs,
        );
        context.options.signal?.addEventListener('abort', () =>
          fail(new WorkflowExecutionError('CANCELLED', 'workflow cancelled', node.id)),
        );
        server.once('error', (error) => fail(error));
        server.listen(port);
      });
      return { [output]: request };
    }
    case 'integration.http': {
      if (!data?.httpRequest)
        throw new WorkflowExecutionError(
          'DATA_NOT_AVAILABLE',
          'http integration is unavailable',
          node.id,
        );
      const method = (optionalString(params, 'method') ?? 'POST').toUpperCase();
      const headers =
        params.headers && typeof params.headers === 'object' && !Array.isArray(params.headers)
          ? (params.headers as Record<string, string>)
          : undefined;
      let jsonBody = params.jsonBody;
      const body = optionalString(params, 'body');
      if (jsonBody === undefined && params.json === true && body) {
        try {
          jsonBody = JSON.parse(body);
        } catch {
          throw new WorkflowExecutionError(
            'DATA_FORMAT_ERROR',
            `node ${node.id} body is not valid JSON`,
            node.id,
          );
        }
      }
      const form =
        params.form && typeof params.form === 'object' && !Array.isArray(params.form)
          ? (params.form as Record<string, unknown>)
          : undefined;
      const cookies =
        params.cookies && typeof params.cookies === 'object' && !Array.isArray(params.cookies)
          ? (params.cookies as Record<string, string>)
          : undefined;
      const oauth2 =
        params.oauth2 && typeof params.oauth2 === 'object' && !Array.isArray(params.oauth2)
          ? (params.oauth2 as HttpRequestOptions['oauth2'])
          : undefined;
      const apiKeyIn = optionalString(params, 'apiKeyIn');
      const response = await data.httpRequest({
        method,
        url: requireString(params, 'url', node),
        headers,
        body: jsonBody === undefined && form === undefined ? body : undefined,
        jsonBody: form === undefined ? jsonBody : undefined,
        form,
        cookies,
        username: optionalString(params, 'username'),
        password: optionalString(params, 'password'),
        bearerToken: optionalString(params, 'bearerToken'),
        apiKey: optionalString(params, 'apiKey'),
        apiKeyName: optionalString(params, 'apiKeyName'),
        apiKeyIn: apiKeyIn === 'query' ? 'query' : apiKeyIn === 'header' ? 'header' : undefined,
        oauth2,
        timeoutMs: timeoutFrom(params, node, 30000),
        saveTo: optionalString(params, 'saveTo'),
        failOnError: params.failOnError === true,
      });
      const output = optionalString(params, 'output');
      return output ? { [output]: response.body, [`${output}Status`]: response.status } : undefined;
    }
    case 'integration.email': {
      if (!data?.sendEmail)
        throw new WorkflowExecutionError(
          'DATA_NOT_AVAILABLE',
          'email integration is unavailable',
          node.id,
        );
      const port = Number(params.port);
      await data.sendEmail({
        host: requireString(params, 'host', node),
        port: Number.isFinite(port) && port > 0 ? port : 587,
        from: requireString(params, 'from', node),
        to: requireStringArray(params, 'to', node),
        subject: optionalString(params, 'subject') ?? '',
        body: optionalString(params, 'body') ?? '',
        username: optionalString(params, 'username'),
        password: optionalString(params, 'password'),
        useTls: params.useTls !== false,
        useSsl: params.useSsl === true,
        html: params.html === true,
      });
      return undefined;
    }
    case 'integration.emailRead': {
      if (!data?.readEmails)
        throw new WorkflowExecutionError(
          'DATA_NOT_AVAILABLE',
          'IMAP email reading is unavailable',
          node.id,
        );
      const limit = Number(params.limit);
      const rows = await data.readEmails({
        connection: requireString(params, 'connection', node),
        limit: Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : 10,
        unreadOnly: params.unreadOnly === true,
      });
      const output = optionalString(params, 'output') ?? 'emails';
      return { [output]: rows };
    }
    case 'integration.emailAttachments': {
      if (!data?.readEmailAttachments)
        throw new WorkflowExecutionError(
          'DATA_NOT_AVAILABLE',
          'IMAP attachment reading is unavailable',
          node.id,
        );
      const limit = Number(params.limit);
      const attachments = await data.readEmailAttachments({
        connection: requireString(params, 'connection', node),
        saveTo: requireString(params, 'saveTo', node),
        limit: Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : 10,
        unreadOnly: params.unreadOnly === true,
        subjectFilter: optionalString(params, 'subjectFilter'),
        fromFilter: optionalString(params, 'fromFilter'),
      });
      const output = optionalString(params, 'output') ?? 'attachments';
      return { [output]: attachments };
    }
    case 'integration.fileWatch': {
      if (!data?.waitForFile)
        throw new WorkflowExecutionError(
          'DATA_NOT_AVAILABLE',
          'file watch integration is unavailable',
          node.id,
        );
      const event = String(params.event ?? 'exists');
      if (event !== 'exists' && event !== 'changed') {
        throw new WorkflowExecutionError(
          'PARAMETER_MISSING',
          `node ${node.id} requires exists or changed`,
          node.id,
        );
      }
      await data.waitForFile({
        path: requireString(params, 'path', node),
        event,
        timeoutMs: timeoutFrom(params, node, 60000),
      });
      return undefined;
    }
    case 'integration.sftpUpload': {
      if (!data?.sftpUpload)
        throw new WorkflowExecutionError(
          'DATA_NOT_AVAILABLE',
          'SFTP upload integration is unavailable',
          node.id,
        );
      await data.sftpUpload({
        connection: requireString(params, 'connection', node),
        localPath: requireString(params, 'localPath', node),
        remotePath: requireString(params, 'remotePath', node),
        overwrite: params.overwrite !== false,
      });
      return undefined;
    }
    case 'integration.sftpDownload': {
      if (!data?.sftpDownload)
        throw new WorkflowExecutionError(
          'DATA_NOT_AVAILABLE',
          'SFTP download integration is unavailable',
          node.id,
        );
      await data.sftpDownload({
        connection: requireString(params, 'connection', node),
        remotePath: requireString(params, 'remotePath', node),
        localPath: requireString(params, 'localPath', node),
        overwrite: params.overwrite !== false,
      });
      return undefined;
    }
    case 'integration.sftpList': {
      if (!data?.sftpList)
        throw new WorkflowExecutionError(
          'DATA_NOT_AVAILABLE',
          'SFTP list integration is unavailable',
          node.id,
        );
      const output = optionalString(params, 'output') ?? 'sftpFiles';
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(output)) {
        throw new WorkflowExecutionError(
          'PARAMETER_MISSING',
          `node ${node.id} has an invalid output variable: ${output}`,
          node.id,
        );
      }
      const maxEntries = Number(params.maxEntries);
      const rows = await data.sftpList({
        connection: requireString(params, 'connection', node),
        remotePath: optionalString(params, 'remotePath') ?? '.',
        pattern: optionalString(params, 'pattern'),
        maxEntries:
          Number.isFinite(maxEntries) && maxEntries > 0 ? Math.floor(maxEntries) : undefined,
      });
      return { [output]: rows };
    }
    case 'integration.sftpDelete': {
      if (!data?.sftpDelete)
        throw new WorkflowExecutionError(
          'DATA_NOT_AVAILABLE',
          'SFTP delete integration is unavailable',
          node.id,
        );
      await data.sftpDelete({
        connection: requireString(params, 'connection', node),
        remotePath: requireString(params, 'remotePath', node),
        recursive: params.recursive === true,
      });
      return undefined;
    }
    case 'integration.ftpUpload': {
      if (!data?.ftpUpload)
        throw new WorkflowExecutionError(
          'DATA_NOT_AVAILABLE',
          'FTP upload integration is unavailable',
          node.id,
        );
      await data.ftpUpload({
        connection: requireString(params, 'connection', node),
        localPath: requireString(params, 'localPath', node),
        remotePath: requireString(params, 'remotePath', node),
        overwrite: params.overwrite !== false,
      });
      return undefined;
    }
    case 'integration.ftpDownload': {
      if (!data?.ftpDownload)
        throw new WorkflowExecutionError(
          'DATA_NOT_AVAILABLE',
          'FTP download integration is unavailable',
          node.id,
        );
      await data.ftpDownload({
        connection: requireString(params, 'connection', node),
        remotePath: requireString(params, 'remotePath', node),
        localPath: requireString(params, 'localPath', node),
        overwrite: params.overwrite !== false,
      });
      return undefined;
    }
    case 'integration.ftpList': {
      if (!data?.ftpList)
        throw new WorkflowExecutionError(
          'DATA_NOT_AVAILABLE',
          'FTP list integration is unavailable',
          node.id,
        );
      const output = optionalString(params, 'output') ?? 'ftpFiles';
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(output)) {
        throw new WorkflowExecutionError(
          'PARAMETER_MISSING',
          `node ${node.id} has an invalid output variable: ${output}`,
          node.id,
        );
      }
      const maxEntries = Number(params.maxEntries);
      const rows = await data.ftpList({
        connection: requireString(params, 'connection', node),
        remotePath: optionalString(params, 'remotePath') ?? '.',
        pattern: optionalString(params, 'pattern'),
        maxEntries:
          Number.isFinite(maxEntries) && maxEntries > 0 ? Math.floor(maxEntries) : undefined,
      });
      return { [output]: rows };
    }
    case 'integration.ftpDelete': {
      if (!data?.ftpDelete)
        throw new WorkflowExecutionError(
          'DATA_NOT_AVAILABLE',
          'FTP delete integration is unavailable',
          node.id,
        );
      await data.ftpDelete({
        connection: requireString(params, 'connection', node),
        remotePath: requireString(params, 'remotePath', node),
        recursive: params.recursive === true,
      });
      return undefined;
    }
    case 'integration.cloudUpload': {
      if (!data?.cloudUpload)
        throw new WorkflowExecutionError(
          'DATA_NOT_AVAILABLE',
          'cloud upload integration is unavailable',
          node.id,
        );
      await data.cloudUpload({
        connection: requireString(params, 'connection', node),
        localPath: requireString(params, 'localPath', node),
        remotePath: requireString(params, 'remotePath', node),
        overwrite: params.overwrite !== false,
      });
      return undefined;
    }
    case 'integration.cloudDownload': {
      if (!data?.cloudDownload)
        throw new WorkflowExecutionError(
          'DATA_NOT_AVAILABLE',
          'cloud download integration is unavailable',
          node.id,
        );
      await data.cloudDownload({
        connection: requireString(params, 'connection', node),
        remotePath: requireString(params, 'remotePath', node),
        localPath: requireString(params, 'localPath', node),
        overwrite: params.overwrite !== false,
      });
      return undefined;
    }
    case 'integration.cloudList': {
      if (!data?.cloudList)
        throw new WorkflowExecutionError(
          'DATA_NOT_AVAILABLE',
          'cloud list integration is unavailable',
          node.id,
        );
      const output = optionalString(params, 'output') ?? 'cloudFiles';
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(output)) {
        throw new WorkflowExecutionError(
          'PARAMETER_MISSING',
          `node ${node.id} has an invalid output variable: ${output}`,
          node.id,
        );
      }
      const maxEntries = Number(params.maxEntries);
      const rows = await data.cloudList({
        connection: requireString(params, 'connection', node),
        remotePath: optionalString(params, 'remotePath') ?? '',
        maxEntries:
          Number.isFinite(maxEntries) && maxEntries > 0 ? Math.floor(maxEntries) : undefined,
      });
      return { [output]: rows };
    }
    case 'integration.cloudDelete': {
      if (!data?.cloudDelete)
        throw new WorkflowExecutionError(
          'DATA_NOT_AVAILABLE',
          'cloud delete integration is unavailable',
          node.id,
        );
      await data.cloudDelete({
        connection: requireString(params, 'connection', node),
        remotePath: requireString(params, 'remotePath', node),
        recursive: params.recursive === true,
      });
      return undefined;
    }
    case 'integration.sms': {
      if (!data?.sendSms)
        throw new WorkflowExecutionError(
          'DATA_NOT_AVAILABLE',
          'SMS integration is unavailable',
          node.id,
        );
      const templateParams =
        params.templateParams &&
        typeof params.templateParams === 'object' &&
        !Array.isArray(params.templateParams)
          ? (params.templateParams as Record<string, unknown>)
          : undefined;
      const result = await data.sendSms({
        connection: requireString(params, 'connection', node),
        phoneNumbers: requireStringArray(params, 'phoneNumbers', node),
        signName: requireString(params, 'signName', node),
        templateCode: requireString(params, 'templateCode', node),
        templateParams,
      });
      const output = optionalString(params, 'output');
      return output ? { [output]: result } : undefined;
    }
    case 'integration.voice': {
      if (!data?.sendVoice)
        throw new WorkflowExecutionError(
          'DATA_NOT_AVAILABLE',
          'voice notification integration is unavailable',
          node.id,
        );
      const templateParams =
        params.templateParams &&
        typeof params.templateParams === 'object' &&
        !Array.isArray(params.templateParams)
          ? (params.templateParams as Record<string, unknown>)
          : undefined;
      const playTimes = Number(params.playTimes);
      const result = await data.sendVoice({
        connection: requireString(params, 'connection', node),
        phoneNumbers: requireStringArray(params, 'phoneNumbers', node),
        templateCode: requireString(params, 'templateCode', node),
        templateParams,
        playTimes:
          Number.isFinite(playTimes) && playTimes > 0
            ? Math.min(3, Math.floor(playTimes))
            : undefined,
        calledShowNumber: optionalString(params, 'calledShowNumber'),
      });
      const output = optionalString(params, 'output');
      return output ? { [output]: result } : undefined;
    }
    case 'data.qr.generate': {
      if (!data?.generateQr)
        throw new WorkflowExecutionError(
          'DATA_NOT_AVAILABLE',
          'QR generation is unavailable',
          node.id,
        );
      const correction = optionalString(params, 'errorCorrection')?.toUpperCase() ?? 'M';
      if (!['L', 'M', 'Q', 'H'].includes(correction)) {
        throw new WorkflowExecutionError(
          'PARAMETER_MISSING',
          `node ${node.id} has an unsupported QR error correction level: ${correction}`,
          node.id,
        );
      }
      const size = Number(params.size);
      await data.generateQr({
        text: requireString(params, 'text', node),
        path: requireString(params, 'path', node),
        size: Number.isFinite(size) && size > 0 ? Math.floor(size) : undefined,
        errorCorrection: correction as 'L' | 'M' | 'Q' | 'H',
        overwrite: params.overwrite !== false,
      });
      return undefined;
    }
    case 'data.qr.decode': {
      if (!data?.decodeQr)
        throw new WorkflowExecutionError(
          'DATA_NOT_AVAILABLE',
          'QR decoding is unavailable',
          node.id,
        );
      const output = optionalString(params, 'output') ?? 'qrCodes';
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(output)) {
        throw new WorkflowExecutionError(
          'PARAMETER_MISSING',
          `node ${node.id} has an invalid output variable: ${output}`,
          node.id,
        );
      }
      const maxResults = Number(params.maxResults);
      const rows = await data.decodeQr({
        path: requireString(params, 'path', node),
        allowEmpty: params.allowEmpty === true,
        maxResults:
          Number.isFinite(maxResults) && maxResults > 0 ? Math.floor(maxResults) : undefined,
      });
      const firstText = Array.isArray(rows[0]) ? rows[0][1] : undefined;
      return {
        [output]: rows,
        [`${output}Text`]: typeof firstText === 'string' ? firstText : '',
      };
    }
    case 'integration.database': {
      if (!data?.queryDatabase)
        throw new WorkflowExecutionError(
          'DATA_NOT_AVAILABLE',
          'database integration is unavailable',
          node.id,
        );
      const driver = String(params.driver ?? 'sqlite');
      if (!['sqlite', 'sqlserver', 'mysql', 'postgres', 'oracle'].includes(driver)) {
        throw new WorkflowExecutionError(
          'PARAMETER_MISSING',
          `node ${node.id} has an unsupported database driver: ${driver}`,
          node.id,
        );
      }
      const result = await data.queryDatabase({
        driver: driver as 'sqlite' | 'sqlserver' | 'mysql' | 'postgres' | 'oracle',
        database: requireString(params, 'database', node),
        query: requireString(params, 'query', node),
        params: Array.isArray(params.params) ? params.params : undefined,
      });
      const output = optionalString(params, 'output');
      return output
        ? {
            [output]: result.rows,
            [`${output}Columns`]: result.columns,
            [`${output}Affected`]: result.affectedRows,
          }
        : undefined;
    }
    case 'integration.databaseExecute': {
      if (!data?.executeDatabase)
        throw new WorkflowExecutionError(
          'DATA_NOT_AVAILABLE',
          'database execute integration is unavailable',
          node.id,
        );
      const driver = String(params.driver ?? 'sqlite');
      if (!['sqlite', 'sqlserver', 'mysql', 'postgres', 'oracle'].includes(driver)) {
        throw new WorkflowExecutionError(
          'PARAMETER_MISSING',
          `node ${node.id} has an unsupported database driver: ${driver}`,
          node.id,
        );
      }
      const result = await data.executeDatabase({
        driver: driver as 'sqlite' | 'sqlserver' | 'mysql' | 'postgres' | 'oracle',
        database: requireString(params, 'database', node),
        query: requireString(params, 'query', node),
        params: Array.isArray(params.params) ? params.params : undefined,
      });
      const output = optionalString(params, 'output');
      return output
        ? {
            [output]: result.affectedRows,
            [`${output}Rows`]: result.rows,
            [`${output}Columns`]: result.columns,
          }
        : { affectedRows: result.affectedRows };
    }
    case 'integration.im': {
      if (!data?.sendIm)
        throw new WorkflowExecutionError(
          'DATA_NOT_AVAILABLE',
          'enterprise IM integration is unavailable',
          node.id,
        );
      const provider = optionalString(params, 'provider');
      if (provider && !['wecom', 'dingtalk', 'feishu'].includes(provider)) {
        throw new WorkflowExecutionError(
          'PARAMETER_MISSING',
          `node ${node.id} has an unsupported IM provider: ${provider}`,
          node.id,
        );
      }
      await data.sendIm({
        webhook: requireString(params, 'webhook', node),
        message: requireString(params, 'message', node),
        provider: provider as 'wecom' | 'dingtalk' | 'feishu' | undefined,
        title: optionalString(params, 'title'),
      });
      return undefined;
    }
    case 'human.rescue': {
      if (!human) {
        throw new WorkflowExecutionError(
          'HUMAN_REQUIRED',
          'human rescue is unavailable in this environment',
          node.id,
        );
      }
      const prompt = requireString(params, 'prompt', node);
      const title = optionalString(params, 'title');
      const source = (optionalString(params, 'source') ?? 'auto') as
        'auto' | 'browser' | 'desktop' | 'mobile';
      const screenshotPath =
        params.screenshot === false
          ? undefined
          : await captureHumanScreenshot(
              context.options.browser,
              context.options.desktop,
              context.options.mobile,
              context.options.screenshotDir,
              node.id,
              source,
            );
      const request: HumanConfirmationRequest = {
        prompt,
        nodeId: node.id,
        timeoutMs: timeoutFrom(params, node, 1800000),
        signal,
        ...(title ? { title } : {}),
        ...(screenshotPath ? { screenshotPath } : {}),
      };
      const mode = optionalString(params, 'mode') ?? 'wait';
      if (mode === 'input') {
        if (!human.input) {
          throw new WorkflowExecutionError(
            'HUMAN_REQUIRED',
            'human input is unavailable in this environment',
            node.id,
          );
        }
        const value = await human.input({
          ...request,
          defaultValue: optionalString(params, 'defaultValue'),
        });
        if (value === null) {
          throw new WorkflowExecutionError(
            'HUMAN_REQUIRED',
            `human rescue was cancelled or timed out: ${node.title ?? node.id}`,
            node.id,
          );
        }
        const output = optionalString(params, 'output') ?? 'humanInput';
        return { [output]: value };
      }
      const completed = human.wait ? await human.wait(request) : await human.confirm(request);
      if (!completed) {
        throw new WorkflowExecutionError(
          'HUMAN_REQUIRED',
          `human rescue was cancelled or timed out: ${node.title ?? node.id}`,
          node.id,
        );
      }
      return undefined;
    }
    case 'human.confirm': {
      if (!human) {
        throw new WorkflowExecutionError(
          'HUMAN_REQUIRED',
          'human confirmation is unavailable in this environment',
          node.id,
        );
      }
      const approved = await human.confirm({
        prompt: requireString(params, 'prompt', node),
        nodeId: node.id,
        timeoutMs: timeoutFrom(params, node, 300000),
        signal,
      });
      if (!approved) {
        throw new WorkflowExecutionError(
          'HUMAN_REQUIRED',
          `human confirmation was rejected or timed out: ${node.title ?? node.id}`,
          node.id,
        );
      }
      return undefined;
    }
    case 'human.wait': {
      if (!human) {
        throw new WorkflowExecutionError(
          'HUMAN_REQUIRED',
          'human wait is unavailable in this environment',
          node.id,
        );
      }
      const request = {
        prompt: requireString(params, 'prompt', node),
        nodeId: node.id,
        timeoutMs: timeoutFrom(params, node, 1800000),
        signal,
      };
      const completed = human.wait ? await human.wait(request) : await human.confirm(request);
      if (!completed) {
        throw new WorkflowExecutionError(
          'HUMAN_REQUIRED',
          `human wait was cancelled or timed out: ${node.title ?? node.id}`,
          node.id,
        );
      }
      return undefined;
    }
    case 'human.input': {
      if (!human?.input) {
        throw new WorkflowExecutionError(
          'HUMAN_REQUIRED',
          'human input is unavailable in this environment',
          node.id,
        );
      }
      const output = optionalString(params, 'output') ?? 'humanInput';
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(output)) {
        throw new WorkflowExecutionError(
          'PARAMETER_MISSING',
          `node ${node.id} has an invalid output variable: ${output}`,
          node.id,
        );
      }
      const value = await human.input({
        prompt: requireString(params, 'prompt', node),
        nodeId: node.id,
        timeoutMs: timeoutFrom(params, node, 300000),
        signal,
        defaultValue: optionalString(params, 'defaultValue'),
      });
      if (value === null) {
        throw new WorkflowExecutionError(
          'HUMAN_REQUIRED',
          `human input was cancelled or timed out: ${node.title ?? node.id}`,
          node.id,
        );
      }
      return { [output]: value };
    }
    case 'human.raise': {
      const message = requireString(params, 'message', node);
      const code = optionalString(params, 'code');
      throw new WorkflowExecutionError(
        'BUSINESS_ERROR',
        code ? `[${code}] ${message}` : message,
        node.id,
        code,
      );
    }
    case 'data.table': {
      const rows = params.rows;
      if (!Array.isArray(rows)) {
        throw new WorkflowExecutionError(
          'PARAMETER_MISSING',
          `node ${node.id} requires a table`,
          node.id,
        );
      }
      const table = rows.map((row) => (Array.isArray(row) ? [...row] : [row]));
      const operation = requireString(params, 'operation', node);
      const output = optionalString(params, 'output') ?? 'tableResult';
      if (operation === 'dedupe') {
        const columnIndex = Number(params.columnIndex);
        const keyOf = (row: unknown[]) =>
          Number.isInteger(columnIndex) && columnIndex >= 0
            ? JSON.stringify(row[columnIndex])
            : JSON.stringify(row);
        const seen = new Set<string>();
        const result = table.filter((row) => {
          const key = keyOf(row);
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });
        return { [output]: result };
      }
      if (operation === 'rename') {
        const columns = Array.isArray(params.columns)
          ? params.columns.filter((item): item is string => typeof item === 'string')
          : [];
        if (columns.length === 0) {
          throw new WorkflowExecutionError(
            'PARAMETER_MISSING',
            `node ${node.id} requires columns for rename`,
            node.id,
          );
        }
        const result = table.length > 0 ? [columns, ...table.slice(1)] : [columns];
        return { [output]: result };
      }
      if (operation === 'validate') {
        const columnIndex = Number(params.columnIndex);
        if (!Number.isInteger(columnIndex) || columnIndex < 0) {
          throw new WorkflowExecutionError(
            'PARAMETER_MISSING',
            `node ${node.id} requires a non-negative columnIndex`,
            node.id,
          );
        }
        const rule = String(params.rule ?? 'nonEmpty');
        const invalid = table.filter((row) => {
          const value = row[columnIndex];
          const text = textValue(value).trim();
          if (rule === 'nonEmpty') return text.length === 0;
          if (rule === 'number') return !Number.isFinite(Number(text));
          if (rule === 'date') return parseDateInput(value) === null;
          return false;
        });
        return {
          [output]: invalid,
          [`${output}Count`]: invalid.length,
        };
      }
      throw new WorkflowExecutionError(
        'PARAMETER_MISSING',
        `node ${node.id} has an unsupported table operation: ${operation}`,
        node.id,
      );
    }
    case 'data.join': {
      const left = tableRows(params.left, node, 'left');
      const right = tableRows(params.right, node, 'right');
      const leftKey = Number(requireParam(params, 'leftKey', node));
      const rightKey = Number(requireParam(params, 'rightKey', node));
      const joinType = params.joinType === 'left' ? 'left' : 'inner';
      const index = new Map<string, unknown[]>();
      for (const row of right) {
        const key = textValue(row[rightKey]);
        if (!index.has(key)) index.set(key, row);
      }
      const result: unknown[][] = [];
      for (const row of left) {
        const match = index.get(textValue(row[leftKey]));
        if (!match) {
          if (joinType === 'left') result.push([...row]);
          continue;
        }
        result.push([...row, ...match.filter((_, column) => column !== rightKey)]);
      }
      const output = optionalString(params, 'output') ?? 'tableResult';
      return { [output]: result };
    }
    case 'data.lookup': {
      const table = tableRows(params.table, node, 'main');
      const lookupTable = tableRows(params.lookupTable, node, 'lookup');
      const keyColumn = Number(requireParam(params, 'keyColumn', node));
      const lookupKeyColumn = Number(requireParam(params, 'lookupKeyColumn', node));
      const valueColumn = Number(requireParam(params, 'valueColumn', node));
      const index = new Map<string, unknown>();
      for (const row of lookupTable) {
        const key = textValue(row[lookupKeyColumn]);
        if (!index.has(key)) index.set(key, row[valueColumn] ?? null);
      }
      const result = table.map((row) => [...row, index.get(textValue(row[keyColumn])) ?? null]);
      const output = optionalString(params, 'output') ?? 'tableResult';
      return { [output]: result };
    }
    case 'data.group': {
      const table = tableRows(params.table, node, 'source');
      const groupColumn = Number(requireParam(params, 'groupColumn', node));
      const valueColumn = Number(params.valueColumn);
      const aggregate = String(params.aggregate ?? 'count');
      if (!['sum', 'count', 'avg', 'min', 'max'].includes(aggregate)) {
        throw new WorkflowExecutionError(
          'PARAMETER_MISSING',
          `node ${node.id} has an unsupported aggregation: ${aggregate}`,
          node.id,
        );
      }
      const groups = new Map<string, { value: unknown; values: number[]; count: number }>();
      for (const row of table) {
        const key = textValue(row[groupColumn]);
        const entry = groups.get(key) ?? { value: row[groupColumn], values: [], count: 0 };
        entry.count += 1;
        const numeric = Number(row[valueColumn]);
        if (Number.isFinite(numeric)) entry.values.push(numeric);
        groups.set(key, entry);
      }
      const result = Array.from(groups, ([, entry]) => {
        let value: unknown;
        if (aggregate === 'count') value = entry.count;
        else if (aggregate === 'sum') value = entry.values.reduce((total, item) => total + item, 0);
        else if (aggregate === 'avg')
          value = entry.values.length
            ? entry.values.reduce((total, item) => total + item, 0) / entry.values.length
            : 0;
        else if (aggregate === 'min')
          value = entry.values.length ? Math.min(...entry.values) : null;
        else value = entry.values.length ? Math.max(...entry.values) : null;
        return [entry.value, value];
      });
      const output = optionalString(params, 'output') ?? 'tableResult';
      return { [output]: result };
    }
    case 'data.filter': {
      const table = tableRows(params.table, node, 'source');
      const columnIndex = Number(requireParam(params, 'columnIndex', node));
      const compare = String(params.compare ?? 'equals') as
        | 'equals'
        | 'notEquals'
        | 'contains'
        | 'notContains'
        | 'gt'
        | 'lt'
        | 'gte'
        | 'lte'
        | 'empty'
        | 'notEmpty';
      if (
        ![
          'equals',
          'notEquals',
          'contains',
          'notContains',
          'gt',
          'lt',
          'gte',
          'lte',
          'empty',
          'notEmpty',
        ].includes(compare)
      ) {
        throw new WorkflowExecutionError(
          'PARAMETER_MISSING',
          `node ${node.id} has an unsupported comparison: ${compare}`,
          node.id,
        );
      }
      const expected = optionalString(params, 'value') ?? '';
      const result = table.filter((row) => compareTableValue(row[columnIndex], expected, compare));
      const output = optionalString(params, 'output') ?? 'tableResult';
      return { [output]: result };
    }
    case 'data.sort': {
      const table = tableRows(params.table, node, 'source');
      const columnIndex = Number(requireParam(params, 'columnIndex', node));
      const descending = params.descending === true;
      const sorted = table
        .map((row, index) => ({ row, index }))
        .sort((left, right) => {
          const a = left.row[columnIndex];
          const b = right.row[columnIndex];
          const aNumber = Number(a);
          const bNumber = Number(b);
          const order =
            Number.isFinite(aNumber) && Number.isFinite(bNumber)
              ? aNumber - bNumber
              : textValue(a).localeCompare(textValue(b));
          if (order === 0) return left.index - right.index;
          return descending ? -order : order;
        })
        .map((item) => item.row);
      const output = optionalString(params, 'output') ?? 'tableResult';
      return { [output]: sorted };
    }
    case 'data.deleteRows': {
      const table = tableRows(params.table, node, 'source');
      const startRow = Number(requireParam(params, 'startRow', node));
      const count = Number(requireParam(params, 'count', node));
      if (!Number.isInteger(startRow) || startRow < 1) {
        throw new WorkflowExecutionError(
          'PARAMETER_MISSING',
          `node ${node.id} requires a one-based startRow`,
          node.id,
        );
      }
      if (!Number.isInteger(count) || count < 1) {
        throw new WorkflowExecutionError(
          'PARAMETER_MISSING',
          `node ${node.id} requires a positive row count`,
          node.id,
        );
      }
      const result = table.filter(
        (_, index) => index < startRow - 1 || index >= startRow - 1 + count,
      );
      const output = optionalString(params, 'output') ?? 'tableResult';
      return { [output]: result };
    }
    case 'data.updateCell': {
      const table = tableRows(params.table, node, 'source');
      const row = Number(requireParam(params, 'row', node));
      const columnIndex = Number(requireParam(params, 'columnIndex', node));
      if (!Number.isInteger(row) || row < 1) {
        throw new WorkflowExecutionError(
          'PARAMETER_MISSING',
          `node ${node.id} requires a one-based row`,
          node.id,
        );
      }
      if (!Number.isInteger(columnIndex) || columnIndex < 0) {
        throw new WorkflowExecutionError(
          'PARAMETER_MISSING',
          `node ${node.id} requires a zero-based columnIndex`,
          node.id,
        );
      }
      const result = table.map((item) => [...item]);
      const target = result[row - 1];
      if (!target) {
        throw new WorkflowExecutionError(
          'PARAMETER_MISSING',
          `node ${node.id} row ${row} is out of range`,
          node.id,
        );
      }
      while (target.length <= columnIndex) target.push('');
      target[columnIndex] = params.value ?? '';
      const output = optionalString(params, 'output') ?? 'tableResult';
      return { [output]: result };
    }
    case 'data.merge': {
      const table = tableRows(params.table, node, 'first');
      const other = tableRows(params.otherTable, node, 'second');
      const output = optionalString(params, 'output') ?? 'tableResult';
      return { [output]: [...table, ...other] };
    }
    case 'data.xmlGet': {
      if (!data?.xmlGet)
        throw new WorkflowExecutionError(
          'DATA_NOT_AVAILABLE',
          'XML reading is unavailable',
          node.id,
        );
      const value = await data.xmlGet({
        source: requireString(params, 'source', node),
        path: optionalString(params, 'path'),
      });
      const output = optionalString(params, 'output') ?? 'xmlValue';
      return { [output]: value };
    }
    case 'logic.json': {
      const operation = requireString(params, 'operation', node);
      const parse = (): unknown => {
        if (typeof params.text !== 'string') return params.text;
        const text = params.text.trim();
        if (!text) return undefined;
        try {
          return JSON.parse(text);
        } catch (error) {
          throw new WorkflowExecutionError(
            'DATA_FORMAT_ERROR',
            `invalid JSON input: ${error instanceof Error ? error.message : String(error)}`,
            node.id,
          );
        }
      };
      const path = optionalString(params, 'path') ?? '';
      let result: unknown;
      switch (operation) {
        case 'parse':
          result = parse();
          break;
        case 'stringify':
          result = JSON.stringify(parse(), null, 2);
          break;
        case 'get':
          result = readJsonPath(parse(), path);
          break;
        case 'set': {
          const root = parse();
          result = writeJsonPath(
            root !== null && typeof root === 'object' ? structuredClone(root) : {},
            path,
            parseOptionalJson(params.value),
          );
          break;
        }
        case 'keys': {
          const target = path ? readJsonPath(parse(), path) : parse();
          result =
            target !== null && typeof target === 'object' && !Array.isArray(target)
              ? Object.keys(target)
              : [];
          break;
        }
        case 'length': {
          const target = path ? readJsonPath(parse(), path) : parse();
          result =
            Array.isArray(target) || typeof target === 'string'
              ? target.length
              : target !== null && typeof target === 'object'
                ? Object.keys(target).length
                : 0;
          break;
        }
        case 'has':
          result = readJsonPath(parse(), path) !== undefined;
          break;
        default:
          throw new WorkflowExecutionError(
            'PARAMETER_MISSING',
            `node ${node.id} has an unsupported JSON operation: ${operation}`,
            node.id,
          );
      }
      const output = optionalString(params, 'output') ?? 'jsonResult';
      return { [output]: result };
    }
    case 'logic.array': {
      const operation = requireString(params, 'operation', node);
      const items = parseArrayValue(params.value);
      let result: unknown;
      switch (operation) {
        case 'length':
          result = items.length;
          break;
        case 'get':
          result = items[Math.max(0, Number(params.index) || 0)];
          break;
        case 'join':
          result = items.map(textValue).join(textValue(params.separator) || ',');
          break;
        case 'slice': {
          const start = Number(params.start) || 0;
          const end = Number(params.end);
          result = Number.isFinite(end) ? items.slice(start, end) : items.slice(start);
          break;
        }
        case 'append':
          result = [...items, parseOptionalJson(params.item)];
          break;
        case 'reverse':
          result = [...items].reverse();
          break;
        case 'distinct':
          result = Array.from(new Set(items.map((item) => JSON.stringify(item)))).map(
            (item) => JSON.parse(item) as unknown,
          );
          break;
        case 'sort':
          result = [...items].sort((left, right) =>
            typeof left === 'number' && typeof right === 'number'
              ? left - right
              : textValue(left).localeCompare(textValue(right)),
          );
          break;
        case 'contains':
          result = items.some(
            (item) => JSON.stringify(item) === JSON.stringify(parseOptionalJson(params.item)),
          );
          break;
        case 'indexOf':
          result = items.findIndex(
            (item) => JSON.stringify(item) === JSON.stringify(parseOptionalJson(params.item)),
          );
          break;
        case 'sum':
          result = items.reduce<number>((total, item) => total + (Number(item) || 0), 0);
          break;
        default:
          throw new WorkflowExecutionError(
            'PARAMETER_MISSING',
            `node ${node.id} has an unsupported array operation: ${operation}`,
            node.id,
          );
      }
      const output = optionalString(params, 'output') ?? 'arrayResult';
      return { [output]: result };
    }
    case 'logic.waitUntil': {
      const condition = requireString(node.params ?? {}, 'condition', node);
      const timeoutMs = timeoutFrom(params, node, 30000);
      const intervalMs = Math.max(50, Number(params.intervalMs) || 500);
      const deadline = Date.now() + timeoutMs;
      while (!evaluateCondition(condition, variables)) {
        if (context.options.signal?.aborted) {
          throw new WorkflowExecutionError('CANCELLED', 'workflow cancelled', node.id);
        }
        if (Date.now() > deadline) {
          throw new WorkflowExecutionError(
            'TIMEOUT',
            `condition did not become true within ${timeoutMs}ms: ${condition}`,
            node.id,
          );
        }
        await sleep(intervalMs);
      }
      return undefined;
    }
    case 'logic.string': {
      const operation = requireString(params, 'operation', node);
      const raw = textValue(params.value);
      let result: unknown;
      switch (operation) {
        case 'trim':
          result = raw.trim();
          break;
        case 'upper':
          result = raw.toUpperCase();
          break;
        case 'lower':
          result = raw.toLowerCase();
          break;
        case 'length':
          result = raw.length;
          break;
        case 'contains':
          result = raw.includes(textValue(params.find));
          break;
        case 'replace': {
          const find = textValue(params.find);
          result = find ? raw.split(find).join(textValue(params.replace)) : raw;
          break;
        }
        case 'substring': {
          const start = Math.max(0, Number(params.start) || 0);
          const length = Number(params.length);
          result =
            Number.isFinite(length) && length >= 0
              ? raw.slice(start, start + length)
              : raw.slice(start);
          break;
        }
        case 'split':
          result = raw.split(textValue(params.separator) || ',');
          break;
        case 'join':
          result = Array.isArray(params.value)
            ? params.value.map(textValue).join(textValue(params.separator) || ',')
            : raw;
          break;
        case 'regexExtract':
        case 'regexMatch':
        case 'regexMatchAll':
        case 'regexReplace': {
          try {
            const flags =
              operation === 'regexMatchAll' || operation === 'regexReplace'
                ? `${textValue(params.flags) || ''}g`
                : textValue(params.flags);
            const pattern = new RegExp(textValue(params.pattern), flags);
            if (operation === 'regexMatch') {
              result = pattern.test(raw);
            } else if (operation === 'regexReplace') {
              result = raw.replace(pattern, textValue(params.replace));
            } else if (operation === 'regexMatchAll') {
              result = Array.from(raw.matchAll(pattern), (match) => match[0]);
            } else {
              const match = pattern.exec(raw);
              const group = Math.max(0, Number(params.group) || 0);
              result = match ? (match[group] ?? null) : null;
            }
          } catch (error) {
            throw new WorkflowExecutionError(
              'CONDITION_ERROR',
              `invalid regular expression: ${
                error instanceof Error ? error.message : String(error)
              }`,
              node.id,
            );
          }
          break;
        }
        default:
          throw new WorkflowExecutionError(
            'PARAMETER_MISSING',
            `node ${node.id} has an unsupported string operation: ${operation}`,
            node.id,
          );
      }
      const output = optionalString(params, 'output') ?? 'textResult';
      return { [output]: result };
    }
    case 'logic.number': {
      const operation = requireString(params, 'operation', node);
      const numbers = numberList(params.value);
      const first = numbers[0] ?? 0;
      let result: number;
      if (operation === 'round') {
        const digits = Math.min(10, Math.max(0, Number(params.digits) || 0));
        const factor = 10 ** digits;
        result = Math.round(first * factor) / factor;
      } else if (operation === 'floor') {
        result = Math.floor(first);
      } else if (operation === 'ceil') {
        result = Math.ceil(first);
      } else if (operation === 'abs') {
        result = Math.abs(first);
      } else if (operation === 'sum') {
        result = numbers.reduce((total, item) => total + item, 0);
      } else if (operation === 'percent') {
        result = first / 100;
      } else {
        throw new WorkflowExecutionError(
          'PARAMETER_MISSING',
          `node ${node.id} has an unsupported number operation: ${operation}`,
          node.id,
        );
      }
      const output = optionalString(params, 'output') ?? 'numberResult';
      return { [output]: result };
    }
    case 'logic.date': {
      const operation = requireString(params, 'operation', node);
      let date = parseDateInput(params.value);
      if (operation === 'now') {
        date = new Date();
      }
      if (!date) {
        throw new WorkflowExecutionError(
          'DATA_FORMAT_ERROR',
          `node ${node.id} requires a valid date`,
          node.id,
        );
      }
      let result: unknown;
      if (operation === 'format') {
        result = formatDateValue(date, textValue(params.format) || 'YYYY-MM-DD HH:mm:ss');
      } else if (operation === 'addDays') {
        const amount = Number(params.amount) || 0;
        const next = new Date(date.getTime());
        next.setDate(next.getDate() + amount);
        result = formatDateValue(next, textValue(params.format) || 'YYYY-MM-DD HH:mm:ss');
      } else if (operation === 'diffDays') {
        const other = parseDateInput(params.other);
        if (!other) {
          throw new WorkflowExecutionError(
            'DATA_FORMAT_ERROR',
            `node ${node.id} requires a valid comparison date`,
            node.id,
          );
        }
        result = Math.round((date.getTime() - other.getTime()) / 86400000);
      } else if (operation === 'now') {
        result = formatDateValue(date, textValue(params.format) || 'YYYY-MM-DD HH:mm:ss');
      } else {
        throw new WorkflowExecutionError(
          'PARAMETER_MISSING',
          `node ${node.id} has an unsupported date operation: ${operation}`,
          node.id,
        );
      }
      const output = optionalString(params, 'output') ?? 'dateResult';
      return { [output]: result };
    }
    case 'logic.jsonGet': {
      let parsed: unknown = params.json;
      if (typeof parsed === 'string') {
        try {
          parsed = JSON.parse(parsed);
        } catch {
          throw new WorkflowExecutionError(
            'DATA_FORMAT_ERROR',
            `node ${node.id} requires valid JSON`,
            node.id,
          );
        }
      }
      const output = optionalString(params, 'output') ?? 'jsonValue';
      return { [output]: jsonPathGet(parsed, optionalString(params, 'path') ?? '') };
    }
    case 'logic.stop': {
      throw new WorkflowStopSignal(optionalString(params, 'message'));
    }
    case 'logic.break': {
      throw new LoopBreakSignal();
    }
    case 'logic.continue': {
      throw new LoopContinueSignal();
    }
    case 'logic.assert': {
      const condition = requireString(node.params ?? {}, 'condition', node);
      if (!evaluateCondition(condition, variables)) {
        throw new WorkflowExecutionError(
          'CONDITION_ERROR',
          optionalString(params, 'message') ?? `assertion failed: ${condition}`,
          node.id,
        );
      }
      return undefined;
    }
    case 'logic.throw': {
      throw new WorkflowExecutionError(
        'BUSINESS_ERROR',
        requireString(params, 'message', node),
        node.id,
        optionalString(params, 'code'),
      );
    }
    case 'logic.parallel': {
      const workflowIds = requireStringArray(params, 'workflows', node);
      const callStack = context.options.callStack ?? [];
      for (const workflowId of workflowIds) {
        if (callStack.includes(workflowId)) {
          throw new WorkflowExecutionError(
            'CIRCULAR_REFERENCE',
            `subflow cycle detected: ${[...callStack, workflowId].join(' -> ')}`,
            node.id,
          );
        }
      }
      const inputs =
        params.inputs && typeof params.inputs === 'object' && !Array.isArray(params.inputs)
          ? (params.inputs as Record<string, unknown>)
          : {};
      const branches = await Promise.all(
        workflowIds.map(async (workflowId) => {
          const child = context.options.subworkflows?.[workflowId];
          if (!child) {
            return {
              workflowId,
              status: 'failed' as const,
              durationMs: 0,
              steps: [] as StepResult[],
              error: {
                code: 'UNSUPPORTED_NODE' as const,
                message: `subflow is unavailable: ${workflowId}`,
              },
            };
          }
          const started = Date.now();
          try {
            const result = await runWorkflow(child, {
              ...context.options,
              initialVariables: inputs,
              logger: context.logger.child({ subflowId: workflowId }),
            });
            context.subflowSnapshots.set(workflowId, child);
            for (const [id, workflow] of Object.entries(result.subworkflows ?? {})) {
              context.subflowSnapshots.set(id, workflow);
            }
            return {
              workflowId,
              status: result.status,
              durationMs: Date.now() - started,
              steps: result.steps,
              variables: result.variables,
              error: result.error,
            };
          } catch (error) {
            return {
              workflowId,
              status: 'failed' as const,
              durationMs: Date.now() - started,
              steps: [] as StepResult[],
              error: {
                code: 'UNKNOWN' as const,
                message: error instanceof Error ? error.message : String(error),
              },
            };
          }
        }),
      );
      context.subStepsByNode.set(
        node.id,
        branches.flatMap((branch) => branch.steps),
      );
      const output = optionalString(params, 'output') ?? 'parallelResults';
      const summaries = branches.map((branch) => ({
        workflowId: branch.workflowId,
        status: branch.status,
        durationMs: branch.durationMs,
        variables: 'variables' in branch ? branch.variables : undefined,
        error: branch.error,
      }));
      if (params.failFast !== false) {
        const failed = branches.find((branch) => branch.status === 'failed');
        if (failed) {
          throw new WorkflowExecutionError(
            (failed.error?.code as ExecutionErrorCode) ?? 'UNKNOWN',
            `parallel subflow ${failed.workflowId} failed: ${failed.error?.message ?? 'unknown error'}`,
            node.id,
          );
        }
      }
      return { [output]: summaries };
    }
    case 'logic.retry': {
      const workflowId = requireString(params, 'workflowId', node);
      const callStack = context.options.callStack ?? [];
      if (callStack.includes(workflowId)) {
        throw new WorkflowExecutionError(
          'CIRCULAR_REFERENCE',
          `subflow cycle detected: ${[...callStack, workflowId].join(' -> ')}`,
          node.id,
        );
      }
      const child = context.options.subworkflows?.[workflowId];
      if (!child) {
        throw new WorkflowExecutionError(
          'UNSUPPORTED_NODE',
          `subflow is unavailable: ${workflowId}`,
          node.id,
        );
      }
      const inputs =
        params.inputs && typeof params.inputs === 'object' && !Array.isArray(params.inputs)
          ? (params.inputs as Record<string, unknown>)
          : {};
      const attempts = Math.min(10, Math.max(1, Number(params.attempts) || 3));
      const delayMs = Math.max(0, Number(params.delayMs) || 0);
      let lastResult: Awaited<ReturnType<typeof runWorkflow>> | undefined;
      const collectedSteps: StepResult[] = [];
      for (let attempt = 1; attempt <= attempts; attempt += 1) {
        lastResult = await runWorkflow(child, {
          ...context.options,
          initialVariables: inputs,
          logger: context.logger.child({ subflowId: workflowId, attempt }),
        });
        collectedSteps.push(...lastResult.steps);
        context.subflowSnapshots.set(workflowId, child);
        for (const [id, workflow] of Object.entries(lastResult.subworkflows ?? {})) {
          context.subflowSnapshots.set(id, workflow);
        }
        if (lastResult.status === 'success') break;
        if (attempt < attempts && delayMs > 0) await sleep(delayMs);
      }
      context.subStepsByNode.set(node.id, collectedSteps);
      if (!lastResult || lastResult.status === 'failed') {
        throw new WorkflowExecutionError(
          lastResult?.error?.code ?? 'UNKNOWN',
          `subflow ${workflowId} failed after ${attempts} attempts: ${
            lastResult?.error?.message ?? 'unknown error'
          }`,
          node.id,
          lastResult?.error?.businessCode,
        );
      }
      const requestedOutputs = Array.isArray(params.outputs) ? params.outputs : [];
      const values: Record<string, unknown> = {};
      for (const name of requestedOutputs) {
        if (
          typeof name === 'string' &&
          /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) &&
          name in lastResult.variables
        ) {
          values[name] = lastResult.variables[name];
        }
      }
      return Object.keys(values).length > 0 ? values : undefined;
    }
    case 'logic.subflow': {
      const workflowId = requireString(params, 'workflowId', node);
      const callStack = context.options.callStack ?? [];
      if (callStack.includes(workflowId)) {
        throw new WorkflowExecutionError(
          'CIRCULAR_REFERENCE',
          `subflow cycle detected: ${[...callStack, workflowId].join(' -> ')}`,
          node.id,
        );
      }
      const child = context.options.subworkflows?.[workflowId];
      if (!child) {
        throw new WorkflowExecutionError(
          'UNSUPPORTED_NODE',
          `subflow is unavailable: ${workflowId}`,
          node.id,
        );
      }
      const inputs =
        params.inputs && typeof params.inputs === 'object' && !Array.isArray(params.inputs)
          ? (params.inputs as Record<string, unknown>)
          : {};
      const childResult = await runWorkflow(child, {
        ...context.options,
        initialVariables: inputs,
        logger: context.logger.child({ subflowId: workflowId }),
      });
      context.subStepsByNode.set(node.id, childResult.steps);
      context.subflowSnapshots.set(workflowId, child);
      for (const [id, workflow] of Object.entries(childResult.subworkflows ?? {})) {
        context.subflowSnapshots.set(id, workflow);
      }
      if (childResult.status === 'failed') {
        throw new WorkflowExecutionError(
          childResult.error?.code ?? 'UNKNOWN',
          `subflow ${workflowId} failed: ${childResult.error?.message ?? 'unknown error'}`,
          node.id,
          childResult.error?.businessCode,
        );
      }
      const requestedOutputs = Array.isArray(params.outputs) ? params.outputs : [];
      const values: Record<string, unknown> = {};
      for (const name of requestedOutputs) {
        if (
          typeof name === 'string' &&
          /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) &&
          name in childResult.variables
        ) {
          values[name] = childResult.variables[name];
        }
      }
      return Object.keys(values).length > 0 ? values : undefined;
    }
    case 'logic.if': {
      const condition = requireString(node.params ?? {}, 'condition', node);
      variables.__lastCondition = evaluateCondition(condition, variables);
      return { __lastCondition: variables.__lastCondition };
    }
    case 'logic.switch': {
      const rawExpression = requireParam(params, 'expression', node);
      const cases = requireStringArray(params, 'cases', node);
      const matched = cases.findIndex((item) => item === String(rawExpression));
      variables.__switchValue = rawExpression;
      variables.__switchCase = matched;
      return { __switchValue: rawExpression, __switchCase: matched };
    }
    case 'logic.setVariable': {
      const name = requireString(params, 'name', node);
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
        throw new WorkflowExecutionError(
          'PARAMETER_MISSING',
          `node ${node.id} has an invalid variable name: ${name}`,
          node.id,
        );
      }
      if (!('value' in params)) {
        throw new WorkflowExecutionError(
          'PARAMETER_MISSING',
          `node ${node.id} requires a value`,
          node.id,
        );
      }
      return { [name]: params.value };
    }
    case 'logic.wait': {
      if (typeof params.ms === 'number') {
        await sleep(params.ms);
        return undefined;
      }
      if (typeof params.until === 'string') {
        if (!evaluateCondition(params.until, variables)) {
          throw new WorkflowExecutionError(
            'CONDITION_ERROR',
            `logic.wait until condition is not met: ${params.until}`,
            node.id,
          );
        }
        return undefined;
      }
      throw new WorkflowExecutionError(
        'PARAMETER_MISSING',
        `node ${node.id} requires ms or until`,
        node.id,
      );
    }
    case 'logic.forEach':
      throw new WorkflowExecutionError(
        'UNSUPPORTED_NODE',
        'logic.forEach is not supported in M1',
        node.id,
      );
    default:
      throw new WorkflowExecutionError(
        'UNSUPPORTED_NODE',
        `node type is not supported in M1: ${node.type}`,
        node.id,
      );
  }
}

interface NodeExecution {
  values?: Record<string, unknown>;
  attempts: number;
  error?: unknown;
}

async function executeNode(
  node: WorkflowNode,
  variables: Record<string, unknown>,
  options: EngineOptions,
  logger: Logger,
  subStepsByNode: Map<string, StepResult[]>,
  subflowSnapshots: Map<string, Workflow>,
  secretNames: Set<string>,
): Promise<NodeExecution> {
  const resolvedParams = resolveValue(node.params ?? {}, variables) as Record<string, unknown>;
  const attempts = Math.max(0, node.retry ?? 0) + 1;
  let lastError: unknown;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const values = await withTimeout(
        dispatchNode(node, resolvedParams, {
          browser: options.browser,
          desktop: options.desktop,
          mobile: options.mobile,
          data: options.data,
          ai: options.ai,
          script: options.script,
          plugin: options.plugin,
          connector: options.connector,
          human: options.human,
          signal: options.signal,
          variables,
          secretNames,
          options,
          logger,
          subStepsByNode,
          subflowSnapshots,
        }),
        node.timeoutMs,
        node.id,
      );
      return { values, attempts: attempt };
    } catch (error) {
      if (error instanceof WorkflowStopSignal || isLoopSignal(error)) {
        throw error;
      }
      lastError = error;
      logger.warn('workflow step attempt failed', {
        nodeId: node.id,
        nodeType: node.type,
        attempt,
        error: error instanceof Error ? error.message : String(error),
      });
      if (attempt < attempts && node.retryDelayMs && node.retryDelayMs > 0) {
        await sleep(node.retryDelayMs);
      }
    }
  }

  const onError = node.onError ?? (node.continueOnError ? 'continue' : 'stop');
  if (onError === 'continue' || onError === 'skip') {
    return { attempts, error: lastError };
  }
  throw lastError;
}

interface RunState {
  workflowId: string;
  nodes: Map<string, WorkflowNode>;
  edgesByFrom: Map<string, WorkflowEdge[]>;
  bodyMembers: Set<string>;
  options: EngineOptions;
  logger: Logger;
  steps: StepResult[];
  variables: Record<string, unknown>;
  stepCount: number;
  subStepsByNode: Map<string, StepResult[]>;
  subflowSnapshots: Map<string, Workflow>;
  secretNames: Set<string>;
}

function chooseNextNode(
  node: WorkflowNode,
  state: RunState,
  scope?: ReadonlySet<string>,
): string | undefined {
  const edges = state.edgesByFrom.get(node.id) ?? [];
  for (const edge of edges) {
    if (scope && !scope.has(edge.to)) {
      continue;
    }
    // A loop body is entered only through its container, never by a top-level edge.
    if (!scope && state.bodyMembers.has(edge.to)) {
      continue;
    }
    if (!edge.condition) {
      return edge.to;
    }
    if (evaluateCondition(edge.condition, state.variables)) {
      return edge.to;
    }
  }
  return undefined;
}

function snapshotVariables(
  names: Iterable<string>,
  variables: Record<string, unknown>,
): Map<string, { present: boolean; value?: unknown }> {
  const snapshot = new Map<string, { present: boolean; value?: unknown }>();
  for (const name of names) {
    snapshot.set(
      name,
      name in variables ? { present: true, value: variables[name] } : { present: false },
    );
  }
  return snapshot;
}

function restoreVariables(
  snapshot: Map<string, { present: boolean; value?: unknown }>,
  variables: Record<string, unknown>,
): void {
  for (const [name, entry] of snapshot) {
    if (entry.present) {
      variables[name] = entry.value;
    } else {
      delete variables[name];
    }
  }
}

function itemLocals(itemVariable: string, indexVariable: string, item: unknown, index: number) {
  const locals: Record<string, unknown> = {
    [itemVariable]: item,
    [indexVariable]: index + 1,
  };

  if (Array.isArray(item)) {
    item.forEach((cell, cellIndex) => {
      locals[`${itemVariable}_${cellIndex + 1}`] = cell;
    });
  } else if (item !== null && typeof item === 'object') {
    for (const [key, value] of Object.entries(item)) {
      if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
        locals[`${itemVariable}_${key}`] = value;
      }
    }
  }

  return locals;
}

async function executeForEach(state: RunState, node: WorkflowNode): Promise<void> {
  const resolvedParams = resolveValue(node.params ?? {}, state.variables) as Record<
    string,
    unknown
  >;
  const items = requireParam(resolvedParams, 'items', node);
  if (!Array.isArray(items)) {
    throw new WorkflowExecutionError(
      'DATA_FORMAT_ERROR',
      `node ${node.id} requires an array for logic.forEach items`,
      node.id,
    );
  }

  const body = node.body ?? [];
  if (body.length === 0) {
    return;
  }

  const itemVariable = optionalString(resolvedParams, 'itemVariable') ?? 'item';
  const indexVariable = optionalString(resolvedParams, 'indexVariable') ?? `${itemVariable}Index`;
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(itemVariable)) {
    throw new WorkflowExecutionError(
      'PARAMETER_MISSING',
      `node ${node.id} has an invalid itemVariable: ${itemVariable}`,
      node.id,
    );
  }
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(indexVariable)) {
    throw new WorkflowExecutionError(
      'PARAMETER_MISSING',
      `node ${node.id} has an invalid indexVariable: ${indexVariable}`,
      node.id,
    );
  }
  if (items.length > 10000) {
    throw new WorkflowExecutionError(
      'DATA_FORMAT_ERROR',
      `node ${node.id} loop has too many items: ${items.length}`,
      node.id,
    );
  }

  const bodyScope = new Set(body);
  const localNames = new Set<string>([itemVariable, indexVariable]);
  const snapshot = snapshotVariables(
    [...localNames, ...items.flatMap((_, index) => [`${itemVariable}_${index + 1}`])],
    state.variables,
  );

  try {
    for (let index = 0; index < items.length; index += 1) {
      if (state.options.signal?.aborted) {
        throw new WorkflowExecutionError('CANCELLED', 'workflow cancelled', node.id);
      }
      for (const [name, value] of Object.entries(
        itemLocals(itemVariable, indexVariable, items[index], index),
      )) {
        if (!snapshot.has(name)) {
          snapshot.set(
            name,
            name in state.variables
              ? { present: true, value: state.variables[name] }
              : { present: false },
          );
        }
        state.variables[name] = value;
      }

      try {
        const failure = await runFlow(state, body[0]!, bodyScope);
        if (failure) {
          throw new WorkflowExecutionError(failure.code, failure.message, node.id);
        }
      } catch (error) {
        if (error instanceof LoopContinueSignal) {
          continue;
        }
        if (error instanceof LoopBreakSignal) {
          break;
        }
        throw error;
      }
    }
  } finally {
    restoreVariables(snapshot, state.variables);
  }
}

async function executeWhile(state: RunState, node: WorkflowNode): Promise<void> {
  const body = node.body ?? [];
  if (body.length === 0) {
    return;
  }
  const resolvedParams = resolveValue(node.params ?? {}, state.variables) as Record<
    string,
    unknown
  >;
  const condition = requireString(node.params ?? {}, 'condition', node);
  const requestedMax = Number(resolvedParams.maxIterations);
  const maxIterations =
    Number.isFinite(requestedMax) && requestedMax > 0
      ? Math.min(10000, Math.floor(requestedMax))
      : 1000;
  const bodyScope = new Set(body);

  for (let iteration = 0; iteration < maxIterations; iteration += 1) {
    if (state.options.signal?.aborted) {
      throw new WorkflowExecutionError('CANCELLED', 'workflow cancelled', node.id);
    }
    if (!evaluateCondition(condition, state.variables)) {
      return;
    }
    try {
      const failure = await runFlow(state, body[0]!, bodyScope);
      if (failure) {
        throw new WorkflowExecutionError(failure.code, failure.message, node.id);
      }
    } catch (error) {
      if (error instanceof LoopContinueSignal) {
        continue;
      }
      if (error instanceof LoopBreakSignal) {
        return;
      }
      throw error;
    }
  }

  throw new WorkflowExecutionError(
    'CONDITION_ERROR',
    `while loop exceeded ${maxIterations} iterations`,
    node.id,
  );
}

async function executeTry(
  state: RunState,
  node: WorkflowNode,
): Promise<ExecutionErrorInfo | undefined> {
  const tryBody = node.body ?? [];
  const catchBody = node.catchBody ?? [];
  const finallyBody = node.finallyBody ?? [];
  let failure: ExecutionErrorInfo | undefined;
  let thrown: unknown;

  try {
    if (tryBody.length > 0) {
      failure = await runFlow(state, tryBody[0]!, new Set(tryBody));
    }

    if (failure) {
      state.variables.__lastError = failure;
      state.variables.__lastErrorMessage = failure.message;
      state.variables.__lastErrorCode = failure.code;
      state.variables.__lastErrorNode = failure.nodeId;
      if (catchBody.length > 0) {
        const catchFailure = await runFlow(state, catchBody[0]!, new Set(catchBody));
        failure = catchFailure ?? undefined;
      }
    }
  } catch (error) {
    thrown = error;
  }

  if (finallyBody.length > 0) {
    const finallyFailure = await runFlow(state, finallyBody[0]!, new Set(finallyBody));
    if (finallyFailure) {
      failure = finallyFailure;
    }
  }

  if (thrown) {
    throw thrown;
  }

  return failure;
}

function stepResult(node: WorkflowNode, status: StepStatus, durationMs: number): StepResult {
  return {
    nodeId: node.id,
    nodeType: node.type,
    title: node.title,
    status,
    attempts: 1,
    durationMs,
  };
}

function reportProgress(state: RunState, event: RunProgressEvent): void {
  try {
    state.options.onProgress?.(event);
  } catch {
    state.logger.warn('workflow progress callback failed', { nodeId: event.nodeId });
  }
}

function startStepProgress(state: RunState, node: WorkflowNode): void {
  reportProgress(state, {
    type: 'step-start',
    workflowId: state.workflowId,
    nodeId: node.id,
    nodeType: node.type,
    title: node.title,
    status: 'running',
    variables: progressVariables(state),
  });
}

function finishStepProgress(state: RunState, step: StepResult): void {
  reportProgress(state, {
    type: 'step-finish',
    workflowId: state.workflowId,
    nodeId: step.nodeId,
    nodeType: step.nodeType,
    title: step.title,
    status: step.status,
    durationMs: step.durationMs,
    error: step.error,
    variables: progressVariables(state),
  });
}

function progressVariables(state: RunState): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(state.variables).map(([name, value]) => [
      name,
      state.secretNames.has(name) ? '[REDACTED]' : value,
    ]),
  );
}

async function runFlow(
  state: RunState,
  startId: string | undefined,
  scope?: ReadonlySet<string>,
): Promise<ExecutionErrorInfo | undefined> {
  let currentId = startId;

  while (currentId) {
    if (scope && !scope.has(currentId)) {
      return undefined;
    }
    if (state.stepCount >= 100000) {
      throw new WorkflowExecutionError('UNKNOWN', 'workflow exceeded 100000 steps');
    }
    state.stepCount += 1;
    if (state.options.signal?.aborted) {
      throw new WorkflowExecutionError('CANCELLED', 'workflow cancelled');
    }

    const node = state.nodes.get(currentId);
    if (!node) {
      throw new WorkflowExecutionError('UNKNOWN', `node not found: ${currentId}`);
    }

    if (node.runIf && !evaluateCondition(node.runIf, state.variables)) {
      const skipped = stepResult(node, 'skipped', 0);
      state.steps.push(skipped);
      finishStepProgress(state, skipped);
      state.logger.info('workflow step skipped by runIf', { nodeId: node.id });
      currentId = chooseNextNode(node, state, scope);
      continue;
    }

    const shouldPause =
      state.options.debugStepMode === true ||
      (state.options.pauseOnBreakpoints === true && node.breakpoint === true);
    if (shouldPause) {
      if (!state.options.human) {
        throw new WorkflowExecutionError(
          'HUMAN_REQUIRED',
          'debug pause requires a human port',
          node.id,
        );
      }
      const request = {
        prompt: `调试暂停：即将执行「${node.title ?? node.type}」`,
        nodeId: node.id,
        timeoutMs: 1800000,
        signal: state.options.signal,
      };
      const proceed = state.options.human.wait
        ? await state.options.human.wait(request)
        : await state.options.human.confirm(request);
      if (!proceed) {
        throw new WorkflowStopSignal('调试已取消');
      }
    }

    startStepProgress(state, node);
    const stepStarted = Date.now();

    if (node.type === 'logic.forEach' || node.type === 'logic.while') {
      const result = stepResult(node, 'success', 0);
      state.steps.push(result);
      try {
        if (node.type === 'logic.forEach') {
          await executeForEach(state, node);
        } else {
          await executeWhile(state, node);
        }
        result.durationMs = Date.now() - stepStarted;
        result.attempts = 1;
      } catch (error) {
        if (error instanceof WorkflowStopSignal || isLoopSignal(error)) {
          result.durationMs = Date.now() - stepStarted;
          finishStepProgress(state, result);
          throw error;
        }
        const info = toErrorInfo(error, node.id, node.type);
        const screenshot = await captureFailureScreenshot(
          state.options.browser,
          state.options.desktop,
          state.options.mobile,
          state.options.screenshotDir,
          node.id,
          node.type,
        );
        result.status = 'failed';
        result.durationMs = Date.now() - stepStarted;
        result.error = info;
        result.screenshot = screenshot;
        const onError = node.onError ?? (node.continueOnError ? 'continue' : 'stop');
        if (onError === 'continue' || onError === 'skip') {
          result.status = 'skipped';
        } else {
          finishStepProgress(state, result);
          return info;
        }
      }
      finishStepProgress(state, result);
      currentId = chooseNextNode(node, state, scope);
      continue;
    }

    if (node.type === 'logic.try') {
      const result = stepResult(node, 'success', 0);
      state.steps.push(result);
      try {
        const failure = await executeTry(state, node);
        result.durationMs = Date.now() - stepStarted;
        if (failure) {
          result.status = 'failed';
          result.error = failure;
          const onError = node.onError ?? (node.continueOnError ? 'continue' : 'stop');
          if (onError === 'continue' || onError === 'skip') {
            result.status = 'skipped';
          } else {
            result.screenshot = await captureFailureScreenshot(
              state.options.browser,
              state.options.desktop,
              state.options.mobile,
              state.options.screenshotDir,
              node.id,
              node.type,
            );
            finishStepProgress(state, result);
            return failure;
          }
        }
      } catch (error) {
        if (error instanceof WorkflowStopSignal || isLoopSignal(error)) {
          result.durationMs = Date.now() - stepStarted;
          finishStepProgress(state, result);
          throw error;
        }
        const info = toErrorInfo(error, node.id, node.type);
        const screenshot = await captureFailureScreenshot(
          state.options.browser,
          state.options.desktop,
          state.options.mobile,
          state.options.screenshotDir,
          node.id,
          node.type,
        );
        result.status = 'failed';
        result.durationMs = Date.now() - stepStarted;
        result.error = info;
        result.screenshot = screenshot;
        const onError = node.onError ?? (node.continueOnError ? 'continue' : 'stop');
        if (onError === 'continue' || onError === 'skip') {
          result.status = 'skipped';
        } else {
          finishStepProgress(state, result);
          return info;
        }
      }
      finishStepProgress(state, result);
      currentId = chooseNextNode(node, state, scope);
      continue;
    }

    try {
      const execution = await executeNode(
        node,
        state.variables,
        state.options,
        state.logger,
        state.subStepsByNode,
        state.subflowSnapshots,
        state.secretNames,
      );
      if (execution.values) {
        Object.assign(state.variables, execution.values);
      }

      const error = execution.error ? toErrorInfo(execution.error, node.id, node.type) : undefined;
      const screenshot = error
        ? await captureFailureScreenshot(
            state.options.browser,
            state.options.desktop,
            state.options.mobile,
            state.options.screenshotDir,
            node.id,
            node.type,
          )
        : undefined;
      const step = {
        nodeId: node.id,
        nodeType: node.type,
        title: node.title,
        status: error ? ('skipped' as const) : ('success' as const),
        attempts: execution.attempts,
        durationMs: Date.now() - stepStarted,
        error,
        screenshot,
        subSteps: state.subStepsByNode.get(node.id),
      };
      state.steps.push(step);
      finishStepProgress(state, step);

      if (error) {
        state.logger.warn('workflow step skipped', { nodeId: node.id, code: error.code });
      } else {
        state.logger.info('workflow step completed', { nodeId: node.id, nodeType: node.type });
      }
    } catch (error) {
      if (error instanceof WorkflowStopSignal || isLoopSignal(error)) {
        const step = {
          nodeId: node.id,
          nodeType: node.type,
          title: node.title,
          status: 'success' as const,
          attempts: node.retry !== undefined ? node.retry + 1 : 1,
          durationMs: Date.now() - stepStarted,
          subSteps: state.subStepsByNode.get(node.id),
        };
        state.steps.push(step);
        finishStepProgress(state, step);
        throw error;
      }
      const info = toErrorInfo(error, node.id, node.type);
      const screenshot = await captureFailureScreenshot(
        state.options.browser,
        state.options.desktop,
        state.options.mobile,
        state.options.screenshotDir,
        node.id,
        node.type,
      );
      const step = {
        nodeId: node.id,
        nodeType: node.type,
        title: node.title,
        status: 'failed' as const,
        attempts: node.retry !== undefined ? node.retry + 1 : 1,
        durationMs: Date.now() - stepStarted,
        error: info,
        screenshot,
        subSteps: state.subStepsByNode.get(node.id),
      };
      state.steps.push(step);
      finishStepProgress(state, step);
      state.logger.error('workflow step failed', {
        nodeId: node.id,
        code: info.code,
        message: info.message,
      });
      return info;
    }

    currentId = chooseNextNode(node, state, scope);
  }

  return undefined;
}

async function captureHumanScreenshot(
  browser: BrowserPort | undefined,
  desktop: DesktopPort | undefined,
  mobile: MobilePort | undefined,
  screenshotDir: string | undefined,
  nodeId: string,
  source: 'auto' | 'browser' | 'desktop' | 'mobile',
): Promise<string | undefined> {
  if (!screenshotDir) return undefined;
  const directory = screenshotDir.replace(/[\\/]+$/, '');
  const safeNodeId = nodeId.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80) || 'node';
  const path = `${directory}/human-${safeNodeId}-${Date.now()}.png`;
  await mkdir(directory, { recursive: true }).catch(() => undefined);
  const platforms: Array<'browser' | 'desktop' | 'mobile'> =
    source === 'auto' ? ['browser', 'desktop', 'mobile'] : [source];
  for (const platform of platforms) {
    try {
      if (platform === 'browser' && browser) {
        await browser.screenshot(path, { fullPage: false });
        return path;
      }
      if (platform === 'desktop' && desktop?.screenshot) {
        await desktop.screenshot(path);
        return path;
      }
      if (platform === 'mobile' && mobile?.screenshot) {
        await mobile.screenshot(path);
        return path;
      }
    } catch {
      // Try the next configured platform.
    }
  }
  return undefined;
}

async function captureFailureScreenshot(
  browser: BrowserPort | undefined,
  desktop: DesktopPort | undefined,
  mobile: MobilePort | undefined,
  screenshotDir: string | undefined,
  nodeId: string,
  nodeType?: string,
): Promise<string | undefined> {
  if (!screenshotDir) {
    return undefined;
  }

  const directory = screenshotDir.replace(/[\\/]+$/, '');
  const safeNodeId = nodeId.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80) || 'node';
  const path = `${directory}/step-${safeNodeId}-${Date.now()}.png`;
  await mkdir(directory, { recursive: true }).catch(() => undefined);
  const platform = nodeType?.split('.')[0];
  let captured: string | undefined;
  if (platform === 'browser' && browser) {
    try {
      await browser.screenshot(path);
      captured = path;
    } catch {
      captured = undefined;
    }
  } else if (platform === 'desktop' && desktop?.screenshot) {
    try {
      await desktop.screenshot(path);
      captured = path;
    } catch {
      captured = undefined;
    }
  } else if (platform === 'mobile' && mobile?.screenshot) {
    try {
      await mobile.screenshot(path);
      captured = path;
    } catch {
      captured = undefined;
    }
  }
  if (platform === 'mobile' && mobile?.dumpUi) {
    try {
      const nodes = await mobile.dumpUi();
      await writeFile(path.replace(/.png$/i, '.ui.json'), JSON.stringify(nodes, null, 2), 'utf8');
    } catch {
      // UI snapshots are best-effort.
    }
  }
  if (platform === 'mobile' && mobile?.logcat) {
    try {
      const log = await mobile.logcat({ lines: 200 });
      await writeFile(path.replace(/\.png$/i, '.logcat.txt'), `${log.text}\n`, 'utf8');
    } catch {
      // Logcat evidence is best-effort.
    }
  }
  if (platform === 'desktop' && desktop?.listControls) {
    try {
      const controls = await desktop.listControls(undefined, 500);
      await writeFile(
        path.replace(/\.png$/i, '.controls.json'),
        JSON.stringify(controls, null, 2),
        'utf8',
      );
    } catch {
      // Control snapshots are best-effort; keep the screenshot.
    }
  }
  return captured;
}

function sanitizeVariables(
  workflow: Workflow,
  variables: Record<string, unknown>,
): Record<string, unknown> {
  const secretNames = new Set(
    Object.entries(workflow.variables ?? {})
      .filter(([, definition]) => definition.type === 'secretRef')
      .map(([name]) => name),
  );

  return Object.fromEntries(
    Object.entries(variables).map(([name, value]) => [
      name,
      secretNames.has(name) ? '[REDACTED]' : value,
    ]),
  );
}

export async function runWorkflow(
  workflow: Workflow,
  options: EngineOptions = {},
): Promise<RunResult> {
  options = {
    ...options,
    callStack: [...(options.callStack ?? []), workflow.workflowId],
  };
  const logger =
    options.logger ??
    createLogger({
      level: 'info',
      context: { component: 'workflow-engine' },
    });

  const started = Date.now();
  const startedAt = new Date(started).toISOString();
  const variables: Record<string, unknown> = {};
  const nodes = new Map(workflow.nodes.map((node) => [node.id, node]));
  const edgesByFrom = new Map<string, WorkflowEdge[]>();
  const bodyMembers = new Set<string>();

  for (const node of workflow.nodes) {
    for (const bodyId of [
      ...(node.body ?? []),
      ...(node.catchBody ?? []),
      ...(node.finallyBody ?? []),
    ]) {
      bodyMembers.add(bodyId);
    }
  }

  for (const edge of workflow.edges ?? []) {
    const list = edgesByFrom.get(edge.from) ?? [];
    list.push(edge);
    edgesByFrom.set(edge.from, list);
  }

  const state: RunState = {
    workflowId: workflow.workflowId,
    nodes,
    edgesByFrom,
    bodyMembers,
    options,
    logger,
    steps: [],
    variables,
    stepCount: 0,
    subStepsByNode: new Map(),
    subflowSnapshots: new Map(),
    secretNames: new Set(
      Object.entries(workflow.variables ?? {})
        .filter(([, definition]) => definition.type === 'secretRef')
        .map(([name]) => name),
    ),
  };

  const currentId = workflow.startNodeId ?? workflow.nodes[0]?.id;
  let failure: ExecutionErrorInfo | undefined;

  const unavailableCompensation = (
    reason: string,
    code: ExecutionErrorCode,
  ): CompensationResult => ({
    workflowId: workflow.onFailure?.workflowId ?? '',
    status: 'failed',
    durationMs: 0,
    steps: [],
    error: toErrorInfo(new WorkflowExecutionError(code, reason)),
  });

  /**
   * Runs the workflow-level compensation subflow after an uncaught failure.
   * Compensation receives the failed run's non-secret variables plus structured
   * error fields, and is never allowed to trigger another compensation chain.
   */
  const runCompensation = async (
    info: ExecutionErrorInfo,
  ): Promise<CompensationResult | undefined> => {
    const policy = workflow.onFailure;
    if (!policy || options.skipCompensation || info.code === 'CANCELLED') return undefined;
    if (policy.when && policy.when !== 'any' && policy.when !== info.category) return undefined;
    if (
      policy.workflowId === workflow.workflowId ||
      (options.callStack ?? []).includes(policy.workflowId)
    ) {
      return unavailableCompensation(
        `compensation workflow cycle: ${policy.workflowId}`,
        'CIRCULAR_REFERENCE',
      );
    }
    const child = options.subworkflows?.[policy.workflowId];
    if (!child) {
      return unavailableCompensation(
        `compensation workflow is unavailable: ${policy.workflowId}`,
        'UNSUPPORTED_NODE',
      );
    }
    const compensationVariables = {
      ...sanitizeVariables(workflow, variables),
      __lastError: info,
      __lastErrorMessage: info.message,
      __lastErrorCode: info.code,
      __lastErrorCategory: info.category,
      __lastErrorRetryable: info.retryable,
      __lastErrorNodeId: info.nodeId,
      __lastErrorBusinessCode: info.businessCode,
      __failedWorkflowId: workflow.workflowId,
      __failedWorkflowName: workflow.name,
    };
    logger.info('compensation started', {
      workflowId: workflow.workflowId,
      compensationWorkflowId: child.workflowId,
      errorCode: info.code,
    });
    try {
      const result = await runWorkflow(child, {
        ...options,
        initialVariables: compensationVariables,
        skipCompensation: true,
      });
      state.subflowSnapshots.set(child.workflowId, child);
      for (const [id, sub] of Object.entries(result.subworkflows ?? {})) {
        state.subflowSnapshots.set(id, sub);
      }
      logger.info('compensation finished', {
        workflowId: child.workflowId,
        status: result.status,
      });
      return {
        workflowId: child.workflowId,
        status: result.status === 'success' ? 'success' : 'failed',
        durationMs: result.durationMs,
        steps: result.steps,
        ...(result.error ? { error: result.error } : {}),
      };
    } catch (error) {
      return {
        workflowId: child.workflowId,
        status: 'failed',
        durationMs: 0,
        steps: [],
        error: toErrorInfo(error),
      };
    }
  };

  logger.info('workflow started', { workflowId: workflow.workflowId });
  reportProgress(state, { type: 'workflow-start', workflowId: workflow.workflowId });

  try {
    Object.assign(variables, await resolveVariables(workflow, options.secrets));
    Object.assign(variables, options.initialVariables ?? {});

    if (!currentId) {
      throw new WorkflowExecutionError('UNKNOWN', 'workflow has no nodes');
    }

    failure = await runFlow(state, currentId);

    const status = failure ? 'failed' : 'success';
    const compensation = failure ? await runCompensation(failure) : undefined;
    logger.info('workflow finished', {
      workflowId: workflow.workflowId,
      status,
      steps: state.steps.length,
      compensation: compensation?.status,
    });

    return {
      workflowId: workflow.workflowId,
      status,
      startedAt,
      durationMs: Date.now() - started,
      steps: state.steps,
      variables: sanitizeVariables(workflow, variables),
      error: failure,
      ...(compensation ? { compensation } : {}),
      subworkflows:
        state.subflowSnapshots.size > 0 ? Object.fromEntries(state.subflowSnapshots) : undefined,
    };
  } catch (error) {
    if (error instanceof WorkflowStopSignal) {
      if (error.stopMessage) {
        variables.__stopMessage = error.stopMessage;
      }
      logger.info('workflow stopped', {
        workflowId: workflow.workflowId,
        steps: state.steps.length,
        message: error.stopMessage,
      });
      return {
        workflowId: workflow.workflowId,
        status: 'success',
        startedAt,
        durationMs: Date.now() - started,
        steps: state.steps,
        variables: sanitizeVariables(workflow, variables),
        subworkflows:
          state.subflowSnapshots.size > 0 ? Object.fromEntries(state.subflowSnapshots) : undefined,
      };
    }
    if (isLoopSignal(error)) {
      const message =
        error instanceof LoopBreakSignal
          ? 'break was used outside a loop'
          : 'continue was used outside a loop';
      const info = toErrorInfo(new WorkflowExecutionError('CONDITION_ERROR', message));
      logger.error('workflow failed', { code: info.code, message: info.message });
      const compensation = await runCompensation(info);
      return {
        workflowId: workflow.workflowId,
        status: 'failed',
        startedAt,
        durationMs: Date.now() - started,
        steps: state.steps,
        variables: sanitizeVariables(workflow, variables),
        error: info,
        ...(compensation ? { compensation } : {}),
        subworkflows:
          state.subflowSnapshots.size > 0 ? Object.fromEntries(state.subflowSnapshots) : undefined,
      };
    }
    const info = toErrorInfo(error);
    logger.error('workflow failed', { code: info.code, message: info.message });
    const compensation = await runCompensation(info);
    return {
      workflowId: workflow.workflowId,
      status: 'failed',
      startedAt,
      durationMs: Date.now() - started,
      steps: state.steps,
      variables: sanitizeVariables(workflow, variables),
      error: info,
      ...(compensation ? { compensation } : {}),
      subworkflows:
        state.subflowSnapshots.size > 0 ? Object.fromEntries(state.subflowSnapshots) : undefined,
    };
  }
}
