import { useEffect, useMemo, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { BorderOutlined, CloseOutlined, MinusOutlined, SwitcherOutlined } from '@ant-design/icons';
import { App as AntdApp } from 'antd';

import { useI18n } from './i18n';

function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

/**
 * Custom caption buttons for the frameless window (decorations: false).
 * Renders nothing when the UI runs in a plain browser or test environment.
 */
export default function WindowControls() {
  const { t } = useI18n();
  const { modal } = AntdApp.useApp();
  const win = useMemo(() => (isTauriRuntime() ? getCurrentWindow() : null), []);
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (!win) {
      return;
    }
    let disposed = false;
    const sync = () => {
      win
        .isMaximized()
        .then((value) => {
          if (!disposed) {
            setMaximized(value);
          }
        })
        .catch(() => undefined);
    };
    sync();
    const unlisten = win.onResized(sync);
    return () => {
      disposed = true;
      void unlisten.then((fn) => fn()).catch(() => undefined);
    };
  }, [win]);

  if (!win) {
    return null;
  }

  return (
    <div className="win-controls">
      <button
        className="wc-btn"
        type="button"
        aria-label={t('shell.windowMinimize')}
        onClick={() => void win.minimize()}
      >
        <MinusOutlined />
      </button>
      <button
        className="wc-btn"
        type="button"
        aria-label={maximized ? t('shell.windowRestore') : t('shell.windowMaximize')}
        onClick={async () => {
          await win.toggleMaximize();
          setMaximized(await win.isMaximized());
        }}
      >
        {maximized ? <SwitcherOutlined /> : <BorderOutlined />}
      </button>
      <button
        className="wc-btn wc-close"
        type="button"
        aria-label={t('shell.windowClose')}
        onClick={() =>
          modal.confirm({
            title: t('shell.quitTitle'),
            content: t('shell.quitContent'),
            okText: t('shell.quitConfirm'),
            cancelText: t('common.cancel'),
            okButtonProps: { danger: true },
            onOk: () => win.close(),
          })
        }
      >
        <CloseOutlined />
      </button>
    </div>
  );
}
