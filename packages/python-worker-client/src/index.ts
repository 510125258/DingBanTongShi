import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { createInterface, type Interface } from 'node:readline';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import type {
  CloudDeleteOptions,
  CloudDownloadOptions,
  CloudListOptions,
  CloudUploadOptions,
  DatabaseQueryOptions,
  DatabaseQueryResult,
  DatabaseTransactionOptions,
  DatabaseTransactionResult,
  SshExecOptions,
  SshExecResult,
  DataPort,
  DesktopPort,
  EmailAttachmentInfo,
  EmailAttachmentOptions,
  EmailOptions,
  EmailReadOptions,
  FileInfo,
  FileWaitOptions,
  FtpDeleteOptions,
  FtpDownloadOptions,
  FtpListOptions,
  FtpUploadOptions,
  HttpRequestOptions,
  ImageCompareOptions,
  ImageCompareResult,
  ImageConvertOptions,
  HttpResponse,
  ImMessageOptions,
  OcrPort,
  QrDecodeOptions,
  QrGenerateOptions,
  SftpDeleteOptions,
  SftpDownloadOptions,
  SftpListOptions,
  SftpUploadOptions,
  SmsOptions,
  SmsResult,
  VoiceOptions,
  XmlGetOptions,
  VoiceResult,
} from '@dingbantongshi/workflow-engine';

interface PendingCommand {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface WorkerResponse {
  id?: number | null;
  ok?: boolean;
  result?: unknown;
  error?: { message?: string };
  type?: 'ready' | 'error';
}

export interface PythonWorkerOptions {
  timeoutMs?: number;
}

const packageDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(packageDir, '..', '..', '..');

export function resolvePython(): string {
  if (process.env.DINGBANTONGSHI_PYTHON) {
    return process.env.DINGBANTONGSHI_PYTHON;
  }

  const candidates = [
    join(repoRoot, '.venv', 'Scripts', 'python.exe'),
    join(repoRoot, '.venv', 'bin', 'python'),
  ];

  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }

  return 'python';
}

export class JsonLineWorkerClient {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly reader: Interface;
  private readonly pending = new Map<number, PendingCommand>();
  private readonly timeoutMs: number;
  private readonly stderrLines: string[] = [];
  private nextId = 1;
  private closed = false;
  private readyResolve!: () => void;
  private readyReject!: (error: Error) => void;
  private readonly ready: Promise<void>;

  private constructor(workerName: string, options: PythonWorkerOptions = {}) {
    this.timeoutMs = options.timeoutMs ?? 30000;
    const workerDir = join(repoRoot, 'workers', workerName);
    const script = join(workerDir, 'bin', 'server.py');
    const envName =
      (
        {
          'data-worker': 'DINGBANTONGSHI_DATA_WORKER_EXE',
          'desktop-worker': 'DINGBANTONGSHI_DESKTOP_WORKER_EXE',
          'ocr-worker': 'DINGBANTONGSHI_OCR_WORKER_EXE',
        } as Record<string, string>
      )[workerName] ?? '';
    const packagedExecutable = envName ? process.env[envName] : undefined;

    this.ready = new Promise<void>((resolveReady, rejectReady) => {
      this.readyResolve = resolveReady;
      this.readyReject = rejectReady;
    });

    this.child = packagedExecutable
      ? spawn(packagedExecutable, [], {
          cwd: dirname(packagedExecutable),
          stdio: ['pipe', 'pipe', 'pipe'],
          windowsHide: true,
        })
      : spawn(resolvePython(), [script], {
          cwd: workerDir,
          stdio: ['pipe', 'pipe', 'pipe'],
          windowsHide: true,
        });

    this.reader = createInterface({ input: this.child.stdout, crlfDelay: Infinity });
    this.reader.on('line', (line) => this.handleLine(line));

    this.child.stderr.on('data', (chunk: Buffer) => {
      this.stderrLines.push(chunk.toString());
    });

    this.child.on('exit', () => {
      const detail = this.stderrLines.join('').trim();
      const error = new Error(detail ? `python worker exited: ${detail}` : 'python worker exited');
      for (const command of this.pending.values()) {
        clearTimeout(command.timer);
        command.reject(error);
      }
      this.pending.clear();
      if (!this.closed) {
        this.readyReject(error);
      }
    });
  }

  static async launch(
    workerName: 'data-worker' | 'desktop-worker' | 'ocr-worker',
    options: PythonWorkerOptions = {},
  ): Promise<JsonLineWorkerClient> {
    const client = new JsonLineWorkerClient(workerName, options);
    await Promise.race([
      client.ready,
      new Promise<never>((_resolve, reject) => {
        setTimeout(() => reject(new Error('python worker did not become ready')), 30000);
      }),
    ]);
    return client;
  }

  private handleLine(line: string): void {
    let response: WorkerResponse;
    try {
      response = JSON.parse(line) as WorkerResponse;
    } catch {
      return;
    }

    if (response.type === 'ready') {
      this.readyResolve();
      return;
    }

    if (response.type === 'error') {
      this.readyReject(new Error(response.error?.message ?? 'python worker failed to start'));
      return;
    }

    if (typeof response.id !== 'number') {
      return;
    }

    const command = this.pending.get(response.id);
    if (!command) {
      return;
    }

    this.pending.delete(response.id);
    clearTimeout(command.timer);

    if (response.ok) {
      command.resolve(response.result);
    } else {
      command.reject(new Error(response.error?.message ?? 'python worker command failed'));
    }
  }

  async request(action: string, params: Record<string, unknown> = {}): Promise<unknown> {
    if (this.closed) {
      throw new Error('python worker client is closed');
    }

    const id = this.nextId;
    this.nextId += 1;

    return new Promise<unknown>((resolveCommand, rejectCommand) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        rejectCommand(new Error(`python worker command timed out: ${action}`));
      }, this.timeoutMs);

      this.pending.set(id, { resolve: resolveCommand, reject: rejectCommand, timer });
      this.child.stdin.write(`${JSON.stringify({ id, action, params })}\n`);
    });
  }

  async close(): Promise<void> {
    if (this.closed) {
      return;
    }

    try {
      await this.request('close');
    } catch {
      // Worker may exit before acknowledging close.
    } finally {
      this.closed = true;
      this.reader.close();
      this.child.kill();
    }
  }
}

export class DataWorkerClient implements DataPort {
  private constructor(private readonly client: JsonLineWorkerClient) {}

  static async launch(options: PythonWorkerOptions = {}): Promise<DataWorkerClient> {
    return new DataWorkerClient(await JsonLineWorkerClient.launch('data-worker', options));
  }

  async readExcel(path: string, sheet?: string, range?: string): Promise<unknown[][]> {
    return (await this.client.request('excel.read', { path, sheet, range })) as unknown[][];
  }

  async writeExcel(path: string, rows: unknown[][], sheet?: string): Promise<void> {
    await this.client.request('excel.write', { path, values: rows, sheet });
  }

  async appendExcel(path: string, rows: unknown[][], sheet?: string): Promise<void> {
    await this.client.request('excel.append', { path, values: rows, sheet });
  }

