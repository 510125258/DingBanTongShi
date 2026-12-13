import { useCallback, useEffect, useState, type MouseEvent } from 'react';
import { Modal, Table, Typography } from 'antd';
import { invoke } from '@tauri-apps/api/core';

import { UiButton } from '../ui/antd';
import { t } from '../i18n';
import { AppPickerModal } from './AppPickerModal';
import { loadMobileApps } from './MobileAppSelect';
import { MobileDeviceSelect } from './MobileDeviceSelect';
import {
  findMobileNodeAtPoint,
  mobileNodeStrategies,
  parseMobileBounds,
  type MobileNode,
} from './mobileElementSelection';

interface MobileElementPickerProps {
  onPick: (strategies: string, screenshot?: string, device?: string) => void;
  defaultDevice?: string;
  defaultApp?: string;
}

interface WebviewElement {
  key: string;
  tag: string;
  text: string;
  id: string;
  name: string;
  css: string;
}

const WEBVIEW_CAPTURE_SCRIPT = `(() => {
  const path = (element) => {
    if (element.id) return '#' + CSS.escape(element.id);
    const parts = [];
    let current = element;
    while (current && current.nodeType === 1 && parts.length < 5) {
      let selector = current.tagName.toLowerCase();
      const cls = typeof current.className === 'string' ? current.className.trim().split(/\\s+/)[0] : '';
      if (cls) selector += '.' + CSS.escape(cls);
      const parent = current.parentElement;
      if (parent) {
        const siblings = Array.from(parent.children).filter((item) => item.tagName === current.tagName);
        if (siblings.length > 1) selector += ':nth-of-type(' + (siblings.indexOf(current) + 1) + ')';
      }
      parts.unshift(selector);
      current = parent;
    }
    return parts.join(' > ');
  };
  return Array.from(document.querySelectorAll('button,a,input,select,textarea,[role=button],[contenteditable=true]'))
    .slice(0, 50)
    .map((element) => ({
      tag: element.tagName.toLowerCase(),
      text: String(element.innerText || element.value || element.getAttribute('aria-label') || element.getAttribute('placeholder') || '').trim().slice(0, 80),
      id: element.id || '',
      name: element.getAttribute('name') || '',
      css: path(element),
    }));
})()`;

function parseNodes(xml: string): MobileNode[] {
  const document = new DOMParser().parseFromString(xml, 'text/xml');
  return [...document.querySelectorAll('node')]
    .map((element, index) => ({
      key: String(index),
      text: element.getAttribute('text') ?? '',
      resourceId: element.getAttribute('resource-id') ?? '',
      contentDesc: element.getAttribute('content-desc') ?? '',
      className: element.getAttribute('class') ?? '',
      bounds: element.getAttribute('bounds') ?? '',
      clickable: element.getAttribute('clickable') === 'true',
    }))
    .filter((node) => {
      if (node.text || node.contentDesc) return true;
      if (!node.resourceId) return false;
      if (node.clickable) return true;
      return !/Layout|ViewGroup|DecorView|.View$/.test(node.className);
    })
    .sort((left, right) => {
      const score = (node: MobileNode) =>
        (node.text ? 2 : 0) +
        (node.contentDesc ? 2 : 0) +
        (node.resourceId ? 1 : 0) +
        (node.clickable ? 1 : 0);
      return score(right) - score(left);
    });
}

