import { spawn, spawnSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import {
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join, parse, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import type {
  ScriptRunRequest,
  ScriptRunResult,
  ScriptPort,
} from '@dingbantongshi/workflow-engine';

export interface ScriptRunnerOptions {
  nodePath?: string;
  powershellPath?: string;
  runnerPath?: string;
  pythonPath?: string;
  dataWorkerExe?: string;
  pythonRunnerPath?: string;
  sandboxPath?: string;
}

interface ProcessResult {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  timedOut: boolean;
}

function runProcess(
  command: string,
  args: string[],
  options: {
    cwd: string;
    timeoutMs: number;
    env?: NodeJS.ProcessEnv;
    inheritEnv?: boolean;
  },
): Promise<ProcessResult> {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: options.inheritEnv === false ? { ...options.env } : { ...process.env, ...options.env },
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
          windowsHide: true,
          stdio: 'ignore',
        });
      } catch {
        child.kill();
      }
    }, options.timeoutMs);
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
      if (stdout.length > 2_000_000) stdout = stdout.slice(-1_000_000);
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
      if (stderr.length > 1_000_000) stderr = stderr.slice(-500_000);
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      resolve({ stdout, stderr: `${stderr}${String(error)}`, exitCode: null, timedOut });
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      resolve({ stdout, stderr, exitCode: code, timedOut });
    });
  });
}

function resolveExecutable(command: string, env: NodeJS.ProcessEnv): string {
  if (/[\\/]/.test(command) || /^[A-Za-z]:/.test(command)) return command;
  const pathValue = env.PATH ?? process.env.PATH ?? '';
  const extensions = process.platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : [''];
  for (const directory of pathValue.split(process.platform === 'win32' ? ';' : ':')) {
    const trimmed = directory.trim();
    if (!trimmed) continue;
    for (const extension of extensions) {
      const candidate = join(trimmed, `${command}${extension}`);
      if (existsSync(candidate)) return candidate;
    }
  }
  return command;
}

async function runSandboxedProcess(
  helperPath: string,
  command: string,
  args: string[],
  options: {
    cwd: string;
    timeoutMs: number;
    env: NodeJS.ProcessEnv;
    appContainer?: boolean;
    readOnlyPaths?: string[];
    stateDir?: string;
    useDrive?: boolean;
  },
): Promise<ProcessResult> {
  const requestPath = join(options.cwd, 'sandbox-request.json');
  const resolvedCommand = resolveExecutable(command, options.env);
  const readOnlyPaths =
    options.readOnlyPaths ??
    Array.from(new Set([dirname(resolvedCommand)].filter((path) => path && path !== '.')));
  const mapped = options.appContainer && options.useDrive ? mapSandboxDrive(options.cwd) : null;
  const driveRoot = mapped ? `${mapped.drive}\\` : null;
  const rewrite = (value: string): string => {
    if (!driveRoot) return value;
    if (value === options.cwd) return driveRoot;
    if (value.startsWith(`${options.cwd}\\`) || value.startsWith(`${options.cwd}/`)) {
      return `${driveRoot}${value.slice(options.cwd.length + 1)}`;
    }
    return value;
  };
  const effectiveCwd = driveRoot ?? options.cwd;
  const effectiveArgs = args.map(rewrite);
  const effectiveEnv = Object.fromEntries(
    Object.entries(options.env)
      .filter((entry): entry is [string, string] => typeof entry[1] === 'string')
      .map(([key, value]) => [key, rewrite(value)]),
  );
  await writeFile(
    requestPath,
    JSON.stringify({
      command: resolvedCommand,
      args: effectiveArgs,
      cwd: effectiveCwd,
      timeoutMs: options.timeoutMs,
      env: Object.entries(effectiveEnv),
      appContainer: options.appContainer === true,
      readOnlyPaths,
      stateDir: options.stateDir,
    }),
    'utf8',
  );
  return new Promise((resolve) => {
    const child = spawn(helperPath, [requestPath], {
      cwd: options.cwd,
      env: { SystemRoot: process.env.SystemRoot ?? '', WINDIR: process.env.WINDIR ?? '' },
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
          windowsHide: true,
          stdio: 'ignore',
        });
      } catch {
        child.kill();
      }
    }, options.timeoutMs + 5_000);
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
      if (stdout.length > 2_000_000) stdout = stdout.slice(-1_000_000);
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
      if (stderr.length > 1_000_000) stderr = stderr.slice(-500_000);
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      mapped?.cleanup();
      resolve({ stdout, stderr: `${stderr}${String(error)}`, exitCode: null, timedOut });
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      mapped?.cleanup();
      resolve({ stdout, stderr, exitCode: code, timedOut: timedOut || code === 124 });
    });
  });
}

