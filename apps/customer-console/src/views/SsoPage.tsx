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
  Switch,
  Tag,
  Typography,
} from 'antd';
import { ReloadOutlined } from '@ant-design/icons';

import {
  fetchScim,
  fetchSso,
  issueScimToken,
  revokeScimToken,
  saveSso,
  type OrgScimStatus,
  type OrgSsoConfig,
} from '../api';

interface SsoFormValues {
  enabled: boolean;
  issuer: string;
  clientId: string;
  clientSecret?: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  userinfoEndpoint: string;
  scopes: string;
  allowedDomains: string;
  defaultRole: string;
  autoCreateUsers: boolean;
}

export function SsoPage() {
  const { message, modal } = AntdApp.useApp();
  const [config, setConfig] = useState<OrgSsoConfig | null>(null);
  const [scim, setScim] = useState<OrgScimStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [scimBusy, setScimBusy] = useState(false);
  const [error, setError] = useState('');
  const [token, setToken] = useState('');
  const [form] = Form.useForm<SsoFormValues>();
  const baseUrl = window.location.origin;

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [nextConfig, nextScim] = await Promise.all([fetchSso(), fetchScim()]);
      setConfig(nextConfig);
      setScim(nextScim);
      form.setFieldsValue({
        enabled: nextConfig?.enabled ?? false,
        issuer: nextConfig?.issuer ?? '',
        clientId: nextConfig?.clientId ?? '',
        clientSecret: '',
        authorizationEndpoint: nextConfig?.authorizationEndpoint ?? '',
        tokenEndpoint: nextConfig?.tokenEndpoint ?? '',
        userinfoEndpoint: nextConfig?.userinfoEndpoint ?? '',
        scopes: nextConfig?.scopes ?? 'openid email profile',
        allowedDomains: (nextConfig?.allowedDomains ?? []).join(', '),
        defaultRole: nextConfig?.defaultRole ?? 'member',
        autoCreateUsers: nextConfig?.autoCreateUsers ?? true,
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
    }
  }, [form]);

  useEffect(() => {
    void load();
  }, [load]);

  async function save(values: SsoFormValues): Promise<void> {
    setSaving(true);
    setError('');
    try {
      const next = await saveSso({
        enabled: values.enabled,
        issuer: values.issuer.trim(),
        clientId: values.clientId.trim(),
        ...(values.clientSecret?.trim() ? { clientSecret: values.clientSecret.trim() } : {}),
        authorizationEndpoint: values.authorizationEndpoint.trim(),
        tokenEndpoint: values.tokenEndpoint.trim(),
        userinfoEndpoint: values.userinfoEndpoint.trim(),
        scopes: values.scopes.trim(),
        allowedDomains: values.allowedDomains
          .split(/[,，]/)
          .map((item) => item.trim())
          .filter(Boolean),
        defaultRole: values.defaultRole,
        autoCreateUsers: values.autoCreateUsers,
      });
      setConfig(next);
      form.setFieldValue('clientSecret', '');
      message.success('SSO 配置已保存');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSaving(false);
    }
  }

  async function issueToken(): Promise<void> {
    setScimBusy(true);
    try {
      const result = await issueScimToken();
      setToken(result.token);
      setScim(await fetchScim());
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setScimBusy(false);
    }
  }

  function revokeToken(): void {
    modal.confirm({
      title: '撤销 SCIM Token？',
      content: '撤销后身份提供商将无法继续同步成员。',
      okText: '撤销',
      cancelText: '取消',
      okButtonProps: { danger: true },
      onOk: async () => {
        setScimBusy(true);
        try {
          await revokeScimToken();
          setToken('');
          setScim(await fetchScim());
          message.success('SCIM Token 已撤销');
        } catch (cause) {
          message.error(cause instanceof Error ? cause.message : String(cause));
        } finally {
          setScimBusy(false);
        }
      },
    });
  }

  return (
    <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
      <Flex align="flex-start" justify="space-between" gap={16} wrap>
        <div>
          <Typography.Title level={3} style={{ margin: 0 }}>
            单点登录
          </Typography.Title>
          <Typography.Text type="secondary">
            配置 OIDC 企业身份提供商，并通过 SCIM 自动开通成员。
          </Typography.Text>
        </div>
        <Space>
          <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void load()}>
            刷新
          </Button>
          <Tag color={config?.enabled ? 'green' : 'default'}>
            {config?.enabled ? '已启用' : '未启用'}
          </Tag>
        </Space>
      </Flex>

      {error ? <Alert type="error" showIcon title={error} /> : null}

      <Card title="OIDC 配置">
        <Form<SsoFormValues>
          form={form}
          layout="vertical"
          requiredMark="optional"
          onFinish={(values) => void save(values)}
        >
          <div className="console-toggle-row">
            <div>
              <strong>启用 SSO</strong>
              <span>开启后，企业成员可通过身份提供商登录。</span>
            </div>
            <Form.Item name="enabled" valuePropName="checked" noStyle>
              <Switch />
            </Form.Item>
          </div>

          <div className="console-field-grid">
            <Form.Item label="Issuer" name="issuer">
              <Input placeholder="https://idp.example.com" />
            </Form.Item>
            <Form.Item label="Client ID" name="clientId">
              <Input placeholder="dingbantongshi-client" />
            </Form.Item>
            <Form.Item label="Client Secret" name="clientSecret">
              <Input.Password
                autoComplete="new-password"
                placeholder={
                  config?.hasClientSecret ? '已配置，留空保持不变' : '填写 OIDC Client Secret'
                }
              />
            </Form.Item>
          </div>

          <div className="console-field-grid">
            <Form.Item label="授权地址" name="authorizationEndpoint">
              <Input placeholder="https://idp.example.com/oauth/authorize" />
            </Form.Item>
            <Form.Item label="Token 地址" name="tokenEndpoint">
              <Input placeholder="https://idp.example.com/oauth/token" />
            </Form.Item>
            <Form.Item label="UserInfo 地址" name="userinfoEndpoint">
              <Input placeholder="https://idp.example.com/oauth/userinfo" />
            </Form.Item>
          </div>

          <div className="console-field-grid">
            <Form.Item label="Scopes" name="scopes">
              <Input placeholder="openid email profile" />
            </Form.Item>
            <Form.Item label="允许的邮箱域名（逗号分隔）" name="allowedDomains">
              <Input placeholder="example.com, company.com" />
            </Form.Item>
            <Form.Item label="首次登录默认角色" name="defaultRole">
              <Select
                options={[
                  { value: 'member', label: '成员' },
                  { value: 'admin', label: '企业管理员' },
                  { value: 'consultant', label: '顾问' },
                  { value: 'viewer', label: '只读' },
                ]}
              />
            </Form.Item>
          </div>

          <div className="console-toggle-row">
            <div>
              <strong>自动创建用户</strong>
              <span>首次 SSO 登录时自动创建成员账号。</span>
            </div>
            <Form.Item name="autoCreateUsers" valuePropName="checked" noStyle>
              <Switch />
            </Form.Item>
          </div>

          <Flex justify="flex-end" style={{ marginTop: 16 }}>
            <Button type="primary" htmlType="submit" loading={saving}>
              保存 SSO 配置
            </Button>
          </Flex>
        </Form>
      </Card>

      <Card
        title="接入信息"
        extra={config?.hasClientSecret ? <Tag color="green">密钥已配置</Tag> : null}
      >
        <Space orientation="vertical" size={8} style={{ width: '100%' }}>
          <div className="console-endpoint-row">
            <span>回调地址</span>
            <code>{baseUrl}/v1/auth/sso/callback</code>
          </div>
          <div className="console-endpoint-row">
            <span>Web 控制台</span>
            <code>{baseUrl}/console/</code>
          </div>
          {config?.updatedAt ? (
            <Typography.Text type="secondary">
              最近更新：{new Date(config.updatedAt).toLocaleString('zh-CN')}（{config.updatedBy}）
            </Typography.Text>
          ) : null}
        </Space>
      </Card>

      <Card
        title="SCIM 自动开通"
        extra={
          <Tag color={scim?.enabled ? 'green' : 'default'}>
            {scim?.enabled ? '已启用' : '未启用'}
          </Tag>
        }
      >
        <Space orientation="vertical" size={12} style={{ width: '100%' }}>
          <Typography.Text type="secondary">
            使用 SCIM 2.0 让身份提供商创建、停用和更新成员。
          </Typography.Text>
          <div className="console-endpoint-row">
            <span>SCIM Base URL</span>
            <code>{scim?.endpoint ?? `${baseUrl}/scim/v2`}</code>
          </div>
          <div className="console-endpoint-row">
            <span>认证方式</span>
            <code>Authorization: Bearer &lt;SCIM token&gt;</code>
          </div>
          {scim?.enabled ? (
            <Typography.Text type="secondary">
              最近生成：{scim.createdAt ?? '—'} · {scim.createdBy ?? '—'}
            </Typography.Text>
          ) : null}
          <Space wrap>
            <Button type="primary" loading={scimBusy} onClick={() => void issueToken()}>
              {scim?.enabled ? '重新生成 Token' : '生成 SCIM Token'}
            </Button>
            {scim?.enabled ? (
              <Button danger loading={scimBusy} onClick={revokeToken}>
                撤销 Token
              </Button>
            ) : null}
          </Space>
        </Space>
      </Card>

      <Modal
        open={token !== ''}
        title="SCIM Token 仅显示一次"
        okText="我已保存"
        onOk={() => setToken('')}
        onCancel={() => setToken('')}
      >
        <Alert
          type="warning"
          showIcon
          title="请把 Token 粘贴到身份提供商的自动开通配置中。"
          description={
            <Typography.Paragraph copyable={{ text: token }} code style={{ margin: 0 }}>
              {token}
            </Typography.Paragraph>
          }
        />
      </Modal>
    </Space>
  );
}
