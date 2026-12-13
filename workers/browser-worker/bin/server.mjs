#!/usr/bin/env node

import readline from 'node:readline';

import { BrowserWorker } from '../dist/index.js';

let worker;

function send(payload) {
  process.stdout.write(`${JSON.stringify(payload)}\n`);
}

function errorPayload(error) {
  return {
    message: error instanceof Error ? error.message : String(error),
    stack: error instanceof Error ? error.stack : undefined,
  };
}

async function handle(command) {
  const params = command.params ?? {};
  switch (command.action) {
    case 'open':
      await worker.open(params.url);
      return undefined;
    case 'click':
      await worker.click(params.target);
      return undefined;
    case 'type':
      await worker.type(params.target, params.value);
      return undefined;
    case 'select':
      await worker.select(params.target, params.value);
      return undefined;
    case 'download':
      return worker.download(params.target, params.saveTo);
    case 'upload':
      await worker.upload(params.target, params.files);
      return undefined;
    case 'readTable':
      return worker.readTable(params.target);
    case 'waitFor':
      await worker.waitFor(params.target, params.timeoutMs);
      return undefined;
    case 'screenshot':
      await worker.screenshot(params.path, {
        fullPage: params.fullPage,
        target: params.target,
      });
      return undefined;
    case 'rightClick':
      await worker.rightClick(params.target, params.timeoutMs);
      return undefined;
    case 'drag':
      await worker.drag(params.source, params.target, params.timeoutMs);
      return undefined;
    case 'fillDate':
      await worker.fillDate(params.target, params.value);
      return undefined;
    case 'getCookies':
      return worker.getCookies();
    case 'setCookie':
      await worker.setCookie(params);
      return undefined;
    case 'clearCookies':
      await worker.clearCookies();
      return undefined;
    case 'getStorage':
      return worker.getStorage(params.type, params.key);
    case 'setStorage':
      await worker.setStorage(params.type, params.key, params.value);
      return undefined;
    case 'removeStorage':
      await worker.removeStorage(params.type, params.key);
      return undefined;
    case 'clearStorage':
      await worker.clearStorage(params.type);
      return undefined;
    case 'newTab':
      await worker.newTab(params.url, params.timeoutMs);
      return undefined;
    case 'switchTab':
      await worker.switchTab(params.target, params.timeoutMs);
      return undefined;
    case 'closeTab':
      await worker.closeTab(params.target);
      return undefined;
    case 'clickPopup':
      await worker.clickPopup(params.target, params.timeoutMs);
      return undefined;
    case 'switchFrame':
      await worker.switchFrame(params.frame);
      return undefined;
    case 'setDialogPolicy':
      await worker.setDialogPolicy(params.accept, params.promptText);
      return undefined;
    case 'close':
      return undefined;
    default:
      throw new Error(`unsupported command: ${command.action}`);
  }
}

try {
  worker = await BrowserWorker.launch({ headless: true });
  send({ type: 'ready' });
} catch (error) {
  send({ type: 'error', error: errorPayload(error) });
  process.exit(1);
}

const input = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
});

input.on('line', async (line) => {
  let command;
  try {
    command = JSON.parse(line);
  } catch (error) {
    send({ id: null, ok: false, error: errorPayload(error) });
    return;
  }

  try {
    const result = await handle(command);
    send({ id: command.id, ok: true, result });
    if (command.action === 'close') {
      await worker.close();
      process.exit(0);
    }
  } catch (error) {
    send({ id: command.id, ok: false, error: errorPayload(error) });
  }
});

input.on('close', async () => {
  await worker.close().catch(() => undefined);
  process.exit(0);
});
