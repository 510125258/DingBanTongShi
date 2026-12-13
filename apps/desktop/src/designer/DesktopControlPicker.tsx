import { useState } from 'react';
import { Typography } from 'antd';
import { invoke } from '@tauri-apps/api/core';

import { UiButton } from '../ui/antd';
import { t } from '../i18n';
import { AppPickerModal } from './AppPickerModal';
import { loadDesktopApps } from './DesktopAppSelect';

interface DesktopWindow {
  title?: string;
  process_id?: number;
}

interface DesktopControlPickerProps {
  onPick: (window: string, target: string, screenshot?: string) => void;
}

const SELF_WINDOW = /^(DingBanTongShi|顶班同事)/i;

async function listWindows(): Promise<DesktopWindow[]> {
  try {
    const items = await invoke<DesktopWindow[]>('list_desktop_windows');
    return items.filter((item) => {
      const title = (item.title ?? '').trim();
      return title.length > 0 && !SELF_WINDOW.test(title);
    });
  } catch {
    return [];
  }
}

export function DesktopControlPicker({ onPick }: DesktopControlPickerProps) {
  const [appPath, setAppPath] = useState('');
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState('');
  const [appPickerOpen, setAppPickerOpen] = useState(false);

  async function pickOnScreen(launchSelectedApp = false, appOverride?: string): Promise<void> {
    setPicking(true);
    setError('');
    try {
      let pickWindow = '';
      const app = launchSelectedApp ? (appOverride ?? appPath).trim() : '';
      if (app) {
        const before = new Set((await listWindows()).map((item) => item.title ?? ''));
        await invoke('desktop_launch_app', { path: app });
        await new Promise((resolve) => setTimeout(resolve, 1600));
        const visible = await listWindows();
        const launched = visible.filter((item) => item.title && !before.has(item.title));
        if (launched.length === 1) {
          pickWindow = launched[0]?.title ?? '';
        }
      }
      const result = await invoke<{
        ok: boolean;
        error?: string;
        window?: string;
        target?: string;
        label?: string;
      }>('pick_desktop_control', { window: pickWindow || null });
      if (!result.ok) {
        if (result.error !== 'cancelled') {
          setError(t('ui.designer.desktopControlPicker.pickFailed', { value: result.error ?? '' }));
        }
        return;
      }
      if (!result.window || !result.target) {
        setError(t('ui.designer.desktopControlPicker.pickNoTarget'));
        return;
      }
      let screenshot: string | undefined;
      try {
        screenshot = await invoke<string>('capture_desktop_control', {
          window: result.window,
          target: result.target,
        });
      } catch {
        screenshot = undefined;
      }
      onPick(result.window, result.target, screenshot);
    } catch (cause) {
      setError(t('ui.designer.desktopControlPicker.pickFailed', { value: String(cause) }));
    } finally {
      setPicking(false);
    }
  }

  return (
    <div className="control-picker">
      <div className="element-picker-card">
        <div className="control-pick-actions">
          <UiButton
            type="button"
            className="primary"
            loading={picking}
            onClick={() => void pickOnScreen(false)}
          >
            {picking
              ? t('ui.designer.desktopControlPicker.picking')
              : t('ui.designer.desktopControlPicker.pickDirectly')}
          </UiButton>
          <UiButton
            type="button"
            className="secondary"
            disabled={picking}
            onClick={() => setAppPickerOpen(true)}
          >
            {t('ui.designer.desktopControlPicker.pickAfterApp')}
          </UiButton>
        </div>
        {picking ? (
          <Typography.Text type="secondary" className="control-pick-hint">
            {t('ui.designer.desktopControlPicker.pickingHint')}
          </Typography.Text>
        ) : null}
        {error ? <small className="error-text">{error}</small> : null}
      </div>
      <AppPickerModal
        open={appPickerOpen}
        title={t('ui.designer.desktopApp.modalTitle')}
        loadApps={loadDesktopApps}
        selectedId={appPath}
        onSelect={(app) => {
          setAppPath(app.id);
          setAppPickerOpen(false);
          void pickOnScreen(true, app.id);
        }}
        onClose={() => setAppPickerOpen(false)}
      />
    </div>
  );
}
