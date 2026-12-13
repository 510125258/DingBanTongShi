import { useCallback, useEffect, useMemo, useState } from 'react';
import { App as AntdApp, Flex, List, Select, Space, Table, Tag, Tooltip, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { invoke } from '@tauri-apps/api/core';

import { UiButton, UiCard, UiInput } from '../ui/antd';
import { t } from '../i18n';
import { useRuntime } from './RuntimeContext';
import type { MobileDeviceInfo } from '../designer/MobileDeviceSelect';
import { MobileAppSelect } from '../designer/MobileAppSelect';
import {
  batchScreenshotPath,
  failedSerials,
  mobileBatchWorkflow,
  type MobileBatchAction,
  type MobileBatchResult,
} from './mobileBatch';
import {
  loadMobileDeviceGroups,
  removeMobileDeviceGroup,
  saveMobileDeviceGroups,
  upsertMobileDeviceGroup,
  type MobileDeviceGroup,
} from '../designer/mobileDeviceGroups';

interface DeviceHealth {
  serial: string;
  ok: boolean;
  model?: string | null;
  androidVersion?: string | null;
  battery?: number | null;
  storage?: string | null;
  adbKeyboard?: boolean;
  adbKeyboardActive?: boolean;
  touchInjection?: boolean;
  screenLocked?: boolean;
  clipboardHelper?: boolean;
  error?: string;
}

interface InstallResult {
  serial: string;
  ok: boolean;
  message: string;
}

export function MobileDeviceMatrixSettings() {
  const { message } = AntdApp.useApp();
  const runtime = useRuntime();
  const [devices, setDevices] = useState<MobileDeviceInfo[]>([]);
  const [health, setHealth] = useState<Record<string, DeviceHealth>>({});
  const [selected, setSelected] = useState<string[]>([]);
  const [groups, setGroups] = useState<MobileDeviceGroup[]>(() => loadMobileDeviceGroups());
  const [groupName, setGroupName] = useState('');
  const [groupSerials, setGroupSerials] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [installResults, setInstallResults] = useState<InstallResult[]>([]);
  const [batchApp, setBatchApp] = useState('');
  const [batchBusy, setBatchBusy] = useState(false);
  const [batchResults, setBatchResults] = useState<MobileBatchResult[]>([]);
  const [lastBatchAction, setLastBatchAction] = useState<MobileBatchAction>('start');
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      const list = await invoke<MobileDeviceInfo[]>('mobile_list_devices');
      setDevices(list);
      setSelected((current) => current.filter((serial) => list.some((d) => d.serial === serial)));
      const onlineSerials = list
        .filter((device) => device.state === 'device')
        .map((device) => device.serial);
      if (onlineSerials.length > 0) {
        const results = await invoke<DeviceHealth[]>('mobile_device_health', {
          serials: onlineSerials,
        });
        setHealth((current) => {
          const next = { ...current };
          for (const result of results) {
            if (result.serial) next[result.serial] = result;
          }
          return next;
        });
      }
    } catch (cause) {
      setError(t('ui.runtime.mobileMatrix.loadFailed', { value: String(cause) }));
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const online = useMemo(
    () => devices.filter((device) => device.state === 'device').map((device) => device.serial),
    [devices],
  );

  const busySerials = useMemo(
    () =>
      new Set(
        runtime.state.running
          .map((item) => item.mobileDevice?.trim())
          .filter((serial): serial is string => Boolean(serial)),
      ),
    [runtime.state.running],
  );

  async function checkHealth(targets = selected.length > 0 ? selected : online): Promise<void> {
    if (targets.length === 0) {
      message.info(t('ui.runtime.mobileMatrix.selectDeviceFirst'));
      return;
    }
    setBusy(true);
    setError('');
    try {
      const results = await invoke<DeviceHealth[]>('mobile_device_health', { serials: targets });
      setHealth((current) => {
        const next = { ...current };
        for (const result of results) {
          if (result.serial) next[result.serial] = result;
        }
        return next;
      });
    } catch (cause) {
      setError(t('ui.runtime.mobileMatrix.healthFailed', { value: String(cause) }));
    } finally {
      setBusy(false);
    }
  }

  async function installApk(): Promise<void> {
    if (selected.length === 0) {
      message.info(t('ui.runtime.mobileMatrix.selectDeviceFirst'));
      return;
    }
    try {
      const path = await invoke<string | null>('mobile_pick_apk');
      if (!path) return;
      setInstalling(true);
      setInstallResults([]);
      setError('');
      const results = await invoke<InstallResult[]>('mobile_install_apk', {
        serials: selected,
        path,
      });
      setInstallResults(results);
      const ok = results.filter((result) => result.ok).length;
      if (ok === results.length) {
        message.success(t('ui.runtime.mobileMatrix.installedAll', { count: ok }));
      } else {
        message.warning(
          t('ui.runtime.mobileMatrix.installedPartial', {
            ok,
            total: results.length,
          }),
        );
      }
    } catch (cause) {
      setError(t('ui.runtime.mobileMatrix.installFailed', { value: String(cause) }));
    } finally {
      setInstalling(false);
    }
  }

  async function runBatch(action: MobileBatchAction, targets = selected): Promise<void> {
    if (targets.length === 0) {
      message.info(t('ui.runtime.mobileMatrix.selectDeviceFirst'));
      return;
    }
    if ((action === 'start' || action === 'stop') && !batchApp.trim()) {
      message.info(t('ui.runtime.mobileMatrix.batchNeedApp'));
      return;
    }
    setLastBatchAction(action);
    setBatchBusy(true);
    setBatchResults([]);
    setError('');
    const results = await Promise.all(
      targets.map(async (serial): Promise<MobileBatchResult> => {
        const started = Date.now();
        const screenshotPath = action === 'screenshot' ? batchScreenshotPath(serial) : undefined;
        const workflow = mobileBatchWorkflow(action, {
          packageName: batchApp.trim(),
          screenshotPath,
        });
        if (!workflow) {
          return {
            serial,
            ok: false,
            durationMs: 0,
            detail: t('ui.runtime.mobileMatrix.batchNeedApp'),
          };
        }
        try {
          const text = await invoke<string>('run_workflow', {
            workflowJson: JSON.stringify(workflow),
            workflowLibraryJson: '{}',
            keepBrowserOpen: false,
            mobileDevice: serial,
          });
          const parsed = JSON.parse(text) as {
            status?: string;
            error?: { businessMessage?: string; message?: string };
          };
          const ok = parsed.status === 'success';
          return {
            serial,
            ok,
            durationMs: Date.now() - started,
            detail: ok
              ? (screenshotPath ?? '')
              : (parsed.error?.businessMessage ?? parsed.error?.message ?? ''),
          };
        } catch (cause) {
          return {
            serial,
            ok: false,
            durationMs: Date.now() - started,
            detail: String(cause),
          };
        }
      }),
    );
    setBatchResults(results);
    setBatchBusy(false);
    const ok = results.filter((result) => result.ok).length;
    if (ok === results.length) {
      message.success(t('ui.runtime.mobileMatrix.batchAll', { count: ok }));
    } else {
      message.warning(t('ui.runtime.mobileMatrix.batchPartial', { ok, total: results.length }));
    }
  }

  function saveGroup(): void {
    if (!groupName.trim() || groupSerials.length === 0) {
      message.info(t('ui.runtime.mobileMatrix.groupNeedsNameAndDevice'));
      return;
    }
    const next = upsertMobileDeviceGroup(groups, {
      name: groupName,
      serials: groupSerials,
    });
    setGroups(next);
    saveMobileDeviceGroups(next);
    setGroupName('');
    setGroupSerials([]);
  }

  function deleteGroup(id: string): void {
    const next = removeMobileDeviceGroup(groups, id);
    setGroups(next);
    saveMobileDeviceGroups(next);
  }

  const columns: ColumnsType<MobileDeviceInfo> = [
    {
      title: t('ui.runtime.mobileMatrix.device'),
      key: 'device',
      render: (_, record) => (
        <Flex vertical gap={2}>
          <Typography.Text strong>
            {record.model || record.product || record.serial}
          </Typography.Text>
          <Typography.Text type="secondary">{record.serial}</Typography.Text>
        </Flex>
      ),
    },
    {
      title: t('ui.runtime.mobileMatrix.state'),
      dataIndex: 'state',
      key: 'state',
      width: 100,
      render: (value: string) => (
        <Tag color={value === 'device' ? 'green' : 'default'}>{value}</Tag>
      ),
    },
    {
      title: t('ui.runtime.mobileMatrix.occupancy'),
      key: 'occupancy',
      width: 100,
      render: (_, record) =>
        busySerials.has(record.serial) ? (
          <Tag color="processing">{t('ui.runtime.mobileMatrix.busy')}</Tag>
        ) : (
          <Tag>{t('ui.runtime.mobileMatrix.idle')}</Tag>
        ),
    },
    {
      title: t('ui.runtime.mobileMatrix.android'),
      key: 'android',
      width: 110,
      render: (_, record) => health[record.serial]?.androidVersion ?? '—',
    },
    {
      title: t('ui.runtime.mobileMatrix.battery'),
      key: 'battery',
      width: 100,
      render: (_, record) => {
        const value = health[record.serial]?.battery;
        return typeof value === 'number' ? `${value}%` : '—';
      },
    },
    {
      title: t('ui.runtime.mobileMatrix.storage'),
      key: 'storage',
      render: (_, record) => (
        <Typography.Text type="secondary" ellipsis style={{ maxWidth: 220 }}>
          {health[record.serial]?.storage ?? '—'}
        </Typography.Text>
      ),
    },
    {
      title: t('ui.runtime.mobileMatrix.capabilities'),
      key: 'capabilities',
      width: 260,
      render: (_, record) => {
        const item = health[record.serial];
        if (!item) return <Typography.Text type="secondary">—</Typography.Text>;
        const hints: string[] = [];
        if (!item.adbKeyboard) hints.push(t('ui.runtime.mobileMatrix.hintAdbKeyboard'));
        if (!item.touchInjection) hints.push(t('ui.runtime.mobileMatrix.hintTouchInjection'));
        if (item.screenLocked) hints.push(t('ui.runtime.mobileMatrix.hintScreenLocked'));
        if (!item.clipboardHelper) hints.push(t('ui.runtime.mobileMatrix.hintClipboardHelper'));
        const tags = (
          <Space size={4} wrap>
            {item.screenLocked ? (
              <Tag color="red">{t('ui.runtime.mobileMatrix.capabilityLocked')}</Tag>
            ) : null}
            <Tag color={item.adbKeyboard ? 'green' : 'default'}>
              {t('ui.runtime.mobileMatrix.capabilityAdbKeyboard')}
            </Tag>
            <Tag color={item.touchInjection ? 'green' : 'default'}>
              {t('ui.runtime.mobileMatrix.capabilityTouchInjection')}
            </Tag>
            <Tag color={item.clipboardHelper ? 'green' : 'default'}>
              {t('ui.runtime.mobileMatrix.capabilityClipboardHelper')}
            </Tag>
          </Space>
        );
        if (hints.length === 0) return tags;
        return (
          <Tooltip
            title={
              <Flex vertical gap={4}>
                {hints.map((hint) => (
                  <span key={hint}>{hint}</span>
                ))}
              </Flex>
            }
          >
            {tags}
          </Tooltip>
        );
      },
    },
  ];

  return (
    <UiCard className="span-2">
      <Flex align="flex-start" justify="space-between" gap={12} className="card-head">
        <div>
          <Typography.Title level={2}>{t('ui.runtime.mobileMatrix.title')}</Typography.Title>
          <Typography.Paragraph type="secondary" style={{ margin: 0 }}>
            {t('ui.runtime.mobileMatrix.description')}
          </Typography.Paragraph>
        </div>
        <Space wrap>
          <UiButton type="button" className="secondary small" onClick={() => void refresh()}>
            {t('ui.runtime.mobileMatrix.refresh')}
          </UiButton>
          <UiButton
            type="button"
            className="secondary small"
            loading={busy}
            onClick={() => void checkHealth()}
          >
            {t('ui.runtime.mobileMatrix.healthCheck')}
          </UiButton>
          <UiButton
            type="button"
            className="primary small"
            loading={installing}
            onClick={() => void installApk()}
          >
            {t('ui.runtime.mobileMatrix.installApk')}
          </UiButton>
        </Space>
      </Flex>

      {error ? <Typography.Text type="danger">{error}</Typography.Text> : null}

      <Flex align="center" gap={8} wrap className="settings-actions">
        <MobileAppSelect
          value={batchApp}
          onChange={setBatchApp}
          device={selected[0] ?? devices.find((device) => device.state === 'device')?.serial}
        />
        <UiButton
          type="button"
          className="secondary small"
          loading={batchBusy}
          onClick={() => void runBatch('start')}
        >
          {t('ui.runtime.mobileMatrix.batchStart')}
        </UiButton>
        <UiButton
          type="button"
          className="secondary small"
          loading={batchBusy}
          onClick={() => void runBatch('stop')}
        >
          {t('ui.runtime.mobileMatrix.batchStop')}
        </UiButton>
        <UiButton
          type="button"
          className="secondary small"
          loading={batchBusy}
          onClick={() => void runBatch('screenshot')}
        >
          {t('ui.runtime.mobileMatrix.batchScreenshot')}
        </UiButton>
        {failedSerials(batchResults).length > 0 ? (
          <UiButton
            type="button"
            className="secondary small"
            loading={batchBusy}
            onClick={() => void runBatch(lastBatchAction, failedSerials(batchResults))}
          >
            {t('ui.runtime.mobileMatrix.batchRetryFailed', {
              count: failedSerials(batchResults).length,
            })}
          </UiButton>
        ) : null}
      </Flex>

      <Typography.Title level={3} className="panel-block-title">
        {t('ui.runtime.mobileMatrix.deviceList')}
      </Typography.Title>
      <Table
        size="small"
        rowKey="serial"
        style={{ marginTop: 12 }}
        columns={columns}
        dataSource={devices}
        pagination={false}
        locale={{ emptyText: t('ui.runtime.mobileMatrix.noDevices') }}
        rowSelection={{
          selectedRowKeys: selected,
          onChange: (keys) => setSelected(keys.map(String)),
        }}
      />

      {installResults.length > 0 ? (
        <List
          size="small"
          style={{ marginTop: 12 }}
          dataSource={installResults}
          renderItem={(result) => (
            <List.Item>
              <Space>
                <Tag color={result.ok ? 'green' : 'red'}>{result.ok ? 'OK' : 'FAILED'}</Tag>
                <Typography.Text code>{result.serial || '—'}</Typography.Text>
                <Typography.Text type="secondary">{result.message}</Typography.Text>
              </Space>
            </List.Item>
          )}
        />
      ) : null}

      {batchResults.length > 0 ? (
        <List
          size="small"
          style={{ marginTop: 12 }}
          dataSource={batchResults}
          renderItem={(result) => (
            <List.Item>
              <Space wrap>
                <Tag color={result.ok ? 'green' : 'red'}>{result.ok ? 'OK' : 'FAILED'}</Tag>
                <Typography.Text code>{result.serial}</Typography.Text>
                <Typography.Text type="secondary">
                  {t('ui.runtime.mobileMatrix.batchDuration', { ms: result.durationMs })}
                </Typography.Text>
                {result.detail ? (
                  <Typography.Text type="secondary">{result.detail}</Typography.Text>
                ) : null}
              </Space>
            </List.Item>
          )}
        />
      ) : null}

      <Typography.Title level={3} className="panel-block-title">
        {t('ui.runtime.mobileMatrix.groups')}
      </Typography.Title>
      <div className="settings-field-grid">
        <label className="settings-inline-field">
          <span>{t('ui.runtime.mobileMatrix.groupName')}</span>
          <UiInput
            className="text-input"
            value={groupName}
            onChange={(event) => setGroupName(event.target.value)}
            placeholder={t('ui.runtime.mobileMatrix.groupName')}
          />
        </label>
        <label className="settings-inline-field">
          <span>{t('ui.runtime.mobileMatrix.groupDevices')}</span>
          <Select
            mode="multiple"
            value={groupSerials}
            onChange={setGroupSerials}
            placeholder={t('ui.runtime.mobileMatrix.groupDevices')}
            maxTagCount={2}
            options={devices.map((device) => ({
              value: device.serial,
              label: device.model ? `${device.model}（${device.serial}）` : device.serial,
            }))}
          />
        </label>
      </div>
      <div className="settings-actions">
        <UiButton type="button" className="secondary" onClick={saveGroup}>
          {t('ui.runtime.mobileMatrix.saveGroup')}
        </UiButton>
      </div>

      {groups.length === 0 ? (
        <Typography.Paragraph type="secondary">
          {t('ui.runtime.mobileMatrix.noGroups')}
        </Typography.Paragraph>
      ) : (
        <List
          size="small"
          dataSource={groups}
          renderItem={(group) => (
            <List.Item
              actions={[
                <Tooltip key="select" title={t('ui.runtime.mobileMatrix.selectGroupHint')}>
                  <UiButton
                    type="button"
                    className="secondary small"
                    onClick={() => setSelected(group.serials)}
                  >
                    {t('ui.runtime.mobileMatrix.selectGroup')}
                  </UiButton>
                </Tooltip>,
                <UiButton
                  key="delete"
                  type="button"
                  className="danger small"
                  onClick={() => deleteGroup(group.id)}
                >
                  {t('ui.runtime.mobileMatrix.deleteGroup')}
                </UiButton>,
              ]}
            >
              <Flex vertical gap={4}>
                <Typography.Text strong>{group.name}</Typography.Text>
                <Space wrap size={4}>
                  {group.serials.map((serial) => (
                    <Tag key={serial}>{serial}</Tag>
                  ))}
                </Space>
              </Flex>
            </List.Item>
          )}
        />
      )}
    </UiCard>
  );
}
