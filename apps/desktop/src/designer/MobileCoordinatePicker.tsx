import { useState, type MouseEvent } from 'react';
import { Modal, Space, Typography } from 'antd';
import { invoke } from '@tauri-apps/api/core';

import { UiButton } from '../ui/antd';
import { t } from '../i18n';
import { MobileAppSelect } from './MobileAppSelect';
import { MobileDeviceSelect } from './MobileDeviceSelect';

export interface MobilePoint {
  x: number;
  y: number;
}

export interface MobileCoordinateResult {
  start: MobilePoint;
  end?: MobilePoint;
}

interface MobileCoordinatePickerProps {
  mode: 'point' | 'path';
  defaultDevice?: string;
  defaultApp?: string;
  current?: string;
  onPick: (result: MobileCoordinateResult, device?: string) => void;
}

export function MobileCoordinatePicker({
  mode,
  defaultDevice,
  defaultApp,
  current,
  onPick,
}: MobileCoordinatePickerProps) {
  const [open, setOpen] = useState(false);
  const [screenshot, setScreenshot] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [naturalSize, setNaturalSize] = useState({ width: 0, height: 0 });
  const [device, setDevice] = useState(defaultDevice ?? '');
  const [appPackage, setAppPackage] = useState(defaultApp ?? '');
  const [points, setPoints] = useState<MobilePoint[]>([]);

  async function capture(): Promise<void> {
    setBusy(true);
    setError('');
    setPoints([]);
    setNaturalSize({ width: 0, height: 0 });
    const targetDevice = device.trim() || null;
    try {
      if (appPackage.trim()) {
        await invoke('mobile_launch_app', {
          device: targetDevice,
          package: appPackage.trim(),
        });
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
      const shot = await invoke<string>('mobile_capture_screenshot', { device: targetDevice });
      setScreenshot(shot);
      setOpen(true);
    } catch (cause) {
      setError(t('ui.designer.mobileCoordinatePicker.captureFailed', { value: String(cause) }));
    } finally {
      setBusy(false);
    }
  }

  function useSelection(): void {
    const [start, end] = points;
    if (!start || (mode === 'path' && !end)) return;
    onPick({ start, end }, device.trim() || undefined);
    setOpen(false);
  }

  function onScreenshotClick(event: MouseEvent<HTMLImageElement>): void {
    const image = event.currentTarget;
    const rect = image.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const x = Math.round(((event.clientX - rect.left) * image.naturalWidth) / rect.width);
    const y = Math.round(((event.clientY - rect.top) * image.naturalHeight) / rect.height);
    if (x < 0 || y < 0 || x > image.naturalWidth || y > image.naturalHeight) return;
    if (mode === 'point') {
      setPoints([{ x, y }]);
      return;
    }
    setPoints((existing) => (existing.length >= 2 ? [{ x, y }] : [...existing, { x, y }]));
  }

  const ready = points.length > 0 && (mode === 'point' || points.length > 1);
  const pathStart = mode === 'path' ? points[0] : undefined;
  const pathEnd = mode === 'path' ? points[1] : undefined;
  const currentText = current?.trim()
    ? t('ui.designer.mobileCoordinatePicker.current', { value: current.trim() })
    : '';

  return (
    <div className="mobile-coordinate-picker">
      <MobileDeviceSelect value={device} onChange={setDevice} disabled={busy} />
      <MobileAppSelect
        value={appPackage}
        onChange={setAppPackage}
        device={device}
        disabled={busy}
      />
      <UiButton
        type="button"
        block
        className="secondary"
        loading={busy}
        onClick={() => void capture()}
      >
        {appPackage.trim()
          ? t('ui.designer.mobileCoordinatePicker.openAppAndCapture')
          : t('ui.designer.mobileCoordinatePicker.captureScreen')}
      </UiButton>
      {currentText ? <Typography.Text type="secondary">{currentText}</Typography.Text> : null}
      {error ? <small className="coordinate-error">{error}</small> : null}
      <Modal
        open={open}
        width={900}
        title={
          mode === 'path'
            ? t('ui.designer.mobileCoordinatePicker.pickAPath')
            : t('ui.designer.mobileCoordinatePicker.pickACoordinate')
        }
        okText={
          mode === 'path'
            ? t('ui.designer.mobileCoordinatePicker.usePath')
            : t('ui.designer.mobileCoordinatePicker.useCoordinate')
        }
        cancelText={t('common.cancel')}
        okButtonProps={{ disabled: !ready }}
        onOk={useSelection}
        onCancel={() => setOpen(false)}
        destroyOnHidden
      >
        <Space direction="vertical" style={{ width: '100%' }}>
          {screenshot ? (
            <div className="mobile-screenshot-wrap">
              <img
                src={screenshot}
                alt={t('ui.designer.mobileElementPicker.currentScreen')}
                onClick={onScreenshotClick}
                onLoad={(event) =>
                  setNaturalSize({
                    width: event.currentTarget.naturalWidth,
                    height: event.currentTarget.naturalHeight,
                  })
                }
              />
              {naturalSize.width > 0 && pathStart && pathEnd ? (
                <svg
                  className="mobile-coordinate-line"
                  viewBox={`0 0 ${naturalSize.width} ${naturalSize.height}`}
                  preserveAspectRatio="none"
                  aria-hidden
                >
                  <line x1={pathStart.x} y1={pathStart.y} x2={pathEnd.x} y2={pathEnd.y} />
                </svg>
              ) : null}
              {naturalSize.width > 0
                ? points.map((point, index) => (
                    <span
                      key={`${point.x}-${point.y}-${index}`}
                      className="mobile-coordinate-dot"
                      style={{
                        left: `${(point.x / naturalSize.width) * 100}%`,
                        top: `${(point.y / naturalSize.height) * 100}%`,
                      }}
                    >
                      {mode === 'path' ? (index === 0 ? 'A' : 'B') : ''}
                    </span>
                  ))
                : null}
            </div>
          ) : null}
          <Typography.Text type="secondary">
            {mode === 'path'
              ? t('ui.designer.mobileCoordinatePicker.pathHint')
              : t('ui.designer.mobileCoordinatePicker.pointHint')}
          </Typography.Text>
          {points.length > 0 ? (
            <Typography.Text>
              {points
                .map((point, index) =>
                  mode === 'path'
                    ? `${index === 0 ? 'A' : 'B'} (${point.x}, ${point.y})`
                    : `(${point.x}, ${point.y})`,
                )
                .join('  →  ')}
            </Typography.Text>
          ) : null}
        </Space>
      </Modal>
    </div>
  );
}
