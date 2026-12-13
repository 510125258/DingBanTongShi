import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  App as AntdApp,
  Button,
  Card,
  Checkbox,
  Flex,
  Form,
  Input,
  Modal,
  Popconfirm,
  Select,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import { PlusOutlined, ReloadOutlined } from '@ant-design/icons';

import {
  createCustomRole,
  deleteCustomRole,
  fetchCustomRoles,
  fetchMemberPermissions,
  fetchMembers,
  fetchRoles,
  updateCustomRole,
  updateMemberPermissions,
  updateRolePermissions,
  type OrgCustomRole,
  type OrgMember,
  type OrgRolePolicy,
} from '../api';

const PERMISSIONS = [
  ['org:read', '查看企业信息'],
  ['member:invite', '邀请成员'],
  ['device:approve', '审批设备'],
  ['content:publish', '发布内容'],
  ['release:read', '查看发布记录'],
  ['release:submit', '提交发布'],
  ['release:approve', '审批发布'],
  ['release:deploy', '部署与回滚'],
  ['license:read', '查看许可证'],
  ['summary:read', '查看运行摘要'],
  ['summary:upload', '上传运行摘要'],
  ['metrics:read', '查看运行指标'],
  ['slo:manage', '管理 SLO 与告警'],
  ['draft:read', '查看流程草稿'],
  ['draft:write', '编辑流程草稿'],
  ['element:read', '查看共享元素'],
  ['element:write', '管理共享元素'],
  ['queue:read', '查看工作队列'],
  ['queue:write', '管理队列项'],
  ['queue:consume', '领取队列项'],
  ['robot:read', '查看机器人'],
  ['robot:manage', '管理机器人'],
  ['robot:heartbeat', '机器人心跳'],
  ['role:read', '查看角色权限'],
  ['role:manage', '管理角色权限'],
  ['sso:read', '查看 SSO'],
  ['sso:manage', '管理 SSO'],
  ['audit:read', '查看审计'],
] as const;

const PERMISSION_OPTIONS = PERMISSIONS.map(([value, label]) => ({ value, label }));

const ROLE_LABELS: Record<string, string> = {
  owner: '企业所有者',
  admin: '企业管理员',
  member: '成员',
  consultant: '顾问',
  viewer: '只读',
};

interface RoleFormValues {
  name: string;
  description?: string;
  permissions: string[];
}