  async updateExcel(path: string, cell: string, value: unknown, sheet?: string): Promise<void> {
    await this.client.request('excel.update', { path, cell, value, sheet });
  }

  async filterExcel(
    path: string,
    columnIndex: number,
    value: unknown,
    sheet?: string,
  ): Promise<unknown[][]> {
    return (await this.client.request('excel.filter', {
      path,
      columnIndex,
      value,
      sheet,
    })) as unknown[][];
  }

  async saveExcelAs(path: string, saveTo: string, overwrite = false): Promise<void> {
    await this.client.request('excel.save_as', { path, saveTo, overwrite });
  }

  async convertImage(options: ImageConvertOptions): Promise<void> {
    await this.client.request('image.convert', { ...options });
  }

  async compareImages(options: ImageCompareOptions): Promise<ImageCompareResult> {
    return (await this.client.request('image.compare', {
      ...options,
    })) as ImageCompareResult;
  }

  async createExcel(path: string, sheets: Record<string, unknown[][]>): Promise<void> {
    await this.client.request('excel.create', { path, sheets });
  }

  async deleteExcelRows(
    path: string,
    sheet: string,
    startRow: number,
    count: number,
  ): Promise<void> {
    await this.client.request('excel.delete_rows', { path, sheet, startRow, count });
  }

  async sortExcel(
    path: string,
    sheet: string,
    columnIndex: number,
    descending = false,
    hasHeader = true,
  ): Promise<void> {
    await this.client.request('excel.sort', {
      path,
      sheet,
      columnIndex,
      descending,
      hasHeader,
    });
  }

  async formatExcel(
    path: string,
    sheet: string,
    range: string,
    options: {
      numberFormat?: string;
      bold?: boolean;
      fillColor?: string;
      fontColor?: string;
    },
  ): Promise<void> {
    await this.client.request('excel.format', { path, sheet, range, ...options });
  }

