import { useMemo, useState } from 'react';
import { Alert, App as AntdApp, Divider, Empty, Flex, List, Modal, Tag, Typography } from 'antd';

import { UiButton } from '../ui/antd';
import { t } from '../i18n';
import { useRuntime } from './RuntimeContext';
import {
  clearMigrationAudit,
  listMigrationAudit,
  migrationPlan,
  type MigrationAuditOutcome,
  type MigrationRewrite,
} from './migrationAudit';

interface MigrationCenterProps {
  open: boolean;
  onClose: () => void;
}

const SOURCE_LABEL = {
  startup: 'ui.runtime.migrationCenter.sourceStartup',
  'package-import': 'ui.runtime.migrationCenter.sourcePackageImport',
  'cloud-template': 'ui.runtime.migrationCenter.sourceCloudTemplate',
  'release-run': 'ui.runtime.migrationCenter.sourceReleaseRun',
  batch: 'ui.runtime.migrationCenter.sourceBatch',
} as const;

const OUTCOME_LABEL = {
  migrated: 'ui.runtime.migrationCenter.outcomeMigrated',
  blocked: 'ui.runtime.migrationCenter.outcomeBlocked',
  removed: 'ui.runtime.migrationCenter.outcomeRemoved',
} as const;

const OUTCOME_COLOR: Record<MigrationAuditOutcome, string> = {
  migrated: 'green',
  blocked: 'orange',
  removed: 'red',
};

function rewriteText(plan: { rewrites: MigrationRewrite[] }): string {
  return plan.rewrites.map((item) => `${item.from} → ${item.to} × ${item.count}`).join('；');
}

function issueText(plan: { issues: Array<{ message: string }> }): string {
  return plan.issues.map((issue) => issue.message).join('；');
}

