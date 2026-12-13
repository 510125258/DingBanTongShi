import { describe, expect, it } from 'vitest';

import { createScriptRunner } from '../../src/scriptRunner';

describe('ScriptRunner', () => {
  const runner = createScriptRunner();

  it('runs JavaScript with input and variables', async () => {
    const result = await runner.run({
      language: 'javascript',
      code: 'return { total: input.a + input.b, dir: variables.downloadDir };',
      input: { a: 2, b: 3 },
      variables: { downloadDir: 'C:/DingBanTongShi' },
    });

    expect(result.result).toEqual({ total: 5, dir: 'C:/DingBanTongShi' });
  });

  it('sandboxes JavaScript by default and withholds require/process', async () => {
    const result = await runner.run({
      language: 'javascript',
      code: 'return { requireType: typeof require, processType: typeof process, total: input.a + 1 };',
      input: { a: 2 },
      variables: {},
    });

    expect(result.result).toEqual({
      requireType: 'undefined',
      processType: 'undefined',
      total: 3,
    });
  });

  it('allows host access only with the trusted profile', async () => {
    const result = await runner.run({
      language: 'javascript',
      code: 'return { requireType: typeof require, base: require("node:path").basename("C:/a/b.txt") };',
      input: {},
      variables: {},
      permissionProfile: 'trusted',
    });

    expect(result.result).toEqual({ requireType: 'function', base: 'b.txt' });
  });

  it('reports JavaScript errors', async () => {
    await expect(
      runner.run({
        language: 'javascript',
        code: 'throw new Error("boom");',
        input: {},
        variables: {},
      }),
    ).rejects.toThrow('boom');
  });

  it('runs PowerShell and returns $result', async () => {
    const result = await runner.run({
      language: 'powershell',
      code: '$result = @{ total = [int]$codeInput.a + [int]$codeInput.b }',
      input: { a: 4, b: 6 },
      variables: {},
    });

    expect((result.result as { total: number }).total).toBe(10);
  });

  it('runs Python with input and variables', async () => {
    const result = await runner.run({
      language: 'python',
      code: 'return {"total": input["a"] + input["b"], "name": variables["name"]}',
      input: { a: 5, b: 7 },
      variables: { name: 'DingBanTongShi' },
    });

    expect(result.result).toEqual({ total: 12, name: 'DingBanTongShi' });
  });

  it('terminates sandboxed PowerShell that exceeds the timeout', async () => {
    await expect(
      runner.run({
        language: 'powershell',
        code: 'Start-Sleep -Seconds 30',
        input: {},
        variables: {},
        timeoutMs: 500,
      }),
    ).rejects.toThrow('超时');
  });

  it('terminates JavaScript that exceeds the timeout', async () => {
    await expect(
      runner.run({
        language: 'javascript',
        code: 'await new Promise((resolve) => setTimeout(resolve, 5000)); return 1;',
        input: {},
        variables: {},
        timeoutMs: 500,
        permissionProfile: 'trusted',
      }),
    ).rejects.toThrow('超时');
  });
});
