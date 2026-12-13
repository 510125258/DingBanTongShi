import { AutoComplete, Tooltip } from 'antd';
import { t } from '../i18n';

interface TaskProfileEditorProps {
  profile?: string;
  allProfiles: string[];
  onChange: (profile: string) => void;
}

export function TaskProfileEditor({ profile, allProfiles, onChange }: TaskProfileEditorProps) {
  return (
    <Tooltip title={t('ui.designer.taskProfileEditor.theSameBrowserIdentityCanOnlyRunOne')}>
      <AutoComplete
        size="small"
        value={profile ?? ''}
        placeholder={t('ui.designer.taskProfileEditor.browserIdentity')}
        style={{ width: 140 }}
        allowClear
        options={allProfiles.map((item) => ({ value: item, label: item }))}
        onChange={(value) => onChange(value ?? '')}
      />
    </Tooltip>
  );
}
