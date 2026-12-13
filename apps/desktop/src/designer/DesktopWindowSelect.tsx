import { useEffect, useState } from 'react';
import { Input, Select } from 'antd';
import { invoke } from '@tauri-apps/api/core';

import { t } from '../i18n';

interface DesktopWindow {
  title?: string;
  process_id?: number;
}

interface DesktopWindowSelectProps {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  variables?: string[];
}

export function DesktopWindowSelect({
  id,
  value,
  onChange,
  placeholder,
  variables,
}: DesktopWindowSelectProps) {
  const [windows, setWindows] = useState<DesktopWindow[]>([]);
  const [loading, setLoading] = useState(false);

  async function refresh(): Promise<void> {
    setLoading(true);
    try {
      const list = await invoke<DesktopWindow[]>('list_desktop_windows');
      setWindows(list.filter((item) => (item.title ?? '').trim().length > 0));
    } catch {
      setWindows([]);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  const processId = value.startsWith('process:') ? value.slice('process:'.length) : '';

  return (
    <div className="desktop-window-select">
      <Select
        id={id}
        value={processId ? undefined : value || undefined}
        onChange={(next) => onChange(next ?? '')}
        placeholder={placeholder}
        showSearch
        allowClear
        loading={loading}
        optionFilterProp="label"
        onOpenChange={(open) => {
          if (open) void refresh();
        }}
        options={[
          ...(variables ?? []).map((name) => ({
            value: `{{${name}}}`,
            label: `${t('ui.designer.desktopWindowSelect.variable')} {{${name}}}`,
          })),
          ...windows.map((item) => ({
            value: item.title ?? '',
            label: `${item.title}（${item.process_id}）`,
          })),
          ...(value &&
          !processId &&
          !variables?.includes(value) &&
          !windows.some((item) => item.title === value)
            ? [{ value, label: value }]
            : []),
        ]}
      />
      <Input
        size="small"
        inputMode="numeric"
        value={processId}
        placeholder={t('ui.designer.desktopWindowSelect.processIdPlaceholder')}
        onChange={(event) => {
          const next = event.target.value.replace(/[^0-9]/g, '');
          onChange(next ? `process:${next}` : '');
        }}
      />
      <small className="desktop-window-hint">{t('ui.designer.desktopWindowSelect.hint')}</small>
    </div>
  );
}
