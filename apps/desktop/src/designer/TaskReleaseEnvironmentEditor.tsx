import { Select, Tooltip } from 'antd';

import { t } from '../i18n';

export type TaskReleaseEnvironment = 'dev' | 'test' | 'prod';

interface TaskReleaseEnvironmentEditorProps {
  environment?: TaskReleaseEnvironment;
  onChange: (environment: TaskReleaseEnvironment | undefined) => void;
}

export function TaskReleaseEnvironmentEditor({
  environment,
  onChange,
}: TaskReleaseEnvironmentEditorProps) {
  return (
    <Tooltip title={t('ui.designer.taskReleaseEnvironmentEditor.boundTasksUseTheDeployed')}>
      <Select
        size="small"
        value={environment ?? ''}
        style={{ width: 130 }}
        allowClear
        options={[
          { value: '', label: t('ui.designer.taskReleaseEnvironmentEditor.noReleaseBinding') },
          { value: 'dev', label: t('ui.designer.taskReleaseEnvironmentEditor.development') },
          { value: 'test', label: t('ui.designer.taskReleaseEnvironmentEditor.test') },
          { value: 'prod', label: t('ui.designer.taskReleaseEnvironmentEditor.production') },
        ]}
        onChange={(value) => onChange(value ? (value as TaskReleaseEnvironment) : undefined)}
      />
    </Tooltip>
  );
}
