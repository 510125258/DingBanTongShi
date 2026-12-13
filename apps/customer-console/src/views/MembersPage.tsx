import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  App as AntdApp,
  Button,
  Card,
  Flex,
  Form,
  Input,
  Modal,
  Select,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import { PlusOutlined, ReloadOutlined } from '@ant-design/icons';

import {
  fetchMembers,
  inviteMember,
  resetMemberPassword,
  updateMember,
  type OrgMember,
} from '../api';

const ROLE_LABELS: Record<string, string> = {
  owner: '企业所有者',
  admin: '企业管理员',
  member: '成员',
  consultant: '顾问',
  viewer: '只读',
};

const ROLE_OPTIONS = [
  { value: 'admin', label: '企业管理员' },
  { value: 'member', label: '成员' },
  { value: 'consultant', label: '顾问' },
  { value: 'viewer', label: '只读' },
];

interface InviteValues {
  name: string;
  email: string;
  role: string;
  department?: string;
}

export function MembersPage() {
  const { message } = AntdApp.useApp();
  const [members, setMembers] = useState<OrgMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteBusy, setInviteBusy] = useState(false);
  const [inviteError, setInviteError] = useState('');
  const [busyMember, setBusyMember] = useState('');
  const [setupToken, setSetupToken] = useState<{ name: string; token: string } | null>(null);
  const [form] = Form.useForm<InviteValues>();

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setMembers(await fetchMembers());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function submitInvite(values: InviteValues): Promise<void> {
    setInviteBusy(true);
    setInviteError('');
    try {
      const result = await inviteMember({
        name: values.name.trim(),
        email: values.email.trim(),
        role: values.role,
        ...(values.department?.trim() ? { department: values.department.trim() } : {}),
      });
      setInviteOpen(false);
      form.resetFields();
      if (result.passwordSetupToken) {
        setSetupToken({ name: values.email.trim(), token: result.passwordSetupToken });
      } else {
        message.success('成员已邀请。');
      }
      await load();
    } catch (cause) {
      setInviteError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setInviteBusy(false);
    }
  }

  async function patchMember(
    member: OrgMember,
    patch: { role?: string; status?: 'active' | 'disabled' },
  ): Promise<void> {
    setBusyMember(member.id);
    try {
      await updateMember(member.id, patch);
      message.success(`已更新 ${member.name}`);
      await load();
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusyMember('');
    }
  }

  async function resetPassword(member: OrgMember): Promise<void> {
    setBusyMember(member.id);
    try {
      const result = await resetMemberPassword(member.id);
      setSetupToken({ name: member.name, token: result.passwordSetupToken });
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusyMember('');
    }
  }

  return (
    <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
      <Flex align="flex-start" justify="space-between" gap={16} wrap>
        <div>
          <Typography.Title level={3} style={{ margin: 0 }}>
            成员管理
          </Typography.Title>
          <Typography.Text type="secondary">
            邀请成员、调整角色和状态，并生成密码设置 token。
          </Typography.Text>
        </div>
        <Space>
          <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void load()}>
            刷新
          </Button>
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => {
              setInviteError('');
              form.resetFields();
              setInviteOpen(true);
            }}
          >
            邀请成员
          </Button>
        </Space>
      </Flex>

      {error ? <Alert type="error" showIcon title={error} /> : null}

      <Card>
        <Table<OrgMember>
          size="small"
          rowKey="id"
          loading={loading}
          dataSource={members}
          pagination={{ pageSize: 10, showSizeChanger: true, pageSizeOptions: [10, 20, 50] }}
          scroll={{ x: 900 }}
          columns={[
            {
              title: '姓名',
              dataIndex: 'name',
              render: (value: string, member) => (
                <Flex vertical gap={2}>
                  <Typography.Text strong>{value}</Typography.Text>
                  <Typography.Text type="secondary">{member.email}</Typography.Text>
                </Flex>
              ),
            },
            {
              title: '角色',
              dataIndex: 'role',
              width: 160,
              render: (value: string, member) =>
                value === 'owner' ? (
                  <Tag color="blue">{ROLE_LABELS[value] ?? value}</Tag>
                ) : (
                  <Select
                    size="small"
                    value={value}
                    style={{ width: 140 }}
                    loading={busyMember === member.id}
                    options={ROLE_OPTIONS}
                    onChange={(next) => void patchMember(member, { role: next })}
                  />
                ),
            },
            {
              title: '状态',
              dataIndex: 'status',
              width: 130,
              render: (value: string, member) =>
                value === 'invited' ? (
                  <Tag color="orange">待设置密码</Tag>
                ) : (
                  <Select
                    size="small"
                    value={value}
                    style={{ width: 110 }}
                    loading={busyMember === member.id}
                    options={[
                      { value: 'active', label: '正常' },
                      { value: 'disabled', label: '已停用' },
                    ]}
                    onChange={(next) =>
                      void patchMember(member, { status: next as 'active' | 'disabled' })
                    }
                  />
                ),
            },
            {
              title: '部门',
              dataIndex: 'department',
              width: 160,
              render: (value: string | undefined) => value || '—',
            },
            {
              title: '操作',
              width: 160,
              render: (_value, member) => (
                <Button
                  size="small"
                  loading={busyMember === member.id}
                  onClick={() => void resetPassword(member)}
                >
                  重置密码
                </Button>
              ),
            },
          ]}
        />
      </Card>

      <Modal
        open={inviteOpen}
        title="邀请成员"
        okText="发送邀请"
        cancelText="取消"
        confirmLoading={inviteBusy}
        onOk={() => form.submit()}
        onCancel={() => setInviteOpen(false)}
        destroyOnHidden
      >
        {inviteError ? <Alert type="error" showIcon title={inviteError} /> : null}
        <Form<InviteValues>
          form={form}
          layout="vertical"
          requiredMark="optional"
          initialValues={{ role: 'member' }}
          onFinish={(values) => void submitInvite(values)}
        >
          <Form.Item label="姓名" name="name" rules={[{ required: true, message: '请填写姓名' }]}>
            <Input />
          </Form.Item>
          <Form.Item
            label="邮箱"
            name="email"
            rules={[{ required: true, type: 'email', message: '请填写邮箱' }]}
          >
            <Input />
          </Form.Item>
          <Form.Item label="角色" name="role">
            <Select options={ROLE_OPTIONS} />
          </Form.Item>
          <Form.Item label="部门（可选）" name="department">
            <Input placeholder="例如：财务部" />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        open={setupToken !== null}
        title="密码设置 token"
        okText="我已保存"
        onOk={() => setSetupToken(null)}
        onCancel={() => setSetupToken(null)}
      >
        <Alert
          type="warning"
          showIcon
          title="请把 token 单独发送给成员，设置密码前无法登录。"
          description={
            setupToken ? (
              <Space orientation="vertical" size={4} style={{ width: '100%' }}>
                <Typography.Text strong>{setupToken.name}</Typography.Text>
                <Typography.Paragraph
                  copyable={{ text: setupToken.token }}
                  code
                  style={{ margin: 0 }}
                >
                  {setupToken.token}
                </Typography.Paragraph>
              </Space>
            ) : null
          }
        />
      </Modal>
    </Space>
  );
}
