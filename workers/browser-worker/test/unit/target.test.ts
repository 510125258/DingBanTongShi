import { describe, expect, it } from 'vitest';

import { parseTarget } from '../../src/index';

describe('parseTarget', () => {
  it('parses a simple selector', () => {
    expect(parseTarget('#submit')).toEqual({ chain: ['#submit'] });
  });

  it('parses a shadow DOM chain', () => {
    expect(parseTarget('my-card >> #shadow-text')).toEqual({
      chain: ['my-card', '#shadow-text'],
    });
  });

  it('parses an iframe target', () => {
    expect(parseTarget('frame=#frame >> #iframe-button')).toEqual({
      frame: '#frame',
      chain: ['#iframe-button'],
    });
  });

  it('parses nested iframe targets', () => {
    expect(parseTarget('frame=#outer >> frame=#inner >> #iframe-button')).toEqual({
      frames: [{ selector: '#outer' }, { selector: '#inner' }],
      frame: '#outer',
      chain: ['#iframe-button'],
    });
  });

  it('parses a frame URL target', () => {
    expect(
      parseTarget(`frame-url=${encodeURIComponent('http://127.0.0.1/frame.html')}>>#inside`),
    ).toEqual({
      frameUrl: 'http://127.0.0.1/frame.html',
      chain: ['#inside'],
    });
  });

  it('parses ordered multi-strategy targets', () => {
    expect(parseTarget('css=#login || text=登录 || xpath=//button')).toEqual({
      chain: [],
      multi: ['css=#login', 'text=登录', 'xpath=//button'],
    });
  });

  it('rejects empty targets', () => {
    expect(() => parseTarget('   ')).toThrow('target must not be empty');
  });

  it('rejects a frame without an inner selector', () => {
    expect(() => parseTarget('frame=#frame')).toThrow(
      'frame target must include an inner selector',
    );
  });
});
