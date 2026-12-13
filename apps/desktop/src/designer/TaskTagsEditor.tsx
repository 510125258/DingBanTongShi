import { Modal, Select, Space, Tag, Typography } from 'antd';
import { EditOutlined, PlusOutlined, TagOutlined } from '@ant-design/icons';
import { useEffect, useState } from 'react';

import { UiButton } from '../ui/antd';
import { t } from '../i18n';

interface TaskTagsEditorProps {
  tags?: string[];
  allTags: string[];
  onChange: (tags: string[]) => void;
}

export function TaskTagsEditor({ tags, allTags, onChange }: TaskTagsEditorProps) {
  const tagList = tags ?? [];
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState<string[]>(tagList);

  useEffect(() => {
    if (open) {
      setValue(tagList);
    }
    // Only reset when the editor opens; tagList changes during editing must not
    // overwrite the Select's in-progress value.
  }, [open]);

  function save(): void {
    const normalized = Array.from(
      new Set(value.map((tag) => tag.trim().slice(0, 30)).filter(Boolean)),
    ).slice(0, 10);
    onChange(normalized);
    setOpen(false);
  }

  return (
    <Space wrap size={4}>
      {tagList.map((tag) => (
        <Tag key={tag} color="blue" icon={<TagOutlined />}>
          {tag}
        </Tag>
      ))}
      <UiButton
        type="button"
        className="secondary small tag-edit-button"
        icon={tagList.length > 0 ? <EditOutlined /> : <PlusOutlined />}
        onClick={() => setOpen(true)}
      >
        {tagList.length > 0
          ? t('ui.designer.taskTagsEditor.tag')
          : t('ui.designer.taskTagsEditor.labels')}
      </UiButton>
      <Modal
        open={open}
        width={460}
        title={t('ui.designer.taskTagsEditor.editTag')}
        okText={t('ui.designer.taskTagsEditor.save')}
        cancelText={t('ui.designer.taskTagsEditor.cancel')}
        onOk={save}
        onCancel={() => setOpen(false)}
        destroyOnHidden
      >
        <Select
          mode="tags"
          value={value}
          onChange={setValue}
          tokenSeparators={[',', '，']}
          placeholder={t('ui.designer.taskTagsEditor.enterATagAndPressEnterEG')}
          style={{ width: '100%' }}
          options={allTags.map((tag) => ({ value: tag, label: tag }))}
        />
        <Typography.Paragraph type="secondary" className="hint">
          {t('ui.designer.taskTagsEditor.maximumOf10TagsTagsAreOnlyUsed')}
        </Typography.Paragraph>
      </Modal>
    </Space>
  );
}
