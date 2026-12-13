export interface RecordedMobileStep {
  type:
    'mobile.tapAt' | 'mobile.longPressAt' | 'mobile.swipe' | 'mobile.doubleTapAt' | 'mobile.pinch';
  params: Record<string, number>;
}

export interface MobileTouchGeometry {
  width: number;
  height: number;
  maxX: number;
  maxY: number;
  /** Kernel's last reported position, used when a tap emits no position events. */
  initialX?: number;
  initialY?: number;
}

function hexValue(token: string | undefined): number | null {
  if (!token) return null;
  const value = Number.parseInt(token.trim(), 16);
  if (!Number.isFinite(value)) return null;
  return value > 0x7fffffff ? value - 0x100000000 : value;
}

export function scaleTouch(raw: number, max: number, screen: number): number {
  if (max <= 0) return raw;
  return Math.round((Math.max(0, raw) / max) * screen);
}

export class MobileTouchTracker {
  private tracking = false;
  private startTime = 0;
  private startX: number | null = null;
  private startY: number | null = null;
  private currentX: number;
  private currentY: number;
  private lastTime = 0;
  private delayedTap: RecordedMobileStep | null = null;
  private lastTap: { x: number; y: number; time: number } | null = null;
  private readonly queue: RecordedMobileStep[] = [];
  private activeSlot = 0;
  private readonly slots = new Map<number, { x: number; y: number; trackingId: number }>();
  private multiTouch = false;
  private pinchStart: { distance: number; time: number; centerX: number; centerY: number } | null =
    null;
  private pinchEnd: { distance: number; centerX: number; centerY: number } | null = null;

  constructor(
    private readonly geometry: MobileTouchGeometry,
    private readonly onTouchStart?: () => void,
  ) {
    this.currentX = geometry.initialX ?? 0;
    this.currentY = geometry.initialY ?? 0;
  }

  /** Returns the first queued step; use feedAll to receive multi-step batches. */
  feed(line: string): RecordedMobileStep | null {
    return this.feedAll(line)[0] ?? null;
  }

  /**
   * Consume one getevent line. A tap is held back until the next gesture so
   * two quick taps can be merged into a double tap using event timestamps
   * instead of wall-clock arrival time (adb may buffer output).
   */
  feedAll(line: string): RecordedMobileStep[] {
    const time = /\[\s*([\d.]+)\]/.exec(line)?.[1];
    if (time) this.lastTime = Number(time);
    const value = hexValue(line.split(/\s+/).filter(Boolean).at(-1));
    if (line.includes('ABS_MT_SLOT') && value !== null) {
      this.activeSlot = Math.max(0, value);
      const slot = this.slots.get(this.activeSlot);
      if (slot) {
        this.currentX = slot.x;
        this.currentY = slot.y;
      }
      return this.drain();
    }
    if (line.includes('ABS_MT_TRACKING_ID')) {
      if (value === -1) {
        this.slots.delete(this.activeSlot);
        if (this.multiTouch) {
          if (this.slots.size === 0) this.finishPinch();
        } else if (this.tracking) {
          this.finish();
        }
      } else if (value !== null) {
        this.slots.set(this.activeSlot, {
          x: this.currentX,
          y: this.currentY,
          trackingId: value,
        });
        if (!this.tracking) this.startTouch();
        this.beginPinch();
      }
      return this.drain();
    }
    if (line.includes('BTN_TOUCH')) {
      if (value === 1) {
        this.startTouch();
      } else if (value === 0) {
        if (this.multiTouch) {
          this.finishPinch();
        } else if (this.tracking) {
          this.finish();
        }
      }
      return this.drain();
    }
    if (line.includes('ABS_MT_POSITION_X') && value !== null) {
      this.currentX = value;
      const slot = this.slots.get(this.activeSlot);
      if (slot) slot.x = value;
      if (this.tracking && this.startX === null) this.startX = value;
    } else if (line.includes('ABS_MT_POSITION_Y') && value !== null) {
      this.currentY = value;
      const slot = this.slots.get(this.activeSlot);
      if (slot) slot.y = value;
      if (this.tracking && this.startY === null) this.startY = value;
    }
    this.beginPinch();
    return this.drain();
  }