  async applyExcelTemplate(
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
    } = {},
  ): Promise<void> {
    await this.client.request('excel.template', {
      templatePath,
      templateSheet,
      templateRange,
      path,
      sheet,
      range,
      ...options,
    });
  }

  async appendCsv(
    path: string,
    rows: unknown[][],
    delimiter?: string,
    encoding?: string,
  ): Promise<void> {
    await this.client.request('csv.append', { path, values: rows, delimiter, encoding });
  }

  async readWord(path: string): Promise<string> {
    return (await this.client.request('word.read', { path })) as string;
  }

  async replaceWord(path: string, find: string, replace: string, saveAs?: string): Promise<void> {
    await this.client.request('word.replace', { path, find, replace, saveAs });
  }

  async insertWordTable(path: string, rows: unknown[][], saveAs?: string): Promise<void> {
    await this.client.request('word.insert_table', { path, values: rows, saveAs });
  }

  async exportWordPdf(path: string, saveTo: string, overwrite = false): Promise<void> {
    await this.client.request('word.export_pdf', { path, saveTo, overwrite });
  }

  async readPpt(path: string): Promise<string> {
    return (await this.client.request('ppt.read', { path })) as string;
  }

  async replacePpt(path: string, replacements: unknown[][], saveAs?: string): Promise<string> {
    return (await this.client.request('ppt.replace', {
      path,
      values: replacements,
      saveAs,
    })) as string;
  }

  async createPpt(
    path: string,
    title?: string,
    subtitle?: string,
    saveAs?: string,
  ): Promise<string> {
    return (await this.client.request('ppt.create', {
      path,
      title,
      subtitle,
      saveAs,
    })) as string;
  }

  async addPptSlide(path: string, title?: string, body?: string, saveAs?: string): Promise<string> {
    return (await this.client.request('ppt.add_slide', {
      path,
      title,
      body,
      saveAs,
    })) as string;
  }

  async addPptImage(
    path: string,
    image: string,
    options: {
      slideIndex?: number;
      left?: number;
      top?: number;
      width?: number;
      height?: number;
      saveAs?: string;
    } = {},
  ): Promise<string> {
    return (await this.client.request('ppt.add_image', {
      path,
      image,
      ...options,
    })) as string;
  }

  async addPptTable(
    path: string,
    rows: unknown[][],
    options: {
      slideIndex?: number;
      left?: number;
      top?: number;
      width?: number;
      height?: number;
      saveAs?: string;
    } = {},
  ): Promise<string> {
    return (await this.client.request('ppt.add_table', {
      path,
      values: rows,
      ...options,
    })) as string;
  }

  async redisCommand(url: string, command: string, args: unknown[] = []): Promise<unknown> {
    return await this.client.request('redis.command', { url, command, args });
  }

  async mongoOperation(
    url: string,
    database: string,
    collection: string,
    operation: string,
    payload?: unknown,
    limit?: number,
  ): Promise<unknown> {
    return await this.client.request('mongo.operation', {
      url,
      database,
      collection,
      operation,
      payload,
      limit,
    });
  }

  async readCsv(path: string, delimiter?: string): Promise<string[][]> {
    return (await this.client.request('csv.read', { path, delimiter })) as string[][];
  }

  async writeCsv(
    path: string,
    rows: unknown[][],
    delimiter?: string,
    encoding?: string,
  ): Promise<void> {
    await this.client.request('csv.write', { path, values: rows, delimiter, encoding });
  }

  async extractPdf(path: string, pages?: string): Promise<string> {
    return (await this.client.request('pdf.extract', { path, pages })) as string;
  }

  async extractPdfTable(path: string, pages?: string, tableIndex = 0): Promise<unknown[][]> {
    return (await this.client.request('pdf.table', {
      path,
      pages,
      tableIndex,
    })) as unknown[][];
  }

  async mergePdfs(
    paths: string[],
    saveTo: string,
    overwrite = false,
    pageRanges?: string[],
  ): Promise<void> {
    await this.client.request('pdf.merge', { paths, saveTo, overwrite, pageRanges });
  }

  async splitPdf(path: string, saveTo: string, overwrite = false): Promise<void> {
    await this.client.request('pdf.split', { path, saveTo, overwrite });
  }

  async splitPdfPages(
    path: string,
    saveTo: string,
    ranges: string,
    overwrite = false,
  ): Promise<string[]> {
    return (await this.client.request('pdf.split_pages', {
      path,
      saveTo,
      ranges,
      overwrite,
    })) as string[];
  }

  async copyFile(source: string, target: string, overwrite = false): Promise<void> {
    await this.client.request('file.copy', { from: source, to: target, overwrite });
  }

  async moveFile(source: string, target: string, overwrite = false): Promise<void> {
    await this.client.request('file.move', { from: source, to: target, overwrite });
  }

  async renameFile(path: string, newName: string): Promise<void> {
    await this.client.request('file.rename', { path, newName });
  }

  async archiveFile(path: string, archiveDir: string, rule?: string): Promise<void> {
    await this.client.request('file.archive', { path, archiveDir, rule });
  }

  async deleteFile(path: string, recycle = true): Promise<void> {
    await this.client.request('file.delete', { path, recycle });
  }

  async createDirectory(path: string): Promise<void> {
    await this.client.request('file.mkdir', { path });
  }

  async listDirectory(path: string, pattern?: string, maxEntries?: number): Promise<unknown[][]> {
    return (await this.client.request('file.list', {
      path,
      pattern,
      maxEntries,
    })) as unknown[][];
  }

  async fileInfo(path: string): Promise<FileInfo> {
    return (await this.client.request('file.info', { path })) as FileInfo;
  }

  async readTextFile(path: string, encoding?: string): Promise<string> {
    return (await this.client.request('file.read_text', { path, encoding })) as string;
  }

  async writeTextFile(
    path: string,
    text: string,
    append = false,
    encoding?: string,
  ): Promise<void> {
    await this.client.request('file.write_text', { path, text, append, encoding });
  }

  async hashFile(path: string, algorithm = 'sha256'): Promise<string> {
    return (await this.client.request('file.hash', { path, algorithm })) as string;
  }

  async zipPath(source: string, destination: string, overwrite = false): Promise<void> {
    await this.client.request('file.zip', { source, destination, overwrite });
  }

  async unzipPath(path: string, destination: string, overwrite = false): Promise<void> {
    await this.client.request('file.unzip', { path, destination, overwrite });
  }

  async revealFile(path: string): Promise<void> {
    await this.client.request('file.reveal', { path });
  }

  async resolvePath(path: string, operation: string, other?: string): Promise<string> {
    return (await this.client.request('file.path', {
      path,
      operation,
      other,
    })) as string;
  }

  async httpRequest(options: HttpRequestOptions): Promise<HttpResponse> {
    return (await this.client.request('http.request', { ...options })) as HttpResponse;
  }

  async sendEmail(options: EmailOptions): Promise<void> {
    await this.client.request('email.send', { ...options });
  }

  async readEmails(options: EmailReadOptions): Promise<unknown[][]> {
    return (await this.client.request('email.read', { ...options })) as unknown[][];
  }

  async readEmailAttachments(options: EmailAttachmentOptions): Promise<EmailAttachmentInfo[]> {
    return (await this.client.request('email.attachments', {
      ...options,
    })) as EmailAttachmentInfo[];
  }

  async waitForFile(options: FileWaitOptions): Promise<void> {
    await this.client.request('file.wait', { ...options });
  }

  async queryDatabase(options: DatabaseQueryOptions): Promise<DatabaseQueryResult> {
    return (await this.client.request('db.query', { ...options })) as DatabaseQueryResult;
  }

  async executeDatabase(options: DatabaseQueryOptions): Promise<DatabaseQueryResult> {
    return (await this.client.request('db.execute', { ...options })) as DatabaseQueryResult;
  }

  async databaseTransaction(
    options: DatabaseTransactionOptions,
  ): Promise<DatabaseTransactionResult> {
    return (await this.client.request('db.transaction', {
      ...options,
    })) as DatabaseTransactionResult;
  }

  async sshExec(options: SshExecOptions): Promise<SshExecResult> {
    return (await this.client.request('ssh.exec', { ...options })) as SshExecResult;
  }

  async sendIm(options: ImMessageOptions): Promise<void> {
    await this.client.request('im.send', { ...options });
  }

  async sftpUpload(options: SftpUploadOptions): Promise<void> {
    await this.client.request('sftp.upload', { ...options });
  }

  async sftpDownload(options: SftpDownloadOptions): Promise<void> {
    await this.client.request('sftp.download', { ...options });
  }

  async sftpList(options: SftpListOptions): Promise<unknown[][]> {
    return (await this.client.request('sftp.list', { ...options })) as unknown[][];
  }

  async sftpDelete(options: SftpDeleteOptions): Promise<void> {
    await this.client.request('sftp.delete', { ...options });
  }

  async ftpUpload(options: FtpUploadOptions): Promise<void> {
    await this.client.request('ftp.upload', { ...options });
  }

  async ftpDownload(options: FtpDownloadOptions): Promise<void> {
    await this.client.request('ftp.download', { ...options });
  }

  async ftpList(options: FtpListOptions): Promise<unknown[][]> {
    return (await this.client.request('ftp.list', { ...options })) as unknown[][];
  }

  async ftpDelete(options: FtpDeleteOptions): Promise<void> {
    await this.client.request('ftp.delete', { ...options });
  }

  async cloudUpload(options: CloudUploadOptions): Promise<void> {
    await this.client.request('cloud.upload', { ...options });
  }

  async cloudDownload(options: CloudDownloadOptions): Promise<void> {
    await this.client.request('cloud.download', { ...options });
  }

  async cloudList(options: CloudListOptions): Promise<unknown[][]> {
    return (await this.client.request('cloud.list', { ...options })) as unknown[][];
  }

  async cloudDelete(options: CloudDeleteOptions): Promise<void> {
    await this.client.request('cloud.delete', { ...options });
  }

  async sendSms(options: SmsOptions): Promise<SmsResult> {
    return (await this.client.request('sms.send', { ...options })) as SmsResult;
  }

  async sendVoice(options: VoiceOptions): Promise<VoiceResult> {
    return (await this.client.request('voice.send', { ...options })) as VoiceResult;
  }

  async xmlGet(options: XmlGetOptions): Promise<unknown> {
    return await this.client.request('xml.get', { ...options });
  }

  async generateQr(options: QrGenerateOptions): Promise<void> {
    await this.client.request('qr.generate', { ...options });
  }

  async decodeQr(options: QrDecodeOptions): Promise<unknown[][]> {
    return (await this.client.request('qr.decode', { ...options })) as unknown[][];
  }

  close(): Promise<void> {
    return this.client.close();
  }
}

export class DesktopWorkerClient implements DesktopPort {
  private constructor(private readonly client: JsonLineWorkerClient) {}

  static async launch(options: PythonWorkerOptions = {}): Promise<DesktopWorkerClient> {
    return new DesktopWorkerClient(await JsonLineWorkerClient.launch('desktop-worker', options));
  }

  async window(
    action: string,
    title?: string,
    options?: { x?: number; y?: number; width?: number; height?: number },
  ): Promise<void> {
    await this.client.request('window', { action, title, ...options });
  }

  async waitProcess(
    target: string,
    timeoutMs = 30000,
  ): Promise<{ exited: boolean; exitCode?: number | null }> {
    return (await this.client.request('process', {
      action: 'wait',
      target,
      timeoutMs,
    })) as { exited: boolean; exitCode?: number | null };
  }

  async windowRect(
    title?: string,
  ): Promise<{ left: number; top: number; width: number; height: number }> {
    return (await this.client.request('window_rect', { title })) as {
      left: number;
      top: number;
      width: number;
      height: number;
    };
  }

  async windowInfo(window: string): Promise<Record<string, unknown>> {
    return (await this.client.request('window_info', {
      window,
    })) as Record<string, unknown>;
  }

  async browserWindow(
    processId: number,
    op: string,
    options: { x?: number; y?: number; width?: number; height?: number } = {},
  ): Promise<Record<string, unknown> | undefined> {
    return (await this.client.request('browser_window', {
      processId,
      op,
      ...options,
    })) as Record<string, unknown> | undefined;
  }

