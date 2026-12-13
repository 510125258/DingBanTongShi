import { useState, type PointerEvent } from 'react';
import { Modal } from 'antd';
import { invoke } from '@tauri-apps/api/core';

import { UiButton } from '../ui/antd';

import type { ScreenCapture } from './CoordinatePicker';
import { t } from '../i18n';

interface ElementImageCaptureProps {
  label?: string;
  onCapture: (dataUrl: string, width: number, height: number) => void;
}

interface Selection {
  startX: number;
  startY: number;
  currentX: number;
  currentY: number;
}

function cropCapture(
  capture: ScreenCapture,
  rect: DOMRect,
  bounds: { left: number; top: number; width: number; height: number },
): Promise<{ dataUrl: string; width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const scaleX = capture.width / Math.max(1, rect.width);
    const scaleY = capture.height / Math.max(1, rect.height);
    const sourceX = Math.round(Math.max(0, bounds.left) * scaleX);
    const sourceY = Math.round(Math.max(0, bounds.top) * scaleY);
    const sourceWidth = Math.round(bounds.width * scaleX);
    const sourceHeight = Math.round(bounds.height * scaleY);
    if (sourceWidth < 2 || sourceHeight < 2) {
      reject(new Error(t('ui.designer.elementImageCapture.screenshotAreaIsTooSmall')));
      return;
    }

    const image = new Image();
    image.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = sourceWidth;
      canvas.height = sourceHeight;
      const context = canvas.getContext('2d');
      if (!context) {
        reject(new Error(t('ui.designer.elementImageCapture.unableToCreateCanvas')));
        return;
      }
      context.drawImage(
        image,
        sourceX,
        sourceY,
        sourceWidth,
        sourceHeight,
        0,
        0,
        sourceWidth,
        sourceHeight,
      );
      resolve({
        dataUrl: canvas.toDataURL('image/png'),
        width: sourceWidth,
        height: sourceHeight,
      });
    };
    image.onerror = () =>
      reject(new Error(t('ui.designer.elementImageCapture.failedToReadScreenshot')));
    image.src = capture.dataUrl;
  });
}

export function ElementImageCapture({
  label = t('ui.designer.elementImageCapture.takeAScreenshotAndAddAnImageTo'),
  onCapture,
}: ElementImageCaptureProps) {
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
      setError(t('ui.designer.elementImageCapture.screenshotFailed', { value: String(cause) }));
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

  async function finishSelection(event: PointerEvent<HTMLDivElement>): Promise<void> {
    if (!capture || !selection) {
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const bounds = {
      left: Math.min(selection.startX, selection.currentX),
      top: Math.min(selection.startY, selection.currentY),
      width: Math.abs(selection.currentX - selection.startX),
      height: Math.abs(selection.currentY - selection.startY),
    };
    if (bounds.width < 4 || bounds.height < 4) {
      setSelection(null);
      return;
    }
    try {
      const cropped = await cropCapture(capture, rect, bounds);
      onCapture(cropped.dataUrl, cropped.width, cropped.height);
      setCapture(null);
      setSelection(null);
    } catch (cause) {
      setError(t('ui.designer.elementImageCapture.screenshotFailed2', { value: String(cause) }));
    }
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
    <div className="element-image-capture">
      <UiButton
        type="button"
        className="secondary"
        onClick={() => void openPicker()}
        disabled={busy}
      >
        {busy ? t('ui.designer.elementImageCapture.takingScreenshot') : label}
      </UiButton>
      {error ? <small className="coordinate-error">{error}</small> : null}
      <Modal
        open={Boolean(capture)}
        width={900}
        title={t('ui.designer.elementImageCapture.frameTheAreaToBeUsedAsThe')}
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
                onPointerUp={(event) => void finishSelection(event)}
              >
                <img
                  src={capture.dataUrl}
                  alt={t('ui.designer.elementImageCapture.currentScreen')}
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
              {t('ui.designer.elementImageCapture.afterDraggingTheFrameItWillBeAutomatically')}{' '}
              {capture.width}×{capture.height}
            </p>
          </>
        ) : null}
      </Modal>
    </div>
  );
}