  /** Emits a tap that is still waiting for a possible second tap. */
  flush(): RecordedMobileStep[] {
    if (this.multiTouch || this.pinchStart) this.finishPinch();
    this.flushDelayed();
    this.lastTap = null;
    return this.drain();
  }

  private startTouch(): void {
    if (this.tracking) return;
    this.tracking = true;
    this.startTime = this.lastTime;
    this.startX = null;
    this.startY = null;
    this.onTouchStart?.();
  }

  private drain(): RecordedMobileStep[] {
    return this.queue.splice(0, this.queue.length);
  }

  private flushDelayed(): void {
    if (!this.delayedTap) return;
    this.queue.push(this.delayedTap);
    this.delayedTap = null;
  }

  private beginPinch(): void {
    if (this.slots.size < 2) return;
    const points = [...this.slots.values()];
    const first = points[0]!;
    const second = points[1]!;
    const distance = Math.hypot(first.x - second.x, first.y - second.y);
    if (distance <= 0) return;
    const centerX = (first.x + second.x) / 2;
    const centerY = (first.y + second.y) / 2;
    if (!this.pinchStart) {
      this.multiTouch = true;
      this.flushDelayed();
      this.lastTap = null;
      this.pinchStart = {
        distance,
        time: this.startTime || this.lastTime,
        centerX,
        centerY,
      };
    }
    this.pinchEnd = { distance, centerX, centerY };
  }

  private finishPinch(): void {
    const start = this.pinchStart;
    const end = this.pinchEnd;
    this.pinchStart = null;
    this.pinchEnd = null;
    this.multiTouch = false;
    this.tracking = false;
    this.startX = null;
    this.startY = null;
    this.slots.clear();
    if (!start || !end || start.distance <= 0) return;
    const scale = end.distance / start.distance;
    const duration = Math.max(0, this.lastTime - start.time);
    if (!Number.isFinite(scale) || Math.abs(scale - 1) < 0.12 || duration < 0.08) {
      return;
    }
    const { width, height, maxX, maxY } = this.geometry;
    this.queue.push({
      type: 'mobile.pinch',
      params: {
        x: scaleTouch(start.centerX, maxX, width),
        y: scaleTouch(start.centerY, maxY, height),
        scale: Math.round(scale * 100) / 100,
        durationMs: Math.round(duration * 1000),
      },
    });
  }

  private finish(): void {
    this.tracking = false;
    const startX = this.startX ?? this.currentX;
    const startY = this.startY ?? this.currentY;
    const duration = Math.max(0, this.lastTime - this.startTime);
    const { width, height, maxX, maxY } = this.geometry;
    const sx = scaleTouch(startX, maxX, width);
    const sy = scaleTouch(startY, maxY, height);
    const ex = scaleTouch(this.currentX, maxX, width);
    const ey = scaleTouch(this.currentY, maxY, height);
    const screenDistance = Math.hypot(ex - sx, ey - sy);
    if (screenDistance > 30 || (screenDistance >= 10 && duration > 0.3)) {
      this.flushDelayed();
      this.lastTap = null;
      this.queue.push({
        type: 'mobile.swipe',
        params: {
          fromX: sx,
          fromY: sy,
          toX: ex,
          toY: ey,
          durationMs: Math.round(duration * 1000),
        },
      });
      return;
    }
    if (duration >= 0.6) {
      this.flushDelayed();
      this.lastTap = null;
      this.queue.push({
        type: 'mobile.longPressAt',
        params: { x: ex, y: ey, durationMs: Math.round(duration * 1000) },
      });
      return;
    }
    if (
      this.lastTap &&
      this.startTime - this.lastTap.time <= 0.4 &&
      Math.hypot(ex - this.lastTap.x, ey - this.lastTap.y) <= 40
    ) {
      const first = this.lastTap;
      this.lastTap = null;
      this.delayedTap = null;
      this.queue.push({ type: 'mobile.doubleTapAt', params: { x: first.x, y: first.y } });
      return;
    }
    this.flushDelayed();
    this.delayedTap = { type: 'mobile.tapAt', params: { x: ex, y: ey } };
    this.lastTap = { x: ex, y: ey, time: this.startTime };
  }
}