  async listProcesses(filter = '', maxItems = 500): Promise<Array<Record<string, unknown>>> {
    return (await this.client.request('process', {
      action: 'list',
      filter,
      maxItems,
    })) as Array<Record<string, unknown>>;
  }

  async open(path: string): Promise<void> {
    await this.client.request('open', { path });
  }

  async launchApp(path: string, timeoutMs?: number): Promise<string | undefined> {
    const result = (await this.client.request('launch_app', { path, timeoutMs })) as
      { title?: string } | undefined;
    return result?.title;
  }

  async click(target: string, window?: string): Promise<void> {
    await this.client.request('click', { target, window });
  }

  async doubleClick(target: string, window?: string): Promise<void> {
    await this.client.request('double_click', { target, window });
  }

  async rightClick(target: string, window?: string): Promise<void> {
    await this.client.request('right_click', { target, window });
  }

  async scroll(
    target: string | undefined,
    window: string | undefined,
    delta: number,
  ): Promise<void> {
    await this.client.request('scroll', { target, window, delta });
  }

  async drag(target: string, dx: number, dy: number, window?: string): Promise<void> {
    await this.client.request('drag', { target, dx, dy, window });
  }

  async type(target: string, value: string, window?: string): Promise<void> {
    await this.client.request('type', { target, value, window });
  }

  async keys(keys: string, window?: string): Promise<void> {
    await this.client.request('keys', { keys, window });
  }

  async waitFor(target: string, window?: string, timeoutMs?: number): Promise<void> {
    await this.client.request('wait_for', { target, window, timeoutMs });
  }

  async readClipboard(): Promise<string> {
    return (await this.client.request('clipboard_read')) as string;
  }

  async writeClipboard(value: string): Promise<void> {
    await this.client.request('clipboard_write', { value });
  }

  async readText(target: string, window?: string): Promise<string> {
    return (await this.client.request('read_text', { target, window })) as string;
  }

  async readTable(target: string, window?: string): Promise<unknown[][]> {
    return (await this.client.request('read_table', { target, window })) as unknown[][];
  }

  async select(target: string, value: string, window?: string): Promise<void> {
    await this.client.request('select', { target, value, window });
  }

  async setChecked(target: string, checked: boolean, window?: string): Promise<void> {
    await this.client.request('toggle', { target, checked, window });
  }

  async setExpanded(target: string, expanded: boolean, window?: string): Promise<void> {
    await this.client.request('expand', { target, expanded, window });
  }

  async waitGone(target: string, window?: string, timeoutMs?: number): Promise<void> {
    await this.client.request('wait_gone', { target, window, timeoutMs });
  }

  async assert(
    target: string,
    kind: 'exists' | 'enabled' | 'visible' | 'checked' | 'text',
    expected?: string,
    window?: string,
    timeoutMs?: number,
  ): Promise<void> {
    await this.client.request('assert', { target, kind, expected, window, timeoutMs });
  }

  async hover(target: string, window?: string): Promise<void> {
    await this.client.request('hover', { target, window });
  }

  async clearClipboard(): Promise<void> {
    await this.client.request('clipboard_clear');
  }

  async screenshot(
    path: string,
    target?: string,
    window?: string,
    region?: string,
    allScreens = true,
  ): Promise<void> {
    await this.client.request('screenshot', { path, target, window, region, allScreens });
  }

  async listWindows(): Promise<Array<Record<string, unknown>>> {
    return (await this.client.request('list_windows')) as Array<Record<string, unknown>>;
  }

  async listControls(window?: string, maxItems?: number): Promise<Array<Record<string, unknown>>> {
    return (await this.client.request('list_controls', {
      window,
      maxItems,
    })) as Array<Record<string, unknown>>;
  }

  async waitWindow(
    title: string,
    timeoutMs?: number,
    appeared = true,
    titleRe?: string,
  ): Promise<void> {
    await this.client.request('wait_window', { title, timeoutMs, appeared, titleRe });
  }

  async moveMouse(target?: string, x?: number, y?: number, window?: string): Promise<void> {
    await this.client.request('move_mouse', { target, x, y, window });
  }

  async waitIdle(window?: string, timeoutMs?: number, stableMs?: number): Promise<void> {
    await this.client.request('wait_idle', { window, timeoutMs, stableMs });
  }

  async fileDialog(path: string, mode: 'open' | 'save' = 'open', window?: string): Promise<void> {
    await this.client.request('file_dialog', { path, mode, windowTitle: window });
  }

  async startProcess(
    path: string,
    args?: string,
    env?: Record<string, string>,
    cwd?: string,
  ): Promise<number> {
    return (await this.client.request('process', {
      action: 'start',
      target: path,
      args,
      env,
      cwd,
    })) as number;
  }

  async runProcess(options: {
    path: string;
    args?: string;
    env?: Record<string, string>;
    cwd?: string;
    timeoutMs?: number;
    expectPath?: string;
  }): Promise<Record<string, unknown>> {
    return (await this.client.request('process', {
      action: 'run',
      target: options.path,
      args: options.args,
      env: options.env,
      cwd: options.cwd,
      timeoutMs: options.timeoutMs ?? 60000,
      expectPath: options.expectPath,
    })) as Record<string, unknown>;
  }

  async stopProcess(target: string): Promise<number> {
    return (await this.client.request('process', {
      action: 'stop',
      target,
    })) as number;
  }

  async clickAt(x: number, y: number, button = 'left'): Promise<void> {
    await this.client.request('click_at', { x, y, button });
  }

  async doubleClickAt(x: number, y: number): Promise<void> {
    await this.client.request('double_click_at', { x, y });
  }

  async moveAt(x: number, y: number): Promise<void> {
    await this.client.request('move_at', { x, y });
  }

  async locateImage(
    screenshotPath: string,
    template: string,
    threshold = 0.85,
    scales?: number[],
  ): Promise<ImageHit | null> {
    return (await this.client.request('locate_image', {
      screenshot: screenshotPath,
      template,
      threshold,
      scales,
    })) as ImageHit | null;
  }

  async waitImage(
    template: string,
    state: 'appear' | 'disappear' = 'appear',
    timeoutMs = 10000,
    threshold = 0.85,
  ): Promise<ImageHit | null> {
    return (await this.client.request('wait_image', {
      template,
      state,
      timeoutMs,
      threshold,
    })) as ImageHit | null;
  }

  async screenInfo(): Promise<Record<string, unknown>> {
    return (await this.client.request('screen_info')) as Record<string, unknown>;
  }

  async trayIcons(): Promise<Array<Record<string, unknown>>> {
    return (await this.client.request('tray_icons')) as Array<Record<string, unknown>>;
  }

  async clickTray(name: string): Promise<Record<string, unknown>> {
    return (await this.client.request('tray_click', { name })) as Record<string, unknown>;
  }

  async systemAction(action: string, times = 1): Promise<void> {
    await this.client.request('system', { systemAction: action, times });
  }

  async environmentInfo(): Promise<Record<string, unknown>> {
    return (await this.client.request('environment')) as Record<string, unknown>;
  }

