#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';

const request = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const require = createRequire(import.meta.url);

function writeResult(payload) {
  writeFileSync(request.outputPath, JSON.stringify(payload), 'utf8');
}

function writeFailure(error) {
  writeResult({
    ok: false,
    error: {
      message: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    },
  });
  process.exitCode = 1;
}

async function runTrusted() {
  const fn = new Function(
    'input',
    'variables',
    'require',
    'console',
    `return (async () => {\n${request.code}\n})();`,
  );
  const result = await fn(request.input, request.variables, require, console);
  writeResult({ ok: true, result: result ?? null });
}

async function runSandboxed() {
  const context = vm.createContext(Object.create(null), {
    codeGeneration: { strings: false, wasm: false },
  });
  const setup = `
    globalThis.input = ${JSON.stringify(request.input ?? {})};
    globalThis.variables = ${JSON.stringify(request.variables ?? {})};
    globalThis.__dingbantongshiLogs = [];
    globalThis.console = {
      log: (...args) => __dingbantongshiLogs.push(args.map((value) => String(value)).join(' ')),
      info: (...args) => __dingbantongshiLogs.push(args.map((value) => String(value)).join(' ')),
      warn: (...args) => __dingbantongshiLogs.push(args.map((value) => String(value)).join(' ')),
      error: (...args) => __dingbantongshiLogs.push(args.map((value) => String(value)).join(' ')),
    };
  `;
  vm.runInContext(setup, context, { timeout: 5_000 });
  const script = new vm.Script(`(async () => {\n${request.code}\n})()`);
  const result = await script.runInContext(context, {
    timeout: Math.max(1_000, Number(request.timeoutMs) || 60_000),
  });
  const logs = vm.runInContext('globalThis.__dingbantongshiLogs', context);
  if (Array.isArray(logs) && logs.length > 0) {
    process.stdout.write(`${logs.join('\n')}\n`);
  }
  writeResult({ ok: true, result: result ?? null });
}

try {
  if (request.permissionProfile === 'trusted') {
    await runTrusted();
  } else {
    await runSandboxed();
  }
} catch (error) {
  writeFailure(error);
}
