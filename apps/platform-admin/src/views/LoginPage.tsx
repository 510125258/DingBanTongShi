import { useState } from 'react';
import { Alert, Button, Card, Form, Input, Space, Typography } from 'antd';
import { LockOutlined, MailOutlined, SafetyOutlined } from '@ant-design/icons';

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
  const [mfaRequired, setMfaRequired] = useState(false);
  const demoMode = import.meta.env.DEV || import.meta.env.VITE_DEMO_ACCOUNTS === '1';
  const demoDefaults = demoMode
    ? { email: 'admin@dingbantongshi.dev', password: 'DingBanTongShi!2026' }
    : {};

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

  return (
    <div className="admin-login">
      <Card className="admin-login-card">
        <div className="admin-login-logo">
          <BrandMark size={52} />
        </div>
        <Space orientation="vertical" size={4} className="admin-login-brand">
          <Typography.Title level={3}>顶班同事 · 平台运营后台</Typography.Title>
          <Typography.Text type="secondary">仅顶班同事平台方内部使用。</Typography.Text>
        </Space>

        {error ? <Alert type="error" showIcon title={error} className="admin-login-alert" /> : null}
        {demoMode ? (
          <Alert
            type="info"
            showIcon
            title="开发演示账号"
            description="admin@dingbantongshi.dev / DingBanTongShi!2026"
            className="admin-login-alert"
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
            label="平台账号"
            name="email"
            rules={[{ required: true, type: 'email', message: '请填写平台账号邮箱' }]}
          >
            <Input prefix={<MailOutlined />} placeholder="admin@dingbantongshi.dev" />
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
          <Button type="primary" htmlType="submit" block loading={busy}>
            登录
          </Button>
        </Form>
      </Card>
    </div>
  );
}