  async registryAction(options: {
    action: string;
    hive?: string;
    key: string;
    name?: string;
    value?: string;
    valueType?: string;
  }): Promise<unknown> {
    return await this.client.request('registry', {
      registryAction: options.action,
      hive: options.hive,
      key: options.key,
      name: options.name,
      value: options.value,
      valueType: options.valueType,
    });
  }

  async scheduledTaskAction(options: {
    action: string;
    name?: string;
    filter?: string;
    command?: string;
    arguments?: string;
    startTime?: string;
    maxItems?: number;
  }): Promise<unknown> {
    return await this.client.request('scheduled_task', {
      taskAction: options.action,
      name: options.name,
      filter: options.filter,
      command: options.command,
      arguments: options.arguments,
      startTime: options.startTime,
      maxItems: options.maxItems,
    });
  }

  async powerAction(options: {
    action: string;
    delaySeconds?: number;
    force?: boolean;
  }): Promise<unknown> {
    return await this.client.request('power', {
      powerAction: options.action,
      delaySeconds: options.delaySeconds,
      force: options.force,
    });
  }

  async serviceAction(action: string, name = '', filter = '', maxItems = 500): Promise<unknown> {
    return await this.client.request('service', {
      serviceAction: action,
      name,
      filter,
      maxItems,
    });
  }

  async sessionState(): Promise<{ locked: boolean }> {
    return (await this.client.request('session_state')) as { locked: boolean };
  }

  close(): Promise<void> {
    return this.client.close();
  }
}

export interface OcrLine {
  text: string;
  score: number | null;
  box: Array<[number, number]> | null;
}

export interface OcrHit {
  text: string;
  score: number | null;
  x: number;
  y: number;
}

export interface ImageHit {
  x: number;
  y: number;
  score: number;
  scale: number;
  width: number;
  height: number;
}

export class OcrWorkerClient implements OcrPort {
  private constructor(private readonly client: JsonLineWorkerClient) {}

  static async launch(options: PythonWorkerOptions = {}): Promise<OcrWorkerClient> {
    return new OcrWorkerClient(
      await JsonLineWorkerClient.launch('ocr-worker', { timeoutMs: 120000, ...options }),
    );
  }

  async recognize(path: string): Promise<OcrLine[]> {
    return (await this.client.request('recognize', { path })) as OcrLine[];
  }

  async recognizeText(path: string): Promise<string> {
    return (await this.client.request('recognize_text', { path })) as string;
  }

  async extractFields(text: string): Promise<Record<string, string | null>> {
    return (await this.client.request('extract_fields', { text })) as Record<string, string | null>;
  }

  async extractImageFields(path: string): Promise<Record<string, string | null>> {
    const result = (await this.client.request('extract_file', { path })) as {
      fields: Record<string, string | null>;
    };
    return result.fields;
  }

  async findText(path: string, expected: string): Promise<OcrHit | undefined> {
    const target = normalizeText(expected);
    if (!target) {
      return undefined;
    }

    const lines = await this.recognize(path);
    let best: { line: OcrLine; rank: number } | undefined;

    for (const line of lines) {
      if (!line.box || line.box.length === 0) {
        continue;
      }
      const text = normalizeText(line.text);
      if (!text) {
        continue;
      }

      const rank = text === target ? 2 : text.includes(target) || target.includes(text) ? 1 : 0;
      if (rank === 0) {
        continue;
      }
      if (
        !best ||
        rank > best.rank ||
        (rank === best.rank && (line.score ?? 0) > (best.line.score ?? 0))
      ) {
        best = { line, rank };
      }
    }

    if (!best) {
      return undefined;
    }

    const points = best.line.box;
    if (!points) {
      return undefined;
    }
    const x = points.reduce((total, [px]) => total + px, 0) / points.length;
    const y = points.reduce((total, [, py]) => total + py, 0) / points.length;
    return { text: best.line.text, score: best.line.score, x, y };
  }

  close(): Promise<void> {
    return this.client.close();
  }
}

export interface FallbackDesktopPort extends DesktopPort {
  windowRect?(
    title?: string,
  ): Promise<{ left: number; top: number; width: number; height: number } | undefined>;
  screenshot(
    path: string,
    target?: string,
    window?: string,
    region?: string,
    allScreens?: boolean,
  ): Promise<void>;
  clickAt(x: number, y: number, button?: 'left' | 'right'): Promise<void>;
  locateImage?(
    screenshotPath: string,
    template: string,
    threshold?: number,
    scales?: number[],
  ): Promise<ImageHit | null>;
  waitImage?(
    template: string,
    state?: 'appear' | 'disappear',
    timeoutMs?: number,
    threshold?: number,
  ): Promise<ImageHit | null>;
  doubleClickAt?(x: number, y: number): Promise<void>;
  moveAt?(x: number, y: number): Promise<void>;
  close(): Promise<void>;
}

export interface FallbackOcrPort {
  findText(imagePath: string, text: string): Promise<OcrHit | undefined>;
  close(): Promise<void>;
}

export interface FallbackAiPort {
  readonly autoRepair?: boolean;
  chat(request: {
    system?: string;
    prompt: string;
    json?: boolean;
    temperature?: number;
    maxTokens?: number;
  }): Promise<{ text: string }>;
}

export interface OcrFallbackOptions {
  screenshotDir: string;
  ai?: FallbackAiPort;
}

function normalizeText(text: string): string {
  return text.replace(/\s+/g, '').toLowerCase();
}

export function isVisionStrategy(strategy: string): boolean {
  return (
    strategy.startsWith('ocr=') || strategy.startsWith('image=') || strategy.startsWith('image@')
  );
}

/** Split a multi-strategy target into its ordered fallback strategies. */
export function splitVisionStrategies(target: string): string[] {
  return target
    .split(/\s*\|\|\s*/)
    .map((part) => part.trim())
    .filter(Boolean);
}

export type VisionCandidate =
  { kind: 'ocr'; text: string } | { kind: 'image'; template: string; threshold: number };

export function parseVisionCandidate(strategy: string): VisionCandidate | undefined {
  if (strategy.startsWith('ocr=')) {
    const text = strategy.slice('ocr='.length).trim();
    return text ? { kind: 'ocr', text } : undefined;
  }
  const image = /^image(?:@([0-9]*\.?[0-9]+))?=([\s\S]+)$/.exec(strategy);
  if (image) {
    const template = image[2]?.trim();
    if (!template) {
      return undefined;
    }
    const parsed = Number(image[1]);
    const threshold = Number.isFinite(parsed) && parsed > 0 && parsed <= 1 ? parsed : 0.85;
    return { kind: 'image', template, threshold };
  }
  if (!strategy.includes('=')) {
    return { kind: 'ocr', text: strategy };
  }
  return undefined;
}

type PointAction = 'click' | 'doubleClick' | 'rightClick' | 'hover';

/**
 * Tries UIA first and falls back to ordered OCR / image-template lookups plus a
 * coordinate action when the control cannot be found. Strategies are separated
 * by " || ". Vision strategies are `ocr=文字` and `image=图片地址或 data URL`
 * (optionally `image@0.9=...` for the match threshold).
 */
export class OcrFallbackDesktopPort implements DesktopPort {
  private ocr: FallbackOcrPort | undefined;

