import { Select } from 'antd';

import { UiTextArea } from '../ui/antd';
import { t } from '../i18n';

interface StorageState {
  scope: 'local' | 'session';
  key: string;
  value: string;
  path: string;
}

function parseStorage(value: string, action: string): StorageState {
  if (action === 'export') {
    return { scope: 'local', key: '', value: '', path: value };
  }
  const [scopeText = 'local', key = '', storageValue = ''] = value.split('|');
  return {
    scope: scopeText.trim() === 'session' ? 'session' : 'local',
    key,
    value: storageValue,
    path: '',
  };
}

export function serializeStorage(state: StorageState, action: string): string {
  if (action === 'export') return state.path.trim();
  return `${state.scope}|${state.key.trim()}|${state.value}`;
}

interface BrowserStorageInputProps {
  value: string;
  action: string;
  onChange: (value: string) => void;
}

export function BrowserStorageInput({ value, action, onChange }: BrowserStorageInputProps) {
  const state = parseStorage(value, action);
  const update = (patch: Partial<StorageState>): void => {
    onChange(serializeStorage({ ...state, ...patch }, action));
  };

  if (action === 'export') {
    return (
      <UiTextArea
        className="text-input textarea"
        rows={1}
        value={state.path}
        onChange={(event) => update({ path: event.target.value })}
        placeholder={t('ui.designer.browserStorage.pathPlaceholder')}
      />
    );
  }

  return (
    <div className="browser-storage-input">
      <Select
        value={state.scope}
        options={[
          { value: 'local', label: t('ui.designer.browserStorage.local') },
          { value: 'session', label: t('ui.designer.browserStorage.session') },
        ]}
        onChange={(scope) => update({ scope: scope as 'local' | 'session' })}
        style={{ flex: '0 0 110px' }}
      />
      <UiTextArea
        className="text-input textarea"
        rows={1}
        value={state.key}
        onChange={(event) => update({ key: event.target.value })}
        placeholder={t('ui.designer.browserStorage.keyPlaceholder')}
        style={{ flex: '1 1 0', minWidth: 0 }}
      />
      <UiTextArea
        className="text-input textarea"
        rows={1}
        value={state.value}
        onChange={(event) => update({ value: event.target.value })}
        placeholder={t('ui.designer.browserStorage.valuePlaceholder')}
        style={{ flex: '1.2 1 0', minWidth: 0 }}
      />
    </div>
  );
}
