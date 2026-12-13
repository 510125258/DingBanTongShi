#!/usr/bin/env node
import { writeSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';

const PROTOCOL_FD = 3;

function send(payload) {
  writeSync(PROTOCOL_FD, `${JSON.stringify(payload)}\n`);
}

function pluginLog(...args) {
  process.stderr.write(`[plugin] ${args.map((value) => String(value)).join(' ')}\n`);
}

const entry = process.env.DINGBANTONGSHI_PLUGIN_ENTRY;
if (!entry) {
  send({ type: 'error', message: 'DINGBANTONGSHI_PLUGIN_ENTRY is not configured' });
  process.exit(1);
}

let actions;
try {
  const module = await import(pathToFileURL(entry).href);
  actions = module.actions ?? module.default?.actions;
  if (!actions || typeof actions !== 'object' || Array.isArray(actions)) {
    throw new Error('plugin entry must export an actions object');
  }
} catch (error) {
  send({
    type: 'error',
    message: error instanceof Error ? error.message : String(error),
    stack: error instanceof Error ? error.stack : undefined,
  });
  process.exit(1);
}

send({ type: 'ready', actions: Object.keys(actions) });

const reader = createInterface({ input: process.stdin, crlfDelay: Infinity });
reader.on('line', async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let request;
  try {
    request = JSON.parse(trimmed);
  } catch (error) {
    send({
      type: 'response',
      id: null,
      ok: false,
      error: { message: `invalid plugin request: ${String(error)}` },
    });
    return;
  }
  try {
    const action = actions[request.actionId];
    if (typeof action !== 'function') {
      throw new Error(`unknown plugin action: ${request.actionId}`);
    }
    const result = await action({
      input: request.input,
      variables: request.variables ?? {},
      log: pluginLog,
    });
    send({ type: 'response', id: request.id, ok: true, result: result ?? null });
  } catch (error) {
    send({
      type: 'response',
      id: request.id,
      ok: false,
      error: {
        message: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      },
    });
  }
});

reader.on('close', () => {
  process.exit(0);
});