  constructor(
    private readonly desktop: FallbackDesktopPort,
    private readonly createOcr: () => Promise<FallbackOcrPort>,
    private readonly options: OcrFallbackOptions,
  ) {}

  async window(
    action: string,
    title?: string,
    options?: { x?: number; y?: number; width?: number; height?: number },
  ): Promise<void> {
    await this.desktop.window(action, title, options);
  }

  async waitProcess(
    target: string,
    timeoutMs = 30000,
  ): Promise<{ exited: boolean; exitCode?: number | null }> {
    if (!this.desktop.waitProcess) {
      throw new Error('desktop port does not support process waiting');
    }
    return this.desktop.waitProcess(target, timeoutMs);
  }

  async runProcess(options: {
    path: string;
    args?: string;
    env?: Record<string, string>;
    cwd?: string;
    timeoutMs?: number;
    expectPath?: string;
  }): Promise<Record<string, unknown>> {
    if (!this.desktop.runProcess) {
      throw new Error('desktop port does not support running processes');
    }
    return this.desktop.runProcess(options);
  }

  async listProcesses(filter = '', maxItems = 500): Promise<Array<Record<string, unknown>>> {
    if (!this.desktop.listProcesses) {
      throw new Error('desktop port does not support process listing');
    }
    return this.desktop.listProcesses(filter, maxItems);
  }

  async systemAction(action: string, times = 1): Promise<void> {
    if (!this.desktop.systemAction) {
      throw new Error('desktop port does not support system actions');
    }
    await this.desktop.systemAction(action, times);
  }

  async environmentInfo(): Promise<Record<string, unknown>> {
    if (!this.desktop.environmentInfo) {
      throw new Error('desktop port does not support environment information');
    }
    return this.desktop.environmentInfo();
  }

  async registryAction(options: {
    action: string;
    hive?: string;
    key: string;
    name?: string;
    value?: string;
    valueType?: string;
  }): Promise<unknown> {
    if (!this.desktop.registryAction) {
      throw new Error('desktop port does not support registry actions');
    }
    return this.desktop.registryAction(options);
  }

  async scheduledTaskAction(options: {
    action: string;
    name?: string;
    filter?: string;
    command?: string;
    arguments?: string;
    startTime?: string;
    maxItems?: number;
  }): Promise<unknown> {
    if (!this.desktop.scheduledTaskAction) {
      throw new Error('desktop port does not support scheduled tasks');
    }
    return this.desktop.scheduledTaskAction(options);
  }

  async powerAction(options: {
    action: string;
    delaySeconds?: number;
    force?: boolean;
  }): Promise<unknown> {
    if (!this.desktop.powerAction) {
      throw new Error('desktop port does not support power actions');
    }
    return this.desktop.powerAction(options);
  }

  async serviceAction(action: string, name = '', filter = '', maxItems = 500): Promise<unknown> {
    if (!this.desktop.serviceAction) {
      throw new Error('desktop port does not support service actions');
    }
    return this.desktop.serviceAction(action, name, filter, maxItems);
  }

  async screenInfo(): Promise<Record<string, unknown>> {
    if (!this.desktop.screenInfo) {
      throw new Error('desktop port does not support screen information');
    }
    return this.desktop.screenInfo();
  }

  async trayIcons(): Promise<Array<Record<string, unknown>>> {
    if (!this.desktop.trayIcons) {
      throw new Error('desktop port does not support tray icons');
    }
    return this.desktop.trayIcons();
  }

  async clickTray(name: string): Promise<Record<string, unknown>> {
    if (!this.desktop.clickTray) {
      throw new Error('desktop port does not support tray clicks');
    }
    return this.desktop.clickTray(name);
  }

  async windowInfo(window: string): Promise<Record<string, unknown>> {
    if (!this.desktop.windowInfo) {
      throw new Error('desktop port does not support window information');
    }
    return this.desktop.windowInfo(window);
  }

  async open(path: string): Promise<void> {
    await this.desktop.open(path);
  }

  async launchApp(path: string, timeoutMs?: number): Promise<string | undefined> {
    if (this.desktop.launchApp) {
      return this.desktop.launchApp(path, timeoutMs);
    }
    await this.desktop.open(path);
    return undefined;
  }

  async type(target: string, value: string, window?: string): Promise<void> {
    await this.withUiaRepair(target, window, (next) => this.desktop.type(next, value, window));
  }

  async select(target: string, value: string, window?: string): Promise<void> {
    if (!this.desktop.select) {
      throw new Error('desktop port does not support select');
    }
    await this.withUiaRepair(target, window, (next) => this.desktop.select!(next, value, window));
  }

  async keys(keys: string, window?: string): Promise<void> {
    if (!this.desktop.keys) {
      throw new Error('desktop port does not support keys');
    }
    await this.desktop.keys(keys, window);
  }

  async waitFor(target: string, window?: string, timeoutMs?: number): Promise<void> {
    if (!this.desktop.waitFor) {
      throw new Error('desktop port does not support waitFor');
    }
    await this.desktop.waitFor(target, window, timeoutMs);
  }

  async readClipboard(): Promise<string> {
    if (!this.desktop.readClipboard) {
      throw new Error('desktop port does not support readClipboard');
    }
    return this.desktop.readClipboard();
  }

  async writeClipboard(value: string): Promise<void> {
    if (!this.desktop.writeClipboard) {
      throw new Error('desktop port does not support writeClipboard');
    }
    await this.desktop.writeClipboard(value);
  }

  async readText(target: string, window?: string): Promise<string> {
    if (!this.desktop.readText) {
      throw new Error('desktop port does not support readText');
    }
    return this.desktop.readText(target, window);
  }

  async doubleClick(target: string, window?: string): Promise<void> {
    await this.withFallback(target, window, 'doubleClick');
  }

  async rightClick(target: string, window?: string): Promise<void> {
    await this.withFallback(target, window, 'rightClick');
  }

  async scroll(
    target: string | undefined,
    window: string | undefined,
    delta: number,
  ): Promise<void> {
    if (!this.desktop.scroll) {
      throw new Error('desktop port does not support scroll');
    }
    await this.desktop.scroll(target, window, delta);
  }

  async drag(target: string, dx: number, dy: number, window?: string): Promise<void> {
    if (!this.desktop.drag) {
      throw new Error('desktop port does not support drag');
    }
    await this.desktop.drag(target, dx, dy, window);
  }

  async click(target: string, window?: string): Promise<void> {
    await this.withFallback(target, window, 'click');
  }

  async hover(target: string, window?: string): Promise<void> {
    await this.withFallback(target, window, 'hover');
  }

  async waitImage(
    template: string,
    state: 'appear' | 'disappear' = 'appear',
    timeoutMs = 10000,
    threshold = 0.85,
  ): Promise<ImageHit | null> {
    if (!this.desktop.waitImage) {
      throw new Error('desktop port does not support image waiting');
    }
    return this.desktop.waitImage(template, state, timeoutMs, threshold);
  }

