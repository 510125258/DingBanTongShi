import { Select, Typography } from 'antd';

import { UiCard } from '../ui/antd';
import { useRuntime } from './RuntimeContext';
import { t } from '../i18n';

export function RuntimeConcurrencySettings() {
  const runtime = useRuntime();
  const profiles = Array.from(
    new Set(runtime.tasks.map((task) => task.browserProfile).filter(Boolean)),
  );
  return (
    <UiCard className="concurrency-settings">
      <Typography.Title level={2}>
        {t('ui.runtime.runtimeConcurrencySettings.concurrencyAndBrowserIdentity')}
      </Typography.Title>
      <Typography.Paragraph type="secondary">
        {t('ui.runtime.runtimeConcurrencySettings.whenRunningMultipleTasksAtTheSameTime')}
      </Typography.Paragraph>
      <div className="settings-inline-row">
        <label className="settings-inline-field">
          <span>
            {t('ui.runtime.runtimeConcurrencySettings.maximumNumberOfConcurrentTasksOnTheLocal')}
          </span>
          <Select
            value={runtime.state.parallelLimit}
            style={{ width: 160 }}
            onChange={(value) => runtime.setParallelLimit(value)}
            options={[
              { value: 1, label: t('ui.runtime.runtimeConcurrencySettings.text1Sequential') },
              { value: 2, label: t('ui.runtime.runtimeConcurrencySettings.text2') },
              { value: 3, label: t('ui.runtime.runtimeConcurrencySettings.text3') },
              { value: 4, label: t('ui.runtime.runtimeConcurrencySettings.text4') },
            ]}
          />
        </label>
      </div>
      <Typography.Paragraph type="secondary" className="hint">
        {t(
          'ui.runtime.runtimeConcurrencySettings.tasksContainingManualConfirmationWaitingOrInputN',
        )}
        {profiles.length > 0
          ? profiles.join('、')
          : t('ui.runtime.runtimeConcurrencySettings.defaultIdentity')}
        。
      </Typography.Paragraph>
      <Typography.Paragraph type="secondary" className="hint">
        {t(
          'ui.runtime.runtimeConcurrencySettings.theBrowserIdentitySavesThePlaywrightStorageState',
        )}
      </Typography.Paragraph>
    </UiCard>
  );
}