export function MigrationCenter({ open, onClose }: MigrationCenterProps) {
  const runtime = useRuntime();
  const { modal, message } = AntdApp.useApp();
  const [revision, setRevision] = useState(0);

  const pending = useMemo(
    () =>
      runtime.tasks
        .map((task) => ({
          task,
          plan: migrationPlan(task.workflow, task.workflowLibrary),
        }))
        .filter(({ plan }) => plan.changed || plan.issues.length > 0),
    [runtime.tasks],
  );
  const auto = pending.filter(({ plan }) => plan.issues.length === 0);
  const blocked = pending.filter(({ plan }) => plan.issues.length > 0);
  const events = useMemo(() => listMigrationAudit(), [open, revision]);
  const history = events.slice(0, 50);

  function migrateAll(): void {
    if (auto.length === 0) {
      message.info(t('ui.runtime.migrationCenter.nothingToMigrate'));
      return;
    }
    const result = runtime.migrateTasks(auto.map(({ task }) => task.id));
    setRevision((value) => value + 1);
    if (result.migrated > 0) {
      message.success(t('ui.runtime.migrationCenter.migratedCount', { count: result.migrated }));
    }
    if (result.blocked > 0) {
      message.warning(t('ui.runtime.migrationCenter.blockedCount', { count: result.blocked }));
    }
  }

  function deleteBlocked(): void {
    if (blocked.length === 0) {
      return;
    }
    modal.confirm({
      title: t('ui.runtime.migrationCenter.deleteBlockedTitle'),
      content: t('ui.runtime.migrationCenter.deleteBlockedContent', { count: blocked.length }),
      okText: t('ui.runtime.migrationCenter.deleteBlocked'),
      cancelText: t('common.cancel'),
      okButtonProps: { danger: true },
      onOk: () => {
        blocked.forEach(({ task }) => runtime.deleteTask(task.id));
        setRevision((value) => value + 1);
      },
    });
  }

  function clearAudit(): void {
    modal.confirm({
      title: t('ui.runtime.migrationCenter.clearTitle'),
      content: t('ui.runtime.migrationCenter.clearContent'),
      okText: t('ui.runtime.migrationCenter.clearConfirm'),
      cancelText: t('common.cancel'),
      okButtonProps: { danger: true },
      onOk: () => {
        clearMigrationAudit();
        setRevision((value) => value + 1);
      },
    });
  }

  return (
    <Modal
      open={open}
      onCancel={onClose}
      footer={null}
      width={760}
      title={t('ui.runtime.migrationCenter.title')}
    >
      <Typography.Paragraph type="secondary" style={{ marginTop: 0 }}>
        {t('ui.runtime.migrationCenter.description')}
      </Typography.Paragraph>

      <Flex align="center" justify="space-between" gap={12} wrap>
        <Typography.Title level={4} style={{ margin: 0 }}>
          {t('ui.runtime.migrationCenter.affectedTitle')}
        </Typography.Title>
        <UiButton
          type="button"
          className="primary"
          disabled={auto.length === 0}
          onClick={migrateAll}
        >
          {auto.length > 0
            ? t('ui.runtime.migrationCenter.migrateAutoCount', { count: auto.length })
            : t('ui.runtime.migrationCenter.migrateAll')}
        </UiButton>
      </Flex>

      {pending.length === 0 ? (
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={t('ui.runtime.migrationCenter.affectedEmpty')}
        />
      ) : (
        <List
          size="small"
          style={{ marginTop: 8 }}
          dataSource={pending}
          renderItem={({ task, plan }) => {
            const blockedPlan = plan.issues.length > 0;
            return (
              <List.Item>
                <Flex vertical gap={4} style={{ width: '100%' }}>
                  <Flex align="center" gap={8} wrap>
                    <Typography.Text strong>{task.name}</Typography.Text>
                    <Tag color={blockedPlan ? 'orange' : 'green'}>
                      {blockedPlan
                        ? t('ui.runtime.migrationCenter.outcomeBlocked')
                        : t('ui.runtime.migrationCenter.outcomeMigrated')}
                    </Tag>
                  </Flex>
                  {plan.rewrites.length > 0 ? (
                    <Typography.Text type="secondary">
                      {t('ui.runtime.migrationCenter.rewrites')}
                      {rewriteText(plan)}
                    </Typography.Text>
                  ) : null}
                  {plan.issues.length > 0 ? (
                    <Typography.Text type="warning">
                      {t('ui.runtime.migrationCenter.issues')}
                      {issueText(plan)}
                    </Typography.Text>
                  ) : null}
                </Flex>
              </List.Item>
            );
          }}
        />
      )}

      {blocked.length > 0 ? (
        <Alert
          style={{ marginTop: 12 }}
          type="warning"
          showIcon
          message={t('ui.runtime.migrationCenter.blockedHint', { count: blocked.length })}
          action={
            <UiButton type="button" className="danger" onClick={deleteBlocked}>
              {t('ui.runtime.migrationCenter.deleteBlocked')}
            </UiButton>
          }
        />
      ) : null}

      <Divider />

      <Flex align="center" justify="space-between" gap={12} wrap>
        <div>
          <Typography.Title level={4} style={{ margin: 0 }}>
            {t('ui.runtime.migrationCenter.historyTitle')}
          </Typography.Title>
          <Typography.Text type="secondary">
            {t('ui.runtime.migrationCenter.historyCount', { count: events.length })}
          </Typography.Text>
        </div>
        <UiButton
          type="button"
          className="secondary"
          disabled={events.length === 0}
          onClick={clearAudit}
        >
          {t('ui.runtime.migrationCenter.clear')}
        </UiButton>
      </Flex>

      {history.length === 0 ? (
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={t('ui.runtime.migrationCenter.historyEmpty')}
        />
      ) : (
        <List
          size="small"
          style={{ marginTop: 8, maxHeight: 320, overflow: 'auto' }}
          dataSource={history}
          renderItem={(event) => (
            <List.Item>
              <Flex vertical gap={4} style={{ width: '100%' }}>
                <Flex align="center" gap={6} wrap>
                  <Tag>{t(SOURCE_LABEL[event.source])}</Tag>
                  <Tag color={OUTCOME_COLOR[event.outcome]}>{t(OUTCOME_LABEL[event.outcome])}</Tag>
                  <Typography.Text strong>{event.workflowName}</Typography.Text>
                  <Typography.Text type="secondary">
                    {new Date(event.at).toLocaleString()}
                  </Typography.Text>
                </Flex>
                {event.rewrites.length > 0 ? (
                  <Typography.Text type="secondary">{rewriteText(event)}</Typography.Text>
                ) : null}
                {event.issues.length > 0 ? (
                  <Typography.Text type="warning">{issueText(event)}</Typography.Text>
                ) : null}
                {event.detail ? (
                  <Typography.Text type="secondary">{event.detail}</Typography.Text>
                ) : null}
              </Flex>
            </List.Item>
          )}
        />
      )}
    </Modal>
  );
}
