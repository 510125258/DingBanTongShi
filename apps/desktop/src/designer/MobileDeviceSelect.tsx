import { useCallback, useEffect, useState } from 'react';
import { Modal, Select, Typography } from 'antd';
import { invoke } from '@tauri-apps/api/core';

import { UiButton, UiInput } from '../ui/antd';
import { t } from '../i18n';
import type { VariableOption } from './model';
import { variableOptionLabel } from './VariablePicker';

export interface MobileDeviceInfo {
  serial: string;
  state: string;
  model?: string;
  product?: string;
  device?: string;
}

interface MobileDeviceSelectProps {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  variables?: VariableOption[];
}

export function MobileDeviceSelect({
  value,
  onChange,
  disabled,
  variables,
}: MobileDeviceSelectProps) {
  const [devices, setDevices] = useState<MobileDeviceInfo[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [connectOpen, setConnectOpen] = useState(false);
  const [address, setAddress] = useState('192.168.1.100:5555');
  const [connecting, setConnecting] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const list = await invoke<MobileDeviceInfo[]>('mobile_list_devices');
      setDevices(list.filter((device) => device.state === 'device'));
    } catch (cause) {
      setError(t('ui.designer.mobileDevice.loadFailed', { value: String(cause) }));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const options = [
    { value: '', label: t('ui.designer.mobileDevice.auto') },
    ...(variables ?? []).map((option) => ({
      value: `{{${option.name}}}`,
      label: variableOptionLabel(option, true),
    })),
    ...devices.map((device) => ({
      value: device.serial,
      label: `${device.model || device.product || device.serial}（${device.serial}）`,
    })),
  ];
  if (value && !options.some((option) => option.value === value)) {
    options.push({
      value,
      label: value.startsWith('{{')
        ? value
        : `${value}（${t('ui.designer.mobileDevice.offline')}）`,
    });
  }

  async function connect(): Promise<void> {
    const target = address.trim();
    if (!target) return;
    setConnecting(true);
    setError('');
    try {
      const result = await invoke<string>('mobile_connect_device', { address: target });
      if (/failed|unable|cannot/i.test(result)) {
        setError(t('ui.designer.mobileDevice.connectFailed', { value: result }));
        return;
      }
      await refresh();
      onChange(target);
      setConnectOpen(false);
    } catch (cause) {
      setError(t('ui.designer.mobileDevice.connectFailed', { value: String(cause) }));
    } finally {
      setConnecting(false);
    }
  }

  return (
    <div className="mobile-device-select">
      <Select
        value={value}
        onChange={onChange}
        options={options}
        loading={loading}
        disabled={disabled}
        showSearch
        optionFilterProp="label"
      />
      <div className="mobile-device-actions">
        <UiButton
          type="button"
          className="secondary"
          disabled={disabled}
          onClick={() => void refresh()}
        >
          {t('ui.designer.mobileDevice.refresh')}
        </UiButton>
        <UiButton
          type="button"
          className="secondary"
          disabled={disabled}
          onClick={() => setConnectOpen(true)}
        >
          {t('ui.designer.mobileDevice.wireless')}
        </UiButton>
      </div>
      {error ? <Typography.Text type="danger">{error}</Typography.Text> : null}
      <Modal
        open={connectOpen}
        title={t('ui.designer.mobileDevice.wirelessTitle')}
        okText={t('ui.designer.mobileDevice.connect')}
        cancelText={t('ui.designer.mobileDevice.cancel')}
        confirmLoading={connecting}
        onOk={() => void connect()}
        onCancel={() => setConnectOpen(false)}
      >
        <Typography.Paragraph type="secondary">
          {t('ui.designer.mobileDevice.wirelessHint')}
        </Typography.Paragraph>
        <UiInput
          className="text-input"
          value={address}
          onChange={(event) => setAddress(event.target.value)}
          placeholder="192.168.1.100:5555"
        />
      </Modal>
    </div>
  );
}