  async assert(
    target: string,
    kind: 'exists' | 'enabled' | 'visible' | 'checked' | 'text',
    expected?: string,
    window?: string,
    timeoutMs?: number,
  ): Promise<void> {
    if (!this.desktop.assert) throw new Error('desktop port does not support assert');
    await this.desktop.assert(target, kind, expected, window, timeoutMs);
  }

  async waitGone(target: string, window?: string, timeoutMs?: number): Promise<void> {
    if (!this.desktop.waitGone) throw new Error('desktop port does not support waitGone');
    await this.desktop.waitGone(target, window, timeoutMs);
  }

  async clearClipboard(): Promise<void> {
    if (!this.desktop.clearClipboard) {
      throw new Error('desktop port does not support clearClipboard');
    }
    await this.desktop.clearClipboard();
  }

  async readTable(target: string, window?: string): Promise<unknown[][]> {
    if (!this.desktop.readTable) throw new Error('desktop port does not support readTable');
    return this.desktop.readTable(target, window);
  }

  async setChecked(target: string, checked: boolean, window?: string): Promise<void> {
    if (!this.desktop.setChecked) throw new Error('desktop port does not support setChecked');
    await this.desktop.setChecked(target, checked, window);
  }

  async setExpanded(target: string, expanded: boolean, window?: string): Promise<void> {
    if (!this.desktop.setExpanded) {
      throw new Error('desktop port does not support setExpanded');
    }
    await this.desktop.setExpanded(target, expanded, window);
  }

  async screenshot(path: string, target?: string, window?: string, region?: string): Promise<void> {
    await this.desktop.screenshot(path, target, window, region, true);
  }

  async listWindows(): Promise<Array<Record<string, unknown>>> {
    if (!this.desktop.listWindows) {
      throw new Error('desktop port does not support listWindows');
    }
    return this.desktop.listWindows();
  }

  async listControls(window?: string, maxItems?: number): Promise<Array<Record<string, unknown>>> {
    if (!this.desktop.listControls) {
      throw new Error('desktop port does not support listControls');
    }
    return this.desktop.listControls(window, maxItems);
  }

  async waitWindow(
    title: string,
    timeoutMs?: number,
    appeared?: boolean,
    titleRe?: string,
  ): Promise<void> {
    if (!this.desktop.waitWindow) {
      throw new Error('desktop port does not support waitWindow');
    }
    await this.desktop.waitWindow(title, timeoutMs, appeared, titleRe);
  }

  async moveMouse(target?: string, x?: number, y?: number, window?: string): Promise<void> {
    if (!this.desktop.moveMouse) throw new Error('desktop port does not support moveMouse');
    await this.desktop.moveMouse(target, x, y, window);
  }

  async waitIdle(window?: string, timeoutMs?: number, stableMs?: number): Promise<void> {
    if (!this.desktop.waitIdle) throw new Error('desktop port does not support waitIdle');
    await this.desktop.waitIdle(window, timeoutMs, stableMs);
  }

  async fileDialog(path: string, mode?: 'open' | 'save', window?: string): Promise<void> {
    if (!this.desktop.fileDialog) throw new Error('desktop port does not support fileDialog');
    await this.desktop.fileDialog(path, mode, window);
  }

  async startProcess(
    path: string,
    args?: string,
    env?: Record<string, string>,
    cwd?: string,
  ): Promise<number> {
    if (!this.desktop.startProcess) {
      throw new Error('desktop port does not support startProcess');
    }
    return this.desktop.startProcess(path, args, env, cwd);
  }

  async stopProcess(target: string): Promise<number> {
    if (!this.desktop.stopProcess) throw new Error('desktop port does not support stopProcess');
    return this.desktop.stopProcess(target);
  }

  async clickAt(x: number, y: number, button: 'left' | 'right' = 'left'): Promise<void> {
    if (!this.desktop.clickAt) throw new Error('desktop port does not support clickAt');
    await this.desktop.clickAt(x, y, button);
  }

  async doubleClickAt(x: number, y: number): Promise<void> {
    if (!this.desktop.doubleClickAt) {
      throw new Error('desktop port does not support doubleClickAt');
    }
    await this.desktop.doubleClickAt(x, y);
  }

  async moveAt(x: number, y: number): Promise<void> {
    if (!this.desktop.moveAt) throw new Error('desktop port does not support moveAt');
    await this.desktop.moveAt(x, y);
  }

  private async withFallback(
    target: string,
    window: string | undefined,
    action: PointAction,
  ): Promise<void> {
    // The recorder emits "@x,y" (optionally after OCR/image anchors) when a
    // custom-drawn area has no stable UIA identity.
    const strategies = splitVisionStrategies(target);
    if (strategies.length === 0) {
      throw new Error('target must not be empty');
    }
    const relativeStrategy = strategies.find((strategy) => /^@(-?\d+),(-?\d+)$/.test(strategy));
    const others = strategies.filter((strategy) => strategy !== relativeStrategy);
    const clickRelative = async (): Promise<boolean> => {
      const match = /^@(-?\d+),(-?\d+)$/.exec(relativeStrategy ?? '');
      if (!match) return false;
      const rect = window ? await this.desktop.windowRect?.(window) : undefined;
      if (!rect) {
        throw new Error('window-relative target requires a window title with a known rectangle');
      }
      await this.performPointAction(
        action,
        rect.left + Number(match[1]),
        rect.top + Number(match[2]),
      );
      return true;
    };
    if (others.length === 0) {
      await clickRelative();
      return;
    }

    const uiaStrategies = others.filter((strategy) => !isVisionStrategy(strategy));
    const visionCandidates = others
      .map((strategy) => parseVisionCandidate(strategy))
      .filter((candidate): candidate is VisionCandidate => Boolean(candidate));
    const explicitVision = others.some(
      (strategy) => isVisionStrategy(strategy) || strategy.startsWith('@'),
    );
    const retryMs = explicitVision || !window ? 0 : 30000;
    let uiaError: unknown;
    if (uiaStrategies.length > 0) {
      const uiaTarget = uiaStrategies.join(' || ');
      try {
        await this.retryUia(() => this.runUia(uiaTarget, window, action), retryMs);
        return;
      } catch (error) {
        uiaError = error;
        const repaired = await this.tryRepair(uiaTarget, window);
        if (repaired) {
          try {
            await this.runUia(repaired, window, action);
            return;
          } catch (repairError) {
            uiaError = repairError;
          }
        }
      }
    }

    const candidates = visionCandidates;
    if (candidates.length === 0) {
      if (await clickRelative()) return;
      throw uiaError instanceof Error ? uiaError : new Error(String(uiaError));
    }

    const shot = await this.captureScreenshot(window);
    const failures: string[] = [];
    for (const candidate of candidates) {
      try {
        const hit = await this.locate(candidate, shot.path);
        await this.performPointAction(action, hit.x + shot.origin.x, hit.y + shot.origin.y);
        return;
      } catch (error) {
        const label = candidate.kind === 'ocr' ? `OCR「${candidate.text}」` : '图像';
        failures.push(`${label}：${error instanceof Error ? error.message : String(error)}`);
      }
    }

    // Anchors can go stale after the content changes; the recorded
    // window-relative coordinate is the last resort.
    if (await clickRelative()) return;

    const original =
      uiaError instanceof Error
        ? uiaError.message
        : uiaError
          ? String(uiaError)
          : 'no UIA strategy matched';
    throw new Error(`${original}; vision fallback failed: ${failures.join('; ')}`, {
      cause: uiaError,
    });
  }

