import { Alert, Flex, Form, List, Popconfirm, Tag, Typography } from 'antd';
import { UiButton, UiCard, UiInput } from '../ui/antd';
import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { t } from '../i18n';

interface CredentialSummary {
  name: string;
  updatedAt: string;
  expiresAt?: string | null;
}

function expiryInfo(expiresAt?: string | null): {
  status: 'none' | 'valid' | 'soon' | 'expired';
  days: number;
} {
  if (!expiresAt) return { status: 'none', days: 0 };
  const target = new Date(`${expiresAt}T23:59:59`).getTime();
  if (!Number.isFinite(target)) return { status: 'none', days: 0 };
  const days = Math.ceil((target - Date.now()) / 86_400_000);
  if (days < 0) return { status: 'expired', days };
  if (days <= 14) return { status: 'soon', days };
  return { status: 'valid', days };
}

export function CredentialVault() {
  const [credentials, setCredentials] = useState<CredentialSummary[]>([]);
  const [name, setName] = useState('');
  const [secret, setSecret] = useState('');
  const [expiresAt, setExpiresAt] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function refresh(): Promise<void> {
    try {
      const list = await invoke<CredentialSummary[]>('list_credentials');
      setCredentials(list);
      setError('');
    } catch (cause) {
      setError(
        t('ui.runtime.credentialVault.unableToReadLocalCredentialStore', { value: String(cause) }),
      );
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  async function save(): Promise<void> {
    if (!name.trim() || !secret) {
      setError(t('ui.runtime.credentialVault.pleaseFillInNameAndPassword'));
      return;
    }
    setBusy(true);
    try {
      await invoke('save_credential', {
        name: name.trim(),
        secret,
        expiresAt: expiresAt || null,
      });
      setSecret('');
      setName('');
      setExpiresAt('');
      setMessage(t('ui.runtime.credentialVault.savedEncryptedWithWindowsUserKey'));
      setError('');
      await refresh();
    } catch (cause) {
      setError(t('ui.runtime.credentialVault.saveFailed', { value: String(cause) }));
    } finally {
      setBusy(false);
    }
  }

  async function remove(credentialName: string): Promise<void> {
    try {
      await invoke('delete_credential', { name: credentialName });
      setMessage(t('ui.runtime.credentialVault.deleted'));
      await refresh();
    } catch (cause) {
      setError(t('ui.runtime.credentialVault.deleteFailed', { value: String(cause) }));
    }
  }

  async function test(credentialName: string): Promise<void> {
    try {
      const result = await invoke<string>('test_credential', { name: credentialName });
      setMessage(`「${credentialName}」${result}`);
      setError('');
    } catch (cause) {
      setError(t('ui.runtime.credentialVault.testFailed', { value: String(cause) }));
    }
  }

  return (
    <UiCard className="span-2 vault-card">
      <Flex align="center" justify="space-between" gap={12} className="card-head">
        <Typography.Title level={2}>
          {t('ui.runtime.credentialVault.credentialVault')}
        </Typography.Title>
        <Tag>{t('ui.runtime.credentialVault.thisMachineOnly')}</Tag>
      </Flex>
      <Typography.Paragraph type="secondary">
        {t('ui.runtime.credentialVault.encryptedAndStoredUsingTheCurrentWindowsUser')}
      </Typography.Paragraph>

      {message ? <Alert type="success" showIcon title={message} /> : null}
      {error ? <Alert type="error" showIcon title={error} /> : null}
      {credentials.some((credential) => {
        const status = expiryInfo(credential.expiresAt).status;
        return status === 'expired' || status === 'soon';
      }) ? (
        <Alert
          type="warning"
          showIcon
          title={t('ui.runtime.credentialVault.expiringCredentials')}
          description={credentials
            .filter((credential) => {
              const status = expiryInfo(credential.expiresAt).status;
              return status === 'expired' || status === 'soon';
            })
            .map((credential) => {
              const info = expiryInfo(credential.expiresAt);
              return info.status === 'expired'
                ? t('ui.runtime.credentialVault.credentialExpired', {
                    name: credential.name,
                  })
                : t('ui.runtime.credentialVault.credentialExpiringInDays', {
                    name: credential.name,
                    days: info.days,
                  });
            })
            .join('；')}
        />
      ) : null}

      <Form layout="vertical">
        <div className="settings-field-grid">
          <Form.Item label={t('ui.runtime.credentialVault.certificateName')}>
            <UiInput
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder={t(
                'ui.runtime.credentialVault.certificateNameForExampleBankMainAccountNumber',
              )}
              aria-label={t('ui.runtime.credentialVault.certificateName')}
            />
          </Form.Item>
          <Form.Item label={t('ui.runtime.credentialVault.voucherPassword')}>
            <UiInput
              type="password"
              value={secret}
              onChange={(event) => setSecret(event.target.value)}
              placeholder={t('ui.runtime.credentialVault.passwordOrAuthorizationCode')}
              aria-label={t('ui.runtime.credentialVault.voucherPassword')}
              autoComplete="new-password"
            />
          </Form.Item>
          <Form.Item label={t('ui.runtime.credentialVault.expiresAt')}>
            <UiInput
              type="date"
              value={expiresAt}
              onChange={(event) => setExpiresAt(event.target.value)}
              aria-label={t('ui.runtime.credentialVault.expiresAt')}
            />
          </Form.Item>
        </div>
        <div className="settings-actions">
          <UiButton type="button" className="primary" onClick={() => void save()} disabled={busy}>
            {busy
              ? t('ui.runtime.credentialVault.saving')
              : t('ui.runtime.credentialVault.saveCredential')}
          </UiButton>
        </div>
      </Form>

      <Typography.Title level={3} className="panel-block-title">
        {t('ui.runtime.credentialVault.savedCredentials')}
      </Typography.Title>
      {credentials.length === 0 ? (
        <Typography.Text type="secondary">
          {t('ui.runtime.credentialVault.noVoucherYetTasksThatRequireLoginCan')}
        </Typography.Text>
      ) : (
        <List
          size="small"
          dataSource={credentials}
          renderItem={(credential) => (
            <List.Item
              actions={[
                <UiButton
                  key="rotate"
                  type="button"
                  className="secondary small"
                  onClick={() => {
                    setName(credential.name);
                    setExpiresAt(credential.expiresAt ?? '');
                    setMessage(
                      t('ui.runtime.credentialVault.rotationHint', { name: credential.name }),
                    );
                  }}
                >
                  {t('ui.runtime.credentialVault.rotate')}
                </UiButton>,
                <UiButton
                  key="test"
                  type="button"
                  className="secondary small"
                  onClick={() => void test(credential.name)}
                >
                  {t('ui.runtime.credentialVault.testDecryption')}
                </UiButton>,
                <Popconfirm
                  key="delete"
                  title={t('ui.runtime.credentialVault.deleteCredential', {
                    name: credential.name,
                  })}
                  okText={t('ui.runtime.credentialVault.delete')}
                  cancelText={t('ui.runtime.credentialVault.cancel')}
                  okButtonProps={{ danger: true }}
                  onConfirm={() => void remove(credential.name)}
                >
                  <UiButton type="button" className="danger small">
                    {t('ui.runtime.credentialVault.delete')}
                  </UiButton>
                </Popconfirm>,
              ]}
            >
              <List.Item.Meta
                title={
                  <Flex align="center" gap={8} wrap>
                    <span>{credential.name}</span>
                    {(() => {
                      const info = expiryInfo(credential.expiresAt);
                      if (info.status === 'expired') {
                        return <Tag color="red">{t('ui.runtime.credentialVault.expiredTag')}</Tag>;
                      }
                      if (info.status === 'soon') {
                        return (
                          <Tag color="orange">
                            {t('ui.runtime.credentialVault.expiringTag', { days: info.days })}
                          </Tag>
                        );
                      }
                      if (info.status === 'valid' && credential.expiresAt) {
                        return (
                          <Tag color="green">
                            {t('ui.runtime.credentialVault.validUntil', {
                              value: credential.expiresAt,
                            })}
                          </Tag>
                        );
                      }
                      return null;
                    })()}
                  </Flex>
                }
                description={t('ui.runtime.credentialVault.updated', {
                  value: new Date(credential.updatedAt).toLocaleString('zh-CN'),
                })}
              />
            </List.Item>
          )}
        />
      )}
    </UiCard>
  );
}
