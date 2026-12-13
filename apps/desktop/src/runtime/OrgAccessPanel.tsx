import {
  App as AntdApp,
  Alert,
  Checkbox,
  Empty,
  Flex,
  Form,
  List,
  Modal,
  Select,
  Space,
  Table,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import { useCallback, useEffect, useState } from 'react';

import {
  createOrgCustomRole,
  deleteOrgCustomRole,
  fetchOrgCustomRoles,
  fetchOrgMemberPermissions,
  fetchOrgMembers,
  fetchOrgRoles,
  updateOrgCustomRole,
  updateOrgMemberPermissions,
  updateOrgRolePermissions,
  type CloudAdminSession,
  type OrgCustomRole,
  type OrgMember,
  type OrgRolePolicy,
} from '../cloud/cloudClient';
import { UiButton, UiCard, UiInput } from '../ui/antd';
import { t, tData } from '../i18n';

interface OrgAccessPanelProps {
  session: CloudAdminSession;
}

const ROLE_LABELS: Record<string, string> = {
  owner: 'ui.runtime.orgAccessPanel.businessOwner',
  admin: 'ui.runtime.orgAccessPanel.enterpriseAdministrator',
  member: 'ui.runtime.orgAccessPanel.member',
  consultant: 'ui.runtime.orgAccessPanel.consultant',
  viewer: 'ui.runtime.orgAccessPanel.readOnly',
};

const PERMISSIONS: Array<{ value: string; label: string }> = [
  { value: 'org:read', label: 'ui.runtime.orgAccessPanel.viewEnterpriseInformation' },
  { value: 'member:invite', label: 'ui.runtime.orgAccessPanel.inviteMembers' },
  { value: 'device:approve', label: 'ui.runtime.orgAccessPanel.approveDevice' },
  { value: 'content:publish', label: 'ui.runtime.orgAccessPanel.releaseContent' },
  { value: 'release:read', label: 'ui.runtime.orgAccessPanel.viewReleases' },
  { value: 'release:submit', label: 'ui.runtime.orgAccessPanel.submitReleases' },
  { value: 'release:approve', label: 'ui.runtime.orgAccessPanel.approveReleases' },
  { value: 'release:deploy', label: 'ui.runtime.orgAccessPanel.deployReleases' },
  { value: 'license:read', label: 'ui.runtime.orgAccessPanel.viewLicense' },
  { value: 'summary:read', label: 'ui.runtime.orgAccessPanel.viewRunSummary' },
  { value: 'summary:upload', label: 'ui.runtime.orgAccessPanel.uploadRunSummary' },
  { value: 'metrics:read', label: 'ui.runtime.orgAccessPanel.viewMetrics' },
  { value: 'slo:manage', label: 'ui.runtime.orgAccessPanel.manageSlo' },
  { value: 'draft:read', label: 'ui.runtime.orgAccessPanel.viewProcessDraft' },
  { value: 'draft:write', label: 'ui.runtime.orgAccessPanel.editProcessDraft' },
  { value: 'element:read', label: 'ui.runtime.orgAccessPanel.viewSharedElements' },
  { value: 'element:write', label: 'ui.runtime.orgAccessPanel.manageSharedElements' },
  { value: 'queue:read', label: 'ui.runtime.orgAccessPanel.viewWorkQueue' },
  { value: 'queue:write', label: 'ui.runtime.orgAccessPanel.manageQueueItems' },
  { value: 'queue:consume', label: 'ui.runtime.orgAccessPanel.getQueueItems' },
  { value: 'robot:read', label: 'ui.runtime.orgAccessPanel.viewRobot' },
  { value: 'robot:manage', label: 'ui.runtime.orgAccessPanel.manageRobots' },
  { value: 'robot:heartbeat', label: 'ui.runtime.orgAccessPanel.robotHeartbeat' },
  { value: 'role:read', label: 'ui.runtime.orgAccessPanel.viewRolePermissions' },
  { value: 'role:manage', label: 'ui.runtime.orgAccessPanel.manageRolePermissions' },
  { value: 'sso:read', label: 'ui.runtime.orgAccessPanel.viewSso' },
  { value: 'sso:manage', label: 'ui.runtime.orgAccessPanel.manageSso' },
  { value: 'audit:read', label: 'ui.runtime.orgAccessPanel.viewAudit' },
];

const PERMISSION_LABELS = new Map(PERMISSIONS.map((item) => [item.value, item.label]));

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

export function OrgAccessPanel({ session }: OrgAccessPanelProps) {
  const { message } = AntdApp.useApp();
  const permissionOptions = PERMISSIONS.map((item) => ({
    value: item.value,
    label: tData(item.label),
  }));
  const [roles, setRoles] = useState<OrgRolePolicy[]>([]);
  const [customRoles, setCustomRoles] = useState<OrgCustomRole[]>([]);
  const [members, setMembers] = useState<OrgMember[]>([]);
  const [drafts, setDrafts] = useState<Record<string, string[]>>({});
  const [selectedRole, setSelectedRole] = useState('owner');
  const [error, setError] = useState('');
  const [editingMember, setEditingMember] = useState<OrgMember | null>(null);
  const [allow, setAllow] = useState<string[]>([]);
  const [deny, setDeny] = useState<string[]>([]);
  const [memberLoading, setMemberLoading] = useState(false);
  const [memberSaving, setMemberSaving] = useState(false);
  const [editingRole, setEditingRole] = useState<OrgCustomRole | null | undefined>(undefined);
  const [roleForm, setRoleForm] = useState({
    name: '',
    description: '',
    permissions: [] as string[],
  });
  const [roleBusy, setRoleBusy] = useState(false);
  const [roleError, setRoleError] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      const [nextRoles, nextMembers, nextCustomRoles] = await Promise.all([
        fetchOrgRoles(session),
        fetchOrgMembers(session),
        fetchOrgCustomRoles(session),
      ]);
      setRoles(nextRoles);
      setMembers(nextMembers);
      setCustomRoles(nextCustomRoles);
      setDrafts(Object.fromEntries(nextRoles.map((role) => [role.role, [...role.permissions]])));
    } catch (cause) {
      setError(
        t('ui.runtime.orgAccessPanel.failedToReadRolePermissions', { value: errorMessage(cause) }),
      );
    }
  }, [session]);

  useEffect(() => {
    void load();
  }, [load]);

  async function saveRole(role: OrgRolePolicy): Promise<void> {
    try {
      await updateOrgRolePermissions(session, role.role, drafts[role.role] ?? []);
      await load();
      message.success(
        t('ui.runtime.orgAccessPanel.updatedPermissionsFor', {
          value: tData(ROLE_LABELS[role.role] ?? role.role),
        }),
      );
    } catch (cause) {
      message.error(
        t('ui.runtime.orgAccessPanel.failedToSaveRolePermissions', { value: errorMessage(cause) }),
      );
    }
  }

  async function editMember(member: OrgMember): Promise<void> {
    setEditingMember(member);
    setMemberLoading(true);
    try {
      const permissions = await fetchOrgMemberPermissions(session, member.id);
      setAllow(permissions.allow);
      setDeny(permissions.deny);
    } catch (cause) {
      message.error(
        t('ui.runtime.orgAccessPanel.failedToReadMemberPermissions', {
          value: errorMessage(cause),
        }),
      );
    } finally {
      setMemberLoading(false);
    }
  }

  async function saveMember(): Promise<void> {
    if (!editingMember) {
      return;
    }
    setMemberSaving(true);
    try {
      await updateOrgMemberPermissions(session, editingMember.id, { allow, deny });
      setEditingMember(null);
      message.success(
        t('ui.runtime.orgAccessPanel.updatedPersonalPermissionsFor', { name: editingMember.name }),
      );
    } catch (cause) {
      message.error(
        t('ui.runtime.orgAccessPanel.failedToSaveMemberPermissions', {
          value: errorMessage(cause),
        }),
      );
    } finally {
      setMemberSaving(false);
    }
  }

  function openNewRole(): void {
    setEditingRole(null);
    setRoleForm({ name: '', description: '', permissions: [] });
    setRoleError('');
  }

  function openEditRole(role: OrgCustomRole): void {
    setEditingRole(role);
    setRoleForm({
      name: role.name,
      description: role.description ?? '',
      permissions: role.permissions,
    });
    setRoleError('');
  }

  async function saveCustomRole(): Promise<void> {
    if (!roleForm.name.trim()) {
      setRoleError(t('ui.runtime.orgAccessPanel.pleaseFillInTheRoleName'));
      return;
    }
    setRoleBusy(true);
    setRoleError('');
    try {
      if (editingRole) {
        await updateOrgCustomRole(session, editingRole.id, {
          name: roleForm.name.trim(),
          description: roleForm.description.trim(),
          permissions: roleForm.permissions,
        });
      } else {
        await createOrgCustomRole(session, {
          name: roleForm.name.trim(),
          description: roleForm.description.trim(),
          permissions: roleForm.permissions,
        });
      }
      setEditingRole(undefined);
      await load();
      message.success(t('ui.runtime.orgAccessPanel.customRoleSaved'));
    } catch (cause) {
      setRoleError(
        t('ui.runtime.orgAccessPanel.failedToSaveCustomRole', { value: errorMessage(cause) }),
      );
    } finally {
      setRoleBusy(false);
    }
  }

  function removeCustomRole(role: OrgCustomRole): void {
    Modal.confirm({
      title: t('ui.runtime.orgAccessPanel.deleteCustomRole', { name: role.name }),
      content: t('ui.runtime.orgAccessPanel.membersUsingThisRoleWillBeRevertedTo'),
      okText: t('ui.runtime.orgAccessPanel.delete'),
      cancelText: t('ui.runtime.orgAccessPanel.cancel'),
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await deleteOrgCustomRole(session, role.id);
          await load();
          message.success(t('ui.runtime.orgAccessPanel.customRoleHasBeenDeleted'));
        } catch (cause) {
          message.error(
            t('ui.runtime.orgAccessPanel.failedToDeleteCustomRole', { value: errorMessage(cause) }),
          );
        }
      },
    });
  }

  return (
    <UiCard className="org-access-panel">
      <Flex align="flex-start" justify="space-between" gap={12} wrap>
        <div>
          <Typography.Title level={2}>
            {t('ui.runtime.orgAccessPanel.rolesAndPermissions')}
          </Typography.Title>
          <Typography.Paragraph type="secondary">
            {t('ui.runtime.orgAccessPanel.builtInRolesCanAdjustPermissionsIndividuallyAddi')}
          </Typography.Paragraph>
        </div>
        <Tag color="blue">RBAC</Tag>
      </Flex>

      {error ? <Alert type="error" showIcon title={error} /> : null}

      <Typography.Title level={3} className="panel-block-title">
        {t('ui.runtime.orgAccessPanel.baseRolesTitle')}
      </Typography.Title>
      <div className="role-card-grid">
        {roles.map((role) => (
          <button
            key={role.role}
            type="button"
            className={`role-card${role.role === selectedRole ? ' is-selected' : ''}`}
            onClick={() => setSelectedRole(role.role)}
          >
            <span className="role-card-head">
              <strong>{tData(ROLE_LABELS[role.role] ?? role.role)}</strong>
              <Tag color={role.customized ? 'orange' : 'default'}>
                {role.customized
                  ? t('ui.runtime.orgAccessPanel.customized')
                  : t('ui.runtime.orgAccessPanel.default')}
              </Tag>
            </span>
            <span className="role-card-count">
              {role.permissions.length} {t('ui.runtime.orgAccessPanel.itemPermissions')}
            </span>
          </button>
        ))}
      </div>

      {(() => {
        const role = roles.find((item) => item.role === selectedRole) ?? roles[0];
        if (!role) {
          return null;
        }
        return (
          <div className="role-editor">
            <div className="role-editor-head">
              <Typography.Title level={4} className="role-editor-title">
                {tData(ROLE_LABELS[role.role] ?? role.role)}
              </Typography.Title>
              <UiButton type="button" className="primary" onClick={() => void saveRole(role)}>
                {t('ui.runtime.orgAccessPanel.saveThisRoleSPermissions')}
              </UiButton>
            </div>
            <Checkbox.Group
              className="permission-grid"
              value={drafts[role.role] ?? []}
              onChange={(values) =>
                setDrafts((current) => ({
                  ...current,
                  [role.role]: values as string[],
                }))
              }
              options={permissionOptions}
            />
          </div>
        );
      })()}

      <Flex align="center" justify="space-between" gap={12} style={{ marginTop: 20 }}>
        <Typography.Title level={3} className="org-access-subtitle" style={{ margin: 0 }}>
          {t('ui.runtime.orgAccessPanel.customRole')}
        </Typography.Title>
        <UiButton type="button" className="primary small" onClick={openNewRole}>
          {t('ui.runtime.orgAccessPanel.createANewCustomRole')}
        </UiButton>
      </Flex>
      <Typography.Paragraph type="secondary">
        {t('ui.runtime.orgAccessPanel.customRolesOverrideThePermissionSetOfBasic')}
      </Typography.Paragraph>
      {customRoles.length === 0 ? (
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={t('ui.runtime.orgAccessPanel.thereAreNoCustomRolesYet')}
        />
      ) : (
        <List
          size="small"
          dataSource={customRoles}
          renderItem={(role) => (
            <List.Item
              actions={[
                <UiButton
                  key="edit"
                  type="button"
                  className="secondary small"
                  onClick={() => openEditRole(role)}
                >
                  {t('ui.runtime.orgAccessPanel.edit')}
                </UiButton>,
                <UiButton
                  key="delete"
                  type="button"
                  className="danger small"
                  onClick={() => removeCustomRole(role)}
                >
                  {t('ui.runtime.orgAccessPanel.delete')}
                </UiButton>,
              ]}
            >
              <List.Item.Meta
                title={
                  <Space wrap>
                    <Typography.Text strong>{role.name}</Typography.Text>
                    <Tag>
                      {role.permissions.length} {t('ui.runtime.orgAccessPanel.itemPermissions')}
                    </Tag>
                  </Space>
                }
                description={role.description || t('ui.runtime.orgAccessPanel.noDescription')}
              />
            </List.Item>
          )}
        />
      )}

      <Modal
        open={editingRole !== undefined}
        width={600}
        title={
          editingRole
            ? t('ui.runtime.orgAccessPanel.editCustomRole', { name: editingRole.name })
            : t('ui.runtime.orgAccessPanel.createANewCustomRole')
        }
        okText={t('ui.runtime.orgAccessPanel.save')}
        cancelText={t('ui.runtime.orgAccessPanel.cancel')}
        confirmLoading={roleBusy}
        onOk={() => void saveCustomRole()}
        onCancel={() => setEditingRole(undefined)}
        destroyOnHidden
      >
        {roleError ? <Alert type="error" showIcon title={roleError} /> : null}
        <Form layout="vertical">
          <Form.Item label={t('ui.runtime.orgAccessPanel.characterName')} required>
            <UiInput
              value={roleForm.name}
              onChange={(event) =>
                setRoleForm((current) => ({ ...current, name: event.target.value }))
              }
            />
          </Form.Item>
          <Form.Item label={t('ui.runtime.orgAccessPanel.description')}>
            <UiInput
              value={roleForm.description}
              onChange={(event) =>
                setRoleForm((current) => ({ ...current, description: event.target.value }))
              }
            />
          </Form.Item>
          <Form.Item label={t('ui.runtime.orgAccessPanel.permissions')}>
            <Checkbox.Group
              className="permission-grid permission-grid-compact"
              value={roleForm.permissions}
              onChange={(values) =>
                setRoleForm((current) => ({
                  ...current,
                  permissions: values as string[],
                }))
              }
              options={permissionOptions}
            />
          </Form.Item>
        </Form>
      </Modal>

      <Typography.Title level={3} className="org-access-subtitle">
        {t('ui.runtime.orgAccessPanel.memberSIndividualPermissions')}
      </Typography.Title>
      {members.length === 0 ? (
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={t('ui.runtime.orgAccessPanel.thereAreCurrentlyNoMembers')}
        />
      ) : (
        <Table<OrgMember>
          size="small"
          rowKey="id"
          pagination={false}
          dataSource={members}
          columns={[
            { title: t('ui.runtime.orgAccessPanel.name'), dataIndex: 'name' },
            { title: t('ui.runtime.orgAccessPanel.email'), dataIndex: 'email' },
            {
              title: t('ui.runtime.orgAccessPanel.role'),
              dataIndex: 'role',
              render: (value: string) => tData(ROLE_LABELS[value] ?? value),
            },
            {
              title: t('ui.runtime.orgAccessPanel.operation'),
              width: 130,
              render: (_value, member) =>
                member.id === session.user.id ? (
                  <Tooltip
                    title={t(
                      'ui.runtime.orgAccessPanel.youCannotModifyYourOwnPersonalPermissionsPlease',
                    )}
                  >
                    <span>
                      <UiButton type="button" className="secondary small" disabled>
                        {t('ui.runtime.orgAccessPanel.adjustPersonalPermissions')}
                      </UiButton>
                    </span>
                  </Tooltip>
                ) : (
                  <UiButton
                    type="button"
                    className="secondary small"
                    onClick={() => void editMember(member)}
                  >
                    {t('ui.runtime.orgAccessPanel.adjustPersonalPermissions')}
                  </UiButton>
                ),
            },
          ]}
        />
      )}

      <Modal
        open={editingMember !== null}
        title={t('ui.runtime.orgAccessPanel.adjustPersonalPermissionsFor', {
          value: editingMember?.name ?? '',
        })}
        okText={t('ui.runtime.orgAccessPanel.save')}
        cancelText={t('ui.runtime.orgAccessPanel.cancel')}
        confirmLoading={memberLoading || memberSaving}
        onOk={() => void saveMember()}
        onCancel={() => setEditingMember(null)}
        destroyOnHidden
      >
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <div>
            <Typography.Text strong>
              {t('ui.runtime.orgAccessPanel.additionalGrant')}
            </Typography.Text>
            <Select
              mode="multiple"
              value={allow}
              onChange={setAllow}
              style={{ width: '100%', marginTop: 6 }}
              options={permissionOptions}
              placeholder={t(
                'ui.runtime.orgAccessPanel.allowAdditionalPermissionsBeyondRolePermissions',
              )}
            />
          </div>
          <div>
            <Typography.Text strong>
              {t('ui.runtime.orgAccessPanel.additionalRejection')}
            </Typography.Text>
            <Select
              mode="multiple"
              value={deny}
              onChange={setDeny}
              style={{ width: '100%', marginTop: 6 }}
              options={permissionOptions}
              placeholder={t('ui.runtime.orgAccessPanel.denyEvenIfTheRoleAllowsIt')}
            />
          </div>
          <Typography.Paragraph type="secondary" style={{ marginBottom: 0 }}>
            {t('ui.runtime.orgAccessPanel.currentSelection')}
            {allow
              .map((item) => tData(PERMISSION_LABELS.get(item) ?? item))
              .join(t('common.listSeparator')) || t('ui.runtime.orgAccessPanel.noAdditionalGrant')}
            {t('common.clauseSeparator')}
            {deny
              .map((item) => tData(PERMISSION_LABELS.get(item) ?? item))
              .join(t('common.listSeparator')) ||
              t('ui.runtime.orgAccessPanel.noAdditionalRejections')}
          </Typography.Paragraph>
        </Space>
      </Modal>
    </UiCard>
  );
}
