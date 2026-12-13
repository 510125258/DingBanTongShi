import { spawn } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  DesktopWorkerClient,
  OcrFallbackDesktopPort,
  OcrWorkerClient,
} from '@dingbantongshi/python-worker-client';
import { runWorkflow } from '@dingbantongshi/workflow-engine';
import { describe, expect, it } from 'vitest';

const enabled = process.env.DINGBANTONGSHI_UIA === '1';
const fixtureScript = fileURLToPath(
  new URL('../../../../tests/fixtures/desktop/uia-smoke.ps1', import.meta.url),
);
const fixtureTitle = 'DingBanTongShi Node Matrix';

describe.skipIf(!enabled)('desktop engine integration', () => {
  it('drives Calculator through the workflow engine', async () => {
    spawn('calc.exe', { detached: true, stdio: 'ignore' }).unref();
    await new Promise((resolve) => setTimeout(resolve, 2500));

    const desktop = await DesktopWorkerClient.launch();

    try {
      const result = await runWorkflow(
        {
          schemaVersion: '0.1',
          workflowId: 'desktop-calculator',
          name: 'Calculator',
          nodes: [
            {
              id: 'n1',
              type: 'desktop.window',
              params: { action: 'focus', title: '计算器' },
            },
            {
              id: 'n2',
              type: 'desktop.click',
              params: { target: 'auto_id=clearButton', window: '计算器' },
            },
            {
              id: 'n3',
              type: 'desktop.click',
              params: { target: 'auto_id=num1Button', window: '计算器' },
            },
            {
              id: 'n4',
              type: 'desktop.click',
              params: { target: 'auto_id=plusButton', window: '计算器' },
            },
            {
              id: 'n5',
              type: 'desktop.click',
              params: { target: 'auto_id=num2Button', window: '计算器' },
            },
            {
              id: 'n6',
              type: 'desktop.click',
              params: { target: 'auto_id=equalButton', window: '计算器' },
            },
          ],
          edges: [
            { from: 'n1', to: 'n2' },
            { from: 'n2', to: 'n3' },
            { from: 'n3', to: 'n4' },
            { from: 'n4', to: 'n5' },
            { from: 'n5', to: 'n6' },
          ],
        },
        { desktop },
      );

      expect(result.status).toBe('success');
      expect(await desktop.readText('auto_id=CalculatorResults', '计算器')).toContain('3');
      await desktop.window('close', '计算器');
    } finally {
      await desktop.close();
    }
  }, 60000);
});

