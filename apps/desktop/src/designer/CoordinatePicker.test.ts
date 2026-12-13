import { describe, expect, it } from 'vitest';

import { screenCoordinate, screenRegion, type ScreenCapture } from './CoordinatePicker';

describe('coordinate picker', () => {
  const capture: ScreenCapture = {
    dataUrl: '',
    width: 1920,
    height: 1080,
    originX: -1920,
    originY: 0,
  };

  it('maps a click on a scaled screenshot back to screen coordinates', () => {
    expect(
      screenCoordinate(capture, { left: 100, top: 50, width: 960, height: 540 }, 580, 320),
    ).toBe('-960,540');
  });

  it('maps a dragged rectangle to a screenshot region', () => {
    expect(
      screenRegion(
        capture,
        { left: 100, top: 50, width: 960, height: 540 },
        { clientX: 100, clientY: 50 },
        { clientX: 580, clientY: 320 },
      ),
    ).toBe('-1920,0,960,540');
  });

  it('supports multi-monitor origins', () => {
    expect(
      screenCoordinate(
        { ...capture, originX: 1920, originY: -200 },
        { left: 0, top: 0, width: 1920, height: 1080 },
        1920,
        1080,
      ),
    ).toBe('3840,880');
  });
});