export function MobileElementPicker({
  onPick,
  defaultDevice,
  defaultApp,
}: MobileElementPickerProps) {
  const [open, setOpen] = useState(false);
  const [nodes, setNodes] = useState<MobileNode[]>([]);
  const [screenshot, setScreenshot] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [naturalSize, setNaturalSize] = useState({ width: 0, height: 0 });
  const [device, setDevice] = useState(defaultDevice ?? '');
  const [appPackage, setAppPackage] = useState(defaultApp ?? '');
  const [appPickerOpen, setAppPickerOpen] = useState(false);
  const [appNotice, setAppNotice] = useState('');
  const [webviewOpen, setWebviewOpen] = useState(false);
  const [webviewBusy, setWebviewBusy] = useState(false);
  const [webviewElements, setWebviewElements] = useState<WebviewElement[]>([]);

  useEffect(() => {
    const next = defaultDevice?.trim();
    if (next) setDevice((current) => current || next);
  }, [defaultDevice]);

  useEffect(() => {
    const next = defaultApp?.trim();
    if (next) setAppPackage((current) => current || next);
  }, [defaultApp]);

  const loadApps = useCallback(async () => {
    const result = await loadMobileApps(device.trim() || undefined);
    setAppNotice(result.notice ?? '');
    return result.apps;
  }, [device]);

  async function capture(launchSelectedApp = false, appOverride?: string): Promise<void> {
    setBusy(true);
    setError('');
    setSelected([]);
    setNaturalSize({ width: 0, height: 0 });
    const targetDevice = device.trim() || null;
    const launchPackage = launchSelectedApp ? (appOverride ?? appPackage).trim() : '';
    try {
      if (launchPackage) {
        await invoke('mobile_launch_app', {
          device: targetDevice,
          package: launchPackage,
        });
        setAppPackage(launchPackage);
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
      const xml = await invoke<string>('mobile_capture_nodes', { device: targetDevice });
      setNodes(parseNodes(xml));
      setOpen(true);
      setScreenshot(
        await invoke<string>('mobile_capture_screenshot', { device: targetDevice }).catch(() => ''),
      );
    } catch (cause) {
      setError(t('ui.designer.mobileElementPicker.captureFailed', { value: String(cause) }));
    } finally {
      setBusy(false);
    }
  }

  async function captureWebview(): Promise<void> {
    if (!appPackage.trim()) {
      setError(t('ui.designer.mobileElementPicker.selectWebviewAppFirst'));
      return;
    }
    setWebviewBusy(true);
    setError('');
    try {
      const workflow = {
        schemaVersion: '0.1',
        workflowId: 'mobile-webview-elements',
        name: t('ui.designer.mobileElementPicker.webviewWorkflowName'),
        startNodeId: 'n1',
        nodes: [
          {
            id: 'n1',
            type: 'mobile.webviewDebug',
            params: {
              packageName: appPackage.trim(),
              action: 'eval',
              target: WEBVIEW_CAPTURE_SCRIPT,
              output: 'webviewElements',
            },
          },
        ],
      };
      const text = await invoke<string>('run_workflow', {
        workflowJson: JSON.stringify(workflow),
        workflowLibraryJson: '{}',
        keepBrowserOpen: false,
        ...(device.trim() ? { mobileDevice: device.trim() } : {}),
      });
      const parsed = JSON.parse(text) as {
        status?: string;
        error?: { message?: string };
        variables?: { webviewElements?: Array<Record<string, unknown>> };
      };
      if (parsed.status !== 'success') {
        throw new Error(parsed.error?.message ?? 'WebView capture failed');
      }
      const elements = (parsed.variables?.webviewElements ?? []).map((item, index) => ({
        key: String(index),
        tag: String(item.tag ?? ''),
        text: String(item.text ?? ''),
        id: String(item.id ?? ''),
        name: String(item.name ?? ''),
        css: String(item.css ?? ''),
      }));
      setWebviewElements(elements);
      setWebviewOpen(true);
    } catch (cause) {
      setError(t('ui.designer.mobileElementPicker.webviewCaptureFailed', { value: String(cause) }));
    } finally {
      setWebviewBusy(false);
    }
  }

  function useSelection(): void {
    const node = nodes.find((candidate) => candidate.key === selected[0]);
    if (!node) return;
    const strategies = mobileNodeStrategies(node);
    if (!strategies) {
      setError(t('ui.designer.mobileElementPicker.noUsableAttribute'));
      return;
    }
    onPick(strategies, screenshot || undefined, device.trim() || undefined);
    setOpen(false);
  }

  const selectedNode = nodes.find((node) => node.key === selected[0]);
  const selectedBounds = selectedNode ? parseMobileBounds(selectedNode.bounds) : null;
  const selectionStyle =
    selectedBounds && naturalSize.width > 0 && naturalSize.height > 0
      ? {
          left: `${(selectedBounds.left / naturalSize.width) * 100}%`,
          top: `${(selectedBounds.top / naturalSize.height) * 100}%`,
          width: `${((selectedBounds.right - selectedBounds.left) / naturalSize.width) * 100}%`,
          height: `${((selectedBounds.bottom - selectedBounds.top) / naturalSize.height) * 100}%`,
        }
      : undefined;

  function onScreenshotClick(event: MouseEvent<HTMLImageElement>): void {
    const image = event.currentTarget;
    const rect = image.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const x = ((event.clientX - rect.left) * image.naturalWidth) / rect.width;
    const y = ((event.clientY - rect.top) * image.naturalHeight) / rect.height;
    const node = findMobileNodeAtPoint(nodes, x, y);
    if (node) setSelected([node.key]);
  }

  return (
    <div className="mobile-element-picker">
      <div className="element-picker-card">
        <MobileDeviceSelect value={device} onChange={setDevice} disabled={busy} />
      </div>
      <div className="element-picker-card">
        <div className="control-pick-actions">
          <UiButton
            type="button"
            className="primary"
            loading={busy}
            onClick={() => void capture(false)}
          >
            {t('ui.designer.mobileElementPicker.captureDirectly')}
          </UiButton>
          <UiButton
            type="button"
            className="secondary"
            disabled={busy}
            onClick={() => setAppPickerOpen(true)}
          >
            {t('ui.designer.mobileElementPicker.captureAfterApp')}
          </UiButton>
          <UiButton
            type="button"
            className="secondary"
            loading={webviewBusy}
            disabled={busy || !appPackage.trim()}
            onClick={() => void captureWebview()}
          >
            {t('ui.designer.mobileElementPicker.captureWebview')}
          </UiButton>
        </div>
      </div>
      <AppPickerModal
        open={appPickerOpen}
        title={t('ui.designer.mobileApp.modalTitle')}
        loadApps={loadApps}
        selectedId={appPackage}
        notice={appNotice}
        onSelect={(app) => {
          setAppPackage(app.id);
          setAppPickerOpen(false);
          void capture(true, app.id);
        }}
        onClose={() => setAppPickerOpen(false)}
      />
      {error ? <small className="coordinate-error">{error}</small> : null}
      <Modal
        open={webviewOpen}
        width={760}
        title={t('ui.designer.mobileElementPicker.webviewElements')}
        footer={null}
        onCancel={() => setWebviewOpen(false)}
        destroyOnHidden
      >
        <Table<WebviewElement>
          size="small"
          rowKey="key"
          dataSource={webviewElements}
          pagination={{ pageSize: 8, showSizeChanger: false }}
          locale={{ emptyText: t('ui.designer.mobileElementPicker.webviewElementsEmpty') }}
          columns={[
            { title: t('ui.designer.mobileElementPicker.webviewText'), dataIndex: 'text' },
            { title: t('ui.designer.mobileElementPicker.webviewTag'), dataIndex: 'tag', width: 90 },
            {
              title: t('ui.designer.mobileElementPicker.webviewSelector'),
              dataIndex: 'css',
              ellipsis: true,
            },
            {
              title: t('ui.designer.mobileElementPicker.webviewUse'),
              width: 90,
              render: (_value, element) => (
                <UiButton
                  type="button"
                  className="secondary small"
                  onClick={() => {
                    const strategies = `css=${element.css}${
                      element.text ? ` || text=${element.text}` : ''
                    }`;
                    onPick(strategies, undefined, device.trim() || undefined);
                    setWebviewOpen(false);
                    setOpen(false);
                  }}
                >
                  {t('ui.designer.mobileElementPicker.webviewUse')}
                </UiButton>
              ),
            },
          ]}
        />
      </Modal>
      <Modal
        open={open}
        width="min(1000px, 92vw)"
        title={t('ui.designer.mobileElementPicker.selectAnAndroidElement')}
        okText={t('ui.designer.mobileElementPicker.useSelectedElement')}
        cancelText={t('common.cancel')}
        okButtonProps={{ disabled: selected.length === 0 }}
        onOk={useSelection}
        onCancel={() => setOpen(false)}
        destroyOnHidden
        centered
        className="mobile-element-dialog"
      >
        <div className="mobile-element-body">
          <div className="mobile-element-preview">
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
                {selectionStyle ? (
                  <span className="mobile-screenshot-selection" style={selectionStyle} />
                ) : null}
              </div>
            ) : null}
            <Typography.Text type="secondary" className="mobile-element-hint">
              {t('ui.designer.mobileElementPicker.selectHint')}
            </Typography.Text>
          </div>
          <div className="mobile-element-table">
            <Table
              size="small"
              rowKey="key"
              tableLayout="fixed"
              dataSource={nodes}
              pagination={{ pageSize: 8, showSizeChanger: false }}
              rowSelection={{
                type: 'radio',
                selectedRowKeys: selected,
                onChange: (keys) => setSelected(keys.map(String)),
              }}
              columns={[
                {
                  title: t('ui.designer.mobileElementPicker.text'),
                  dataIndex: 'text',
                  width: '20%',
                },
                {
                  title: t('ui.designer.mobileElementPicker.id'),
                  dataIndex: 'resourceId',
                  width: '34%',
                  ellipsis: { showTitle: true },
                },
                {
                  title: t('ui.designer.mobileElementPicker.description'),
                  dataIndex: 'contentDesc',
                  width: '23%',
                },
                {
                  title: t('ui.designer.mobileElementPicker.class'),
                  dataIndex: 'className',
                  width: '23%',
                  ellipsis: { showTitle: true },
                },
              ]}
            />
          </div>
        </div>
      </Modal>
    </div>
  );
}
