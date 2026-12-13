import { Flex, Space, Table, Tag, Typography } from 'antd';
import { useEffect, useMemo, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';

import { UiButton } from '../ui/antd';
import { t } from '../i18n';
import type { SelectorHealth, SelectorStat } from './selectorHealth';

export function SelectorHealthPanel() {
  const [health, setHealth] = useState<SelectorHealth | null>(null);
  const [loading, setLoading] = useState(false);

  async function refresh(): Promise<void> {
    setLoading(true);
    try {
      setHealth(await invoke<SelectorHealth>('get_selector_health'));
    } catch {
      setHealth(null);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  const summary = useMemo(() => {
    const entries = health?.entries ?? [];
    const attempts = entries.reduce((total, item) => total + item.success + item.failure, 0);
    const success = entries.reduce((total, item) => total + item.success, 0);
    return {
      targets: new Set(entries.map((item) => item.target)).size,
      attempts,
      successRate: attempts ? success / attempts : 0,
      failing: entries.filter((item) => item.failure > 0).length,
    };
  }, [health]);

  const rows = (health?.entries ?? []).slice(0, 12);

  return (
    <div className="selector-health">
      <Flex align="center" justify="space-between" gap={12} className="card-head">
        <div>
          <Typography.Title level={4}>{t('settings.selectorHealth.title')}</Typography.Title>
          <span className="muted">{t('settings.selectorHealth.hint')}</span>
        </div>
        <UiButton
          className="secondary"
          type="button"
          loading={loading}
          onClick={() => void refresh()}
        >
          {t('common.refresh')}
        </UiButton>
      </Flex>

      {!health?.exists ? (
        <p className="hint">{t('settings.selectorHealth.empty')}</p>
      ) : (
        <>
          <Space size={24} wrap className="selector-health-summary">
            <Typography.Text>
              {t('settings.selectorHealth.targets')}: <strong>{summary.targets}</strong>
            </Typography.Text>
            <Typography.Text>
              {t('settings.selectorHealth.attempts')}: <strong>{summary.attempts}</strong>
            </Typography.Text>
            <Typography.Text>
              {t('settings.selectorHealth.successRate')}:{' '}
              <strong>{Math.round(summary.successRate * 100)}%</strong>
            </Typography.Text>
            <Typography.Text type={summary.failing > 0 ? 'warning' : undefined}>
              {t('settings.selectorHealth.failing')}: <strong>{summary.failing}</strong>
            </Typography.Text>
          </Space>

          <Table
            size="small"
            rowKey={(row) => `${row.target}\u0000${row.strategy}`}
            dataSource={rows}
            pagination={false}
            locale={{ emptyText: t('settings.selectorHealth.empty') }}
            columns={[
              {
                title: t('settings.selectorHealth.target'),
                dataIndex: 'target',
                ellipsis: true,
              },
              {
                title: t('settings.selectorHealth.strategy'),
                dataIndex: 'strategy',
                ellipsis: true,
              },
              {
                title: t('settings.selectorHealth.successRate'),
                dataIndex: 'successRate',
                width: 110,
                render: (value: number) => (
                  <Tag color={value >= 0.8 ? 'green' : value >= 0.5 ? 'orange' : 'red'}>
                    {Math.round(value * 100)}%
                  </Tag>
                ),
              },
              {
                title: t('settings.selectorHealth.attempts'),
                width: 120,
                render: (_value: unknown, row: SelectorStat) =>
                  `${row.success}/${row.success + row.failure}`,
              },
              {
                title: t('settings.selectorHealth.lastSuccess'),
                dataIndex: 'lastSuccess',
                width: 180,
                render: (value: number) =>
                  value ? new Date(value).toLocaleString() : t('settings.selectorHealth.never'),
              },
            ]}
          />
        </>
      )}

      {health?.file ? (
        <p className="hint">
          {t('settings.selectorHealth.file')}: {health.file}
        </p>
      ) : null}
    </div>
  );
}
