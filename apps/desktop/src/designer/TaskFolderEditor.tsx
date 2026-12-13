import { AutoComplete, Modal, Tag, Typography } from 'antd';
import { EditOutlined, FolderOutlined, PlusOutlined } from '@ant-design/icons';
import { useEffect, useState } from 'react';

import { UiButton } from '../ui/antd';
import { t } from '../i18n';

interface TaskFolderEditorProps {
  folder?: string;
  allFolders: string[];
  onChange: (folder: string) => void;
}

export function TaskFolderEditor({ folder, allFolders, onChange }: TaskFolderEditorProps) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(folder ?? '');

  useEffect(() => {
    if (open) {
      setValue(folder ?? '');
    }
  }, [open, folder]);

  function save(): void {
    onChange(value.trim().slice(0, 50));
    setOpen(false);
  }

  return (
    <>
      {folder ? (
        <Tag color="purple" icon={<FolderOutlined />}>
          {folder}
        </Tag>
      ) : null}
      <UiButton
        type="button"
        className="secondary small tag-edit-button"
        icon={folder ? <EditOutlined /> : <PlusOutlined />}
        onClick={() => setOpen(true)}
      >
        {folder
          ? t('ui.designer.taskFolderEditor.folder')
          : t('ui.designer.taskFolderEditor.folders')}
      </UiButton>
      <Modal
        open={open}
        width={440}
        title={t('ui.designer.taskFolderEditor.moveToFolder')}
        okText={t('ui.designer.taskFolderEditor.save')}
        cancelText={t('ui.designer.taskFolderEditor.cancel')}
        onOk={save}
        onCancel={() => setOpen(false)}
        destroyOnHidden
      >
        <AutoComplete
          value={value}
          onChange={setValue}
          options={allFolders.map((item) => ({ value: item }))}
          placeholder={t('ui.designer.taskFolderEditor.enterFolderNameLeaveBlankForUncategorized')}
          style={{ width: '100%' }}
          filterOption={(input, option) =>
            String(option?.value ?? '')
              .toLowerCase()
              .includes(input.toLowerCase())
          }
        />
        <Typography.Paragraph type="secondary" className="hint">
          {t('ui.designer.taskFolderEditor.foldersAreUsedToArchiveTasksAndDrafts')}
        </Typography.Paragraph>
      </Modal>
    </>
  );
}
