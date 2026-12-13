import { Select, Space, Tooltip } from 'antd';

import { useState } from 'react';

import { t } from '../i18n';
import { loadMobileDeviceGroups, mergeGroupSerials } from './mobileDeviceGroups';

export interface MobileDeviceOption {
  value: string;
  label: string;
}

interface TaskMobileDevicesEditorProps {
  devices: string[];
  allDevices: MobileDeviceOption[];
  onChange: (devices: string[]) => void;
}

export function TaskMobileDevicesEditor({
  devices,
  allDevices,
  onChange,
}: TaskMobileDevicesEditorProps) {
  const [groups] = useState(() => loadMobileDeviceGroups());
  const [selectedGroup, setSelectedGroup] = useState<string | undefined>(undefined);
  const options = [...allDevices];
  for (const serial of devices) {
    if (!options.some((option) => option.value === serial)) {
      options.push({
        value: serial,
        label: `${serial}（${t('ui.designer.taskMobileDevicesEditor.offline')}）`,
      });
    }
  }
  return (
    <Tooltip title={t('ui.designer.taskMobileDevicesEditor.runOneCopyPerSelectedDevice')}>
      <Space size={6} wrap>
        <Select
          size="small"
          value={selectedGroup}
          placeholder={t('ui.designer.taskMobileDevicesEditor.deviceGroup')}
          style={{ minWidth: 130, maxWidth: 200 }}
          allowClear
          options={groups.map((group) => ({
            value: group.id,
            label: `${group.name} (${group.serials.length})`,
          }))}
          onChange={(id: string | undefined) => {
            setSelectedGroup(id);
            const group = groups.find((item) => item.id === id);
            if (group) {
              onChange(mergeGroupSerials(devices, group));
              setSelectedGroup(undefined);
            }
          }}
        />
        <Select
          mode="multiple"
          size="small"
          value={devices}
          placeholder={t('ui.designer.taskMobileDevicesEditor.mobileDevicePool')}
          style={{ minWidth: 170, maxWidth: 280 }}
          maxTagCount={1}
          allowClear
          options={options}
          onChange={(value: string[]) => onChange(value)}
        />
      </Space>
    </Tooltip>
  );
}
