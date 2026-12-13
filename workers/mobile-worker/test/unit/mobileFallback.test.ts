import { describe, expect, it } from 'vitest';

import { mobileFallbackCandidates } from '../../src/mobileFallback';

describe('mobileFallbackCandidates', () => {
  it('extracts text, ocr and image fallbacks in order', () => {
    expect(
      mobileFallbackCandidates(
        'id=com.example:id/login || text=登录 || bare text || image@0.9=data:image/png;base64,AAAA',
      ),
    ).toEqual([
      { kind: 'ocr', text: '登录' },
      { kind: 'ocr', text: 'bare text' },
      {
        kind: 'image',
        template: 'data:image/png;base64,AAAA',
        threshold: 0.9,
      },
    ]);
  });

  it('uses the default image threshold and ignores UI-only strategies', () => {
    expect(mobileFallbackCandidates('id=login || desc=Sign in || image=template.png')).toEqual([
      { kind: 'image', template: 'template.png', threshold: 0.85 },
    ]);
  });

  it('returns no fallbacks for UI-only selectors', () => {
    expect(mobileFallbackCandidates('id=login || class=android.widget.Button')).toEqual([]);
  });
});
