import { useCallback, useMemo, useState } from 'react';
import { DownOutlined } from '@ant-design/icons';
import { invoke } from '@tauri-apps/api/core';
import { Select } from 'antd';

import { UiButton } from '../ui/antd';
import { t } from '../i18n';
import { AppPickerModal, type PickerApp } from './AppPickerModal';
import type { VariableOption } from './model';
import { variableOptionLabel } from './VariablePicker';

interface DesktopApp {
  name: string;
  path: string;
}

interface DesktopAppSelectProps {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  variables?: VariableOption[];
}

function fileName(path: string): string {
  return (
    path
      .split(/[\\/]/)
      .pop()
      ?.replace(/\.lnk$/i, '') ?? path
  );
}

export async function loadDesktopApps(): Promise<PickerApp[]> {
  const list = await invoke<DesktopApp[]>('desktop_list_apps');
  const icons: Record<string, string> = {};
  for (let index = 0; index < list.length; index += 40) {
    const chunk = list.slice(index, index + 40).map((app) => app.path);
    try {
      Object.assign(
        icons,
        await invoke<Record<string, string>>('desktop_app_icons', { paths: chunk }),
      );
    } catch {
      // Missing icons fall back to the app initial.
    }
  }
  return list.map((app) => ({
    id: app.path,
    name: app.name,
    subtitle: app.path,
    icon: icons[app.path],
  }));
}

export function DesktopAppSelect({ value, onChange, disabled, variables }: DesktopAppSelectProps) {
  const [open, setOpen] = useState(false);
  const [apps, setApps] = useState<PickerApp[]>([]);
  const [loading, setLoading] = useState(false);

  const loadApps = useCallback(async (): Promise<PickerApp[]> => {
    setLoading(true);
    try {
      const mapped = await loadDesktopApps();
      setApps(mapped);
      return mapped;
    } finally {
      setLoading(false);
    }
  }, []);

  const selected = useMemo(() => apps.find((app) => app.id === value), [apps, value]);

  return (
    <>
      <div className="desktop-app-select-row">
        <UiButton
          type="button"
          block
          className="secondary desktop-app-select"
          disabled={disabled || loading}
          onClick={() => setOpen(true)}
        >
          <span className="desktop-app-select-label">
            {selected?.icon ? <img src={selected.icon} alt="" width={18} height={18} /> : null}
            <span>
              {selected?.name ??
                (value ? fileName(value) : t('ui.designer.desktopApp.placeholder'))}
            </span>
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
        title={t('ui.designer.desktopApp.modalTitle')}
        loadApps={loadApps}
        selectedId={value}
        onSelect={(app) => {
          onChange(app.id);
          setOpen(false);
        }}
        onClose={() => setOpen(false)}
      />
    </>
  );
}