export function PermissionsPage() {
  const { message } = AntdApp.useApp();
  const [roles, setRoles] = useState<OrgRolePolicy[]>([]);
  const [customRoles, setCustomRoles] = useState<OrgCustomRole[]>([]);
  const [members, setMembers] = useState<OrgMember[]>([]);
  const [selectedRole, setSelectedRole] = useState('owner');
  const [drafts, setDrafts] = useState<Record<string, string[]>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [roleModal, setRoleModal] = useState<OrgCustomRole | null | undefined>(undefined);
  const [roleSaving, setRoleSaving] = useState(false);
  const [memberModal, setMemberModal] = useState<OrgMember | null>(null);
  const [memberAllow, setMemberAllow] = useState<string[]>([]);
  const [memberDeny, setMemberDeny] = useState<string[]>([]);
  const [memberLoading, setMemberLoading] = useState(false);
  const [roleForm] = Form.useForm<RoleFormValues>();

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [nextRoles, nextCustom, nextMembers] = await Promise.all([
        fetchRoles(),
        fetchCustomRoles(),
        fetchMembers(),
      ]);
      setRoles(nextRoles);
      setCustomRoles(nextCustom);
      setMembers(nextMembers);
      setDrafts(Object.fromEntries(nextRoles.map((role) => [role.role, [...role.permissions]])));
      setSelectedRole((current) =>
        nextRoles.some((role) => role.role === current) ? current : (nextRoles[0]?.role ?? 'owner'),
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const activeRole = roles.find((role) => role.role === selectedRole) ?? roles[0];

  async function saveRole(): Promise<void> {
    if (!activeRole) {
      return;
    }
    setBusy(activeRole.role);
    try {
      await updateRolePermissions(activeRole.role, drafts[activeRole.role] ?? []);
      await load();
      message.success(`已更新${ROLE_LABELS[activeRole.role] ?? activeRole.role}权限`);
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy('');
    }
  }

  function openRoleModal(role: OrgCustomRole | null): void {
    setRoleModal(role);
    roleForm.setFieldsValue({
      name: role?.name ?? '',
      description: role?.description ?? '',
      permissions: role?.permissions ?? [],
    });
  }

  async function submitRole(values: RoleFormValues): Promise<void> {
    setRoleSaving(true);
    try {
      if (roleModal) {
        await updateCustomRole(roleModal.id, {
          name: values.name.trim(),
          description: values.description?.trim(),
          permissions: values.permissions,
        });
      } else {
        await createCustomRole({
          name: values.name.trim(),
          description: values.description?.trim(),
          permissions: values.permissions,
        });
      }
      setRoleModal(undefined);
      roleForm.resetFields();
      await load();
      message.success('自定义角色已保存');
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setRoleSaving(false);
    }
  }

  async function removeRole(role: OrgCustomRole): Promise<void> {
    try {
      await deleteCustomRole(role.id);
      await load();
      message.success('自定义角色已删除');
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : String(cause));
    }
  }

  async function openMember(member: OrgMember): Promise<void> {
    setMemberModal(member);
    setMemberLoading(true);
    try {
      const permissions = await fetchMemberPermissions(member.id);
      setMemberAllow(permissions.allow);
      setMemberDeny(permissions.deny);
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setMemberLoading(false);
    }
  }

  async function saveMember(): Promise<void> {
    if (!memberModal) {
      return;
    }
    setMemberLoading(true);
    try {
      await updateMemberPermissions(memberModal.id, {
        allow: memberAllow,
        deny: memberDeny,
      });
      setMemberModal(null);
      message.success('成员权限已更新');
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setMemberLoading(false);
    }
  }

  return (
    <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
      <Flex align="flex-start" justify="space-between" gap={16} wrap>
        <div>
          <Typography.Title level={3} style={{ margin: 0 }}>
            权限管理
          </Typography.Title>
          <Typography.Text type="secondary">
            调整基础角色权限、自定义角色和成员例外授权。
          </Typography.Text>
        </div>
        <Space>
          <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void load()}>
            刷新
          </Button>
          <Button type="primary" icon={<PlusOutlined />} onClick={() => openRoleModal(null)}>
            新建自定义角色
          </Button>
        </Space>
      </Flex>

      {error ? <Alert type="error" showIcon title={error} /> : null}

      <Card title="基础角色">
        <div className="console-role-cards">
          {roles.map((role) => (
            <button
              key={role.role}
              type="button"
              className={`console-role-card${role.role === selectedRole ? ' is-selected' : ''}`}
              onClick={() => setSelectedRole(role.role)}
            >
              <span className="console-role-card-head">
                <strong>{ROLE_LABELS[role.role] ?? role.role}</strong>
                <Tag color={role.customized ? 'orange' : 'default'}>
                  {role.customized ? '已自定义' : '默认'}
                </Tag>
              </span>
              <span className="console-role-card-count">{role.permissions.length} 项权限</span>
            </button>
          ))}
        </div>

        {activeRole ? (
          <div className="console-role-editor">
            <Flex align="center" justify="space-between" gap={12} wrap>
              <Typography.Title level={4} style={{ margin: 0 }}>
                {ROLE_LABELS[activeRole.role] ?? activeRole.role}
              </Typography.Title>
              <Button
                type="primary"
                loading={busy === activeRole.role}
                onClick={() => void saveRole()}
              >
                保存该角色权限
              </Button>
            </Flex>
            <Checkbox.Group
              className="console-permission-grid"
              value={drafts[activeRole.role] ?? []}
              options={PERMISSION_OPTIONS}
              onChange={(values) =>
                setDrafts((current) => ({
                  ...current,
                  [activeRole.role]: values as string[],
                }))
              }
            />
          </div>
        ) : null}
      </Card>

      <Card title="自定义角色">
        <Table<OrgCustomRole>
          size="small"
          rowKey="id"
          pagination={false}
          dataSource={customRoles}
          locale={{ emptyText: '还没有自定义角色。' }}
          columns={[
            { title: '名称', dataIndex: 'name' },
            {
              title: '说明',
              dataIndex: 'description',
              render: (value: string | undefined) => value || '—',
            },
            {
              title: '权限',
              dataIndex: 'permissions',
              width: 120,
              render: (value: string[]) => `${value.length} 项`,
            },
            {
              title: '操作',
              width: 160,
              render: (_value, role) => (
                <Space size={6}>
                  <Button size="small" onClick={() => openRoleModal(role)}>
                    编辑
                  </Button>
                  <Popconfirm
                    title={`删除自定义角色「${role.name}」？`}
                    okText="删除"
                    cancelText="取消"
                    okButtonProps={{ danger: true }}
                    onConfirm={() => void removeRole(role)}
                  >
                    <Button danger size="small">
                      删除
                    </Button>
                  </Popconfirm>
                </Space>
              ),
            },
          ]}
        />
      </Card>

      <Card title="成员额外授权">
        <Table<OrgMember>
          size="small"
          rowKey="id"
          pagination={false}
          dataSource={members}
          columns={[
            {
              title: '成员',
              render: (_value, member) => (
                <Flex vertical gap={2}>
                  <Typography.Text strong>{member.name}</Typography.Text>
                  <Typography.Text type="secondary">{member.email}</Typography.Text>
                </Flex>
              ),
            },
            {
              title: '角色',
              dataIndex: 'role',
              width: 140,
              render: (value: string) => ROLE_LABELS[value] ?? value,
            },
            {
              title: '操作',
              width: 160,
              render: (_value, member) => (
                <Button size="small" onClick={() => void openMember(member)}>
                  调整个人权限
                </Button>
              ),
            },
          ]}
        />
      </Card>

      <Modal
        open={roleModal !== undefined}
        title={roleModal ? `编辑自定义角色 · ${roleModal.name}` : '新建自定义角色'}
        okText="保存"
        cancelText="取消"
        confirmLoading={roleSaving}
        onOk={() => roleForm.submit()}
        onCancel={() => setRoleModal(undefined)}
        width={760}
        destroyOnHidden
      >
        <Form<RoleFormValues>
          form={roleForm}
          layout="vertical"
          requiredMark="optional"
          onFinish={(values) => void submitRole(values)}
        >
          <Form.Item
            label="角色名称"
            name="name"
            rules={[{ required: true, message: '请填写角色名称' }]}
          >
            <Input />
          </Form.Item>
          <Form.Item label="说明" name="description">
            <Input />
          </Form.Item>
          <Form.Item label="权限" name="permissions">
            <Checkbox.Group
              className="console-permission-grid is-compact"
              options={PERMISSION_OPTIONS}
            />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        open={memberModal !== null}
        title={`调整个人权限 · ${memberModal?.name ?? ''}`}
        okText="保存"
        cancelText="取消"
        confirmLoading={memberLoading}
        onOk={() => void saveMember()}
        onCancel={() => setMemberModal(null)}
        width={720}
        destroyOnHidden
      >
        <Space orientation="vertical" size={16} style={{ width: '100%' }}>
          <div>
            <Typography.Text strong>额外授权</Typography.Text>
            <Select
              mode="multiple"
              allowClear
              style={{ width: '100%', marginTop: 6 }}
              value={memberAllow}
              options={PERMISSION_OPTIONS}
              placeholder="在角色权限之外额外允许"
              onChange={setMemberAllow}
            />
          </div>
          <div>
            <Typography.Text strong>额外拒绝</Typography.Text>
            <Select
              mode="multiple"
              allowClear
              style={{ width: '100%', marginTop: 6 }}
              value={memberDeny}
              options={PERMISSION_OPTIONS}
              placeholder="即使角色允许也拒绝"
              onChange={setMemberDeny}
            />
          </div>
        </Space>
      </Modal>
    </Space>
  );
}
