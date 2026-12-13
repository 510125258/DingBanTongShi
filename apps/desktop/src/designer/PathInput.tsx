import { useState } from 'react';
import { Dropdown } from 'antd';
import { FolderOpenOutlined } from '@ant-design/icons';
import { invoke } from '@tauri-apps/api/core';

import { UiButton, UiTextArea } from '../ui/antd';
import { t } from '../i18n';
import type { PathPickerKind } from '@dingbantongshi/business-actions';

interface PathInputProps {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  kind: PathPickerKind;
  title?: string;
  placeholder?: string;
  multiple?: boolean;
}

type DialogKind = 'file' | 'folder' | 'save';

export function PathInput({
  id,
  value,
  onChange,
  kind,
  title,
  placeholder,
  multiple,
}: PathInputProps) {
  const [busy, setBusy] = useState(false);

  async function choose(dialog: DialogKind): Promise<void> {
    setBusy(true);
    try {
      const dialogTitle = title
        ? `${t('ui.designer.pathInput.pickTitle')} · ${title}`
        : t('ui.designer.pathInput.pickTitle');
      if (multiple && dialog === 'file') {
        const picked = await invoke<string[]>('pick_files', { title: dialogTitle });
        if (picked.length > 0) onChange(picked.join(', '));
        return;
      }
      const picked =
        dialog === 'folder'
          ? await invoke<string | null>('pick_folder', { title: dialogTitle })
          : dialog === 'save'
            ? await invoke<string | null>('pick_save_path', {
                defaultName: defaultFileName(value),
                title: dialogTitle,
              })
            : await invoke<string | null>('pick_file', { title: dialogTitle });
      if (picked) onChange(picked);
    } catch {
      // Cancelled dialogs and unavailable pickers keep the current value.
    } finally {
      setBusy(false);
    }
  }

  const direct: DialogKind = kind === 'folder' ? 'folder' : kind === 'save' ? 'save' : 'file';
  const button = (
    <UiButton
      className="secondary path-input-choose"
      icon={<FolderOpenOutlined />}
      loading={busy}
      onClick={kind === 'any' ? undefined : () => void choose(direct)}
    >
      {t('ui.designer.pathInput.choose')}
    </UiButton>
  );

  return (
    <div className="path-input">
      <UiTextArea
        id={id}
        className="text-input textarea"
        rows={1}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        style={{ flex: 1, minWidth: 0 }}
      />
      {kind === 'any' ? (
        <Dropdown
          disabled={busy}
          trigger={['click']}
          menu={{
            items: [
              { key: 'file', label: t('ui.designer.pathInput.chooseFile') },
              { key: 'folder', label: t('ui.designer.pathInput.chooseFolder') },
            ],
            onClick: ({ key }) => void choose(key === 'folder' ? 'folder' : 'file'),
          }}
        >
          {button}
        </Dropdown>
      ) : (
        button
      )}
    </div>
  );
}

function defaultFileName(value: string): string | undefined {
  if (!value || value.includes('{{')) return undefined;
  return value.split(/[\\/]/).pop() || undefined;
}