describe.skipIf(!enabled)('desktop node matrix', () => {
  it('executes the fixture nodes through the workflow engine', async () => {
    const fixture = spawn(
      'powershell.exe',
      [
        '-NoProfile',
        '-STA',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        fixtureScript,
        '-Title',
        fixtureTitle,
      ],
      { stdio: 'ignore' },
    );

    const desktopClient = await DesktopWorkerClient.launch();
    const ocr = await OcrWorkerClient.launch();
    const desktop = new OcrFallbackDesktopPort(desktopClient, async () => ocr, {
      screenshotDir: join(tmpdir(), 'dingbantongshi-desktop-node-matrix'),
    });
    const stamp = Date.now();
    const screenshotPath = join(tmpdir(), `dingbantongshi-desktop-node-${stamp}.png`);
    const templatePath = join(tmpdir(), `dingbantongshi-desktop-template-${stamp}.png`);
    const selectedPath = join(tmpdir(), `dingbantongshi-desktop-${stamp}.txt`);

    try {
      await desktopClient.waitWindow(fixtureTitle, 20000, true);
      await writeFile(selectedPath, 'matrix', 'utf8');
      await desktopClient.screenshot(templatePath, 'auto_id=digitButton', fixtureTitle);

      const steps: Array<[string, Record<string, unknown>]> = [
        ['desktop.waitWindow', { title: fixtureTitle, state: 'appears', timeoutMs: 20000 }],
        ['desktop.window', { action: 'focus', title: fixtureTitle }],
        ['desktop.click', { target: 'auto_id=digitButton', window: fixtureTitle }],
        [
          'desktop.readText',
          { target: 'auto_id=statusText', window: fixtureTitle, output: 'status' },
        ],
        [
          'desktop.assert',
          {
            target: 'auto_id=statusText',
            kind: 'text',
            expected: '数字7',
            window: fixtureTitle,
          },
        ],
        [
          'desktop.type',
          { target: 'auto_id=notesInput', value: 'matrix value', window: fixtureTitle },
        ],
        ['desktop.keys', { keys: 'Ctrl+A', window: fixtureTitle }],
        ['desktop.keys', { keys: '替换', window: fixtureTitle }],
        [
          'desktop.readText',
          { target: 'auto_id=notesInput', window: fixtureTitle, output: 'note' },
        ],
        [
          'desktop.assert',
          { target: 'auto_id=notesInput', kind: 'text', expected: '替换', window: fixtureTitle },
        ],
        ['desktop.clipboard', { action: 'write', value: 'matrix clipboard' }],
        ['desktop.clipboard', { action: 'read', output: 'clip' }],
        ['desktop.select', { target: 'auto_id=periodCombo', value: '下月', window: fixtureTitle }],
        [
          'desktop.toggle',
          { target: 'auto_id=rememberCheck', checked: true, window: fixtureTitle },
        ],
        ['desktop.tree', { target: 'auto_id=ordersRoot', expanded: false, window: fixtureTitle }],
        [
          'desktop.readTable',
          { target: 'auto_id=ordersList', window: fixtureTitle, output: 'rows' },
        ],
        ['desktop.listWindows', { filter: fixtureTitle, output: 'windows' }],
        ['desktop.listControls', { window: fixtureTitle, maxItems: 200, output: 'controls' }],
        ['desktop.screenshot', { path: screenshotPath, window: fixtureTitle }],
        ['desktop.scroll', { target: 'auto_id=ordersList', delta: -6, window: fixtureTitle }],
        [
          'desktop.drag',
          { target: 'control_type=Slider;name=音量滑块', dx: -40, dy: 0, window: fixtureTitle },
        ],
        ['desktop.hover', { target: 'auto_id=digitButton', window: fixtureTitle }],
        ['desktop.moveMouse', { target: 'auto_id=digitButton', window: fixtureTitle }],
        ['desktop.waitIdle', { window: fixtureTitle, timeoutMs: 5000, stableMs: 300 }],
        [
          'desktop.waitFor',
          { target: 'auto_id=statusText', window: fixtureTitle, timeoutMs: 5000 },
        ],
        [
          'desktop.waitGone',
          { target: 'auto_id=missingControl', window: fixtureTitle, timeoutMs: 1000 },
        ],
        ['desktop.waitImage', { template: templatePath, state: 'appear', timeoutMs: 5000 }],
        ['desktop.clickText', { text: 'MATRIX7', window: fixtureTitle }],
        [
          'desktop.readText',
          { target: 'auto_id=statusText', window: fixtureTitle, output: 'ocrStatus' },
        ],
        ['desktop.click', { target: 'auto_id=openDialogButton', window: fixtureTitle }],
        [
          'desktop.waitWindow',
          { title: 'DingBanTongShi Fixture Open', state: 'appears', timeoutMs: 10000 },
        ],
        [
          'desktop.fileDialog',
          { path: selectedPath, mode: 'open', window: 'DingBanTongShi Fixture Open' },
        ],
        [
          'desktop.waitWindow',
          { title: 'DingBanTongShi Fixture Open', state: 'disappears', timeoutMs: 10000 },
        ],
        [
          'desktop.readText',
          { target: 'auto_id=statusText', window: fixtureTitle, output: 'savedPath' },
        ],
      ];
      const nodes = steps.map(([type, params], index) => ({
        id: `n${index + 1}`,
        type: type as never,
        params,
      }));
      const edges = nodes.slice(1).map((node, index) => ({
        from: nodes[index]!.id,
        to: node.id,
      }));

      const result = await runWorkflow(
        {
          schemaVersion: '0.1',
          workflowId: 'desktop-node-matrix',
          name: 'Desktop Node Matrix',
          nodes,
          edges,
        },
        { desktop },
      );

      expect(result.status).toBe('success');
      expect(result.variables.status).toBe('数字7');
      expect(result.variables.note).toBe('替换');
      expect(result.variables.clip).toBe('matrix clipboard');
      expect(result.variables.ocrStatus).toBe('数字7');
      expect(result.variables.savedPath).toBe(selectedPath);
      expect(Array.isArray(result.variables.rows)).toBe(true);
      expect((result.variables.rows as string[][]).map((row) => row[0])).toContain('A-1');
      expect((result.variables.windows as string[][]).some((row) => row[0] === fixtureTitle)).toBe(
        true,
      );
      expect((result.variables.controls as string[][]).some((row) => row[1] === '订单列表')).toBe(
        true,
      );
    } finally {
      await desktop.close();
      await ocr.close();
      if (fixture.exitCode === null) {
        fixture.kill();
      }
    }
  }, 180000);
});

describe.skipIf(!enabled)('desktop launch variables', () => {
  it('passes the launched window title to later nodes', async () => {
    const source = join(tmpdir(), `dingbantongshi-launch-${Date.now()}.txt`);
    await writeFile(source, 'launch variable', 'utf8');
    const desktop = await DesktopWorkerClient.launch();
    try {
      const result = await runWorkflow(
        {
          schemaVersion: '0.1',
          workflowId: 'desktop-launch-variable',
          name: 'Desktop launch variable',
          variables: { windowTitle: { type: 'string', value: '' } },
          nodes: [
            { id: 'n1', type: 'desktop.launchApp', params: { path: source } },
            {
              id: 'n2',
              type: 'desktop.readText',
              params: {
                target: 'control_type=Document',
                window: '{{windowTitle}}',
                output: 'text',
              },
            },
          ],
          edges: [{ from: 'n1', to: 'n2' }],
        },
        { desktop },
      );

      expect(result.status).toBe('success');
      expect(String(result.variables.windowTitle)).toContain('dingbantongshi-launch');
      expect(String(result.variables.text)).toContain('launch variable');
      await desktop.window('close', String(result.variables.windowTitle)).catch(() => undefined);
    } finally {
      await desktop.close();
    }
  }, 60000);
});
