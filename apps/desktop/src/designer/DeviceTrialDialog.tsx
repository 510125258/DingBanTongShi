import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Flex, Modal, Select, Space, Table, Tag, Tooltip, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { invoke } from '@tauri-apps/api/core';

import type { Workflow } from '@dingbantongshi/workflow-schema';

import { UiButton } from '../ui/antd';
import { t } from '../i18n';
import type { MobileDeviceInfo } from './MobileDeviceSelect';
import { loadMobileDeviceGroups, type MobileDeviceGroup } from './mobileDeviceGroups';
import type { TrialResult } from './RunPanel';
import {
  buildStepMatrix,
  deviceTrialLabel,
  firstFailedStep,
  summarizeDeviceTrials,
  type DeviceTrialRun,
  type DeviceTrialStatus,
} from './trialMatrix';

interface DeviceTrialDialogProps {
  open: boolean;
  workflow: Workflow;
  workflowLibrary: Record<string, Workflow>;
  onClose: () => void;
}

function statusColor(status: DeviceTrialStatus): string {
  if (status === 'success') return 'green';
  if (status === 'failed') return 'red';
  if (status === 'running') return 'processing';
  if (status === 'cancelled') return 'orange';
  return 'default';
}

function statusText(status: DeviceTrialStatus): string {
  if (status === 'success') return t('ui.designer.deviceTrial.success');
  if (status === 'failed') return t('ui.designer.deviceTrial.failed');
  if (status === 'running') return t('ui.designer.deviceTrial.runningStatus');
  if (status === 'cancelled') return t('ui.designer.deviceTrial.cancelled');
  return t('ui.designer.deviceTrial.queued');
}

