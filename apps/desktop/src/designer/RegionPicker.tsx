import { useState, type PointerEvent } from 'react';
import { Modal } from 'antd';
import { invoke } from '@tauri-apps/api/core';

import { UiButton } from '../ui/antd';

import { screenRegion, type ScreenCapture } from './CoordinatePicker';
import { t } from '../i18n';

interface Selection {
  startX: number;
  startY: number;
  currentX: number;
  currentY: number;
}

interface RegionPickerProps {
  current: string;
  onPick: (region: string) => void;
}

export function RegionPicker({ current, onPick }: RegionPickerProps) {
  const [capture, setCapture] = useState<ScreenCapture | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function openPicker(): Promise<void> {
    setBusy(true);
    setError('');
    try {
      setCapture(await invoke<ScreenCapture>('capture_screen'));
    } catch (cause) {
      setError(t('ui.designer.regionPicker.screenshotFailed', { value: String(cause) }));
    } finally {
      setBusy(false);
    }
  }

  function relative(event: PointerEvent<HTMLDivElement>): { x: number; y: number } {
    const rect = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  function startSelection(event: PointerEvent<HTMLDivElement>): void {
    const point = relative(event);
    event.currentTarget.setPointerCapture(event.pointerId);
    setSelection({
      startX: point.x,
      startY: point.y,
      currentX: point.x,
      currentY: point.y,
    });
  }

  function moveSelection(event: PointerEvent<HTMLDivElement>): void {
    if (!selection) {
      return;
    }
    const point = relative(event);
    setSelection({ ...selection, currentX: point.x, currentY: point.y });
  }

  function finishSelection(event: PointerEvent<HTMLDivElement>): void {
    if (!capture || !selection) {
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    if (Math.abs(selection.currentX - selection.startX) < 3) {
      setSelection(null);
      return;
    }
    onPick(
      screenRegion(
        capture,
        rect,
        {
          clientX: rect.left + selection.startX,
          clientY: rect.top + selection.startY,
        },
        { clientX: event.clientX, clientY: event.clientY },
      ),
    );
    setCapture(null);
    setSelection(null);
  }

  const bounds = selection
    ? {
        left: Math.min(selection.startX, selection.currentX),
        top: Math.min(selection.startY, selection.currentY),
        width: Math.abs(selection.currentX - selection.startX),
        height: Math.abs(selection.currentY - selection.startY),
      }
    : null;

  return (
    <div className="coordinate-picker">
      <UiButton
        type="button"
        className="secondary"
        onClick={() => void openPicker()}
        disabled={busy}
      >
        {busy
          ? t('ui.designer.regionPicker.takingScreenshot')
          : t('ui.designer.regionPicker.screenCaptureArea')}
      </UiButton>
      {current ? (
        <small>
          {t('ui.designer.regionPicker.currentScreenshotArea')}
          {current}
        </small>
      ) : null}
      {error ? <small className="coordinate-error">{error}</small> : null}
      <Modal
        open={Boolean(capture)}
        width={900}
        title={t('ui.designer.regionPicker.dragTheAreaYouWantToCaptureOn')}
        footer={null}
        onCancel={() => {
          setCapture(null);
          setSelection(null);
        }}
        className="coordinate-dialog"
        destroyOnHidden
      >
        {capture ? (
          <>
            <div className="coordinate-screen">
              <div
                className="coordinate-canvas"
                onPointerDown={startSelection}
                onPointerMove={moveSelection}
                onPointerUp={finishSelection}
              >
                <img
                  src={capture.dataUrl}
                  alt={t('ui.designer.regionPicker.currentScreen')}
                  draggable={false}
                />
                {bounds && bounds.width > 0 && bounds.height > 0 ? (
                  <div
                    className="coordinate-selection"
                    style={{
                      left: bounds.left,
                      top: bounds.top,
                      width: bounds.width,
                      height: bounds.height,
                    }}
                  />
                ) : null}
              </div>
            </div>
            <p className="muted">
              {t('ui.designer.regionPicker.screenOrigin')} {capture.originX},{capture.originY} ·{' '}
              {capture.width}×{capture.height}
            </p>
          </>
        ) : null}
      </Modal>
    </div>
  );
}