  private async withUiaRepair(
    target: string,
    window: string | undefined,
    action: (target: string) => Promise<void>,
  ): Promise<void> {
    const retryMs = window ? 30000 : 0;
    try {
      await this.retryUia(() => action(target), retryMs);
    } catch (error) {
      const repaired = await this.tryRepair(target, window);
      if (!repaired || repaired === target) {
        throw error;
      }
      await this.retryUia(() => action(repaired), window ? 2000 : 0);
    }
  }

  private async retryUia<T>(action: () => Promise<T>, timeoutMs: number): Promise<T> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      try {
        return await action();
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const missing = /not found|no match|not visible|does not exist|control exists but/i.test(
          message,
        );
        if (!missing || Date.now() >= deadline) {
          throw error;
        }
        await new Promise((resolve) => setTimeout(resolve, 150));
      }
    }
  }

  private async tryRepair(target: string, window: string | undefined): Promise<string | undefined> {
    const ai = this.options.ai;
    if (!ai?.autoRepair || !this.desktop.listControls) {
      return undefined;
    }
    try {
      const controls = await this.desktop.listControls(window, 80);
      const candidates = controls
        .map((control) => {
          const automationId =
            typeof control.automation_id === 'string' ? control.automation_id.trim() : '';
          const name = typeof control.name === 'string' ? control.name.trim() : '';
          const controlType =
            typeof control.control_type === 'string' ? control.control_type.trim() : '';
          const className = typeof control.class_name === 'string' ? control.class_name.trim() : '';
          const repaired = automationId
            ? `auto_id=${automationId}`
            : name
              ? `control_type=${controlType || 'Control'};name=${name}`
              : className
                ? `class_name=${className}`
                : '';
          return repaired
            ? {
                target: repaired,
                ...(automationId ? { automation_id: automationId } : {}),
                ...(name ? { name } : {}),
                ...(controlType ? { control_type: controlType } : {}),
                ...(className ? { class_name: className } : {}),
              }
            : undefined;
        })
        .filter((item): item is NonNullable<typeof item> => Boolean(item))
        .slice(0, 80);
      if (candidates.length === 0) {
        return undefined;
      }
      const result = await ai.chat({
        system: [
          '你是 DingBanTongShi RPA 的桌面元素定位修复助手。',
          '原来的 UIA 定位策略已经失效。请从候选控件中选择最匹配业务目标的一个。',
          '只输出 JSON：{"target":"UIA 定位字符串","confidence":0.0,"reason":"简短原因"}。',
          '定位格式：auto_id=xxx 或 control_type=Button;name=保存 或 class_name=xxx。',
          '如果不确定，输出 {"target":"","confidence":0}。',
        ].join('\n'),
        prompt: `原定位：${target}\n${
          window ? `窗口：${window}\n` : ''
        }候选控件：\n${JSON.stringify(candidates)}`,
        json: true,
        temperature: 0,
        maxTokens: 500,
      });
      const cleaned = result.text
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/, '')
        .trim();
      const start = cleaned.indexOf('{');
      const end = cleaned.lastIndexOf('}');
      if (start < 0 || end <= start) {
        return undefined;
      }
      const parsed = JSON.parse(cleaned.slice(start, end + 1)) as {
        target?: unknown;
        confidence?: unknown;
      };
      const repaired = typeof parsed.target === 'string' ? parsed.target.trim() : '';
      const confidence = typeof parsed.confidence === 'number' ? parsed.confidence : 1;
      if (!repaired || repaired.length > 300 || confidence < 0.5) {
        return undefined;
      }
      console.warn(`[DingBanTongShi] AI desktop element repair: ${target} -> ${repaired}`);
      return repaired;
    } catch (error) {
      console.warn(
        `[DingBanTongShi] AI desktop element repair failed: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return undefined;
    }
  }

  private async runUia(
    target: string,
    window: string | undefined,
    action: PointAction,
  ): Promise<void> {
    if (action === 'click') {
      await this.desktop.click(target, window);
      return;
    }
    if (action === 'doubleClick') {
      if (!this.desktop.doubleClick) {
        throw new Error('desktop port does not support doubleClick');
      }
      await this.desktop.doubleClick(target, window);
      return;
    }
    if (action === 'rightClick') {
      if (!this.desktop.rightClick) {
        throw new Error('desktop port does not support rightClick');
      }
      await this.desktop.rightClick(target, window);
      return;
    }
    if (!this.desktop.hover) {
      throw new Error('desktop port does not support hover');
    }
    await this.desktop.hover(target, window);
  }

  private async captureScreenshot(
    window?: string,
  ): Promise<{ path: string; origin: { x: number; y: number } }> {
    await mkdir(this.options.screenshotDir, { recursive: true });
    const screenshot = join(
      this.options.screenshotDir,
      `desktop-fallback-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.png`,
    );
    if (window) {
      await this.desktop.window('focus', window).catch(() => undefined);
      if (this.desktop.windowRect) {
        const rect = await this.desktop.windowRect(window).catch(() => undefined);
        if (rect) {
          await this.desktop.screenshot(screenshot, undefined, window, undefined, false);
          return { path: screenshot, origin: { x: rect.left, y: rect.top } };
        }
      }
    }
    await this.desktop.screenshot(screenshot, undefined, undefined, undefined, false);
    return { path: screenshot, origin: { x: 0, y: 0 } };
  }

  private async locate(
    candidate: VisionCandidate,
    screenshot: string,
  ): Promise<{ x: number; y: number }> {
    if (candidate.kind === 'ocr') {
      this.ocr ??= await this.createOcr();
      const hit = await this.ocr.findText(screenshot, candidate.text);
      if (!hit) {
        throw new Error('text not found on screen');
      }
      return { x: hit.x, y: hit.y };
    }

    if (!this.desktop.locateImage) {
      throw new Error('desktop port does not support image matching');
    }
    const hit = await this.desktop.locateImage(screenshot, candidate.template, candidate.threshold);
    if (!hit) {
      throw new Error('template not matched');
    }
    return { x: hit.x, y: hit.y };
  }

  private async performPointAction(action: PointAction, x: number, y: number): Promise<void> {
    if (action === 'hover') {
      if (!this.desktop.moveAt) {
        throw new Error('desktop port does not support moveAt');
      }
      await this.desktop.moveAt(x, y);
      return;
    }
    if (action === 'rightClick') {
      await this.desktop.clickAt(x, y, 'right');
      return;
    }
    if (action === 'doubleClick') {
      if (this.desktop.doubleClickAt) {
        await this.desktop.doubleClickAt(x, y);
      } else {
        await this.desktop.clickAt(x, y, 'left');
        await this.desktop.clickAt(x, y, 'left');
      }
      return;
    }
    await this.desktop.clickAt(x, y, 'left');
  }

  async close(): Promise<void> {
    await this.ocr?.close();
    await this.desktop.close();
  }
}
