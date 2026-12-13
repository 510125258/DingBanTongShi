import { describe, expect, it } from 'vitest';

import { MobileTouchTracker, scaleTouch } from '../../src/mobileRecord';

const geometry = { width: 1080, height: 2400, maxX: 32767, maxY: 32767 };

describe('MobileTouchTracker', () => {
  it('scales raw touch coordinates', () => {
    expect(scaleTouch(18203, 32767, 1080)).toBe(600);
    expect(scaleTouch(16383, 32767, 2400)).toBe(1200);
  });

  it('records a tap from tracking-id events after flushing', () => {
    const tracker = new MobileTouchTracker(geometry);
    expect(tracker.feed('[ 10.000] EV_ABS ABS_MT_TRACKING_ID 00000001')).toBeNull();
    tracker.feed('[ 10.000] EV_ABS ABS_MT_POSITION_X 0000471b');
    tracker.feed('[ 10.000] EV_ABS ABS_MT_POSITION_Y 00003fff');
    tracker.feed('[ 10.100] EV_SYN SYN_REPORT 00000000');
    expect(tracker.feed('[ 10.150] EV_ABS ABS_MT_TRACKING_ID ffffffff')).toBeNull();
    expect(tracker.flush()).toEqual([{ type: 'mobile.tapAt', params: { x: 600, y: 1200 } }]);
  });

  it('merges two quick taps into a double tap', () => {
    const tracker = new MobileTouchTracker(geometry);
    tracker.feed('[ 10.000] EV_ABS ABS_MT_TRACKING_ID 00000001');
    tracker.feed('[ 10.000] EV_ABS ABS_MT_POSITION_X 0000471b');
    tracker.feed('[ 10.000] EV_ABS ABS_MT_POSITION_Y 00003fff');
    expect(tracker.feedAll('[ 10.100] EV_ABS ABS_MT_TRACKING_ID ffffffff')).toEqual([]);
    tracker.feed('[ 10.250] EV_ABS ABS_MT_TRACKING_ID 00000002');
    tracker.feed('[ 10.250] EV_ABS ABS_MT_POSITION_X 0000471b');
    tracker.feed('[ 10.250] EV_ABS ABS_MT_POSITION_Y 00003fff');
    expect(tracker.feedAll('[ 10.350] EV_ABS ABS_MT_TRACKING_ID ffffffff')).toEqual([
      { type: 'mobile.doubleTapAt', params: { x: 600, y: 1200 } },
    ]);
  });

  it('emits a pending tap before a later swipe', () => {
    const tracker = new MobileTouchTracker(geometry);
    tracker.feed('[ 10.000] EV_ABS ABS_MT_TRACKING_ID 00000001');
    tracker.feed('[ 10.000] EV_ABS ABS_MT_POSITION_X 0000471b');
    tracker.feed('[ 10.000] EV_ABS ABS_MT_POSITION_Y 00003fff');
    expect(tracker.feedAll('[ 10.100] EV_ABS ABS_MT_TRACKING_ID ffffffff')).toEqual([]);
    tracker.feed('[ 11.000] EV_ABS ABS_MT_TRACKING_ID 00000002');
    tracker.feed('[ 11.000] EV_ABS ABS_MT_POSITION_X 0000471b');
    tracker.feed('[ 11.000] EV_ABS ABS_MT_POSITION_Y 00001fff');
    tracker.feed('[ 11.300] EV_ABS ABS_MT_POSITION_Y 00000fff');
    expect(tracker.feedAll('[ 11.500] EV_ABS ABS_MT_TRACKING_ID ffffffff')).toEqual([
      { type: 'mobile.tapAt', params: { x: 600, y: 1200 } },
      {
        type: 'mobile.swipe',
        params: { fromX: 600, fromY: 600, toX: 600, toY: 300, durationMs: 500 },
      },
    ]);
  });

  it('records a swipe for long moves', () => {
    const tracker = new MobileTouchTracker(geometry);
    tracker.feed('[ 20.000] EV_ABS ABS_MT_TRACKING_ID 00000001');
    tracker.feed('[ 20.000] EV_ABS ABS_MT_POSITION_X 00001f40');
    tracker.feed('[ 20.000] EV_ABS ABS_MT_POSITION_Y 00004e20');
    tracker.feed('[ 20.400] EV_ABS ABS_MT_POSITION_X 00005dc0');
    tracker.feed('[ 20.400] EV_ABS ABS_MT_POSITION_Y 00004e20');
    expect(tracker.feed('[ 20.420] EV_ABS ABS_MT_TRACKING_ID ffffffff')).toEqual({
      type: 'mobile.swipe',
      params: { fromX: 264, fromY: 1465, toX: 791, toY: 1465, durationMs: 420 },
    });
  });

  it('records BTN_TOUCH taps', () => {
    const tracker = new MobileTouchTracker({ ...geometry, maxX: 1080, maxY: 2400 });
    tracker.feed('[ 30.000] EV_KEY BTN_TOUCH 00000001');
    tracker.feed('[ 30.000] EV_ABS ABS_MT_POSITION_X 0000012c');
    tracker.feed('[ 30.000] EV_ABS ABS_MT_POSITION_Y 0000012c');
    expect(tracker.feed('[ 30.100] EV_KEY BTN_TOUCH 00000000')).toBeNull();
    expect(tracker.flush()).toEqual([{ type: 'mobile.tapAt', params: { x: 300, y: 300 } }]);
  });

  it('records long presses when the finger stays put', () => {
    const tracker = new MobileTouchTracker(geometry);
    tracker.feed('[ 40.000] EV_ABS ABS_MT_TRACKING_ID 00000001');
    tracker.feed('[ 40.000] EV_ABS ABS_MT_POSITION_X 0000471b');
    tracker.feed('[ 40.000] EV_ABS ABS_MT_POSITION_Y 00003fff');
    expect(tracker.feed('[ 41.000] EV_ABS ABS_MT_TRACKING_ID ffffffff')).toEqual({
      type: 'mobile.longPressAt',
      params: { x: 600, y: 1200, durationMs: 1000 },
    });
  });

  it('uses the kernel position when no position events are emitted', () => {
    const tracker = new MobileTouchTracker({ ...geometry, initialX: 18203, initialY: 16383 });
    tracker.feed('[ 70.000] EV_ABS ABS_MT_TRACKING_ID 00000001');
    expect(tracker.feed('[ 70.150] EV_ABS ABS_MT_TRACKING_ID ffffffff')).toBeNull();
    expect(tracker.flush()).toEqual([{ type: 'mobile.tapAt', params: { x: 600, y: 1200 } }]);
  });

  it('notifies once when a new touch starts', () => {
    let starts = 0;
    const tracker = new MobileTouchTracker(geometry, () => {
      starts += 1;
    });
    tracker.feed('[ 60.000] EV_KEY BTN_TOUCH 00000001');
    tracker.feed('[ 60.000] EV_ABS ABS_MT_TRACKING_ID 00000001');
    tracker.feed('[ 60.000] EV_ABS ABS_MT_POSITION_X 0000471b');
    tracker.feed('[ 60.000] EV_ABS ABS_MT_POSITION_Y 00003fff');
    tracker.feed('[ 60.100] EV_KEY BTN_TOUCH 00000000');
    tracker.flush();
    expect(starts).toBe(1);
  });

  it('treats tiny movement during a long press as a long press', () => {
    const tracker = new MobileTouchTracker(geometry);
    tracker.feed('[ 50.000] EV_ABS ABS_MT_TRACKING_ID 00000001');
    tracker.feed('[ 50.000] EV_ABS ABS_MT_POSITION_X 0000471b');
    tracker.feed('[ 50.000] EV_ABS ABS_MT_POSITION_Y 00003fff');
    tracker.feed('[ 50.050] EV_ABS ABS_MT_POSITION_X 0000472b');
    expect(tracker.feed('[ 50.900] EV_ABS ABS_MT_TRACKING_ID ffffffff')).toEqual({
      type: 'mobile.longPressAt',
      params: { x: 600, y: 1200, durationMs: 900 },
    });
  });
});

