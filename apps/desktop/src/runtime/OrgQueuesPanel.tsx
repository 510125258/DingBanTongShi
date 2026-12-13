import {
  App as AntdApp,
  Alert,
  Descriptions,
  Empty,
  Flex,
  Form,
  Modal,
  Select,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import { useCallback, useEffect, useState } from 'react';

import {
  addOrgQueueItem,
  cancelOrgQueueItem,
  changeOrgQueueStatus,
  createOrgQueue,
  fetchOrgQueueItems,
  fetchOrgQueues,
  fetchOrgRobotGroups,
  retryOrgQueueItem,
  type CloudAdminSession,
  type OrgQueueItem,
  type OrgRobotGroup,
  type OrgWorkQueue,
} from '../cloud/cloudClient';
import { UiButton, UiCard, UiInput, UiTextArea } from '../ui/antd';
import { useRuntime } from './RuntimeContext';
import { t, tData } from '../i18n';

interface OrgQueuesPanelProps {
  session: CloudAdminSession;
}

const CAPABILITY_OPTIONS = [
  { value: 'browser', label: 'ui.runtime.orgQueuesPanel.browser' },
  { value: 'desktop', label: 'ui.runtime.orgQueuesPanel.desktopSoftware' },
  { value: 'data', label: 'ui.runtime.orgQueuesPanel.dataProcessing' },
  { value: 'file', label: 'ui.runtime.orgQueuesPanel.fileOperations' },
  { value: 'ocr', label: 'ui.runtime.orgQueuesPanel.imageRecognition' },
  { value: 'excel', label: 'Excel' },
];

function statusColor(status: OrgQueueItem['status']): string {
  if (status === 'success') return 'green';
  if (status === 'failed') return 'red';
  if (status === 'dead_letter') return 'magenta';
  if (status === 'processing') return 'blue';
  if (status === 'cancelled') return 'default';
  return 'orange';
}

function statusLabel(status: OrgQueueItem['status']): string {
  if (status === 'success') return t('ui.runtime.orgQueuesPanel.successful');
  if (status === 'failed') return t('ui.runtime.orgQueuesPanel.failed');
  if (status === 'dead_letter') return t('ui.runtime.orgQueuesPanel.deadLetter');
  if (status === 'processing') return t('ui.runtime.orgQueuesPanel.processing');
  if (status === 'cancelled') return t('ui.runtime.orgQueuesPanel.canceled');
  return t('ui.runtime.orgQueuesPanel.pendingProcessing');
}

export function OrgQueuesPanel({ session }: OrgQueuesPanelProps) {
  const { message } = AntdApp.useApp();
  const runtime = useRuntime();
  const [queues, setQueues] = useState<OrgWorkQueue[]>([]);
  const [groups, setGroups] = useState<OrgRobotGroup[]>([]);
  const [selectedQueueId, setSelectedQueueId] = useState('');
  const [items, setItems] = useState<OrgQueueItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [newQueueName, setNewQueueName] = useState('');
  const [newQueueDescription, setNewQueueDescription] = useState('');
  const [newQueueGroupId, setNewQueueGroupId] = useState<string | undefined>(undefined);
  const [newQueueCapabilities, setNewQueueCapabilities] = useState<string[]>([]);
  const [newQueueMinVersion, setNewQueueMinVersion] = useState('');
  const [detailItem, setDetailItem] = useState<OrgQueueItem | null>(null);
  const [itemReference, setItemReference] = useState('');
  const [itemPriority, setItemPriority] = useState('0');
  const [itemPayload, setItemPayload] = useState('{}');
  const [selectedTaskId, setSelectedTaskId] = useState('');

  const selectedQueue = queues.find((queue) => queue.id === selectedQueueId);

  const loadQueues = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [next, nextGroups] = await Promise.all([
        fetchOrgQueues(session),
        fetchOrgRobotGroups(session),
      ]);
      setQueues(next);
      setGroups(nextGroups);
      setSelectedQueueId((current) =>
        next.some((queue) => queue.id === current) ? current : (next[0]?.id ?? ''),
      );
    } catch (cause) {
      setError(t('ui.runtime.orgQueuesPanel.failedToReadWorkQueue', { value: String(cause) }));
    } finally {
      setLoading(false);
    }
  }, [session]);

  const loadItems = useCallback(
    async (queueId: string) => {
      if (!queueId) {
        setItems([]);
        return;
      }
      try {
        setItems(await fetchOrgQueueItems(session, queueId));
      } catch (cause) {
        setError(t('ui.runtime.orgQueuesPanel.failedToReadQueueItem', { value: String(cause) }));
      }
    },
    [session],
  );

  useEffect(() => {
    void loadQueues();
  }, [loadQueues]);

  useEffect(() => {
    void loadItems(selectedQueueId);
  }, [loadItems, selectedQueueId]);

  async function createQueue(): Promise<void> {
    const name = newQueueName.trim();
    if (!name) {
      message.warning(t('ui.runtime.orgQueuesPanel.pleaseFillInTheQueueName'));
      return;
    }
    try {
      const queue = await createOrgQueue(session, {
        name,
        description: newQueueDescription.trim(),
        ...(newQueueGroupId ? { robotGroupId: newQueueGroupId } : {}),
        ...(newQueueCapabilities.length > 0 ? { requiredCapabilities: newQueueCapabilities } : {}),
        ...(newQueueMinVersion.trim() ? { requiredMinVersion: newQueueMinVersion.trim() } : {}),
      });
      setNewQueueName('');
      setNewQueueDescription('');
      setNewQueueGroupId(undefined);
      setNewQueueCapabilities([]);
      setNewQueueMinVersion('');
      await loadQueues();
      setSelectedQueueId(queue.id);
      message.success(t('ui.runtime.orgQueuesPanel.createdQueue', { name: queue.name }));
    } catch (cause) {
      message.error(t('ui.runtime.orgQueuesPanel.failedToCreateQueue', { value: String(cause) }));
    }
  }

  async function toggleQueue(): Promise<void> {
    if (!selectedQueue) {
      return;
    }
    const nextStatus = selectedQueue.status === 'active' ? 'paused' : 'active';
    try {
      await changeOrgQueueStatus(session, selectedQueue.id, nextStatus);
      await loadQueues();
      message.success(
        nextStatus === 'active'
          ? t('ui.runtime.orgQueuesPanel.theQueueHasBeenEnabled')
          : t('ui.runtime.orgQueuesPanel.queuePaused'),
      );
    } catch (cause) {
      message.error(
        t('ui.runtime.orgQueuesPanel.failedToUpdateQueueStatus', { value: String(cause) }),
      );
    }
  }

  async function retryItem(item: OrgQueueItem): Promise<void> {
    try {
      await retryOrgQueueItem(session, item.id);
      await loadItems(item.queueId);
      message.success(t('ui.runtime.orgQueuesPanel.theQueueItemHasBeenReAddedTo'));
    } catch (cause) {
      message.error(
        t('ui.runtime.orgQueuesPanel.failedToRetryQueueItem', { value: String(cause) }),
      );
    }
  }

  async function addItem(): Promise<void> {
    if (!selectedQueue) {
      message.warning(t('ui.runtime.orgQueuesPanel.pleaseSelectAQueueFirst'));
      return;
    }
    let payload: Record<string, unknown>;
    const task = runtime.tasks.find((item) => item.id === selectedTaskId);
    if (task) {
      payload = {
        taskName: task.name,
        workflow: task.workflow,
        workflowLibrary: Object.fromEntries(
          runtime.tasks.map((entry) => [entry.workflow.workflowId, entry.workflow]),
        ),
      };
    } else {
      try {
        const parsed = JSON.parse(itemPayload || '{}') as unknown;
        payload =
          parsed && typeof parsed === 'object' && !Array.isArray(parsed)
            ? (parsed as Record<string, unknown>)
            : {};
      } catch {
        message.error(t('ui.runtime.orgQueuesPanel.theContentOfTheQueueItemMustBe'));
        return;
      }
    }
    try {
      const item = await addOrgQueueItem(session, selectedQueue.id, {
        payload,
        reference: itemReference.trim() || undefined,
        priority: Number(itemPriority) || 0,
      });
      setItemReference('');
      setSelectedTaskId('');
      await Promise.all([loadQueues(), loadItems(selectedQueue.id)]);
      message.success(
        t('ui.runtime.orgQueuesPanel.queueItemAdded', {
          value: item.reference ? `「${item.reference}」` : '',
        }),
      );
    } catch (cause) {
      message.error(t('ui.runtime.orgQueuesPanel.failedToAddQueueItem', { value: String(cause) }));
    }
  }

  async function cancelItem(item: OrgQueueItem): Promise<void> {
    try {
      await cancelOrgQueueItem(session, item.id);
      await Promise.all([loadQueues(), loadItems(item.queueId)]);
      message.success(t('ui.runtime.orgQueuesPanel.queueItemCanceled'));
    } catch (cause) {
      message.error(
        t('ui.runtime.orgQueuesPanel.failedToCancelQueueItem', { value: String(cause) }),
      );
    }
  }

  return (
    <Space
      orientation="vertical"
      size="middle"
      className="org-queues-panel"
      style={{ width: '100%' }}
    >
      <UiCard>
        <Flex align="flex-start" justify="space-between" gap={12} wrap>
          <div>
            <Typography.Title level={2}>
              {t('ui.runtime.orgQueuesPanel.workQueue')}
            </Typography.Title>
            <Typography.Paragraph type="secondary">
              {t('ui.runtime.orgQueuesPanel.theBusinessSystemFirstWritesTheItemsTo')}
            </Typography.Paragraph>
          </div>
          <Tag color="blue">{t('ui.runtime.orgQueuesPanel.cloudQueue')}</Tag>
        </Flex>

        {error ? <Alert type="error" showIcon title={error} /> : null}

        <Typography.Title level={3} className="panel-block-title">
          {t('ui.runtime.orgQueuesPanel.newQueueTitle')}
        </Typography.Title>
        <Form layout="vertical">
          <div className="queue-form-grid">
            <Form.Item required label={t('ui.runtime.orgQueuesPanel.newQueueName')}>
              <UiInput
                value={newQueueName}
                onChange={(event) => setNewQueueName(event.target.value)}
                placeholder={t('ui.runtime.orgQueuesPanel.queueNamePlaceholder')}
                aria-label={t('ui.runtime.orgQueuesPanel.newQueueName')}
              />
            </Form.Item>
            <Form.Item label={t('ui.runtime.orgQueuesPanel.queueDescription')}>
              <UiInput
                value={newQueueDescription}
                onChange={(event) => setNewQueueDescription(event.target.value)}
                placeholder={t('ui.runtime.orgQueuesPanel.queueDescriptionPlaceholder')}
                aria-label={t('ui.runtime.orgQueuesPanel.queueDescription')}
              />
            </Form.Item>
            <Form.Item label={t('ui.runtime.orgQueuesPanel.robotGroupOptional')}>
              <Select
                allowClear
                value={newQueueGroupId}
                onChange={(value) => setNewQueueGroupId(value)}
                placeholder={t('ui.runtime.orgQueuesPanel.robotGroupOptional')}
                options={groups.map((group) => ({ value: group.id, label: group.name }))}
              />
            </Form.Item>
            <Form.Item label={t('ui.runtime.orgQueuesPanel.requiredCapabilitiesOptional')}>
              <Select
                mode="multiple"
                allowClear
                value={newQueueCapabilities}
                onChange={(value) => setNewQueueCapabilities(value)}
                placeholder={t('ui.runtime.orgQueuesPanel.requiredCapabilitiesOptional')}
                options={CAPABILITY_OPTIONS.map((item) => ({
                  value: item.value,
                  label: tData(item.label),
                }))}
              />
            </Form.Item>
            <Form.Item label={t('ui.runtime.orgQueuesPanel.minimumRobotVersionOptional')}>
              <UiInput
                value={newQueueMinVersion}
                onChange={(event) => setNewQueueMinVersion(event.target.value)}
                placeholder={t('ui.runtime.orgQueuesPanel.minimumRobotVersionOptional')}
                aria-label={t('ui.runtime.orgQueuesPanel.minimumRobotVersion')}
              />
            </Form.Item>
          </div>
          <div className="queue-form-actions">
            <UiButton type="button" className="primary" onClick={() => void createQueue()}>
              {t('ui.runtime.orgQueuesPanel.createANewQueue')}
            </UiButton>
          </div>
        </Form>
      </UiCard>

      <UiCard>
        <Typography.Title level={2}>
          {t('ui.runtime.orgQueuesPanel.queueOverviewTitle')}
        </Typography.Title>
        <Typography.Paragraph type="secondary">
          {t('ui.runtime.orgQueuesPanel.queueOverviewDescription')}
        </Typography.Paragraph>

        <div className="queue-toolbar">
          <Select
            value={selectedQueueId || undefined}
            onChange={setSelectedQueueId}
            placeholder={t('ui.runtime.orgQueuesPanel.selectWorkQueue')}
            options={queues.map((queue) => ({
              value: queue.id,
              label: t('ui.runtime.orgQueuesPanel.pending', {
                name: queue.name,
                pending: queue.stats.pending,
              }),
            }))}
          />
          <div className="queue-toolbar-actions">
            {selectedQueue ? (
              <Tag color={selectedQueue.status === 'active' ? 'green' : 'orange'}>
                {selectedQueue.status === 'active'
                  ? t('ui.runtime.orgQueuesPanel.running')
                  : t('ui.runtime.orgQueuesPanel.suspended')}
              </Tag>
            ) : null}
            {selectedQueue ? (
              <UiButton type="button" className="secondary" onClick={() => void toggleQueue()}>
                {selectedQueue.status === 'active'
                  ? t('ui.runtime.orgQueuesPanel.pauseQueue')
                  : t('ui.runtime.orgQueuesPanel.enableQueue')}
              </UiButton>
            ) : null}
          </div>
        </div>

        {selectedQueue ? (
          <>
            <div className="queue-meta">
              {selectedQueue.robotGroupId ? (
                <Tag color="purple">
                  {t('ui.runtime.orgQueuesPanel.robotGroup')}
                  {groups.find((group) => group.id === selectedQueue.robotGroupId)?.name ??
                    selectedQueue.robotGroupId}
                </Tag>
              ) : (
                <Tag>{t('ui.runtime.orgQueuesPanel.anyRobotGroup')}</Tag>
              )}
              {selectedQueue.requiredCapabilities.length > 0 ? (
                <Tag color="geekblue">
                  {t('ui.runtime.orgQueuesPanel.requires')}
                  {selectedQueue.requiredCapabilities
                    .map((capability) =>
                      tData(
                        CAPABILITY_OPTIONS.find((item) => item.value === capability)?.label ??
                          capability,
                      ),
                    )
                    .join(' / ')}
                </Tag>
              ) : (
                <Tag>{t('ui.runtime.orgQueuesPanel.noCapabilityRestrictions')}</Tag>
              )}
            </div>

            <div className="queue-stats">
              <div className="queue-stat">
                <span>{t('ui.runtime.orgQueuesPanel.total')}</span>
                <strong>{selectedQueue.stats.total}</strong>
              </div>
              <div className="queue-stat queue-stat-pending">
                <span>{t('ui.runtime.orgQueuesPanel.pendingProcessing')}</span>
                <strong>{selectedQueue.stats.pending}</strong>
              </div>
              <div className="queue-stat queue-stat-processing">
                <span>{t('ui.runtime.orgQueuesPanel.processing')}</span>
                <strong>{selectedQueue.stats.processing}</strong>
              </div>
              <div className="queue-stat queue-stat-success">
                <span>{t('ui.runtime.orgQueuesPanel.successful')}</span>
                <strong>{selectedQueue.stats.success}</strong>
              </div>
              <div className="queue-stat queue-stat-failed">
                <span>{t('ui.runtime.orgQueuesPanel.failed')}</span>
                <strong>{selectedQueue.stats.failed}</strong>
              </div>
            </div>

            <Typography.Title level={3} className="panel-block-title">
              {t('ui.runtime.orgQueuesPanel.addQueueItemTitle')}
            </Typography.Title>
            <Typography.Paragraph type="secondary">
              {t('ui.runtime.orgQueuesPanel.whenANativeTaskIsSelectedAProcess')}
            </Typography.Paragraph>
            <Form layout="vertical">
              <div className="queue-form-grid queue-add-grid">
                <Form.Item
                  className="span-2"
                  label={t('ui.runtime.orgQueuesPanel.selectNativeTasksRecommended')}
                >
                  <Select
                    value={selectedTaskId || undefined}
                    onChange={setSelectedTaskId}
                    allowClear
                    placeholder={t('ui.runtime.orgQueuesPanel.selectNativeTasksRecommended')}
                    options={runtime.tasks.map((task) => ({ value: task.id, label: task.name }))}
                  />
                </Form.Item>
                <Form.Item label={t('ui.runtime.orgQueuesPanel.businessOrderNumberOptional')}>
                  <UiInput
                    value={itemReference}
                    onChange={(event) => setItemReference(event.target.value)}
                    placeholder={t('ui.runtime.orgQueuesPanel.businessOrderNumberOptional')}
                    aria-label={t('ui.runtime.orgQueuesPanel.queueItemBusinessOrderNumber')}
                  />
                </Form.Item>
                <Form.Item label={t('ui.runtime.orgQueuesPanel.priority')}>
                  <UiInput
                    value={itemPriority}
                    onChange={(event) => setItemPriority(event.target.value)}
                    type="number"
                    placeholder={t('ui.runtime.orgQueuesPanel.priority')}
                    aria-label={t('ui.runtime.orgQueuesPanel.queueItemPriority')}
                  />
                </Form.Item>
                <Form.Item className="span-4" label={t('ui.runtime.orgQueuesPanel.queueItemJson')}>
                  <UiTextArea
                    value={itemPayload}
                    onChange={(event) => setItemPayload(event.target.value)}
                    rows={3}
                    placeholder='{"orderNo":"SO-001"}'
                    aria-label={t('ui.runtime.orgQueuesPanel.queueItemJson')}
                  />
                </Form.Item>
              </div>
              <div className="queue-form-actions">
                <UiButton type="button" className="primary" onClick={() => void addItem()}>
                  {t('ui.runtime.orgQueuesPanel.addQueueItem')}
                </UiButton>
              </div>
            </Form>

            <Typography.Title level={3} className="panel-block-title">
              {t('ui.runtime.orgQueuesPanel.queueItemsTitle')}
            </Typography.Title>
            {items.length === 0 ? (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={t('ui.runtime.orgQueuesPanel.thereAreNoItemsInTheQueueYet')}
              />
            ) : (
              <Table<OrgQueueItem>
                size="small"
                rowKey="id"
                loading={loading}
                pagination={false}
                scroll={{ x: 940 }}
                dataSource={items}
                columns={[
                  {
                    title: t('ui.runtime.orgQueuesPanel.businessOrderNumber'),
                    dataIndex: 'reference',
                    render: (value: string | null, item) => value || item.id,
                  },
                  {
                    title: t('ui.runtime.orgQueuesPanel.status'),
                    dataIndex: 'status',
                    width: 100,
                    render: (value: OrgQueueItem['status']) => (
                      <Tag color={statusColor(value)}>{statusLabel(value)}</Tag>
                    ),
                  },
                  {
                    title: t('ui.runtime.orgQueuesPanel.priority'),
                    dataIndex: 'priority',
                    width: 80,
                  },
                  {
                    title: t('ui.runtime.orgQueuesPanel.try'),
                    dataIndex: 'attempts',
                    width: 80,
                    render: (value: number, item) => `${value}/${item.maxAttempts}`,
                  },
                  {
                    title: t('ui.runtime.orgQueuesPanel.robot'),
                    dataIndex: 'robotId',
                    width: 180,
                    render: (value: string | null) => value || '—',
                  },
                  {
                    title: t('ui.runtime.orgQueuesPanel.updateTime'),
                    dataIndex: 'updatedAt',
                    width: 170,
                    render: (value: string) => new Date(value).toLocaleString('zh-CN'),
                  },
                  {
                    title: t('ui.runtime.orgQueuesPanel.operation'),
                    width: 220,
                    render: (_value, item) => (
                      <Space wrap size={6}>
                        <UiButton
                          type="button"
                          className="secondary small"
                          onClick={() => setDetailItem(item)}
                        >
                          {t('ui.runtime.orgQueuesPanel.details')}
                        </UiButton>
                        {item.status === 'failed' || item.status === 'cancelled' ? (
                          <UiButton
                            type="button"
                            className="primary small"
                            onClick={() => void retryItem(item)}
                          >
                            {t('ui.runtime.orgQueuesPanel.tryAgain')}
                          </UiButton>
                        ) : null}
                        {item.status === 'pending' || item.status === 'failed' ? (
                          <UiButton
                            type="button"
                            className="danger small"
                            onClick={() => void cancelItem(item)}
                          >
                            {t('ui.runtime.orgQueuesPanel.cancel')}
                          </UiButton>
                        ) : null}
                      </Space>
                    ),
                  },
                ]}
              />
            )}
          </>
        ) : (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={t('ui.runtime.orgQueuesPanel.thereIsNoWorkQueueYetCreateOne')}
          />
        )}
      </UiCard>

      <Modal
        open={detailItem !== null}
        width={680}
        title={t('ui.runtime.orgQueuesPanel.queueItemDetails', {
          value: detailItem?.reference ?? detailItem?.id ?? '',
        })}
        footer={
          <UiButton type="button" className="primary" onClick={() => setDetailItem(null)}>
            {t('ui.runtime.orgQueuesPanel.close')}
          </UiButton>
        }
        onCancel={() => setDetailItem(null)}
        destroyOnHidden
      >
        {detailItem ? (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Descriptions
              size="small"
              column={2}
              items={[
                {
                  key: 'status',
                  label: t('ui.runtime.orgQueuesPanel.status'),
                  children: statusLabel(detailItem.status),
                },
                {
                  key: 'priority',
                  label: t('ui.runtime.orgQueuesPanel.priority'),
                  children: detailItem.priority,
                },
                {
                  key: 'attempts',
                  label: t('ui.runtime.orgQueuesPanel.try'),
                  children: `${detailItem.attempts}/${detailItem.maxAttempts}`,
                },
                {
                  key: 'robot',
                  label: t('ui.runtime.orgQueuesPanel.robot'),
                  children: detailItem.robotId ?? '—',
                },
                {
                  key: 'created',
                  label: t('ui.runtime.orgQueuesPanel.creationTime'),
                  children: new Date(detailItem.createdAt).toLocaleString('zh-CN'),
                },
                {
                  key: 'updated',
                  label: t('ui.runtime.orgQueuesPanel.updateTime'),
                  children: new Date(detailItem.updatedAt).toLocaleString('zh-CN'),
                },
              ]}
            />
            {detailItem.lastError ? (
              <Alert
                type="error"
                showIcon
                title={t('ui.runtime.orgQueuesPanel.lastError')}
                description={detailItem.lastError}
              />
            ) : null}
            <div>
              <Typography.Text strong>
                {t('ui.runtime.orgQueuesPanel.enterPayload')}
              </Typography.Text>
              <pre className="data-preview-block">
                {JSON.stringify(detailItem.payload, null, 2)}
              </pre>
            </div>
            <div>
              <Typography.Text strong>
                {t('ui.runtime.orgQueuesPanel.executionResult')}
              </Typography.Text>
              <pre className="data-preview-block">
                {detailItem.result == null ? '—' : JSON.stringify(detailItem.result, null, 2)}
              </pre>
            </div>
          </Space>
        ) : null}
      </Modal>
    </Space>
  );
}