const SAFE_ENV_KEYS = [
  'SystemRoot',
  'WINDIR',
  'COMSPEC',
  'PATH',
  'PATHEXT',
  'TEMP',
  'TMP',
  'USERPROFILE',
  'HOMEDRIVE',
  'HOMEPATH',
  'NUMBER_OF_PROCESSORS',
  'PROCESSOR_ARCHITECTURE',
  'ALLUSERSPROFILE',
  'ProgramData',
  'ProgramFiles',
  'ProgramFiles(x86)',
  'CommonProgramFiles',
  'PUBLIC',
  'USERNAME',
  'USERDOMAIN',
  'COMPUTERNAME',
];

function sanitizedEnvironment(extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const key of SAFE_ENV_KEYS) {
    if (process.env[key] !== undefined) env[key] = process.env[key];
  }
  return { ...env, ...extra };
}

function sandboxStateDir(): string {
  const base = process.env.LOCALAPPDATA?.trim() || tmpdir();
  return join(base, 'DingBanTongShi', 'sandbox-acl');
}

/**
 * AppContainer processes cannot rely on drive-root/parent traversal when
 * PowerShell stats the current directory. Mapping the workspace to a free
 * drive letter keeps the visible path shallow without granting parent ACLs.
 */
function mapSandboxDrive(directory: string): { drive: string; cleanup: () => void } | null {
  if (process.platform !== 'win32') {
    return null;
  }
  for (const letter of 'RSTUVWXYZ') {
    const drive = `${letter}:`;
    if (existsSync(`${drive}\\`)) {
      continue;
    }
    const result = spawnSync('subst', [drive, directory], {
      windowsHide: true,
      stdio: 'ignore',
    });
    if (result.status === 0) {
      let active = true;
      return {
        drive,
        cleanup: () => {
          if (!active) return;
          active = false;
          spawnSync('subst', [drive, '/d'], { windowsHide: true, stdio: 'ignore' });
        },
      };
    }
  }
  return null;
}

async function prepareSandboxEnvironment(
  directory: string,
  env: NodeJS.ProcessEnv,
): Promise<NodeJS.ProcessEnv> {
  const temp = join(directory, 'tmp');
  const home = join(directory, 'home');
  const roaming = join(home, 'AppData', 'Roaming');
  const local = join(home, 'AppData', 'Local');
  await mkdir(temp, { recursive: true });
  await mkdir(roaming, { recursive: true });
  await mkdir(local, { recursive: true });
  const root = parse(home).root;
  return {
    ...env,
    TEMP: temp,
    TMP: temp,
    USERPROFILE: home,
    HOME: home,
    APPDATA: roaming,
    LOCALAPPDATA: local,
    HOMEDRIVE: root.replace(/[\\/]+$/, ''),
    HOMEPATH: home.slice(Math.max(0, root.length - 1)),
  };
}

const SANDBOX_SKIP_NAMES = new Set([
  'site-packages',
  'test',
  'tests',
  'idlelib',
  'tkinter',
  'turtledemo',
  'ensurepip',
  'venv',
  'doc',
  'tools',
  'include',
  'libs',
  'library',
  'share',
  'scripts',
  'tcl',
  'tkinter',
  'license.txt',
  'news.txt',
  '__pycache__',
]);
const SANDBOX_ROOT_EXTENSIONS = new Set(['.exe', '.dll', '.pyd', '.zip']);

async function pythonSourceRoot(pythonPath: string): Promise<string> {
  const directory = dirname(pythonPath);
  if (basename(directory).toLowerCase() !== 'scripts') {
    return directory;
  }
  try {
    const config = await readFile(join(dirname(directory), 'pyvenv.cfg'), 'utf8');
    for (const line of config.split(/\r?\n/)) {
      const match = /^\s*home\s*=\s*(.+)$/i.exec(line);
      if (!match?.[1]) continue;
      const home = match[1].trim().replace(/^"|"$/g, '');
      if (existsSync(join(home, 'python.exe'))) {
        return home;
      }
    }
  } catch {
    // Fall back to the venv directory.
  }
  return directory;
}

