import { useState } from 'react';
import { Alert, Button, Card, Form, Input, Space, Typography } from 'antd';
import { LockOutlined, MailOutlined, SafetyOutlined } from '@ant-design/icons';

import { startSso } from '../api';
import { BrandMark } from '../BrandMark';

interface LoginValues {
  baseUrl: string;
  email: string;
  password: string;
  totpCode?: string;
}

export function LoginPage({
  onLogin,
}: {
  onLogin: (
    baseUrl: string,
    email: string,
    password: string,
    totpCode?: string,
  ) => Promise<{ mfaRequired: boolean }>;
}) {
  const [form] = Form.useForm<LoginValues>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [ssoBusy, setSsoBusy] = useState(false);
  const [mfaRequired, setMfaRequired] = useState(false);
  const demoMode = import.meta.env.DEV || import.meta.env.VITE_DEMO_ACCOUNTS === '1';
  const demoDefaults = demoMode ? { email: 'owner@yunfan.example', password: 'Yunfan!2026' } : {};

  async function submit(values: LoginValues): Promise<void> {
    setBusy(true);
    setError('');
    try {
      const result = await onLogin(
        values.baseUrl,
        values.email.trim(),
        values.password,
        values.totpCode?.trim(),
      );
      if (result.mfaRequired) {
        setMfaRequired(true);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }

  async function ssoLogin(): Promise<void> {
    const values = form.getFieldsValue();
    if (!values.baseUrl?.trim() || !values.email?.trim()) {
      setError('请先填写云端地址和企业邮箱。');
      return;
    }
    setSsoBusy(true);
    setError('');
    try {
      window.location.href = await startSso(values.baseUrl, values.email.trim());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setSsoBusy(false);
    }
  }

  return (
    <div className="console-login">
      <Card className="console-login-card">
        <div className="console-login-logo">
          <BrandMark size={52} />
        </div>
        <Space orientation="vertical" size={4} className="console-login-brand">
          <Typography.Title level={3}>顶班同事 · 企业控制台</Typography.Title>
          <Typography.Text type="secondary">管理工作队列、机器人、成员与云端服务。</Typography.Text>
        </Space>

        {error ? (
          <Alert type="error" showIcon title={error} className="console-login-alert" />
        ) : null}
        {demoMode ? (
          <Alert
            type="info"
            showIcon
            title="开发演示账号"
            description="Owner：owner@yunfan.example / Yunfan!2026；成员：member@yunfan.example / Member!2026"
            className="console-login-alert"
          />
        ) : null}

        <Form<LoginValues>
          form={form}
          layout="vertical"
          requiredMark={false}
          initialValues={{ baseUrl: window.location.origin, ...demoDefaults }}
          onFinish={(values) => void submit(values)}
        >
          <Form.Item
            label="云端地址"
            name="baseUrl"
            rules={[{ required: true, message: '请填写云端地址' }]}
          >
            <Input placeholder="https://cloud.dingbantongshi.example" />
          </Form.Item>
          <Form.Item
            label="企业账号"
            name="email"
            rules={[{ required: true, type: 'email', message: '请填写企业邮箱' }]}
          >
            <Input prefix={<MailOutlined />} placeholder="owner@example.com" />
          </Form.Item>
          <Form.Item
            label="密码"
            name="password"
            rules={[{ required: true, message: '请填写密码' }]}
          >
            <Input.Password prefix={<LockOutlined />} autoComplete="current-password" />
          </Form.Item>
          {mfaRequired ? (
            <Form.Item
              label="动态验证码"
              name="totpCode"
              rules={[{ required: true, message: '请输入 6 位动态验证码' }]}
            >
              <Input
                prefix={<SafetyOutlined />}
                maxLength={6}
                inputMode="numeric"
                autoComplete="one-time-code"
                placeholder="000000"
              />
            </Form.Item>
          ) : null}
          <Space orientation="vertical" size={8} style={{ width: '100%' }}>
            <Button type="primary" htmlType="submit" block loading={busy}>
              登录
            </Button>
            <Button block loading={ssoBusy} onClick={() => void ssoLogin()}>
              企业 SSO 登录
            </Button>
          </Space>
        </Form>
      </Card>
    </div>
  );
}
