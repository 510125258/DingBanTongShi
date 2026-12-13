import { useEffect, useMemo, useState } from 'react';
import { Empty, Input, List, Modal, Spin, Typography } from 'antd';

import { t } from '../i18n';

export interface PickerApp {
  id: string;
  name: string;
  subtitle?: string;
  icon?: string;
}

interface AppPickerModalProps {
  open: boolean;
  title: string;
  loadApps: () => Promise<PickerApp[]>;
  selectedId?: string;
  notice?: string;
  onSelect: (app: PickerApp) => void;
  onClose: () => void;
}

export function AppPickerModal({
  open,
  title,
  loadApps,
  selectedId,
  notice,
  onSelect,
  onClose,
}: AppPickerModalProps) {
  const [apps, setApps] = useState<PickerApp[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setError('');
    setQuery('');
    void loadApps()
      .then((list) => {
        if (!cancelled) setApps(list);
      })
      .catch((cause: unknown) => {
        if (!cancelled) setError(String(cause));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, loadApps]);

  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    if (!keyword) return apps;
    return apps.filter(
      (app) =>
        app.name.toLowerCase().includes(keyword) ||
        (app.subtitle ?? '').toLowerCase().includes(keyword),
    );
  }, [apps, query]);

  return (
    <Modal open={open} title={title} width={760} footer={null} onCancel={onClose} destroyOnHidden>
      <Input
        allowClear
        autoFocus
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder={t('ui.designer.appPicker.search')}
        style={{ marginBottom: 12 }}
      />
      {notice ? <Typography.Paragraph type="warning">{notice}</Typography.Paragraph> : null}
      {error ? <Typography.Paragraph type="danger">{error}</Typography.Paragraph> : null}
      {loading ? (
        <div style={{ padding: 40, textAlign: 'center' }}>
          <Spin tip={t('ui.designer.appPicker.loading')} />
        </div>
      ) : filtered.length === 0 ? (
        <Empty description={t('ui.designer.appPicker.empty')} />
      ) : (
        <div style={{ maxHeight: '60vh', overflowY: 'auto', overflowX: 'hidden' }}>
          <List
            grid={{ gutter: 12, column: 2 }}
            dataSource={filtered}
            rowKey={(app) => app.id}
            renderItem={(app) => (
              <List.Item
                style={{
                  cursor: 'pointer',
                  border: app.id === selectedId ? '1px solid #1677ff' : '1px solid transparent',
                  borderRadius: 8,
                  padding: 8,
                }}
                onClick={() => onSelect(app)}
              >
                <List.Item.Meta
                  avatar={
                    app.icon ? (
                      <img
                        src={app.icon}
                        alt=""
                        width={36}
                        height={36}
                        style={{ borderRadius: 8, objectFit: 'contain' }}
                      />
                    ) : (
                      <div
                        style={{
                          width: 36,
                          height: 36,
                          borderRadius: 8,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          background: '#f0f0f0',
                          fontSize: 16,
                        }}
                      >
                        {app.name.slice(0, 1).toUpperCase()}
                      </div>
                    )
                  }
                  title={app.name}
                  description={
                    app.subtitle ? (
                      <Typography.Text type="secondary" ellipsis>
                        {app.subtitle}
                      </Typography.Text>
                    ) : undefined
                  }
                />
              </List.Item>
            )}
          />
        </div>
      )}
    </Modal>
  );
}