async function pythonRuntimeKey(root: string): Promise<string> {
  const executable = await stat(join(root, 'python.exe'));
  let dllName = 'python3.dll';
  try {
    const entries = await readdir(root);
    dllName =
      entries.find((name) => /^python3\d*\.dll$/i.test(name)) ??
      entries.find(
        (name) => name.toLowerCase().startsWith('python') && name.toLowerCase().endsWith('.dll'),
      ) ??
      dllName;
  } catch {
    // The key still includes the executable timestamp.
  }
  let dllSize = 0;
  let dllMtime = 0;
  try {
    const dll = await stat(join(root, dllName));
    dllSize = dll.size;
    dllMtime = Math.floor(dll.mtimeMs);
  } catch {
    // Optional.
  }
  return `py-v2-${Math.floor(executable.mtimeMs)}-${executable.size}-${dllMtime}-${dllSize}`;
}

async function ensureSandboxPython(pythonPath: string): Promise<string> {
  const source = await pythonSourceRoot(pythonPath);
  const key = await pythonRuntimeKey(source);
  const target = join(sandboxStateDir(), 'python', key);
  const executable = join(target, 'python.exe');
  if (existsSync(executable)) {
    return executable;
  }
  await mkdir(dirname(target), { recursive: true });
  const temporary = `${target}.tmp-${process.pid}-${Date.now().toString(36)}`;
  await rm(temporary, { recursive: true, force: true });
  try {
    await cp(source, temporary, {
      recursive: true,
      force: true,
      filter: (src) => {
        const rel = relative(source, src);
        if (!rel) return true;
        const parts = rel.split(sep);
        const name = basename(src).toLowerCase();
        if (SANDBOX_SKIP_NAMES.has(name)) return false;
        if (extname(src).toLowerCase() === '.pyc') return false;
        if (parts.length === 1) {
          try {
            if (
              statSync(src).isFile() &&
              !SANDBOX_ROOT_EXTENSIONS.has(extname(src).toLowerCase())
            ) {
              return false;
            }
          } catch {
            return false;
          }
        }
        return true;
      },
    });
    try {
      await rename(temporary, target);
    } catch (error) {
      if (existsSync(join(target, 'python.exe'))) {
        await rm(temporary, { recursive: true, force: true });
      } else {
        throw error;
      }
    }
  } catch (error) {
    await rm(temporary, { recursive: true, force: true });
    throw new Error(
      `无法准备隔离的 Python 运行时：${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
  return executable;
}

function parseOutput(raw: string, process: ProcessResult): unknown {
  let payload: { ok?: boolean; result?: unknown; error?: { message?: string } };
  try {
    payload = JSON.parse(raw) as typeof payload;
  } catch {
    throw new Error(`代码没有返回有效结果。${process.stderr || process.stdout}`.slice(0, 2000));
  }
  if (payload.ok !== true) {
    throw new Error((payload.error?.message || '代码执行失败。').slice(0, 2000));
  }
  return payload.result;
}

export class ScriptRunner implements ScriptPort {
  private readonly nodePath: string;
  private readonly powershellPath: string;
  private readonly runnerPath: string;
  private readonly pythonPath: string;
  private readonly dataWorkerExe: string | undefined;
  private readonly pythonRunnerPath: string;
  private readonly sandboxPath: string | undefined;
  private sandboxPythonPromise: Promise<string> | undefined;

  constructor(options: ScriptRunnerOptions = {}) {
    this.nodePath = options.nodePath ?? process.execPath;
    this.powershellPath = options.powershellPath ?? 'powershell.exe';
    const packageRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
    const repoRoot = resolve(packageRoot, '..', '..');
    this.runnerPath = options.runnerPath ?? join(packageRoot, 'bin', 'code-runner.mjs');
    this.dataWorkerExe =
      options.dataWorkerExe ?? process.env.DINGBANTONGSHI_DATA_WORKER_EXE ?? undefined;
    const venvPython = join(repoRoot, '.venv', 'Scripts', 'python.exe');
    this.pythonPath = options.pythonPath ?? (existsSync(venvPython) ? venvPython : 'python');
    this.pythonRunnerPath =
      options.pythonRunnerPath ?? join(repoRoot, 'workers', 'data-worker', 'code_runner.py');
    const sandboxCandidates = [
      process.env.DINGBANTONGSHI_SCRIPT_SANDBOX_EXE,
      join(
        repoRoot,
        'workers',
        'script-sandbox',
        'target',
        'release',
        'dingbantongshi-script-sandbox.exe',
      ),
      join(repoRoot, 'script-sandbox', 'dingbantongshi-script-sandbox.exe'),
    ].filter((value): value is string => Boolean(value));
    this.sandboxPath =
      options.sandboxPath ??
      (process.env.DINGBANTONGSHI_SCRIPT_SANDBOX !== '0'
        ? sandboxCandidates.find((candidate) => existsSync(candidate))
        : undefined);
  }

  async run(request: ScriptRunRequest): Promise<ScriptRunResult> {
    const directory = await mkdtemp(join(tmpdir(), 'dingbantongshi-code-'));
    try {
      if (request.language === 'powershell') {
        return await this.runPowerShell(directory, request);
      }
      if (request.language === 'python') {
        return await this.runPython(directory, request);
      }
      return await this.runJavascript(directory, request);
    } finally {
      await rm(directory, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  private async runJavascript(
    directory: string,
    request: ScriptRunRequest,
  ): Promise<ScriptRunResult> {
    const outputPath = join(directory, 'output.json');
    const requestPath = join(directory, 'request.json');
    await writeFile(
      requestPath,
      JSON.stringify({
        code: request.code,
        input: request.input,
        variables: request.variables,
        outputPath,
        permissionProfile: request.permissionProfile ?? 'standard',
      }),
      'utf8',
    );
    const process = await runProcess(this.nodePath, [this.runnerPath, requestPath], {
      cwd: directory,
      timeoutMs: request.timeoutMs ?? 60_000,
    });
    if (process.timedOut) {
      throw new Error('代码执行超时，已终止。');
    }
    let raw: string;
    try {
      raw = await readFile(outputPath, 'utf8');
    } catch {
      throw new Error(
        `JavaScript 执行失败：${(process.stderr || process.stdout || '没有输出').slice(0, 2000)}`,
      );
    }
    return {
      result: parseOutput(raw, process),
      stdout: process.stdout,
      stderr: process.stderr,
    };
  }

  private sandboxPython(): Promise<string> {
    this.sandboxPythonPromise ??= ensureSandboxPython(this.pythonPath).catch((error: unknown) => {
      this.sandboxPythonPromise = undefined;
      throw error;
    });
    return this.sandboxPythonPromise;
  }

  private async runPython(directory: string, request: ScriptRunRequest): Promise<ScriptRunResult> {
    const outputPath = join(directory, 'output.json');
    const requestPath = join(directory, 'request.json');
    await writeFile(
      requestPath,
      JSON.stringify({
        code: request.code,
        input: request.input,
        variables: request.variables,
        outputPath,
      }),
      'utf8',
    );
    const trusted = request.permissionProfile === 'trusted';
    const sandboxed = !trusted && Boolean(this.sandboxPath);
    let runnerScript = this.pythonRunnerPath;
    if (sandboxed && !(this.dataWorkerExe && existsSync(this.dataWorkerExe))) {
      runnerScript = join(directory, 'code_runner.py');
      await cp(this.pythonRunnerPath, runnerScript);
    }
    let command: string;
    let args: string[];
    if (this.dataWorkerExe && existsSync(this.dataWorkerExe)) {
      command = this.dataWorkerExe;
      args = ['--run-code', requestPath];
    } else if (existsSync(this.pythonRunnerPath)) {
      command = sandboxed ? await this.sandboxPython() : this.pythonPath;
      args = trusted ? [runnerScript, requestPath] : ['-I', '-S', '-B', runnerScript, requestPath];
    } else {
      throw new Error('Python 代码执行器不可用，请重新安装客户端。');
    }
    const env = trusted
      ? { PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' }
      : sanitizedEnvironment({
          PYTHONUTF8: '1',
          PYTHONIOENCODING: 'utf-8',
          PYTHONNOUSERSITE: '1',
          PYTHONPATH: '',
        });
    const process =
      !trusted && this.sandboxPath
        ? await runSandboxedProcess(this.sandboxPath, command, args, {
            cwd: directory,
            timeoutMs: request.timeoutMs ?? 60_000,
            env: await prepareSandboxEnvironment(directory, env),
            appContainer: true,
            stateDir: sandboxStateDir(),
          })
        : await runProcess(command, args, {
            cwd: directory,
            timeoutMs: request.timeoutMs ?? 60_000,
            inheritEnv: trusted,
            env,
          });
    if (process.timedOut) {
      throw new Error('代码执行超时，已终止。');
    }
    let raw: string;
    try {
      raw = await readFile(outputPath, 'utf8');
    } catch {
      throw new Error(
        `Python 执行失败：${(process.stderr || process.stdout || '没有输出').slice(0, 2000)}`,
      );
    }
    return {
      result: parseOutput(raw.replace(/^\uFEFF/, ''), process),
      stdout: process.stdout,
      stderr: process.stderr,
    };
  }

  private async runPowerShell(
    directory: string,
    request: ScriptRunRequest,
  ): Promise<ScriptRunResult> {
    const outputPath = join(directory, 'output.json');
    const inputPath = join(directory, 'input.json');
    const variablesPath = join(directory, 'variables.json');
    const scriptPath = join(directory, 'script.ps1');
    await writeFile(inputPath, JSON.stringify(request.input ?? {}), 'utf8');
    await writeFile(variablesPath, JSON.stringify(request.variables ?? {}), 'utf8');
    const wrapper = [
      ...(request.permissionProfile === 'trusted'
        ? []
        : ["$ExecutionContext.SessionState.LanguageMode = 'ConstrainedLanguage'"]),
      'if ($env:DINGBANTONGSHI_SANDBOX_CWD) { Set-Location -LiteralPath $env:DINGBANTONGSHI_SANDBOX_CWD }',
      "$ErrorActionPreference = 'Stop'",
      '$codeInput = Get-Content -Raw -LiteralPath $env:DINGBANTONGSHI_CODE_INPUT | ConvertFrom-Json',
      '$variables = Get-Content -Raw -LiteralPath $env:DINGBANTONGSHI_CODE_VARIABLES | ConvertFrom-Json',
      '$result = $null',
      request.code,
      '',
      '@{ ok = $true; result = $result } | ConvertTo-Json -Depth 50 -Compress | Set-Content -LiteralPath $env:DINGBANTONGSHI_CODE_OUTPUT -Encoding utf8',
    ].join('\n');
    await writeFile(scriptPath, wrapper, 'utf8');
    const powershellArgs = [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      scriptPath,
    ];
    const powershellEnv =
      request.permissionProfile === 'trusted'
        ? {
            DINGBANTONGSHI_CODE_INPUT: inputPath,
            DINGBANTONGSHI_CODE_VARIABLES: variablesPath,
            DINGBANTONGSHI_CODE_OUTPUT: outputPath,
            DINGBANTONGSHI_SANDBOX_CWD: directory,
          }
        : sanitizedEnvironment({
            DINGBANTONGSHI_CODE_INPUT: inputPath,
            DINGBANTONGSHI_CODE_VARIABLES: variablesPath,
            DINGBANTONGSHI_CODE_OUTPUT: outputPath,
            DINGBANTONGSHI_SANDBOX_CWD: directory,
            __PSLockDownPolicy: '4',
          });
    const process =
      request.permissionProfile !== 'trusted' && this.sandboxPath
        ? await runSandboxedProcess(this.sandboxPath, this.powershellPath, powershellArgs, {
            cwd: directory,
            timeoutMs: request.timeoutMs ?? 60_000,
            env: await prepareSandboxEnvironment(directory, powershellEnv),
            appContainer: true,
            stateDir: sandboxStateDir(),
            useDrive: true,
          })
        : await runProcess(this.powershellPath, powershellArgs, {
            cwd: directory,
            timeoutMs: request.timeoutMs ?? 60_000,
            inheritEnv: request.permissionProfile === 'trusted',
            env: powershellEnv,
          });
    if (process.timedOut) {
      throw new Error('代码执行超时，已终止。');
    }
    let raw: string;
    try {
      raw = await readFile(outputPath, 'utf8');
    } catch {
      throw new Error(
        `PowerShell 执行失败：${(process.stderr || process.stdout || '没有输出').slice(0, 2000)}`,
      );
    }
    return {
      result: parseOutput(raw.replace(/^\uFEFF/, ''), process),
      stdout: process.stdout,
      stderr: process.stderr,
    };
  }
}

export function createScriptRunner(options: ScriptRunnerOptions = {}): ScriptRunner {
  return new ScriptRunner(options);
}
