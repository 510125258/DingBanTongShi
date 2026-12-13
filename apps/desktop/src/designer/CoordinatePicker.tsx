import { useState, type MouseEvent } from 'react';
import { Modal } from 'antd';
import { invoke } from '@tauri-apps/api/core';

import { UiButton } from '../ui/antd';
import { t } from '../i18n';

export interface ScreenCapture {
  dataUrl: string;
  width: number;
  height: number;
  originX: number;
  originY: number;
}

export interface ScreenPoint {
  x: number;
  y: number;
}

export function screenPoint(
  capture: ScreenCapture,
  rect: { left: number; top: number; width: number; height: number },
  clientX: number,
  clientY: number,
): ScreenPoint {
  return {
    x: Math.round(
      capture.originX + ((clientX - rect.left) / Math.max(1, rect.width)) * capture.width,
    ),
    y: Math.round(
      capture.originY + ((clientY - rect.top) / Math.max(1, rect.height)) * capture.height,
    ),
  };
}

export function screenCoordinate(
  capture: ScreenCapture,
  rect: { left: number; top: number; width: number; height: number },
  clientX: number,
  clientY: number,
): string {
  const point = screenPoint(capture, rect, clientX, clientY);
  return `${point.x},${point.y}`;
}

export function screenRegion(
  capture: ScreenCapture,
  rect: { left: number; top: number; width: number; height: number },
  start: { clientX: number; clientY: number },
  end: { clientX: number; clientY: number },
): string {
  const first = screenPoint(capture, rect, start.clientX, start.clientY);
  const second = screenPoint(capture, rect, end.clientX, end.clientY);
  return `${Math.min(first.x, second.x)},${Math.min(first.y, second.y)},${Math.abs(
    second.x - first.x,
  )},${Math.abs(second.y - first.y)}`;
}

interface CoordinatePickerProps {
  current: string;
  onPick: (coordinates: string) => void;
}

export function CoordinatePicker({ current, onPick }: CoordinatePickerProps) {
  const [capture, setCapture] = useState<ScreenCapture | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function openPicker(): Promise<void> {
    setBusy(true);
    setError('');
    try {
      setCapture(await invoke<ScreenCapture>('capture_screen'));
    } catch (cause) {
      setError(t('ui.designer.coordinatePicker.screenshotFailed', { value: String(cause) }));
    } finally {
      setBusy(false);
    }
  }

  function pick(event: MouseEvent<HTMLImageElement>): void {
    if (!capture) {
      return;
    }
    onPick(
      screenCoordinate(
        capture,
        event.currentTarget.getBoundingClientRect(),
        event.clientX,
        event.clientY,
      ),
    );
    setCapture(null);
  }

  return (
    <div className="coordinate-picker">
      <UiButton
        type="button"
        className="secondary"
        onClick={() => void openPicker()}
        disabled={busy}
      >
        {busy
          ? t('ui.designer.coordinatePicker.takingScreenshot')
          : t('ui.designer.coordinatePicker.takeAScreenshotAndClickOnTheCoordinates')}
      </UiButton>
      {current ? (
        <small>
          {t('ui.designer.coordinatePicker.currentClickPosition')}
          {current}
        </small>
      ) : null}
      {error ? <small className="coordinate-error">{error}</small> : null}
      <Modal
        open={Boolean(capture)}
        width={900}
        title={t('ui.designer.coordinatePicker.clickTheLocationOnTheScreenWhereYou')}
        footer={null}
        onCancel={() => setCapture(null)}
        className="coordinate-dialog"
        destroyOnHidden
      >
        {capture ? (
          <>
            <div className="coordinate-screen">
              <img
                src={capture.dataUrl}
                alt={t('ui.designer.coordinatePicker.currentScreen')}
                onClick={pick}
              />
            </div>
            <p className="muted">
              {t('ui.designer.coordinatePicker.screenOrigin')} {capture.originX},{capture.originY} ·{' '}
              {capture.width}×{capture.height}
            </p>
          </>
        ) : null}
      </Modal>
    </div>
  );
}
