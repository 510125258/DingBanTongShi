import { useCallback, useMemo, useState } from 'react';
import { DownOutlined } from '@ant-design/icons';
import { invoke } from '@tauri-apps/api/core';
import { Select } from 'antd';

import { UiButton } from '../ui/antd';
import { t } from '../i18n';
import { AppPickerModal, type PickerApp } from './AppPickerModal';
import type { VariableOption } from './model';
import { variableOptionLabel } from './VariablePicker';

interface MobileApp {
  package: string;
  label: string;
  icon?: string;
}

interface MobileCatalog {
  source: 'catalog' | 'packages';
  apps: MobileApp[];
}

interface MobileAppSelectProps {
  value: string;
  onChange: (value: string) => void;
  device?: string;
  disabled?: boolean;
  variables?: VariableOption[];
}

export async function loadMobileApps(
  device?: string,
): Promise<{ apps: PickerApp[]; notice?: string }> {
  try {
    const catalog = await invoke<MobileCatalog>('mobile_app_catalog', {
      device: device?.trim() || null,
    });
    return {
      apps: catalog.apps.map((app) => ({
        id: app.package,
        name: app.label || app.package,
        subtitle: app.package,
        icon: app.icon,
      })),
      notice: catalog.source === 'packages' ? t('ui.designer.mobileApp.packageOnly') : undefined,
    };
  } catch (cause) {
    const message = String(cause);
    throw new Error(
      message.includes('multiple devices')
        ? t('ui.designer.mobileApp.selectDeviceFirst')
        : t('ui.designer.mobileApp.loadFailed', { value: message }),
      { cause },
    );
  }
}

export function MobileAppSelect({
  value,
  onChange,
  device,
  disabled,
  variables,
}: MobileAppSelectProps) {
  const [open, setOpen] = useState(false);
  const [apps, setApps] = useState<MobileApp[]>([]);
  const [notice, setNotice] = useState('');

  const loadApps = useCallback(async (): Promise<PickerApp[]> => {
    const result = await loadMobileApps(device);
    setApps(
      result.apps.map((app) => ({
        package: app.id,
        label: app.name,
        icon: app.icon,
      })),
    );
    setNotice(result.notice ?? '');
    return result.apps;
  }, [device]);

  const selected = useMemo(() => apps.find((app) => app.package === value), [apps, value]);

  return (
    <>
      <div className="desktop-app-select-row">
        <UiButton
          type="button"
          block
          className="secondary desktop-app-select mobile-app-select"
          disabled={disabled}
          onClick={() => setOpen(true)}
        >
          <span className="desktop-app-select-label">
            {selected?.icon ? <img src={selected.icon} alt="" width={18} height={18} /> : null}
            <span>{selected?.label || value || t('ui.designer.mobileApp.placeholder')}</span>
          </span>
          <DownOutlined />
        </UiButton>
        {(variables ?? []).length > 0 ? (
          <Select
            allowClear
            showSearch
            value={value.startsWith('{{') ? value : undefined}
            options={(variables ?? []).map((option) => ({
              value: `{{${option.name}}}`,
              label: variableOptionLabel(option, true),
            }))}
            onChange={(next) => onChange(next ?? '')}
            placeholder={t('ui.designer.appVariable.placeholder')}
            optionFilterProp="label"
            style={{ flex: '0 0 150px' }}
          />
        ) : null}
      </div>
      <AppPickerModal
        open={open}
        title={t('ui.designer.mobileApp.modalTitle')}
        loadApps={loadApps}
        selectedId={value}
        notice={notice}
        onSelect={(app) => {
          onChange(app.id);
          setOpen(false);
        }}
        onClose={() => setOpen(false)}
      />
    </>
  );
}
