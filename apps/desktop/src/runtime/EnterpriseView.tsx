import {
  Alert,
  Descriptions,
  Empty,
  Flex,
  Form,
  Image,
  List,
  Modal,
  Progress,
  Select,
  Space,
  Spin,
  Statistic,
  Table,
  Tag,
  Typography,
} from 'antd';
import { UiButton, UiCard, UiInput } from '../ui/antd';
import { useCallback, useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';

import {
  approveOrgDevice,
  clearAdminSession,
  deleteOrgArtifact,
  downloadOrgArtifact,
  fetchEvidenceRetention,
  fetchOrgArtifactAudit,
  fetchOrgArtifacts,
  fetchOrgAudit,
  fetchOrgAuditCsv,
  fetchOrgContent,
  fetchOrgCustomRoles,
  fetchOrgDevices,
  fetchOrgMembers,
  fetchOrgOverview,
  fetchOrgSummaries,
  inviteOrgMember,
  loadAdminSession,
  setOrgArtifactRedaction,
  resetOrgMemberPassword,
  updateEvidenceRetention,
  updateOrgMember,
  loginCloudAdmin,
  resolveCloudBaseUrl,
  type CloudAdminSession,
  type OrgArtifact,
  type OrgAuditEvent,
  type OrgContent,
  type OrgCustomRole,
  type OrgDevice,
  type OrgMember,
  type OrgOverview,
  type OrgSummary,
} from '../cloud/cloudClient';
import { OrgAccessPanel } from './OrgAccessPanel';
import { OrgMetricsPanel } from './OrgMetricsPanel';
import { OrgQueuesPanel } from './OrgQueuesPanel';
import { OrgReleasesPanel } from './OrgReleasesPanel';
import { OrgRobotsPanel } from './OrgRobotsPanel';
import { OrgScimPanel } from './OrgScimPanel';
import { MemberDepartmentEditor } from './MemberDepartmentEditor';
import { OrgLdapPanel } from './OrgLdapPanel';
import { OrgSsoPanel } from './OrgSsoPanel';
import { PageHeader } from '../ui/PageHeader';
import { t, tData } from '../i18n';

export type EnterpriseTab =
  | 'overview'
  | 'observability'
  | 'queues'
  | 'robots'
  | 'access'
  | 'sso'
  | 'members'
  | 'devices'
  | 'content'
  | 'releases'
  | 'summaries'
  | 'license'
  | 'audit';

const TAB_TITLES: Record<EnterpriseTab, string> = {
  overview: 'nav.enterpriseOverview',
  observability: 'nav.enterpriseObservability',
  queues: 'nav.enterpriseQueues',
  robots: 'nav.enterpriseRobots',
  access: 'nav.enterpriseAccess',
  sso: 'nav.enterpriseSso',
  members: 'nav.enterpriseMembers',
  devices: 'nav.enterpriseDevices',
  content: 'nav.enterpriseContent',
  releases: 'nav.enterpriseReleases',
  summaries: 'nav.enterpriseSummaries',
  license: 'nav.enterpriseLicense',
  audit: 'nav.enterpriseAudit',
};

const ROLE_LABELS: Record<string, string> = {
  owner: 'ui.runtime.enterpriseView.businessOwner',
  admin: 'ui.runtime.enterpriseView.enterpriseAdministrator',
  member: 'ui.runtime.enterpriseView.member',
  consultant: 'ui.runtime.enterpriseView.consultant',
  viewer: 'ui.runtime.enterpriseView.readOnly',
};

const STATUS_LABELS: Record<string, string> = {
  active: 'ui.runtime.enterpriseView.normal',
  invited: 'ui.runtime.enterpriseView.passwordToBeSet',
  disabled: 'ui.runtime.enterpriseView.deactivated',
  pending: 'ui.runtime.enterpriseView.pendingApproval',
  approved: 'ui.runtime.enterpriseView.approved',
  blocked: 'ui.runtime.enterpriseView.unbound',
  success: 'ui.runtime.enterpriseView.successful',
  failed: 'ui.runtime.enterpriseView.failed',
  cancelled: 'ui.runtime.enterpriseView.canceled',
};

const ACTION_LABELS: Record<string, string> = {
  'auth.login': 'ui.runtime.enterpriseView.logIn',
  'auth.refreshed': 'ui.runtime.enterpriseView.refreshSession',
  'auth.password_set': 'ui.runtime.enterpriseView.setPassword',
  'member.invited': 'ui.runtime.enterpriseView.inviteMembers',
  'device.activated': 'ui.runtime.enterpriseView.activateDevice',
  'device.approved': 'ui.runtime.enterpriseView.approvalDevice',
  'device.unbound': 'ui.runtime.enterpriseView.unbindDevice',
  'device.forceUnbound': 'ui.runtime.enterpriseView.forcefullyUnbindTheDevice',
  'content.published': 'ui.runtime.enterpriseView.releaseContent',
  'summaries.uploaded': 'ui.runtime.enterpriseView.uploadRunSummary',
  'queue.created': 'ui.runtime.enterpriseView.createQueue',
  'queue.status_changed': 'ui.runtime.enterpriseView.updateQueueStatus',
  'queue.item_created': 'ui.runtime.enterpriseView.addQueueItem',
  'queue.item_claimed': 'ui.runtime.enterpriseView.getQueueItems',
  'queue.item_completed': 'ui.runtime.enterpriseView.updateQueueItemResult',
  'queue.item_cancelled': 'ui.runtime.enterpriseView.cancelQueueItem',
  'robot.created': 'ui.runtime.enterpriseView.registerRobot',
  'robot.group_created': 'ui.runtime.enterpriseView.createRobotGroup',
  'robot.status_changed': 'ui.runtime.enterpriseView.updateRobotStatus',
  'license.issued': 'ui.runtime.enterpriseView.issueLicense',
  'license.renewed': 'ui.runtime.enterpriseView.renewLicense',
  'license.revoked': 'ui.runtime.enterpriseView.revokeLicense',
  'tenant.created': 'ui.runtime.enterpriseView.createEnterprise',
  'tenant.suspend': 'ui.runtime.enterpriseView.suspendBusiness',
  'tenant.resume': 'ui.runtime.enterpriseView.restoreBusiness',
  'remote.session_requested': 'ui.runtime.enterpriseView.remoteSessionRequested',
  'remote.session_approved': 'ui.runtime.enterpriseView.remoteSessionApproved',
  'remote.session_ended': 'ui.runtime.enterpriseView.remoteSessionEnded',
  'robot.policy_updated': 'ui.runtime.enterpriseView.robotPolicyUpdated',
};

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function formatTime(value: string | null | undefined): string {
  if (!value) {
    return '—';
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString('zh-CN');
}

function canManage(role: string): boolean {
  return role === 'owner' || role === 'admin';
}

export function EnterpriseView({
  role,
  tab,
  onNavigate,
}: {
  role: 'admin' | 'member';
  tab: EnterpriseTab;
  onNavigate: (tab: EnterpriseTab) => void;
}) {
  const [session, setSession] = useState<CloudAdminSession | null>(() => loadAdminSession());
  const [overview, setOverview] = useState<OrgOverview | null>(null);
  const [members, setMembers] = useState<OrgMember[]>([]);
  const [customRoles, setCustomRoles] = useState<OrgCustomRole[]>([]);
  const [devices, setDevices] = useState<OrgDevice[]>([]);
  const [summaries, setSummaries] = useState<OrgSummary[]>([]);
  const [artifacts, setArtifacts] = useState<OrgArtifact[]>([]);
  const [artifactBusy, setArtifactBusy] = useState('');
  const [artifactPreview, setArtifactPreview] = useState<{ url: string; filename: string } | null>(
    null,
  );
  const [artifactQuery, setArtifactQuery] = useState('');
  const [artifactKind, setArtifactKind] = useState<string | undefined>();
  const [artifactRedaction, setArtifactRedaction] = useState<string | undefined>();
  const [evidenceRetention, setEvidenceRetention] = useState('30');
  const [artifactAudit, setArtifactAudit] = useState<OrgAuditEvent[] | null>(null);
  const [artifactAuditOpen, setArtifactAuditOpen] = useState(false);
  const [content, setContent] = useState<OrgContent[]>([]);
  const [audit, setAudit] = useState<OrgAuditEvent[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyDevice, setBusyDevice] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [mfaRequired, setMfaRequired] = useState(false);
  const [login, setLogin] = useState({
    baseUrl: resolveCloudBaseUrl(),
    email: '',
    password: '',
    totpCode: '',
  });
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteBusy, setInviteBusy] = useState(false);
  const [inviteError, setInviteError] = useState('');
  const [invite, setInvite] = useState({
    email: '',
    name: '',
    role: 'member',
    department: '',
  });
  const [inviteToken, setInviteToken] = useState('');
  const [memberBusy, setMemberBusy] = useState('');
  const [auditExporting, setAuditExporting] = useState(false);
  const [resetInfo, setResetInfo] = useState<{ member: OrgMember; token: string } | null>(null);

  const loadAll = useCallback(async (current: CloudAdminSession) => {
    setLoading(true);
    setError('');
    try {
      const [
        nextOverview,
        nextMembers,
        nextDevices,
        nextSummaries,
        nextContent,
        nextRoles,
        nextArtifacts,
      ] = await Promise.all([
        fetchOrgOverview(current),
        fetchOrgMembers(current),
        fetchOrgDevices(current),
        fetchOrgSummaries(current),
        fetchOrgContent(current),
        fetchOrgCustomRoles(current),
        fetchOrgArtifacts(current),
      ]);
      setOverview(nextOverview);
      setMembers(nextMembers);
      setDevices(nextDevices);
      setSummaries(nextSummaries);
      setContent(nextContent);
      setCustomRoles(nextRoles);
      setArtifacts(nextArtifacts);
      if (canManage(current.user.role)) {
        setAudit(await fetchOrgAudit(current));
        try {
          const retention = await fetchEvidenceRetention(current);
          setEvidenceRetention(String(retention.retentionDays));
        } catch {
          // Older servers may not expose evidence retention yet.
        }
      } else {
        setAudit([]);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (session) {
      void loadAll(session);
    }
  }, [session, loadAll]);

  async function submitLogin(): Promise<void> {
    setError('');
    setNotice('');
    setLoading(true);
    try {
      const result = await loginCloudAdmin(
        login.baseUrl,
        login.email,
        login.password,
        mfaRequired ? login.totpCode : undefined,
      );
      if (result.mfaRequired) {
        setMfaRequired(true);
        setNotice(t('ui.runtime.enterpriseView.twoFactorAuthenticationIsEnabledForThisAccount'));
        return;
      }
      setSession(result.session);
      setLogin((current) => ({ ...current, password: '', totpCode: '' }));
      setMfaRequired(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
    }
  }

  async function submitInvite(): Promise<void> {
    if (!session) {
      return;
    }
    if (!invite.name.trim() || !invite.email.trim()) {
      setInviteError(t('ui.runtime.enterpriseView.pleaseFillInNameAndEmail'));
      return;
    }
    setInviteBusy(true);
    setInviteError('');
    setInviteToken('');
    try {
      const result = await inviteOrgMember(session, invite);
      setInviteOpen(false);
      setInvite({ email: '', name: '', role: 'member', department: '' });
      setInviteToken(result.passwordSetupToken ?? '');
      setNotice(t('ui.runtime.enterpriseView.memberHasBeenInvitedPleaseSendThePassword'));
      await loadAll(session);
    } catch (cause) {
      setInviteError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setInviteBusy(false);
    }
  }

  function openInvite(): void {
    setInvite({ email: '', name: '', role: 'member', department: '' });
    setInviteError('');
    setInviteOpen(true);
  }

  async function updateMember(
    member: OrgMember,
    patch: {
      role?: string;
      status?: 'active' | 'disabled';
      department?: string;
      customRoleId?: string | null;
    },
  ): Promise<void> {
    if (!session) {
      return;
    }
    setMemberBusy(member.id);
    setError('');
    setNotice('');
    try {
      await updateOrgMember(session, member.id, patch);
      setNotice(t('ui.runtime.enterpriseView.updatedMember', { name: member.name }));
      await loadAll(session);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setMemberBusy('');
    }
  }

  async function resetMemberPassword(member: OrgMember): Promise<void> {
    if (!session) {
      return;
    }
    setMemberBusy(member.id);
    setError('');
    setNotice('');
    try {
      const result = await resetOrgMemberPassword(session, member.id);
      setResetInfo({ member, token: result.passwordSetupToken });
      setNotice(
        t('ui.runtime.enterpriseView.passwordAndTwoFactorAuthenticationResetForSend', {
          name: member.name,
        }),
      );
      await loadAll(session);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setMemberBusy('');
    }
  }

  async function exportAudit(): Promise<void> {
    if (!session) {
      return;
    }
    setAuditExporting(true);
    setError('');
    setNotice('');
    try {
      const csv = await fetchOrgAuditCsv(session);
      const path = await invoke<string | null>('save_csv_file', {
        defaultName: `dingbantongshi-audit-${new Date().toISOString().slice(0, 10)}.csv`,
        text: csv,
        title: t('ui.runtime.enterpriseView.exportEnterpriseAuditLog'),
      });
      if (path) {
        setNotice(t('ui.runtime.enterpriseView.auditLogExportedTo', { path: path }));
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setAuditExporting(false);
    }
  }

  async function approve(device: OrgDevice): Promise<void> {
    if (!session) {
      return;
    }
    setBusyDevice(device.id);
    setError('');
    try {
      await approveOrgDevice(session, device.id);
      setNotice(t('ui.runtime.enterpriseView.approvedDevice', { name: device.name }));
      await loadAll(session);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusyDevice('');
    }
  }

  function logout(): void {
    clearAdminSession();
    setSession(null);
    setOverview(null);
    setMembers([]);
    setDevices([]);
    setSummaries([]);
    setContent([]);
    setAudit([]);
    setNotice('');
    setError('');
  }

  if (role !== 'admin') {
    return (
      <div className="page">
        <UiCard className="empty-state">
          <Empty
            description={t(
              'ui.runtime.enterpriseView.theEnterpriseManagementWorkspaceIsOnlyVisibleTo',
            )}
          />
        </UiCard>
      </div>
    );
  }

  if (!session) {
    return (
      <div className="page enterprise-page">
        <Flex align="flex-start" justify="space-between" gap={16} className="page-heading">
          <div>
            <Typography.Title level={1}>
              {t('ui.runtime.enterpriseView.connectToTheEnterpriseCloud')}
            </Typography.Title>
            <Typography.Paragraph className="subtitle">
              {t('ui.runtime.enterpriseView.logInWithAnEnterpriseOwnerOrAdministrator')}
            </Typography.Paragraph>
          </div>
        </Flex>
        <UiCard className="enterprise-login">
          <Form layout="vertical" className="antd-form" onFinish={() => void submitLogin()}>
            <Form.Item label={t('ui.runtime.enterpriseView.cloudAddress')}>
              <UiInput
                className="text-input"
                value={login.baseUrl}
                onChange={(event) =>
                  setLogin((current) => ({ ...current, baseUrl: event.target.value }))
                }
                placeholder="https://cloud.dingbantongshi.example"
              />
            </Form.Item>
            <Form.Item label={t('ui.runtime.enterpriseView.enterpriseAccount')} required>
              <UiInput
                className="text-input"
                type="email"
                autoComplete="username"
                value={login.email}
                onChange={(event) =>
                  setLogin((current) => ({ ...current, email: event.target.value }))
                }
                placeholder="owner@example.com"
                required
              />
            </Form.Item>
            <Form.Item label={t('ui.runtime.enterpriseView.password')} required>
              <UiInput
                className="text-input"
                type="password"
                autoComplete="current-password"
                value={login.password}
                onChange={(event) =>
                  setLogin((current) => ({ ...current, password: event.target.value }))
                }
                required
              />
            </Form.Item>
            {mfaRequired ? (
              <Form.Item
                label={t('ui.runtime.enterpriseView.dynamicVerificationCodeOrRecoveryCode')}
                required
              >
                <UiInput
                  className="text-input"
                  autoComplete="one-time-code"
                  maxLength={20}
                  placeholder={t(
                    'ui.runtime.enterpriseView.text6DigitDynamicCodeOrXxxxXxxxRecovery',
                  )}
                  value={login.totpCode}
                  onChange={(event) =>
                    setLogin((current) => ({ ...current, totpCode: event.target.value }))
                  }
                  required
                />
              </Form.Item>
            ) : null}
            {error ? <Alert type="error" showIcon title={error} /> : null}
            {notice ? <Alert type="info" showIcon title={notice} /> : null}
            <Form.Item>
              <UiButton type="submit" className="primary" disabled={loading}>
                {loading
                  ? t('ui.runtime.enterpriseView.connecting')
                  : t('ui.runtime.enterpriseView.logInToTheEnterpriseWorkspace')}
              </UiButton>
            </Form.Item>
          </Form>
          <Typography.Paragraph type="secondary" className="hint">
            {t('ui.runtime.enterpriseView.theEnterpriseWorkspaceOnlyReadsAuthorizationMemb')}
          </Typography.Paragraph>
        </UiCard>
      </div>
    );
  }

  const manager = canManage(session.user.role);
  const groupedSummaries = Array.from(
    summaries.reduce<
      Map<string, { task: string; runs: number; success: number; failed: number; last: string }>
    >((groups, item) => {
      const key = item.taskName || t('ui.runtime.enterpriseView.unnamedTask');
      const existing = groups.get(key) ?? {
        task: key,
        runs: 0,
        success: 0,
        failed: 0,
        last: item.startedAt,
      };
      existing.runs += 1;
      if (item.status === 'success') {
        existing.success += 1;
      }
      if (item.status === 'failed') {
        existing.failed += 1;
      }
      if (item.startedAt > existing.last) {
        existing.last = item.startedAt;
      }
      groups.set(key, existing);
      return groups;
    }, new Map()),
  )
    .map(([, group]) => group)
    .sort((left, right) => right.runs - left.runs);

  const license = overview?.license ?? null;
  const licenseSeatUsed = overview?.devices ?? 0;
  const licenseSeatPercent =
    license && license.seats > 0
      ? Math.min(100, Math.round((licenseSeatUsed / license.seats) * 100))
      : 0;
  const licenseExpiryMs = license ? new Date(license.expiresAt).getTime() : Number.NaN;
  const licenseDaysLeft = Number.isFinite(licenseExpiryMs)
    ? Math.ceil((licenseExpiryMs - Date.now()) / 86_400_000)
    : null;

  async function changeArtifactRedaction(
    artifact: OrgArtifact,
    status: 'none' | 'pending' | 'redacted',
  ): Promise<void> {
    if (!session) return;
    setArtifactBusy(artifact.id);
    try {
      await setOrgArtifactRedaction(session, artifact.id, status);
      setArtifacts(await fetchOrgArtifacts(session));
      setNotice(t('ui.runtime.enterpriseView.artifactRedactionUpdated'));
    } catch (cause) {
      setError(String(cause));
    } finally {
      setArtifactBusy('');
    }
  }

  async function removeArtifact(artifact: OrgArtifact): Promise<void> {
    if (!session) return;
    Modal.confirm({
      title: t('ui.runtime.enterpriseView.deleteArtifact'),
      content: t('ui.runtime.enterpriseView.deleteArtifactConfirm', { name: artifact.filename }),
      okText: t('ui.runtime.enterpriseView.delete'),
      cancelText: t('ui.runtime.enterpriseView.cancel'),
      okButtonProps: { danger: true },
      onOk: async () => {
        setArtifactBusy(artifact.id);
        try {
          await deleteOrgArtifact(session, artifact.id);
          setArtifacts(await fetchOrgArtifacts(session));
          setNotice(t('ui.runtime.enterpriseView.artifactDeleted'));
        } catch (cause) {
          setError(String(cause));
        } finally {
          setArtifactBusy('');
        }
      },
    });
  }

  async function openArtifactAudit(artifact: OrgArtifact): Promise<void> {
    if (!session) return;
    setArtifactBusy(artifact.id);
    try {
      setArtifactAudit(await fetchOrgArtifactAudit(session, artifact.id));
      setArtifactAuditOpen(true);
    } catch (cause) {
      setError(String(cause));
    } finally {
      setArtifactBusy('');
    }
  }

  async function saveEvidenceRetention(): Promise<void> {
    if (!session) return;
    try {
      const result = await updateEvidenceRetention(session, Number(evidenceRetention));
      setEvidenceRetention(String(result.retentionDays));
      setNotice(t('ui.runtime.enterpriseView.evidenceRetentionSaved'));
    } catch (cause) {
      setError(String(cause));
    }
  }

  async function handleArtifact(artifact: OrgArtifact, save: boolean): Promise<void> {
    if (!session) return;
    setArtifactBusy(artifact.id);
    setError('');
    try {
      const { dataBase64, contentType } = await downloadOrgArtifact(session, artifact.id);
      if (!save && contentType.startsWith('image/')) {
        setArtifactPreview({
          url: `data:${contentType};base64,${dataBase64}`,
          filename: artifact.filename,
        });
        return;
      }
      const path = await invoke<string | null>('save_base64_file', {
        defaultName: artifact.filename,
        dataBase64,
        title: t('ui.runtime.enterpriseView.saveRunArtifact'),
      });
      if (path) {
        setNotice(t('ui.runtime.enterpriseView.runArtifactSaved', { path }));
      }
    } catch (cause) {
      setError(String(cause));
    } finally {
      setArtifactBusy('');
    }
  }

  return (
    <div className="page enterprise-page">
      <PageHeader
        title={`${overview?.tenant.name ?? session.tenant.name} · ${tData(TAB_TITLES[tab])}`}
        description={`${t('ui.runtime.enterpriseView.connected')} ${session.baseUrl} · ${
          session.user.email
        }`}
        actions={
          <>
            <Tag color="blue">{tData(ROLE_LABELS[session.user.role] ?? session.user.role)}</Tag>
            <UiButton
              type="button"
              className="secondary small"
              onClick={() => void loadAll(session)}
            >
              {t('ui.runtime.enterpriseView.refresh')}
            </UiButton>
            <UiButton type="button" className="danger small" onClick={logout}>
              {t('ui.runtime.enterpriseView.logOutOfCorporateAccount')}
            </UiButton>
          </>
        }
      />

      {error ? <Alert type="error" showIcon title={error} /> : null}
      {notice ? <Alert type="success" showIcon title={notice} /> : null}
      {inviteToken ? (
        <Alert
          type="info"
          showIcon
          title={t('ui.runtime.enterpriseView.passwordSettingToken')}
          description={<Typography.Text code>{inviteToken}</Typography.Text>}
        />
      ) : null}
      <Modal
        open={resetInfo !== null}
        width={560}
        title={
          resetInfo
            ? t('ui.runtime.enterpriseView.resetPassword', { name: resetInfo.member.name })
            : t('ui.runtime.enterpriseView.resetPassword2')
        }
        okText={t('ui.runtime.enterpriseView.iHaveSaved')}
        cancelText={t('ui.runtime.enterpriseView.close')}
        onOk={() => setResetInfo(null)}
        onCancel={() => setResetInfo(null)}
        destroyOnHidden
      >
        {resetInfo ? (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Alert
              type="warning"
              showIcon
              title={t('ui.runtime.enterpriseView.theMemberSOldPasswordTwoFactorAuthentication')}
              description={t(
                'ui.runtime.enterpriseView.pleaseSendThePasswordSettingTokenBelowThrough',
              )}
            />
            <Typography.Paragraph copyable={{ text: resetInfo.token }} code>
              {resetInfo.token}
            </Typography.Paragraph>
          </Space>
        ) : null}
      </Modal>

      <Modal
        open={inviteOpen}
        width={520}
        title={t('ui.runtime.enterpriseView.inviteMembers')}
        okText={t('ui.runtime.enterpriseView.sendInvitation')}
        cancelText={t('common.cancel')}
        confirmLoading={inviteBusy}
        onOk={() => void submitInvite()}
        onCancel={() => setInviteOpen(false)}
        destroyOnHidden
      >
        {inviteError ? <Alert type="error" showIcon title={inviteError} /> : null}
        <Form layout="vertical" className="antd-form">
          <Form.Item label={t('ui.runtime.enterpriseView.name')} required>
            <UiInput
              className="text-input"
              value={invite.name}
              onChange={(event) =>
                setInvite((current) => ({ ...current, name: event.target.value }))
              }
            />
          </Form.Item>
          <Form.Item label={t('ui.runtime.enterpriseView.email')} required>
            <UiInput
              className="text-input"
              type="email"
              value={invite.email}
              onChange={(event) =>
                setInvite((current) => ({ ...current, email: event.target.value }))
              }
            />
          </Form.Item>
          <Form.Item label={t('ui.runtime.enterpriseView.role')}>
            <Select
              value={invite.role}
              onChange={(value) => setInvite((current) => ({ ...current, role: value }))}
              options={[
                { value: 'member', label: t('ui.runtime.enterpriseView.member') },
                {
                  value: 'admin',
                  label: t('ui.runtime.enterpriseView.enterpriseAdministrator'),
                },
                { value: 'consultant', label: t('ui.runtime.enterpriseView.consultant') },
                { value: 'viewer', label: t('ui.runtime.enterpriseView.readOnly') },
              ]}
            />
          </Form.Item>
          <Form.Item label={t('ui.runtime.enterpriseView.departmentOptional')}>
            <UiInput
              className="text-input"
              value={invite.department}
              onChange={(event) =>
                setInvite((current) => ({ ...current, department: event.target.value }))
              }
              placeholder={t('ui.runtime.enterpriseView.forExampleFinanceDepartment')}
            />
          </Form.Item>
        </Form>
      </Modal>

      {loading ? (
        <Alert
          type="info"
          showIcon
          icon={<Spin size="small" />}
          title={t('ui.runtime.enterpriseView.readingCloudEnterpriseData')}
        />
      ) : null}

      {tab === 'overview' ? (
        <div className="enterprise-grid">
          <UiCard className="stat-card">
            <Statistic
              title={t('ui.runtime.enterpriseView.member')}
              value={overview?.members ?? 0}
            />
          </UiCard>
          <UiCard className="stat-card">
            <Statistic
              title={t('ui.runtime.enterpriseView.device')}
              value={overview?.devices ?? 0}
            />
          </UiCard>
          <UiCard className="stat-card">
            <Statistic
              title={t('ui.runtime.enterpriseView.totalNumberOfRuns')}
              value={overview?.runs ?? 0}
            />
          </UiCard>
          <UiCard className="stat-card">
            <Statistic
              title={t('ui.runtime.enterpriseView.successRate')}
              value={
                overview && overview.runs > 0
                  ? `${(((overview.runs - overview.failedRuns) / overview.runs) * 100).toFixed(1)}%`
                  : '—'
              }
            />
          </UiCard>
          <UiCard className="span-2">
            <Typography.Title level={2}>
              {t('ui.runtime.enterpriseView.needAttention')}
            </Typography.Title>
            <List
              size="small"
              dataSource={[
                t('ui.runtime.enterpriseView.devicesAwaitingApproval', {
                  value: overview?.pendingDevices ?? 0,
                }),
                t('ui.runtime.enterpriseView.runFailureSummaries', {
                  value: overview?.failedRuns ?? 0,
                }),
                overview?.tenant.status === 'suspended'
                  ? t('ui.runtime.enterpriseView.theCompanyHasBeenSuspendedByThePlatform')
                  : t('ui.runtime.enterpriseView.businessStatusIsNormal'),
              ]}
              renderItem={(item) => <List.Item>{item}</List.Item>}
            />
          </UiCard>
          <UiCard className="span-2">
            <Typography.Title level={2}>{t('ui.runtime.enterpriseView.license')}</Typography.Title>
            <Descriptions
              column={1}
              size="small"
              items={[
                {
                  key: 'plan',
                  label: t('ui.runtime.enterpriseView.plan'),
                  children: t('ui.runtime.enterpriseView.seats', {
                    value: overview?.license?.plan ?? '—',
                    value2: overview?.license?.seats ?? 0,
                  }),
                },
                {
                  key: 'expires',
                  label: t('ui.runtime.enterpriseView.due'),
                  children: overview?.license ? formatTime(overview.license.expiresAt) : '—',
                },
                {
                  key: 'state',
                  label: t('ui.runtime.enterpriseView.status'),
                  children: overview?.license ? (
                    <Tag color={overview.license.state === 'active' ? 'green' : 'orange'}>
                      {tData(STATUS_LABELS[overview.license.state] ?? overview.license.state)}
                    </Tag>
                  ) : (
                    '—'
                  ),
                },
              ]}
            />
          </UiCard>
          <UiCard className="span-full">
            <Flex align="center" justify="space-between" gap={12} className="card-head">
              <Typography.Title level={2}>{t('ui.runtime.enterpriseView.member')}</Typography.Title>
              <UiButton
                type="button"
                className="secondary small"
                onClick={() => onNavigate('members')}
              >
                {t('ui.runtime.enterpriseView.manageMembers')}
              </UiButton>
            </Flex>
            {members.length ? (
              <List
                size="small"
                dataSource={members.slice(0, 4)}
                renderItem={(member) => (
                  <List.Item
                    extra={
                      <Tag color={member.status === 'active' ? 'green' : 'default'}>
                        {tData(STATUS_LABELS[member.status] ?? member.status)}
                      </Tag>
                    }
                  >
                    <List.Item.Meta
                      title={member.name}
                      description={
                        <>
                          {member.email} · {tData(ROLE_LABELS[member.role] ?? member.role)}
                        </>
                      }
                    />
                  </List.Item>
                )}
              />
            ) : (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={t('ui.runtime.enterpriseView.thereAreCurrentlyNoMembers')}
              />
            )}
          </UiCard>
          <UiCard className="span-full">
            <Flex align="center" justify="space-between" gap={12} className="card-head">
              <Typography.Title level={2}>
                {t('ui.runtime.enterpriseView.recentActivity')}
              </Typography.Title>
              <UiButton
                type="button"
                className="secondary small"
                onClick={() => onNavigate('audit')}
              >
                {t('ui.runtime.enterpriseView.viewAudit')}
              </UiButton>
            </Flex>
            {audit.length ? (
              <List
                size="small"
                dataSource={[...audit]
                  .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
                  .slice(0, 5)}
                renderItem={(event) => (
                  <List.Item
                    extra={
                      <Typography.Text type="secondary">
                        {formatTime(event.createdAt)}
                      </Typography.Text>
                    }
                  >
                    <List.Item.Meta
                      title={event.actor}
                      description={
                        <>
                          {tData(ACTION_LABELS[event.action] ?? event.action)} ·{' '}
                          <Typography.Text code>{event.target}</Typography.Text>
                        </>
                      }
                    />
                  </List.Item>
                )}
              />
            ) : (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={t('ui.runtime.enterpriseView.thereAreNoAuditRecordsYet')}
              />
            )}
          </UiCard>
        </div>
      ) : null}

      {tab === 'observability' ? <OrgMetricsPanel session={session} /> : null}

      {tab === 'queues' ? <OrgQueuesPanel session={session} /> : null}

      {tab === 'robots' ? <OrgRobotsPanel session={session} /> : null}

      {tab === 'access' ? <OrgAccessPanel session={session} /> : null}

      {tab === 'sso' ? (
        <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
          <OrgSsoPanel session={session} />
          <OrgLdapPanel session={session} />
          <OrgScimPanel session={session} />
        </Space>
      ) : null}

      {tab === 'members' ? (
        <UiCard className="">
          <Flex align="center" justify="space-between" gap={12} className="card-head">
            <Typography.Title level={2}>{t('ui.runtime.enterpriseView.member')}</Typography.Title>
            {manager ? (
              <UiButton type="button" className="primary small" onClick={openInvite}>
                {t('ui.runtime.enterpriseView.inviteMembers')}
              </UiButton>
            ) : null}
          </Flex>
          {members.length ? (
            <Table<OrgMember>
              size="small"
              rowKey="id"
              pagination={{ pageSize: 10, showSizeChanger: true, pageSizeOptions: [10, 20, 50] }}
              scroll={{ x: 900 }}
              dataSource={members}
              columns={[
                { title: t('ui.runtime.enterpriseView.name'), dataIndex: 'name' },
                { title: t('ui.runtime.enterpriseView.email'), dataIndex: 'email' },
                {
                  title: t('ui.runtime.enterpriseView.department'),
                  dataIndex: 'department',
                  render: (department: string | undefined, member) => (
                    <MemberDepartmentEditor
                      department={department}
                      suggestions={Array.from(
                        new Set(
                          members.flatMap((entry) => (entry.department ? [entry.department] : [])),
                        ),
                      )}
                      disabled={
                        !manager || member.id === session?.user.id || memberBusy === member.id
                      }
                      onSave={(value) => void updateMember(member, { department: value })}
                    />
                  ),
                },
                {
                  title: t('ui.runtime.enterpriseView.role'),
                  dataIndex: 'role',
                  render: (role: string, member) => (
                    <Select
                      size="small"
                      value={role}
                      style={{ minWidth: 120 }}
                      disabled={
                        !manager ||
                        member.id === session?.user.id ||
                        (member.role === 'owner' && session?.user.role !== 'owner') ||
                        memberBusy === member.id
                      }
                      onChange={(value) => void updateMember(member, { role: value })}
                      options={[
                        { value: 'owner', label: t('ui.runtime.enterpriseView.businessOwner') },
                        {
                          value: 'admin',
                          label: t('ui.runtime.enterpriseView.enterpriseAdministrator'),
                        },
                        { value: 'member', label: t('ui.runtime.enterpriseView.member') },
                        { value: 'consultant', label: t('ui.runtime.enterpriseView.consultant') },
                        { value: 'viewer', label: t('ui.runtime.enterpriseView.readOnly') },
                      ]}
                    />
                  ),
                },
                {
                  title: t('ui.runtime.enterpriseView.customRole'),
                  key: 'customRole',
                  render: (_value, member) => (
                    <Select
                      size="small"
                      allowClear
                      value={member.customRoleId}
                      placeholder={t('ui.runtime.enterpriseView.byBaseRole')}
                      style={{ minWidth: 140 }}
                      disabled={
                        !manager ||
                        member.id === session?.user.id ||
                        member.role === 'owner' ||
                        memberBusy === member.id
                      }
                      onChange={(value) =>
                        void updateMember(member, {
                          customRoleId: value ?? null,
                        })
                      }
                      options={customRoles.map((role) => ({
                        value: role.id,
                        label: role.name,
                      }))}
                    />
                  ),
                },
                {
                  title: t('ui.runtime.enterpriseView.status'),
                  dataIndex: 'status',
                  render: (status: string, member) =>
                    status === 'invited' ? (
                      <Tag color="orange">{t('ui.runtime.enterpriseView.passwordToBeSet')}</Tag>
                    ) : (
                      <Select
                        size="small"
                        value={status}
                        style={{ minWidth: 90 }}
                        disabled={
                          !manager || member.id === session?.user.id || memberBusy === member.id
                        }
                        onChange={(value) =>
                          void updateMember(member, {
                            status: value as 'active' | 'disabled',
                          })
                        }
                        options={[
                          { value: 'active', label: t('ui.runtime.enterpriseView.normal') },
                          { value: 'disabled', label: t('ui.runtime.enterpriseView.deactivated') },
                        ]}
                      />
                    ),
                },
                {
                  title: t('ui.runtime.enterpriseView.operation'),
                  key: 'actions',
                  render: (_, member) => (
                    <UiButton
                      type="button"
                      className="secondary small"
                      disabled={
                        !manager ||
                        member.id === session?.user.id ||
                        memberBusy === member.id ||
                        (member.role === 'owner' && session?.user.role !== 'owner')
                      }
                      onClick={() => void resetMemberPassword(member)}
                    >
                      {memberBusy === member.id
                        ? t('ui.runtime.enterpriseView.processing')
                        : t('ui.runtime.enterpriseView.resetPassword2')}
                    </UiButton>
                  ),
                },
              ]}
            />
          ) : (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={t('ui.runtime.enterpriseView.thereAreCurrentlyNoMembers')}
            />
          )}
        </UiCard>
      ) : null}

      {tab === 'devices' ? (
        <UiCard className="">
          <Flex align="center" justify="space-between" gap={12} className="card-head">
            <Typography.Title level={2}>{t('ui.runtime.enterpriseView.device')}</Typography.Title>
            <Tag>{devices.length}</Tag>
          </Flex>
          {devices.length ? (
            <Table<OrgDevice>
              size="small"
              rowKey="id"
              pagination={{ pageSize: 10, showSizeChanger: true, pageSizeOptions: [10, 20, 50] }}
              scroll={{ x: 720 }}
              dataSource={devices}
              columns={[
                { title: t('ui.runtime.enterpriseView.device'), dataIndex: 'name' },
                { title: t('ui.runtime.enterpriseView.version'), dataIndex: 'version' },
                {
                  title: t('ui.runtime.enterpriseView.status'),
                  dataIndex: 'status',
                  render: (status: string) => (
                    <Tag color={status === 'pending' ? 'orange' : 'green'}>
                      {tData(STATUS_LABELS[status] ?? status)}
                    </Tag>
                  ),
                },
                {
                  title: t('ui.runtime.enterpriseView.lastOnline'),
                  dataIndex: 'lastSeenAt',
                  render: (value: string | null) => formatTime(value),
                },
                {
                  title: t('ui.runtime.enterpriseView.operation'),
                  width: 100,
                  render: (_value, device) =>
                    manager && device.status === 'pending' ? (
                      <UiButton
                        type="button"
                        className="secondary small"
                        disabled={busyDevice === device.id}
                        onClick={() => void approve(device)}
                      >
                        {busyDevice === device.id
                          ? t('ui.runtime.enterpriseView.processing')
                          : t('ui.runtime.enterpriseView.approve')}
                      </UiButton>
                    ) : (
                      '—'
                    ),
                },
              ]}
            />
          ) : (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={t('ui.runtime.enterpriseView.noDeviceHasBeenRegisteredYet')}
            />
          )}
        </UiCard>
      ) : null}

      {tab === 'content' ? (
        <UiCard className="">
          <Flex align="center" justify="space-between" gap={12} className="card-head">
            <Typography.Title level={2}>
              {t('ui.runtime.enterpriseView.availableTemplatesAndActionPacks')}
            </Typography.Title>
            <Tag>{content.length}</Tag>
          </Flex>
          {content.length ? (
            <Table<OrgContent>
              size="small"
              rowKey="id"
              pagination={{ pageSize: 10, showSizeChanger: true, pageSizeOptions: [10, 20, 50] }}
              scroll={{ x: 620 }}
              dataSource={content}
              columns={[
                { title: t('ui.runtime.enterpriseView.name2'), dataIndex: 'name' },
                { title: t('ui.runtime.enterpriseView.type'), dataIndex: 'type' },
                { title: t('ui.runtime.enterpriseView.version'), dataIndex: 'version' },
                {
                  title: t('ui.runtime.enterpriseView.releaseTime'),
                  dataIndex: 'publishedAt',
                  render: (value: string) => formatTime(value),
                },
              ]}
            />
          ) : (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={t('ui.runtime.enterpriseView.thereIsNoPublishedContentYet')}
            />
          )}
        </UiCard>
      ) : null}

      {tab === 'releases' ? <OrgReleasesPanel session={session} /> : null}

      {tab === 'summaries' ? (
        <>
          <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
            <UiCard className="">
              <Flex align="center" justify="space-between" gap={12} className="card-head">
                <div>
                  <Typography.Title level={2}>
                    {t('ui.runtime.enterpriseView.runningSummary')}
                  </Typography.Title>
                  <Typography.Paragraph type="secondary">
                    {t('ui.runtime.enterpriseView.onlyTheNumberOfTimesSuccessRateAnd')}
                  </Typography.Paragraph>
                </div>
                <Tag>{groupedSummaries.length}</Tag>
              </Flex>
              {groupedSummaries.length ? (
                <Table
                  size="small"
                  rowKey="task"
                  pagination={{
                    pageSize: 10,
                    showSizeChanger: true,
                    pageSizeOptions: [10, 20, 50],
                  }}
                  scroll={{ x: 620 }}
                  dataSource={groupedSummaries}
                  columns={[
                    { title: t('ui.runtime.enterpriseView.task'), dataIndex: 'task' },
                    { title: t('ui.runtime.enterpriseView.numberOfRuns'), dataIndex: 'runs' },
                    { title: t('ui.runtime.enterpriseView.successful'), dataIndex: 'success' },
                    { title: t('ui.runtime.enterpriseView.failed'), dataIndex: 'failed' },
                    {
                      title: t('ui.runtime.enterpriseView.recentlyRun'),
                      dataIndex: 'last',
                      render: (value: string) => formatTime(value),
                    },
                  ]}
                />
              ) : (
                <Empty
                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                  description={t('ui.runtime.enterpriseView.noRunningSummaryHasBeenReportedYet')}
                />
              )}
            </UiCard>
            <UiCard className="">
              <Flex align="flex-start" justify="space-between" gap={12} wrap>
                <div>
                  <Typography.Title level={2}>
                    {t('ui.runtime.enterpriseView.runArtifacts')}
                  </Typography.Title>
                  <Typography.Paragraph type="secondary">
                    {t('ui.runtime.enterpriseView.runArtifactsHint')}
                  </Typography.Paragraph>
                </div>
              </Flex>
              <div className="evidence-toolbar">
                <div className="evidence-filter-grid">
                  <div className="release-toolbar-field">
                    <span className="release-toolbar-label">
                      {t('ui.runtime.enterpriseView.searchEvidence')}
                    </span>
                    <UiInput
                      value={artifactQuery}
                      onChange={(event) => setArtifactQuery(event.target.value)}
                      placeholder={t('ui.runtime.enterpriseView.searchEvidence')}
                      aria-label={t('ui.runtime.enterpriseView.searchEvidence')}
                    />
                  </div>
                  <div className="release-toolbar-field">
                    <span className="release-toolbar-label">
                      {t('ui.runtime.enterpriseView.artifactKind')}
                    </span>
                    <Select
                      allowClear
                      value={artifactKind}
                      onChange={setArtifactKind}
                      placeholder={t('ui.runtime.enterpriseView.artifactKind')}
                      options={[
                        {
                          value: 'screenshot',
                          label: t('ui.runtime.enterpriseView.artifactScreenshot'),
                        },
                        {
                          value: 'diagnostic',
                          label: t('ui.runtime.enterpriseView.artifactDiagnostic'),
                        },
                        { value: 'other', label: t('ui.runtime.enterpriseView.artifactOther') },
                      ]}
                    />
                  </div>
                  <div className="release-toolbar-field">
                    <span className="release-toolbar-label">
                      {t('ui.runtime.enterpriseView.redactionStatus')}
                    </span>
                    <Select
                      allowClear
                      value={artifactRedaction}
                      onChange={setArtifactRedaction}
                      placeholder={t('ui.runtime.enterpriseView.redactionStatus')}
                      options={[
                        { value: 'none', label: t('ui.runtime.enterpriseView.redactionNone') },
                        {
                          value: 'pending',
                          label: t('ui.runtime.enterpriseView.redactionPending'),
                        },
                        { value: 'redacted', label: t('ui.runtime.enterpriseView.redactionDone') },
                      ]}
                    />
                  </div>
                </div>
                {session && canManage(session.user.role) ? (
                  <div className="evidence-retention">
                    <span className="release-toolbar-label">
                      {t('ui.runtime.enterpriseView.evidenceRetentionDays')}
                    </span>
                    <Space.Compact>
                      <UiInput
                        value={evidenceRetention}
                        onChange={(event) => setEvidenceRetention(event.target.value)}
                        aria-label={t('ui.runtime.enterpriseView.evidenceRetentionDays')}
                      />
                      <UiButton
                        type="button"
                        className="secondary"
                        onClick={() => void saveEvidenceRetention()}
                      >
                        {t('ui.runtime.enterpriseView.save')}
                      </UiButton>
                    </Space.Compact>
                  </div>
                ) : null}
              </div>
              {artifacts.filter(
                (artifact) =>
                  (!artifactQuery.trim() ||
                    artifact.filename.toLowerCase().includes(artifactQuery.trim().toLowerCase())) &&
                  (!artifactKind || artifact.kind === artifactKind) &&
                  (!artifactRedaction || artifact.redaction === artifactRedaction),
              ).length ? (
                <Table
                  size="small"
                  rowKey="id"
                  pagination={{
                    pageSize: 10,
                    showSizeChanger: true,
                    pageSizeOptions: [10, 20, 50],
                  }}
                  scroll={{ x: 1180 }}
                  dataSource={artifacts.filter(
                    (artifact) =>
                      (!artifactQuery.trim() ||
                        artifact.filename
                          .toLowerCase()
                          .includes(artifactQuery.trim().toLowerCase())) &&
                      (!artifactKind || artifact.kind === artifactKind) &&
                      (!artifactRedaction || artifact.redaction === artifactRedaction),
                  )}
                  columns={[
                    { title: t('ui.runtime.enterpriseView.artifactFile'), dataIndex: 'filename' },
                    {
                      title: t('ui.runtime.enterpriseView.artifactKind'),
                      dataIndex: 'kind',
                      render: (value: OrgArtifact['kind']) =>
                        value === 'screenshot'
                          ? t('ui.runtime.enterpriseView.artifactScreenshot')
                          : value === 'diagnostic'
                            ? t('ui.runtime.enterpriseView.artifactDiagnostic')
                            : t('ui.runtime.enterpriseView.artifactOther'),
                    },
                    {
                      title: t('ui.runtime.enterpriseView.redactionStatus'),
                      dataIndex: 'redaction',
                      width: 110,
                      render: (value: OrgArtifact['redaction']) => (
                        <Tag
                          color={
                            value === 'redacted'
                              ? 'green'
                              : value === 'pending'
                                ? 'orange'
                                : 'default'
                          }
                        >
                          {value === 'redacted'
                            ? t('ui.runtime.enterpriseView.redactionDone')
                            : value === 'pending'
                              ? t('ui.runtime.enterpriseView.redactionPending')
                              : t('ui.runtime.enterpriseView.redactionNone')}
                        </Tag>
                      ),
                    },
                    {
                      title: t('ui.runtime.enterpriseView.artifactSize'),
                      dataIndex: 'size',
                      render: (value: number) => formatBytes(value),
                    },
                    {
                      title: t('ui.runtime.enterpriseView.artifactUploadedAt'),
                      dataIndex: 'createdAt',
                      render: (value: string) => formatTime(value),
                    },
                    {
                      title: t('ui.runtime.enterpriseView.operation'),
                      key: 'actions',
                      width: 430,
                      render: (_value: unknown, artifact: OrgArtifact) => (
                        <Space size={6} wrap={false}>
                          <UiButton
                            type="button"
                            className="secondary small"
                            loading={artifactBusy === artifact.id}
                            onClick={() => void handleArtifact(artifact, false)}
                          >
                            {t('ui.runtime.enterpriseView.viewArtifact')}
                          </UiButton>
                          <UiButton
                            type="button"
                            className="secondary small"
                            loading={artifactBusy === artifact.id}
                            onClick={() => void handleArtifact(artifact, true)}
                          >
                            {t('ui.runtime.enterpriseView.saveArtifact')}
                          </UiButton>
                          <UiButton
                            type="button"
                            className="secondary small"
                            onClick={() => void openArtifactAudit(artifact)}
                          >
                            {t('ui.runtime.enterpriseView.accessLog')}
                          </UiButton>
                          {session && canManage(session.user.role) ? (
                            <>
                              <UiButton
                                type="button"
                                className="secondary small"
                                onClick={() =>
                                  void changeArtifactRedaction(
                                    artifact,
                                    artifact.redaction === 'redacted' ? 'none' : 'redacted',
                                  )
                                }
                              >
                                {artifact.redaction === 'redacted'
                                  ? t('ui.runtime.enterpriseView.markRedactionNone')
                                  : t('ui.runtime.enterpriseView.markRedacted')}
                              </UiButton>
                              <UiButton
                                type="button"
                                className="danger small"
                                onClick={() => void removeArtifact(artifact)}
                              >
                                {t('ui.runtime.enterpriseView.delete')}
                              </UiButton>
                            </>
                          ) : null}
                        </Space>
                      ),
                    },
                  ]}
                />
              ) : (
                <Empty
                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                  description={t('ui.runtime.enterpriseView.noRunArtifactsYet')}
                />
              )}
            </UiCard>
          </Space>
          <Modal
            open={Boolean(artifactPreview)}
            footer={null}
            title={artifactPreview?.filename}
            onCancel={() => setArtifactPreview(null)}
            destroyOnHidden
            width={900}
          >
            {artifactPreview ? (
              <Image src={artifactPreview.url} alt={artifactPreview.filename} />
            ) : null}
          </Modal>
          <Modal
            open={artifactAuditOpen}
            footer={null}
            title={t('ui.runtime.enterpriseView.artifactAccessLog')}
            onCancel={() => setArtifactAuditOpen(false)}
            destroyOnHidden
            width={760}
          >
            <List
              size="small"
              dataSource={artifactAudit ?? []}
              locale={{ emptyText: t('ui.runtime.enterpriseView.noAccessLogYet') }}
              renderItem={(event) => (
                <List.Item>
                  <Space wrap>
                    <Tag>{event.action}</Tag>
                    <Typography.Text>{event.actor}</Typography.Text>
                    <Typography.Text type="secondary">
                      {formatTime(event.createdAt)}
                    </Typography.Text>
                  </Space>
                </List.Item>
              )}
            />
          </Modal>
        </>
      ) : null}

      {tab === 'license' ? (
        <UiCard className="">
          <Flex align="flex-start" justify="space-between" gap={12} wrap>
            <div>
              <Typography.Title level={2}>
                {t('ui.runtime.enterpriseView.license')}
              </Typography.Title>
              <Typography.Paragraph type="secondary">
                {t('ui.runtime.enterpriseView.licenseDescription')}
              </Typography.Paragraph>
            </div>
            {license ? (
              <Tag color={license.state === 'active' ? 'green' : 'orange'}>
                {tData(STATUS_LABELS[license.state] ?? license.state)}
              </Tag>
            ) : null}
          </Flex>

          {license ? (
            <>
              <div className="license-metrics">
                <div className="license-metric">
                  <span>{t('ui.runtime.enterpriseView.plan')}</span>
                  <strong>{license.plan}</strong>
                </div>
                <div className="license-metric">
                  <span>{t('ui.runtime.enterpriseView.seats2')}</span>
                  <strong>
                    {licenseSeatUsed} / {license.seats}
                  </strong>
                </div>
                <div className="license-metric">
                  <span>{t('ui.runtime.enterpriseView.authorizedDevice')}</span>
                  <strong>
                    {t('ui.runtime.enterpriseView.devices', { value: licenseSeatUsed })}
                  </strong>
                </div>
                <div className="license-metric">
                  <span>{t('ui.runtime.enterpriseView.due')}</span>
                  <strong>{formatTime(license.expiresAt)}</strong>
                  <em
                    className={
                      licenseDaysLeft !== null && licenseDaysLeft < 0
                        ? 'license-remaining is-expired'
                        : licenseDaysLeft !== null && licenseDaysLeft <= 30
                          ? 'license-remaining is-soon'
                          : 'license-remaining'
                    }
                  >
                    {licenseDaysLeft === null
                      ? null
                      : licenseDaysLeft >= 0
                        ? t('ui.runtime.enterpriseView.remainingDays', {
                            value: licenseDaysLeft,
                          })
                        : t('ui.runtime.enterpriseView.licenseExpired')}
                  </em>
                </div>
              </div>

              <div className="license-usage">
                <div className="license-usage-head">
                  <span>{t('ui.runtime.enterpriseView.seatUsage')}</span>
                  <span>
                    {licenseSeatUsed} / {license.seats} · {licenseSeatPercent}%
                  </span>
                </div>
                <Progress
                  percent={licenseSeatPercent}
                  showInfo={false}
                  strokeColor={licenseSeatPercent >= 90 ? 'var(--warning)' : 'var(--accent)'}
                />
                <div className="license-meta">
                  <Tag>
                    {t('ui.runtime.enterpriseView.gracePeriod', { value: license.graceDays })}
                  </Tag>
                </div>
              </div>

              <Typography.Paragraph type="secondary" className="hint">
                {t('ui.runtime.enterpriseView.licenseIssuanceRenewalAndRevocationAreManagedBy')}
              </Typography.Paragraph>
            </>
          ) : (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={t('ui.runtime.enterpriseView.noLicense')}
            />
          )}
        </UiCard>
      ) : null}

      {tab === 'audit' ? (
        <UiCard className="">
          <Flex align="center" justify="space-between" gap={12} className="card-head">
            <Typography.Title level={2}>{t('ui.runtime.enterpriseView.audit')}</Typography.Title>
            <UiButton
              type="button"
              className="secondary small"
              disabled={auditExporting || !session}
              onClick={() => void exportAudit()}
            >
              {auditExporting
                ? t('ui.runtime.enterpriseView.exporting')
                : t('ui.runtime.enterpriseView.exportCsv')}
            </UiButton>
          </Flex>
          {audit.length ? (
            <Table<OrgAuditEvent>
              size="small"
              rowKey="id"
              loading={loading}
              scroll={{ x: 760 }}
              pagination={{ pageSize: 10, showSizeChanger: true, pageSizeOptions: [10, 20, 50] }}
              dataSource={[...audit].sort((left, right) =>
                right.createdAt.localeCompare(left.createdAt),
              )}
              expandable={{
                expandedRowRender: (record) => (
                  <pre className="data-preview-block">
                    {JSON.stringify(record.details ?? {}, null, 2)}
                  </pre>
                ),
              }}
              columns={[
                {
                  title: t('ui.runtime.enterpriseView.auditTime'),
                  dataIndex: 'createdAt',
                  width: 180,
                  render: (value: string) => formatTime(value),
                },
                {
                  title: t('ui.runtime.enterpriseView.auditActor'),
                  dataIndex: 'actor',
                  render: (value: string) => <Typography.Text strong>{value}</Typography.Text>,
                },
                {
                  title: t('ui.runtime.enterpriseView.auditAction'),
                  dataIndex: 'action',
                  render: (value: string) => tData(ACTION_LABELS[value] ?? value),
                },
                {
                  title: t('ui.runtime.enterpriseView.auditTarget'),
                  dataIndex: 'target',
                  render: (value: string) => <Typography.Text code>{value}</Typography.Text>,
                },
              ]}
            />
          ) : (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={t('ui.runtime.enterpriseView.thereAreNoAuditRecordsYet')}
            />
          )}
        </UiCard>
      ) : null}
    </div>
  );
}