export function DeviceTrialDialog({
  open,
  workflow,
  workflowLibrary,
  onClose,
}: DeviceTrialDialogProps) {
  const [devices, setDevices] = useState<MobileDeviceInfo[]>([]);
  const [groups, setGroups] = useState<MobileDeviceGroup[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [runs, setRuns] = useState<DeviceTrialRun[]>([]);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const cancelled = useRef(false);
  const activeRunId = useRef<string | null>(null);

  const refreshDevices = useCallback(async (resetSelection: boolean): Promise<void> => {
    setLoading(true);
    setError('');
    try {
      const list = await invoke<MobileDeviceInfo[]>('mobile_list_devices');
      const online = list
        .filter((device) => device.state === 'device')
        .map((device) => device.serial);
      setDevices(list);
      setSelected((current) => {
        if (resetSelection || current.length === 0) return online;
        return current.filter((serial) => online.includes(serial));
      });
    } catch (cause) {
      setError(t('ui.designer.deviceTrial.loadFailed', { value: String(cause) }));
    } finally {
      setLoading(false);
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setGroups(loadMobileDeviceGroups());
    setRuns([]);
    setLoaded(false);
    void refreshDevices(true);
  }, [open, refreshDevices]);

  function updateRun(serial: string, patch: Partial<DeviceTrialRun>): void {
    setRuns((current) =>
      current.map((run) => (run.serial === serial ? { ...run, ...patch } : run)),
    );
  }

  async function start(): Promise<void> {
    const targets = devices
      .filter((device) => device.state === 'device')
      .filter((device) => selected.includes(device.serial));
    if (targets.length === 0) {
      setError(t('ui.designer.deviceTrial.devicesRequired'));
      return;
    }
    setError('');
    setRuns(
      targets.map((device) => ({
        serial: device.serial,
        model: device.model ?? device.product,
        status: 'queued',
      })),
    );
    setBusy(true);
    cancelled.current = false;
    const library = { ...workflowLibrary, [workflow.workflowId]: workflow };

    for (const device of targets) {
      if (cancelled.current) {
        updateRun(device.serial, { status: 'cancelled' });
        continue;
      }
      updateRun(device.serial, { status: 'running' });
      const runId = `matrix-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      activeRunId.current = runId;
      const startedAt = Date.now();
      try {
        const text = await invoke<string>('run_workflow', {
          workflowJson: JSON.stringify(workflow),
          workflowLibraryJson: JSON.stringify(library),
          pauseOnBreakpoints: false,
          debugStepMode: false,
          clientRunId: runId,
          mobileDevice: device.serial,
        });
        const result = JSON.parse(text) as TrialResult;
        updateRun(device.serial, {
          status: result.status,
          durationMs: result.durationMs ?? Date.now() - startedAt,
          result,
        });
      } catch (cause) {
        updateRun(device.serial, {
          status: cancelled.current ? 'cancelled' : 'failed',
          durationMs: Date.now() - startedAt,
          error: String(cause),
        });
      } finally {
        activeRunId.current = null;
      }
    }
    setBusy(false);
  }

  function stop(): void {
    cancelled.current = true;
    const runId = activeRunId.current;
    if (runId) {
      void invoke<boolean>('cancel_run', { clientRunId: runId }).catch(() => undefined);
    }
  }

  function close(): void {
    if (busy) return;
    setRuns([]);
    setError('');
    onClose();
  }

  const summary = summarizeDeviceTrials(runs);
  const matrix = buildStepMatrix(runs);
  const resultColumns: ColumnsType<DeviceTrialRun> = [
    {
      title: t('ui.designer.deviceTrial.device'),
      key: 'device',
      render: (_, record) => (
        <Flex vertical gap={2}>
          <Typography.Text strong>{record.model || record.serial}</Typography.Text>
          <Typography.Text type="secondary">{record.serial}</Typography.Text>
        </Flex>
      ),
    },
    {
      title: t('ui.designer.deviceTrial.status'),
      key: 'status',
      width: 110,
      render: (_, record) => (
        <Tag color={statusColor(record.status)}>{statusText(record.status)}</Tag>
      ),
    },
    {
      title: t('ui.designer.deviceTrial.duration'),
      key: 'duration',
      width: 100,
      render: (_, record) =>
        typeof record.durationMs === 'number' ? `${(record.durationMs / 1000).toFixed(1)}s` : '—',
    },
    {
      title: t('ui.designer.deviceTrial.firstFailure'),
      key: 'failure',
      render: (_, record) => {
        const failed = firstFailedStep(record.result);
        const text = failed
          ? `${failed.title ?? failed.nodeType}: ${failed.error?.businessMessage ?? ''}`
          : (record.error ?? '');
        const detail = failed?.error
          ? [failed.error.message, failed.error.businessCode].filter(Boolean).join(' · ')
          : '';
        return text ? (
          <Tooltip title={detail || undefined}>
            <Typography.Text type="danger" ellipsis style={{ maxWidth: 360 }}>
              {text}
            </Typography.Text>
          </Tooltip>
        ) : (
          <Typography.Text type="secondary">—</Typography.Text>
        );
      },
    },
  ];

  return (
    <Modal
      open={open}
      width={1100}
      title={t('ui.designer.deviceTrial.title')}
      onCancel={close}
      closable={!busy}
      maskClosable={false}
      footer={
        <Space wrap>
          <UiButton type="button" className="secondary" onClick={close} disabled={busy}>
            {t('ui.designer.deviceTrial.close')}
          </UiButton>
          {busy ? (
            <UiButton type="button" className="danger" onClick={stop}>
              {t('ui.designer.deviceTrial.stop')}
            </UiButton>
          ) : (
            <UiButton
              type="button"
              className="primary"
              onClick={() => void start()}
              disabled={runs.length > 0 && summary.queued + summary.running > 0}
            >
              {t('ui.designer.deviceTrial.start')}
            </UiButton>
          )}
        </Space>
      }
    >
      <Space
        direction="vertical"
        size="middle"
        style={{ width: '100%', maxHeight: '70vh', overflowY: 'auto' }}
      >
        <Typography.Paragraph type="secondary" style={{ margin: 0 }}>
          {t('ui.designer.deviceTrial.description')}
        </Typography.Paragraph>
        <Flex gap={12} wrap align="center">
          <Select
            mode="multiple"
            value={selected}
            onChange={setSelected}
            disabled={busy}
            placeholder={t('ui.designer.deviceTrial.devices')}
            style={{ minWidth: 320, maxWidth: 620 }}
            maxTagCount={3}
            options={devices.map((device) => ({
              value: device.serial,
              label: device.model
                ? `${device.model}（${device.serial}）`
                : `${device.serial}（${device.state}）`,
              disabled: device.state !== 'device',
            }))}
          />
          <UiButton
            type="button"
            className="secondary"
            loading={loading}
            disabled={busy}
            onClick={() => void refreshDevices(false)}
          >
            {t('ui.designer.deviceTrial.refresh')}
          </UiButton>
          {groups.length > 0 ? (
            <Space size={4} wrap>
              <Typography.Text type="secondary">
                {t('ui.designer.deviceTrial.groups')}
              </Typography.Text>
              {groups.map((group) => (
                <Tag
                  key={group.id}
                  color={selected.join() === group.serials.join() ? 'blue' : undefined}
                  style={{ cursor: busy ? 'default' : 'pointer' }}
                  onClick={() => {
                    if (!busy) setSelected(group.serials);
                  }}
                >
                  {group.name}
                </Tag>
              ))}
            </Space>
          ) : null}
        </Flex>
        {loaded && devices.length === 0 ? (
          <Alert type="warning" showIcon title={t('ui.designer.deviceTrial.noDevices')} />
        ) : null}
        {error ? <Alert type="error" showIcon title={error} /> : null}
        {runs.length > 0 ? (
          <>
            <Alert
              type={summary.failed > 0 ? 'warning' : 'success'}
              showIcon
              title={t('ui.designer.deviceTrial.summary', {
                success: summary.success,
                total: summary.total,
                failed: summary.failed,
              })}
            />
            <Table rowKey="serial" pagination={false} dataSource={runs} columns={resultColumns} />
            {matrix.rows.length > 0 ? (
              <>
                <Typography.Title level={4} style={{ margin: 0 }}>
                  {t('ui.designer.deviceTrial.stepComparison')}
                </Typography.Title>
                <Table
                  rowKey="nodeId"
                  pagination={false}
                  dataSource={matrix.rows}
                  scroll={{ x: 'max-content' }}
                  columns={[
                    {
                      title: t('ui.designer.deviceTrial.steps'),
                      key: 'step',
                      fixed: 'left',
                      width: 260,
                      render: (_, row) => (
                        <Typography.Text ellipsis style={{ maxWidth: 260 }}>
                          {row.title}
                        </Typography.Text>
                      ),
                    },
                    ...matrix.serials.map((serial) => {
                      const run = runs.find((item) => item.serial === serial);
                      return {
                        title: run ? deviceTrialLabel(run) : serial,
                        key: serial,
                        width: 130,
                        align: 'center' as const,
                        render: (_: unknown, row: (typeof matrix.rows)[number]) => {
                          const status = row.statuses[serial];
                          if (!status || status === 'missing') {
                            return <Typography.Text type="secondary">—</Typography.Text>;
                          }
                          if (status === 'success') return <Tag color="green">✓</Tag>;
                          if (status === 'skipped') return <Tag>—</Tag>;
                          return <Tag color="red">✗</Tag>;
                        },
                      };
                    }),
                  ]}
                />
                <Typography.Text type="secondary">
                  {t('ui.designer.deviceTrial.matrixHint')}
                </Typography.Text>
              </>
            ) : null}
          </>
        ) : null}
      </Space>
    </Modal>
  );
}
