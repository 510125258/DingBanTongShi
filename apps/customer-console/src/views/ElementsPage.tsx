import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  App as AntdApp,
  Button,
  Card,
  Popconfirm,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import { ReloadOutlined } from '@ant-design/icons';

import { deleteSharedElement, fetchSharedElements, type OrgSharedElement } from '../api';

function formatTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN');
}

export function ElementsPage() {
  const { message } = AntdApp.useApp();
  const [elements, setElements] = useState<OrgSharedElement[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setElements(await fetchSharedElements());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function remove(element: OrgSharedElement): Promise<void> {
    setBusy(element.id);
    try {
      await deleteSharedElement(element.id);
      await load();
      message.success('共享元素已删除');
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy('');
    }
  }

  return (
    <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
      <div>
        <Typography.Title level={3} style={{ margin: 0 }}>
          共享元素库
        </Typography.Title>
        <Typography.Text type="secondary">
          查看企业共享的元素定位；元素由 Tauri 设计器拾取后上传。
        </Typography.Text>
      </div>

      {error ? <Alert type="error" showIcon title={error} /> : null}

      <Card
        extra={
          <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void load()}>
            刷新
          </Button>
        }
      >
        <Table<OrgSharedElement>
          size="small"
          rowKey="id"
          loading={loading}
          dataSource={elements}
          pagination={{ pageSize: 10, showSizeChanger: true, pageSizeOptions: [10, 20, 50] }}
          columns={[
            { title: '名称', dataIndex: 'name' },
            {
              title: '类型',
              dataIndex: 'kind',
              width: 100,
              render: (value: string) => <Tag>{value}</Tag>,
            },
            {
              title: '定位策略',
              dataIndex: 'strategies',
              render: (value: string[]) => value.join(' / ') || '—',
            },
            { title: '说明', dataIndex: 'description' },
            {
              title: '更新人',
              dataIndex: 'updatedBy',
              width: 180,
            },
            {
              title: '更新时间',
              dataIndex: 'updatedAt',
              width: 170,
              render: (value: string) => formatTime(value),
            },
            {
              title: '操作',
              width: 100,
              render: (_value, element) => (
                <Popconfirm
                  title={`删除共享元素「${element.name}」？`}
                  okText="删除"
                  cancelText="取消"
                  okButtonProps={{ danger: true }}
                  onConfirm={() => void remove(element)}
                >
                  <Button danger size="small" loading={busy === element.id}>
                    删除
                  </Button>
                </Popconfirm>
              ),
            },
          ]}
        />
      </Card>
    </Space>
  );
}
