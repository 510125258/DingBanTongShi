import { describe, expect, it } from 'vitest';

import { redactArtifactData } from '../src/artifactRedaction';

describe('artifact auto redaction', () => {
  it('redacts HAR headers, cookies and URL query secrets', () => {
    const har = {
      log: {
        entries: [
          {
            request: {
              url: 'https://shop.example.com/orders?token=abc123&page=1',
              headers: [
                { name: 'Authorization', value: 'Bearer secret-token' },
                { name: 'Cookie', value: 'sessionid=abc123' },
                { name: 'Accept', value: 'application/json' },
              ],
              cookies: [{ name: 'sessionid', value: 'abc123' }],
              queryString: [
                { name: 'token', value: 'abc123' },
                { name: 'page', value: '1' },
              ],
            },
            response: { status: 200 },
          },
        ],
      },
    };

    const result = redactArtifactData(Buffer.from(JSON.stringify(har)), 'application/json');
    expect(result.redacted).toBe(true);
    expect(result.rules).toEqual(expect.arrayContaining(['header-secret', 'secret-query']));
    const redacted = JSON.parse(result.data.toString('utf8')) as typeof har;
    const request = redacted.log.entries[0]!.request;
    expect(request.headers[0]!.value).toBe('***');
    expect(request.headers[1]!.value).toBe('***');
    expect(request.headers[2]!.value).toBe('application/json');
    expect(request.cookies[0]!.value).toBe('***');
    expect(request.queryString[0]!.value).toBe('***');
    expect(request.queryString[1]!.value).toBe('1');
    expect(request.url).toBe('https://shop.example.com/orders?token=***&page=1');
  });

  it('redacts bearer tokens in plain text', () => {
    const result = redactArtifactData(
      Buffer.from('Authorization: Bearer abcdefgh12345'),
      'text/plain',
    );
    expect(result.redacted).toBe(true);
    expect(result.data.toString()).toContain('Bearer ***');
  });

  it('leaves binary artifacts unchanged', () => {
    const image = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
    const result = redactArtifactData(image, 'image/png');
    expect(result.redacted).toBe(false);
    expect(result.data.equals(image)).toBe(true);
  });
});