it('records two-finger pinch gestures', () => {
  const tracker = new MobileTouchTracker(geometry);
  tracker.feed('[ 80.000] EV_ABS ABS_MT_SLOT 00000000');
  tracker.feed('[ 80.000] EV_ABS ABS_MT_TRACKING_ID 00000001');
  tracker.feed('[ 80.000] EV_ABS ABS_MT_POSITION_X 00002710');
  tracker.feed('[ 80.000] EV_ABS ABS_MT_POSITION_Y 00003e80');
  tracker.feed('[ 80.020] EV_ABS ABS_MT_SLOT 00000001');
  tracker.feed('[ 80.020] EV_ABS ABS_MT_TRACKING_ID 00000002');
  tracker.feed('[ 80.020] EV_ABS ABS_MT_POSITION_X 00004e20');
  tracker.feed('[ 80.020] EV_ABS ABS_MT_POSITION_Y 00003e80');
  tracker.feed('[ 80.200] EV_ABS ABS_MT_SLOT 00000000');
  tracker.feed('[ 80.200] EV_ABS ABS_MT_POSITION_X 00001388');
  tracker.feed('[ 80.200] EV_ABS ABS_MT_SLOT 00000001');
  tracker.feed('[ 80.200] EV_ABS ABS_MT_POSITION_X 000061a8');
  expect(tracker.feedAll('[ 80.400] EV_ABS ABS_MT_SLOT 00000001')).toEqual([]);
  tracker.feed('[ 80.400] EV_ABS ABS_MT_TRACKING_ID ffffffff');
  tracker.feed('[ 80.420] EV_ABS ABS_MT_SLOT 00000000');
  expect(tracker.feedAll('[ 80.420] EV_ABS ABS_MT_TRACKING_ID ffffffff')).toEqual([
    {
      type: 'mobile.pinch',
      params: { x: 494, y: 1172, scale: 2, durationMs: 420 },
    },
  ]);
});
