import { describe, expect, it } from 'vitest';

import { MobileWorker } from '../../src/mobile';

describe('Android logcat reader', () => {
  it('filters by package pid and regex', async () => {
    const calls: string[][] = [];
    const worker = Object.create(MobileWorker.prototype) as MobileWorker;
    (worker as unknown as { adb: (args: string[]) => Promise<Buffer> }).adb = async (args) => {
      calls.push(args);
      if (args.includes('pidof')) return Buffer.from('1234\n');
      return Buffer.from('12-12 10:00:00.000 I/App: started\n12-12 10:00:01.000 E/App: boom\n');
    };

    const result = await worker.logcat({
      packageName: 'com.example.app',
      lines: 100,
      filter: 'boom',
    });

    expect(calls[0]).toEqual(['shell', 'pidof', 'com.example.app']);
    expect(calls[1]).toEqual(['shell', 'logcat', '-d', '-v', 'time', '-t', '100', '--pid', '1234']);
    expect(result.entries).toEqual(['12-12 10:00:01.000 E/App: boom']);
  });
});
