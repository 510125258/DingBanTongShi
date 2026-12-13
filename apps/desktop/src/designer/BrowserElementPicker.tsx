import { Alert, Card, Space, Typography } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';

import { UiButton, UiInput } from '../ui/antd';
import { t } from '../i18n';

export interface PickedElement {
  selector?: string;
  strategies?: string[];
  screenshotSelector?: string;
  screenshot?: string;
  text?: string;
  url?: string;
  cancelled?: boolean;
  error?: string;
}

interface BrowserElementPickerProps {
  url: string;
  target: string;
  onPick: (target: string, details: PickedElement) => void;
}

export function BrowserElementPicker({ url, target, onPick }: BrowserElementPickerProps) {
  const [open, setOpen] = useState(false);
  const [urlValue, setUrlValue] = useState(url || 'https://');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const requestRef = useRef(0);

  useEffect(() => {
    const next = url.trim();
    if (!next) return;
    setUrlValue((current) => (current === 'https://' || !current.trim() ? next : current));
  }, [url]);

  async function pick(): Promise<void> {
    if (!/^https?:\/\//i.test(urlValue.trim())) {
      setError(t('ui.designer.browserElementPicker.pleaseEnterAUrlStartingWithHttpOr'));
      return;
    }
    const requestId = requestRef.current + 1;
    requestRef.current = requestId;
    setBusy(true);
    setError('');
    try {
      const raw = await invoke<string>('pick_browser_element', { url: urlValue.trim() });
      if (requestRef.current !== requestId) return;
      const result = JSON.parse(raw) as PickedElement;
      if (result.cancelled) {
        setError(t('ui.designer.browserElementPicker.deselected'));
        return;
      }
      if (!result.selector) {
        setError(result.error ?? t('ui.designer.browserElementPicker.noWebElementWasObtained'));
        return;
      }
      const strategies =
        result.strategies && result.strategies.length > 0 ? result.strategies : [result.selector];
      onPick(strategies.join(' || '), result);
      setOpen(false);
    } catch (cause) {
      if (requestRef.current !== requestId) return;
      setError(
        t('ui.designer.browserElementPicker.failedToSelectWebElement', { value: String(cause) }),
      );
    } finally {
      setBusy(false);
    }
  }

  function cancel(): void {
    requestRef.current += 1;
    setBusy(false);
    setOpen(false);
    setError('');
  }

  return (
    <div className="browser-element-picker">
      <UiButton
        type="button"
        block
        className="secondary"
        onClick={() => {
          if (busy) {
            cancel();
            return;
          }
          setOpen((value) => !value);
        }}
      >
        {t('ui.designer.browserElementPicker.visualSelectionOfWebPageElements')}
      </UiButton>
      {target ? (
        <Typography.Text type="secondary">
          {t('ui.designer.browserElementPicker.currentElement')}
          {target}
        </Typography.Text>
      ) : null}
      {open ? (
        <Card size="small" className="browser-element-panel">
          <Typography.Paragraph type="secondary">
            {t('ui.designer.browserElementPicker.aSeparateBrowserWindowWillOpenClickThe')}
          </Typography.Paragraph>
          <UiInput
            className="text-input"
            value={urlValue}
            onChange={(event) => setUrlValue(event.target.value)}
            placeholder="https://example.com"
            aria-label={t('ui.designer.browserElementPicker.theWebPageAddressToBeOpened')}
          />
          <Space wrap className="browser-element-actions">
            <UiButton type="button" className="primary" disabled={busy} onClick={() => void pick()}>
              {busy
                ? t('ui.designer.browserElementPicker.theBrowserIsOpenPleaseClickOnThe')
                : t('ui.designer.browserElementPicker.openWebpageAndSelect')}
            </UiButton>
            <UiButton type="button" className="secondary" onClick={cancel}>
              {t('ui.designer.browserElementPicker.cancel')}
            </UiButton>
          </Space>
          {error ? <Alert type="error" showIcon title={error} /> : null}
        </Card>
      ) : null}
    </div>
  );
}
