import {
  Alert,
  App as AntdApp,
  Checkbox,
  Dropdown,
  Empty,
  Flex,
  Form,
  Modal,
  Pagination,
  Segmented,
  Select,
  Space,
  Switch,
  Tag,
  Typography,
} from 'antd';
import { FolderOutlined, MoreOutlined, TagOutlined } from '@ant-design/icons';
import { invoke } from '@tauri-apps/api/core';

import { UiButton, UiCard, UiInput, UiTextArea } from '../ui/antd';
import { PageHeader } from '../ui/PageHeader';
import { useEffect, useState } from 'react';

import { nextRunText, scheduleText } from '../runtime/scheduleText';

import { loadAdminSession, publishOrgContent } from '../cloud/cloudClient';
import { RunParametersDialog } from '../runtime/RunParametersDialog';
import { ScheduleDialog } from '../runtime/ScheduleDialog';
import { loadBrowserProfiles } from '../browserProfiles';
import { TaskFolderEditor } from './TaskFolderEditor';
import { TaskMobileDevicesEditor, type MobileDeviceOption } from './TaskMobileDevicesEditor';
import { TaskProfileEditor } from './TaskProfileEditor';
import { TaskReleaseEnvironmentEditor } from './TaskReleaseEnvironmentEditor';
import { TaskTagsEditor } from './TaskTagsEditor';
import { useRuntime } from '../runtime/RuntimeContext';
import { migrationPlan, recordMigrationPlan } from '../runtime/migrationAudit';
import { MigrationCenter } from '../runtime/MigrationCenter';
import {
  buildWorkflowPackage,
  packageFileName,
  parseWorkflowPackage,
  type WorkflowPackage,
} from '../runtime/workflowPackage';
import type { LocalTask } from '../runtime/model';

import {
  draftFromImportedWorkflow,
  setDraftFolder,
  setDraftTags,
  type WorkflowDraft,
} from './model';
import { t } from '../i18n';

type TaskTab = 'published' | 'drafts';

interface TasksViewProps {
  mode?: 'published' | 'drafts';
  drafts: WorkflowDraft[];
  onNew: () => void;
  onEditTask: (draftId: string) => void;
  onUpdateDraft: (draft: WorkflowDraft) => void;
  onImportDraft: (draft: WorkflowDraft) => void;
  onDeleteDraft: (draftId: string) => void;
  onOpenRuns: () => void;
}

function formatTime(value: string | undefined): string {
  if (!value) return t('ui.designer.tasksView.notRunningYet');
  try {
    return new Date(value).toLocaleString('zh-CN', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return value;
  }
}

export function TasksView({
  mode,
  drafts,
  onNew,
  onEditTask,
  onUpdateDraft,
  onImportDraft,
  onDeleteDraft,
  onOpenRuns,
}: TasksViewProps) {
  const runtime = useRuntime();
  const { modal, message } = AntdApp.useApp();
  const [tab, setTab] = useState<TaskTab>(mode ?? 'published');
  const [migrationOpen, setMigrationOpen] = useState(false);
  const [scheduleTask, setScheduleTask] = useState<LocalTask | null>(null);
  const [settingsTaskId, setSettingsTaskId] = useState<string | null>(null);
  const settingsTask = runtime.tasks.find((task) => task.id === settingsTaskId) ?? null;
  const [runParametersTask, setRunParametersTask] = useState<LocalTask | null>(null);
  const [templateTask, setTemplateTask] = useState<LocalTask | null>(null);
  const [templateForm, setTemplateForm] = useState({
    name: '',
    version: '1.0.0',
    summary: '',
    icon: '🧩',
    estimate: '',
  });
  const [templateBusy, setTemplateBusy] = useState(false);
  const [templateError, setTemplateError] = useState('');
  const [importPreview, setImportPreview] = useState<{
    pkg: WorkflowPackage;
    path: string;
  } | null>(null);
  const [importName, setImportName] = useState('');
  const [importMode, setImportMode] = useState<'task' | 'draft'>('task');
  const [importError, setImportError] = useState('');
  const [aiOpen, setAiOpen] = useState(false);
  const [aiDescription, setAiDescription] = useState('');
  const [aiName, setAiName] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState('');
  const [aiPreview, setAiPreview] = useState<{
    workflow: import('@dingbantongshi/workflow-schema').Workflow;
    warnings: string[];
  } | null>(null);
  const [selectedTaskIds, setSelectedTaskIds] = useState<string[]>([]);
  const [selectedDraftIds, setSelectedDraftIds] = useState<string[]>([]);
  const [taskPage, setTaskPage] = useState(1);
  const [taskPageSize, setTaskPageSize] = useState(12);
  const [draftPage, setDraftPage] = useState(1);
  const [draftPageSize, setDraftPageSize] = useState(12);
  const [bulkFolderOpen, setBulkFolderOpen] = useState(false);
  const [bulkFolder, setBulkFolder] = useState<string | undefined>(undefined);
  const [bulkTagOpen, setBulkTagOpen] = useState(false);
  const [bulkTags, setBulkTags] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [tagFilter, setTagFilter] = useState<string | undefined>(undefined);
  const [folderFilter, setFolderFilter] = useState<string | undefined>(undefined);
  const [filter, setFilter] = useState<'all' | 'enabled' | 'paused' | 'failed'>('all');

  async function startImport(): Promise<void> {
    setImportError('');
    try {
      const file = await invoke<{ path: string; text: string } | null>('open_json_file', {
        title: t('ui.designer.tasksView.importDingBanTongShiProcessPackage'),
      });
      if (!file) {
        return;
      }
      let pendingPlan: ReturnType<typeof migrationPlan> | null = null;
      let pendingWorkflow: { name?: string; workflowId?: string } | null = null;
      try {
        const raw = JSON.parse(file.text) as {
          workflow?: unknown;
          workflowLibrary?: Record<string, unknown>;
        };
        if (raw && typeof raw === 'object') {
          pendingPlan = migrationPlan(raw.workflow, raw.workflowLibrary);
          pendingWorkflow = (raw.workflow ?? null) as {
            name?: string;
            workflowId?: string;
          } | null;
          if (pendingPlan.issues.length > 0) {
            recordMigrationPlan('package-import', pendingPlan, {
              outcome: 'blocked',
              workflowName: pendingWorkflow?.name,
              workflowId: pendingWorkflow?.workflowId,
            });
          }
        }
      } catch {
        // parseWorkflowPackage below reports malformed packages.
      }
      const pkg = parseWorkflowPackage(file.text);
      if (pendingPlan?.changed) {
        recordMigrationPlan('package-import', pendingPlan, {
          outcome: 'migrated',
          workflowName: pendingWorkflow?.name,
          workflowId: pendingWorkflow?.workflowId,
        });
      }
      setImportPreview({ pkg, path: file.path });
      setImportName(pkg.name);
      setImportMode('task');
    } catch (cause) {
      message.error(t('ui.designer.tasksView.importFailed', { value: String(cause) }));
    }
  }

  function toggleSelected(id: string, checked: boolean): void {
    const setter = tab === 'published' ? setSelectedTaskIds : setSelectedDraftIds;
    setter((current) =>
      checked ? Array.from(new Set([...current, id])) : current.filter((item) => item !== id),
    );
  }

  function clearSelection(): void {
    setSelectedTaskIds([]);
    setSelectedDraftIds([]);
  }

  function applyBulkFolder(): void {
    const folder = bulkFolder ?? '';
    if (tab === 'published') {
      selectedTaskIds.forEach((id) => runtime.setTaskFolder(id, folder));
    } else {
      drafts
        .filter((draft) => selectedDraftIds.includes(draft.id))
        .forEach((draft) => onUpdateDraft(setDraftFolder(draft, folder)));
    }
    message.success(
      t('ui.designer.tasksView.movedItemsTo', {
        value: selectedTaskIds.length || selectedDraftIds.length,
        value2: folder || t('ui.designer.tasksView.uncategorized'),
      }),
    );
    setBulkFolderOpen(false);
    setBulkFolder(undefined);
    clearSelection();
  }

  function applyBulkTags(): void {
    const tags = bulkTags
      .map((tag) => tag.trim())
      .filter(Boolean)
      .slice(0, 10);
    if (tags.length === 0) {
      message.warning(t('ui.designer.tasksView.pleaseSelectOrEnterATagFirst'));
      return;
    }
    if (tab === 'published') {
      runtime.tasks
        .filter((task) => selectedTaskIds.includes(task.id))
        .forEach((task) =>
          runtime.setTaskTags(
            task.id,
            Array.from(new Set([...(task.tags ?? []), ...tags])).slice(0, 10),
          ),
        );
    } else {
      drafts
        .filter((draft) => selectedDraftIds.includes(draft.id))
        .forEach((draft) =>
          onUpdateDraft(
            setDraftTags(draft, Array.from(new Set([...(draft.tags ?? []), ...tags])).slice(0, 10)),
          ),
        );
    }
    message.success(
      t('ui.designer.tasksView.addedTagsToItems', {
        value: selectedTaskIds.length || selectedDraftIds.length,
      }),
    );
    setBulkTagOpen(false);
    setBulkTags([]);
    clearSelection();
  }

  function bulkSetEnabled(enabled: boolean): void {
    selectedTaskIds.forEach((id) => runtime.toggleTask(id, enabled));
    message.success(
      t('ui.designer.tasksView.tasks', {
        value: enabled ? t('ui.designer.tasksView.enable') : t('ui.designer.tasksView.pause'),
        length: selectedTaskIds.length,
      }),
    );
    clearSelection();
  }

  function bulkDelete(): void {
    const count = selectedTaskIds.length || selectedDraftIds.length;
    modal.confirm({
      title: t('ui.designer.tasksView.deleteTheSelectedItems', { count: count }),
      content: t('ui.designer.tasksView.draftsWillRemainAfterTheTaskIsDeleted'),
      okText: t('ui.designer.tasksView.delete'),
      okButtonProps: { danger: true },
      cancelText: t('ui.designer.tasksView.cancel'),
      onOk: () => {
        if (tab === 'published') {
          selectedTaskIds.forEach((id) => runtime.deleteTask(id));
        } else {
          selectedDraftIds.forEach((id) => onDeleteDraft(id));
        }
        message.success(t('ui.designer.tasksView.deletedItems', { count: count }));
        clearSelection();
      },
    });
  }

  async function generateAiWorkflow(): Promise<void> {
    if (!aiDescription.trim() || aiBusy) {
      return;
    }
    setAiBusy(true);
    setAiError('');
    try {
      const result = await invoke<{
        workflow: import('@dingbantongshi/workflow-schema').Workflow;
        warnings: string[];
      }>('generate_workflow_with_ai', { description: aiDescription });
      setAiPreview(result);
      setAiName(result.workflow.name);
    } catch (cause) {
      setAiError(t('ui.designer.tasksView.aiGenerationFailed', { value: String(cause) }));
    } finally {
      setAiBusy(false);
    }
  }

  function openTemplateDialog(task: LocalTask): void {
    const session = loadAdminSession();
    if (!session) {
      message.warning(t('ui.designer.tasksView.pleaseLogInToYourEnterpriseAccountIn'));
      return;
    }
    setTemplateTask(task);
    setTemplateError('');
    setTemplateForm({
      name: task.name,
      version: '1.0.0',
      summary: '',
      icon: '🧩',
      estimate: t('ui.designer.tasksView.nodes', { length: task.workflow.nodes.length }),
    });
  }

  async function publishTemplate(): Promise<void> {
    const session = loadAdminSession();
    if (!session || !templateTask) {
      return;
    }
    if (!templateForm.name.trim() || !templateForm.version.trim()) {
      setTemplateError(t('ui.designer.tasksView.pleaseFillInTheTemplateNameAndVersion'));
      return;
    }
    setTemplateBusy(true);
    setTemplateError('');
    try {
      await Promise.race([
        publishOrgContent(session, {
          name: templateForm.name.trim(),
          type: 'template',
          version: templateForm.version.trim(),
          payload: {
            kind: 'dingbantongshi.template.v1',
            name: templateForm.name.trim(),
            summary: templateForm.summary.trim(),
            icon: templateForm.icon.trim() || '🧩',
            estimate: templateForm.estimate.trim(),
            workflow: templateTask.workflow,
          },
        }),
        new Promise<never>((_, reject) => {
          window.setTimeout(() => reject(new Error('network timeout')), 10000);
        }),
      ]);
      message.success(
        t('ui.designer.tasksView.enterpriseCloudTemplatePublished', {
          value: templateForm.name.trim(),
        }),
      );
      setTemplateTask(null);
    } catch (cause) {
      const detail = String(cause);
      const offline = /failed to fetch|network|load failed|timed out|timeout/i.test(detail);
      setTemplateError(
        offline
          ? t('ui.designer.tasksView.cloudPublishUnavailable')
          : t('ui.designer.tasksView.failedToPublishCloudTemplate', { value: detail }),
      );
    } finally {
      setTemplateBusy(false);
    }
  }

  async function exportTask(task: LocalTask): Promise<void> {
    try {
      const pkg = buildWorkflowPackage(task, runtime.tasks);
      const file = await invoke<string | null>('save_json_file', {
        defaultName: packageFileName(task.name),
        text: JSON.stringify(pkg, null, 2),
        title: t('ui.designer.tasksView.exportDingBanTongShiProcessPackage'),
      });
      if (file) {
        message.success(t('ui.designer.tasksView.processPackageExportedTo', { file: file }));
      }
    } catch (cause) {
      message.error(t('ui.designer.tasksView.exportFailed', { value: String(cause) }));
    }
  }

  const allFolders = Array.from(
    new Set([
      ...runtime.tasks.flatMap((task) => (task.folder ? [task.folder] : [])),
      ...drafts.flatMap((draft) => (draft.folder ? [draft.folder] : [])),
    ]),
  ).sort((left, right) => left.localeCompare(right, 'zh-CN'));

  const allTags = Array.from(
    new Set([
      ...runtime.tasks.flatMap((task) => task.tags ?? []),
      ...drafts.flatMap((draft) => draft.tags ?? []),
    ]),
  ).sort((left, right) => left.localeCompare(right, 'zh-CN'));
  const allProfiles = Array.from(
    new Set([
      ...loadBrowserProfiles().map((profile) => profile.name),
      ...runtime.tasks.flatMap((task) => (task.browserProfile ? [task.browserProfile] : [])),
    ]),
  ).sort((left, right) => left.localeCompare(right, 'zh-CN'));

  const compensationOptions = Array.from(
    new Map(
      runtime.tasks
        .filter((task) => task.id !== settingsTask?.id)
        .map((task) => [task.workflow.workflowId, task.name] as const),
    ),
  )
    .map(([value, label]) => ({ value, label }))
    .sort((left, right) => left.label.localeCompare(right.label, 'zh-CN'));

  const visibleTasks = runtime.tasks.filter((task) => {
    if (query && !task.name.toLowerCase().includes(query.toLowerCase())) {
      return false;
    }
    if (tagFilter && !(task.tags ?? []).includes(tagFilter)) {
      return false;
    }
    if (folderFilter && task.folder !== folderFilter) {
      return false;
    }
    if (filter === 'enabled') {
      return task.enabled;
    }
    if (filter === 'paused') {
      return !task.enabled;
    }
    if (filter === 'failed') {
      return runtime.runs.some((run) => run.taskId === task.id && run.status === 'failed');
    }
    return true;
  });

  const taskPageCount = Math.max(1, Math.ceil(visibleTasks.length / taskPageSize));
  const taskCurrentPage = Math.min(taskPage, taskPageCount);
  const pagedTasks = visibleTasks.slice(
    (taskCurrentPage - 1) * taskPageSize,
    taskCurrentPage * taskPageSize,
  );

  const visibleDrafts = drafts.filter(
    (draft) =>
      (!query || draft.name.toLowerCase().includes(query.toLowerCase())) &&
      (!tagFilter || (draft.tags ?? []).includes(tagFilter)) &&
      (!folderFilter || draft.folder === folderFilter),
  );
  const draftPageCount = Math.max(1, Math.ceil(visibleDrafts.length / draftPageSize));
  const draftCurrentPage = Math.min(draftPage, draftPageCount);
  const pagedDrafts = visibleDrafts.slice(
    (draftCurrentPage - 1) * draftPageSize,
    draftCurrentPage * draftPageSize,
  );
  const [mobileDeviceOptions, setMobileDeviceOptions] = useState<MobileDeviceOption[]>([]);
  useEffect(() => {
    let active = true;
    void invoke<Array<{ serial: string; state: string; model?: string; product?: string }>>(
      'mobile_list_devices',
    )
      .then((devices) => {
        if (!active) return;
        setMobileDeviceOptions(
          devices
            .filter((device) => device.state === 'device')
            .map((device) => ({
              value: device.serial,
              label: `${device.model || device.product || device.serial}（${device.serial}）`,
            })),
        );
      })
      .catch(() => {
        if (active) setMobileDeviceOptions([]);
      });
    return () => {
      active = false;
    };
  }, []);
  const selectedIds = tab === 'published' ? selectedTaskIds : selectedDraftIds;
  const selectedCount = selectedIds.length;

  return (
    <div className="page">
      <PageHeader
        title={
          tab === 'published'
            ? t('ui.designer.tasksView.publishedTasks')
            : t('ui.designer.tasksView.processDraft')
        }
        description={
          tab === 'published'
            ? t('ui.designer.tasksView.tasksRunSequentiallyDingBanTongShiExecutesAutomatical')
            : t('ui.designer.tasksView.theDraftIsSavedOnThisComputerAnd')
        }
        actions={
          <>
            {tab === 'published' ? (
              <UiButton
                type="button"
                className="secondary"
                onClick={() => {
                  const enabledTasks = runtime.tasks.filter((task) => task.enabled);
                  if (enabledTasks.length === 0) {
                    message.info(t('ui.designer.tasksView.thereAreCurrentlyNoEnabledTasks'));
                    return;
                  }
                  enabledTasks.forEach((task) => runtime.runTask(task.id));
                  message.success(
                    t('ui.designer.tasksView.submittedTasksToTheRunQueue', {
                      length: enabledTasks.length,
                    }),
                  );
                }}
              >
                {t('ui.designer.tasksView.runAllEnabled')}
              </UiButton>
            ) : null}
            <UiButton type="button" className="secondary" onClick={onOpenRuns}>
              {t('ui.designer.tasksView.operationRecord')}
            </UiButton>
            <UiButton
              type="button"
              className="secondary"
              onClick={() => {
                setAiOpen(true);
                setAiPreview(null);
                setAiError('');
                setAiName('');
                setAiDescription('');
              }}
            >
              {t('ui.designer.tasksView.aiGeneratedTasks')}
            </UiButton>
            <UiButton type="button" className="secondary" onClick={() => setMigrationOpen(true)}>
              {t('ui.designer.tasksView.migrationCenter')}
            </UiButton>
            <UiButton type="button" className="secondary" onClick={() => void startImport()}>
              {t('ui.designer.tasksView.importProcess')}
            </UiButton>
            <UiButton type="button" className="primary" onClick={onNew}>
              {t('ui.designer.tasksView.createNewTask')}
            </UiButton>
          </>
        }
      />

      {mode ? null : (
        <Segmented
          value={tab}
          onChange={(value) => {
            const next = value as TaskTab;
            setTab(next);
            clearSelection();
            setQuery('');
            if (next === 'drafts') {
              setFilter('all');
            }
          }}
          options={[
            {
              value: 'published',
              label: t('ui.designer.tasksView.publishedTasks2', { length: runtime.tasks.length }),
            },
            {
              value: 'drafts',
              label: t('ui.designer.tasksView.drafts', { length: drafts.length }),
            },
          ]}
        />
      )}

      {selectedCount > 0 ? (
        <Flex align="center" gap={8} wrap className="bulk-actions">
          <Typography.Text strong>
            {t('ui.designer.tasksView.selected')} {selectedCount} {t('ui.designer.tasksView.items')}
          </Typography.Text>
          {tab === 'published' ? (
            <>
              <UiButton
                type="button"
                className="secondary small"
                onClick={() => bulkSetEnabled(true)}
              >
                {t('ui.designer.tasksView.enable')}
              </UiButton>
              <UiButton
                type="button"
                className="secondary small"
                onClick={() => bulkSetEnabled(false)}
              >
                {t('ui.designer.tasksView.pause')}
              </UiButton>
            </>
          ) : null}
          <UiButton
            type="button"
            className="secondary small"
            onClick={() => setBulkFolderOpen(true)}
          >
            {t('ui.designer.tasksView.moveToFolder')}
          </UiButton>
          <UiButton type="button" className="secondary small" onClick={() => setBulkTagOpen(true)}>
            {t('ui.designer.tasksView.addTag')}
          </UiButton>
          <UiButton type="button" className="danger small" onClick={bulkDelete}>
            {t('ui.designer.tasksView.delete')}
          </UiButton>
          <UiButton type="button" className="secondary small" onClick={clearSelection}>
            {t('ui.designer.tasksView.deselect')}
          </UiButton>
        </Flex>
      ) : null}

      {tab === 'published' ? (
        runtime.tasks.length === 0 ? (
          <UiCard className="empty-state">
            <Empty description={t('ui.designer.tasksView.thereAreNoTasksPostedYetAfterCompleting')}>
              <UiButton type="button" className="primary" onClick={onNew}>
                {t('ui.designer.tasksView.goAndArrangeTheFirstTask')}
              </UiButton>
            </Empty>
          </UiCard>
        ) : (
          <>
            <Flex align="center" gap={8} className="task-toolbar">
              <UiInput
                className="text-input"
                type="search"
                placeholder={t('ui.designer.tasksView.searchTaskNames')}
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setTaskPage(1);
                }}
              />
              <Select
                value={filter}
                onChange={(value) => {
                  setFilter(value as typeof filter);
                  setTaskPage(1);
                }}
                options={[
                  {
                    value: 'all',
                    label: t('ui.designer.tasksView.allTasks', { length: runtime.tasks.length }),
                  },
                  { value: 'enabled', label: t('ui.designer.tasksView.enabled') },
                  { value: 'paused', label: t('ui.designer.tasksView.suspended') },
                  { value: 'failed', label: t('ui.designer.tasksView.thereIsAFailureRecord') },
                ]}
              />
              <Select
                allowClear
                value={tagFilter}
                onChange={(value) => {
                  setTagFilter(value);
                  setTaskPage(1);
                }}
                placeholder={t('ui.designer.tasksView.filterByTag')}
                style={{ minWidth: 150 }}
                options={allTags.map((tag) => ({ value: tag, label: tag }))}
              />
              <Select
                allowClear
                value={folderFilter}
                onChange={(value) => {
                  setFolderFilter(value);
                  setTaskPage(1);
                }}
                placeholder={t('ui.designer.tasksView.filterByFolder')}
                style={{ minWidth: 150 }}
                options={allFolders.map((folder) => ({ value: folder, label: folder }))}
              />
              <Checkbox
                checked={
                  visibleTasks.length > 0 &&
                  visibleTasks.every((task) => selectedTaskIds.includes(task.id))
                }
                indeterminate={
                  visibleTasks.some((task) => selectedTaskIds.includes(task.id)) &&
                  !visibleTasks.every((task) => selectedTaskIds.includes(task.id))
                }
                onChange={(event) =>
                  setSelectedTaskIds(
                    event.target.checked ? visibleTasks.map((task) => task.id) : [],
                  )
                }
              >
                {t('ui.designer.tasksView.selectAll')}
              </Checkbox>
            </Flex>
            {visibleTasks.length === 0 ? (
              <UiCard className="empty-state">
                <Empty
                  description={t(
                    'ui.designer.tasksView.thereAreNoMatchingTasksTryChangingKeywords',
                  )}
                />
              </UiCard>
            ) : null}
            <div className="task-card-grid">
              {pagedTasks.map((task) => {
                const queuedIndex = runtime.queue.findIndex((item) => item.taskId === task.id);
                const position = runtime.running.some((item) => item.taskId === task.id)
                  ? 0
                  : queuedIndex >= 0
                    ? queuedIndex + 1
                    : -1;
                const hasDraft = drafts.some((draft) => draft.id === task.draftId);
                const lastRun = runtime.runs.find((run) => run.taskId === task.id);
                const recentRuns = runtime.runs
                  .filter((run) => run.taskId === task.id)
                  .sort((left, right) => right.startedAt.localeCompare(left.startedAt))
                  .slice(0, 10);
                const recentSuccess = recentRuns.filter((run) => run.status === 'success').length;
                const health = recentRuns.length
                  ? t('ui.designer.tasksView.times', {
                      value: Math.round((recentSuccess / recentRuns.length) * 100),
                      length: recentRuns.length,
                    })
                  : t('ui.designer.tasksView.notRunningYet');
                return (
                  <UiCard className="task-card" key={task.id}>
                    <div className="task-card-head">
                      <Checkbox
                        checked={selectedTaskIds.includes(task.id)}
                        onChange={(event) => toggleSelected(task.id, event.target.checked)}
                        aria-label={t('ui.designer.tasksView.selectTask', { name: task.name })}
                      />
                      <div className="task-card-title">
                        <Typography.Title level={2}>{task.name}</Typography.Title>
                        <div className="task-card-tags">
                          <Tag color={task.enabled ? 'green' : 'default'}>
                            {task.enabled
                              ? t('ui.designer.tasksView.enabled')
                              : t('ui.designer.tasksView.suspended')}
                          </Tag>
                          {task.migrationIssues?.length ? (
                            <Tag color="orange">{t('ui.designer.tasksView.migrationRequired')}</Tag>
                          ) : null}
                          <Tag color="blue">{scheduleText(task.schedule)}</Tag>
                          {task.mobileDevices?.length ? (
                            <Tag color="cyan">
                              {t('ui.designer.tasksView.deviceCount', {
                                value: task.mobileDevices.length,
                              })}
                            </Tag>
                          ) : null}
                          {!hasDraft ? (
                            <Tag color="purple">{t('ui.designer.tasksView.import')}</Tag>
                          ) : null}
                        </div>
                      </div>
                      <label className="task-enable-switch">
                        <Switch
                          size="small"
                          checked={task.enabled}
                          disabled={Boolean(task.migrationIssues?.length)}
                          onChange={(checked) => {
                            runtime.toggleTask(task.id, checked);
                            message.success(
                              checked
                                ? t('ui.designer.tasksView.enabledTask', { name: task.name })
                                : t('ui.designer.tasksView.pausedTask', { name: task.name }),
                            );
                          }}
                          aria-label={t('ui.designer.tasksView.task', {
                            value: task.enabled
                              ? t('ui.designer.tasksView.pause')
                              : t('ui.designer.tasksView.enable'),
                            name: task.name,
                          })}
                        />
                        <Typography.Text type="secondary">
                          {t('ui.designer.tasksView.enable')}
                        </Typography.Text>
                      </label>
                    </div>
                    <Typography.Paragraph type="secondary" className="task-card-meta">
                      {t('ui.designer.tasksView.nextRun')}
                      {task.schedule.type === 'hotkey'
                        ? t('ui.designer.tasksView.waitForTheGlobalHotkey')
                        : task.schedule.type === 'fileWatch'
                          ? t('ui.designer.tasksView.waitForTheFileToChange')
                          : task.schedule.type === 'webhook'
                            ? t('ui.designer.tasksView.waitForWebhook')
                            : task.schedule.type === 'email'
                              ? t('ui.designer.tasksView.waitForANewEmail')
                              : task.schedule.type === 'taskComplete'
                                ? t('ui.designer.tasksView.waitForTheSourceTask')
                                : task.schedule.type === 'startup'
                                  ? t('ui.designer.tasksView.waitForTheNextLaunch')
                                  : nextRunText(task.nextRunAt)}{' '}
                      {t('ui.designer.tasksView.lastRun')}
                      {formatTime(task.lastRunAt)} {t('ui.designer.tasksView.mostRecentResult')}
                      {lastRun
                        ? lastRun.status === 'success'
                          ? t('ui.designer.tasksView.complete')
                          : t('ui.designer.tasksView.failed')
                        : '—'}{' '}
                      {t('ui.designer.tasksView.last10Times')}
                      {health}
                    </Typography.Paragraph>
                    {task.folder || (task.tags ?? []).length > 0 ? (
                      <div className="task-card-labels">
                        {task.folder ? (
                          <Tag color="purple" icon={<FolderOutlined />}>
                            {task.folder}
                          </Tag>
                        ) : null}
                        {(task.tags ?? []).map((tag) => (
                          <Tag key={tag} color="blue" icon={<TagOutlined />}>
                            {tag}
                          </Tag>
                        ))}
                      </div>
                    ) : null}
                    <div className="task-card-actions">
                      <UiButton
                        type="button"
                        className="primary small"
                        loading={position === 0}
                        disabled={position >= 0}
                        onClick={() => {
                          const hasInputs = Object.values(task.workflow.variables ?? {}).some(
                            (variable) => variable.input === true,
                          );
                          if (hasInputs) {
                            setRunParametersTask(task);
                            return;
                          }
                          runtime.runTask(task.id);
                          message.info(
                            t('ui.designer.tasksView.submittedToTheRunQueue', {
                              name: task.name,
                            }),
                          );
                        }}
                      >
                        {position === 0
                          ? t('ui.designer.tasksView.running')
                          : position > 0
                            ? t('ui.designer.tasksView.queued')
                            : t('ui.designer.tasksView.runNow')}
                      </UiButton>
                      <UiButton
                        type="button"
                        className="secondary small"
                        onClick={() => setSettingsTaskId(task.id)}
                      >
                        {t('ui.designer.tasksView.taskSettings')}
                      </UiButton>
                      <Dropdown
                        trigger={['click']}
                        placement="bottomRight"
                        menu={{
                          items: [
                            { key: 'schedule', label: t('ui.designer.tasksView.runPlan') },
                            ...(hasDraft
                              ? [{ key: 'edit', label: t('ui.designer.tasksView.edit') }]
                              : []),
                            { key: 'export', label: t('ui.designer.tasksView.export') },
                            {
                              key: 'template',
                              label: t('ui.designer.tasksView.releaseCloudTemplate'),
                            },
                            { type: 'divider' as const },
                            {
                              key: 'delete',
                              label: t('ui.designer.tasksView.delete'),
                              danger: true,
                            },
                          ],
                          onClick: ({ key }) => {
                            if (key === 'schedule') setScheduleTask(task);
                            else if (key === 'edit' && task.draftId) onEditTask(task.draftId);
                            else if (key === 'export') void exportTask(task);
                            else if (key === 'template') openTemplateDialog(task);
                            else if (key === 'delete') {
                              modal.confirm({
                                title: t('ui.designer.tasksView.deleteTask', {
                                  name: task.name,
                                }),
                                content: t('ui.designer.tasksView.theDraftWillStillBeRetained'),
                                okText: t('ui.designer.tasksView.delete'),
                                okButtonProps: { danger: true },
                                cancelText: t('ui.designer.tasksView.cancel'),
                                onOk: () => {
                                  runtime.deleteTask(task.id);
                                  message.success(
                                    t('ui.designer.tasksView.deletedTask', {
                                      name: task.name,
                                    }),
                                  );
                                },
                              });
                            }
                          },
                        }}
                      >
                        <UiButton type="button" className="secondary small" icon={<MoreOutlined />}>
                          {t('ui.designer.designerPage.moreActions')}
                        </UiButton>
                      </Dropdown>
                    </div>
                  </UiCard>
                );
              })}
            </div>
            {visibleTasks.length > 0 ? (
              <Pagination
                className="draft-pagination"
                current={taskCurrentPage}
                pageSize={taskPageSize}
                total={visibleTasks.length}
                showSizeChanger
                pageSizeOptions={[12, 24, 48]}
                showTotal={(total, range) => `${range[0]}-${range[1]} / ${total}`}
                onChange={(page, pageSize) => {
                  setTaskPage(page);
                  setTaskPageSize(pageSize);
                }}
              />
            ) : null}
          </>
        )
      ) : drafts.length === 0 ? (
        <UiCard className="empty-state">
          <Empty description={t('ui.designer.tasksView.noDraftYetAfterCreatingANewTask')}>
            <UiButton type="button" className="primary" onClick={onNew}>
              {t('ui.designer.tasksView.createNewTask')}
            </UiButton>
          </Empty>
        </UiCard>
      ) : (
        <>
          <div className="task-toolbar task-toolbar-drafts">
            <UiInput
              className="text-input"
              type="search"
              placeholder={t('ui.designer.tasksView.searchDraftNames')}
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setDraftPage(1);
              }}
            />
            <Select
              allowClear
              value={tagFilter}
              onChange={(value) => {
                setTagFilter(value);
                setDraftPage(1);
              }}
              placeholder={t('ui.designer.tasksView.filterByTag')}
              style={{ minWidth: 150 }}
              options={allTags.map((tag) => ({ value: tag, label: tag }))}
            />
            <Select
              allowClear
              value={folderFilter}
              onChange={(value) => {
                setFolderFilter(value);
                setDraftPage(1);
              }}
              placeholder={t('ui.designer.tasksView.filterByFolder')}
              style={{ minWidth: 150 }}
              options={allFolders.map((folder) => ({ value: folder, label: folder }))}
            />
            <Checkbox
              checked={
                visibleDrafts.length > 0 &&
                visibleDrafts.every((draft) => selectedDraftIds.includes(draft.id))
              }
              indeterminate={
                visibleDrafts.some((draft) => selectedDraftIds.includes(draft.id)) &&
                !visibleDrafts.every((draft) => selectedDraftIds.includes(draft.id))
              }
              onChange={(event) =>
                setSelectedDraftIds(
                  event.target.checked ? visibleDrafts.map((draft) => draft.id) : [],
                )
              }
            >
              {t('ui.designer.tasksView.selectAll')}
            </Checkbox>
          </div>
          {visibleDrafts.length === 0 ? (
            <UiCard className="empty-state">
              <Empty
                description={t('ui.designer.tasksView.thereAreNoMatchingDraftsTryChangingThe')}
              />
            </UiCard>
          ) : null}
          <div className="draft-card-grid">
            {pagedDrafts.map((draft) => (
              <UiCard key={draft.id} className="draft-card" hoverable>
                <div className="draft-card-head">
                  <Checkbox
                    checked={selectedDraftIds.includes(draft.id)}
                    onChange={(event) => toggleSelected(draft.id, event.target.checked)}
                    aria-label={t('ui.designer.tasksView.selectDraft', { name: draft.name })}
                  />
                  <Typography.Title level={2}>{draft.name}</Typography.Title>
                  <Tag color={draft.status === 'enabled' ? 'green' : 'default'}>
                    {draft.status === 'enabled'
                      ? t('ui.designer.tasksView.publishedV', { version: draft.version })
                      : t('ui.designer.tasksView.draft')}
                  </Tag>
                  <Tag color="blue">{scheduleText(draft.schedule ?? { type: 'manual' })}</Tag>
                </div>
                <div className="draft-card-labels">
                  <TaskFolderEditor
                    folder={draft.folder}
                    allFolders={allFolders}
                    onChange={(folder) => onUpdateDraft(setDraftFolder(draft, folder))}
                  />
                  <TaskTagsEditor
                    tags={draft.tags}
                    allTags={allTags}
                    onChange={(tags) => onUpdateDraft(setDraftTags(draft, tags))}
                  />
                </div>
                <Typography.Paragraph type="secondary" className="draft-card-meta">
                  {draft.steps.length} {t('ui.designer.tasksView.stepsUpdatedOn')}{' '}
                  {formatTime(draft.updatedAt)} ·{' '}
                  {draft.version > 0
                    ? t('ui.designer.tasksView.savedV', { version: draft.version })
                    : t('ui.designer.tasksView.notYetPublished')}
                </Typography.Paragraph>
                <div className="draft-card-actions">
                  <UiButton
                    type="button"
                    className="primary small"
                    onClick={() => onEditTask(draft.id)}
                  >
                    {t('ui.designer.tasksView.continueEditing')}
                  </UiButton>
                  <UiButton
                    type="button"
                    className="danger small"
                    onClick={() => {
                      modal.confirm({
                        title: t('ui.designer.tasksView.deleteDraft', { name: draft.name }),
                        okText: t('ui.designer.tasksView.delete'),
                        okButtonProps: { danger: true },
                        cancelText: t('ui.designer.tasksView.cancel'),
                        onOk: () => {
                          onDeleteDraft(draft.id);
                          message.success(
                            t('ui.designer.tasksView.deletedDraft', { name: draft.name }),
                          );
                        },
                      });
                    }}
                  >
                    {t('ui.designer.tasksView.delete')}
                  </UiButton>
                </div>
              </UiCard>
            ))}
          </div>
          {visibleDrafts.length > 0 ? (
            <Pagination
              className="draft-pagination"
              current={draftCurrentPage}
              pageSize={draftPageSize}
              total={visibleDrafts.length}
              showSizeChanger
              pageSizeOptions={[12, 24, 48]}
              showTotal={(total, range) => `${range[0]}-${range[1]} / ${total}`}
              onChange={(page, pageSize) => {
                setDraftPage(page);
                setDraftPageSize(pageSize);
              }}
            />
          ) : null}
        </>
      )}

      {runParametersTask ? (
        <RunParametersDialog
          task={runParametersTask}
          onCancel={() => setRunParametersTask(null)}
          onRun={(values) => {
            const task = runParametersTask;
            setRunParametersTask(null);
            runtime.runTask(task.id, values);
            message.info(t('ui.designer.tasksView.submittedToTheRunQueue', { name: task.name }));
          }}
        />
      ) : null}

      <Modal
        open={bulkFolderOpen}
        width={440}
        title={t('ui.designer.tasksView.moveToFoldersInBatches')}
        okText={t('ui.designer.tasksView.move')}
        cancelText={t('ui.designer.tasksView.cancel')}
        onOk={applyBulkFolder}
        onCancel={() => setBulkFolderOpen(false)}
        destroyOnHidden
      >
        <Select
          allowClear
          showSearch
          value={bulkFolder}
          onChange={(value) => setBulkFolder(value)}
          placeholder={t('ui.designer.tasksView.selectTheFolderLeaveItBlankAndMove')}
          style={{ width: '100%' }}
          options={allFolders.map((folder) => ({ value: folder, label: folder }))}
        />
      </Modal>

      <Modal
        open={bulkTagOpen}
        width={460}
        title={t('ui.designer.tasksView.addTagsInBatches')}
        okText={t('ui.designer.tasksView.add')}
        cancelText={t('ui.designer.tasksView.cancel')}
        onOk={applyBulkTags}
        onCancel={() => setBulkTagOpen(false)}
        destroyOnHidden
      >
        <Select
          mode="tags"
          value={bulkTags}
          onChange={setBulkTags}
          tokenSeparators={[',', '，']}
          placeholder={t('ui.designer.tasksView.selectOrEnterALabelAndPressEnter')}
          style={{ width: '100%' }}
          options={allTags.map((tag) => ({ value: tag, label: tag }))}
        />
        <Typography.Paragraph type="secondary" className="hint">
          {t('ui.designer.tasksView.tagsWillBeMergedWithTheExistingTags')}
        </Typography.Paragraph>
      </Modal>

      <Modal
        open={aiOpen}
        width={640}
        title={t('ui.designer.tasksView.aiGeneratedTasks')}
        onCancel={() => setAiOpen(false)}
        footer={
          aiPreview ? (
            <Space wrap>
              <UiButton
                type="button"
                className="secondary"
                disabled={aiBusy}
                onClick={() => void generateAiWorkflow()}
              >
                {t('ui.designer.tasksView.regenerate')}
              </UiButton>
              <UiButton
                type="button"
                className="secondary"
                disabled={!aiName.trim()}
                onClick={() => {
                  const converted = draftFromImportedWorkflow(aiPreview.workflow, aiName);
                  if (converted.draft.steps.length === 0) {
                    message.warning(
                      t('ui.designer.tasksView.thisProcessDoesNotHaveEditableBusinessSteps'),
                    );
                    return;
                  }
                  onImportDraft(converted.draft);
                  setAiOpen(false);
                  message.success(
                    converted.warnings.length > 0
                      ? t('ui.designer.tasksView.generatedEditableDraft', {
                          aiName: aiName,
                          value: converted.warnings.join(' '),
                        })
                      : t('ui.designer.tasksView.generatedEditableDraftOpeningTheOrchestrator', {
                          aiName: aiName,
                        }),
                  );
                }}
              >
                {t('ui.designer.tasksView.generateAsEditableDraft')}
              </UiButton>
              <UiButton
                type="button"
                className="primary"
                disabled={!aiName.trim()}
                onClick={() => {
                  const workflow = aiPreview.workflow;
                  runtime.importTask({ name: aiName, workflow });
                  setAiOpen(false);
                  if (!mode) setTab('published');
                  message.success(t('ui.designer.tasksView.createdAiTask', { aiName: aiName }));
                }}
              >
                {t('ui.designer.tasksView.createTask')}
              </UiButton>
              <UiButton type="button" className="secondary" onClick={() => setAiOpen(false)}>
                {t('ui.designer.tasksView.cancel')}
              </UiButton>
            </Space>
          ) : (
            <Space wrap>
              <UiButton
                type="button"
                className="primary"
                disabled={!aiDescription.trim() || aiBusy}
                onClick={() => void generateAiWorkflow()}
              >
                {aiBusy
                  ? t('ui.designer.tasksView.generating')
                  : t('ui.designer.tasksView.generateFlow')}
              </UiButton>
              <UiButton type="button" className="secondary" onClick={() => setAiOpen(false)}>
                {t('ui.designer.tasksView.cancel')}
              </UiButton>
            </Space>
          )
        }
        destroyOnHidden
      >
        <Typography.Paragraph type="secondary">
          {t('ui.designer.tasksView.describeTheBusinessGoalsAndStepsAndAi')}
        </Typography.Paragraph>
        <UiTextArea
          rows={5}
          value={aiDescription}
          onChange={(event) => setAiDescription(event.target.value)}
          placeholder={t('ui.designer.tasksView.forExampleOpenTheSupplierBackendLogIn')}
          aria-label={t('ui.designer.tasksView.aiProcessDescription')}
        />
        {aiError ? <Alert type="error" showIcon title={aiError} /> : null}
        {aiPreview ? (
          <Space direction="vertical" size={10} style={{ width: '100%', marginTop: 12 }}>
            <UiInput
              value={aiName}
              onChange={(event) => setAiName(event.target.value)}
              placeholder={t('ui.designer.tasksView.taskName')}
              aria-label={t('ui.designer.tasksView.aiTaskName')}
            />
            <Typography.Paragraph type="secondary" style={{ marginBottom: 0 }}>
              {t('ui.designer.tasksView.process')}
              {aiPreview.workflow.name} · {aiPreview.workflow.nodes.length}{' '}
              {t('ui.designer.tasksView.nodes2')} {aiPreview.workflow.edges?.length ?? 0}{' '}
              {t('ui.designer.tasksView.connectionsStartingNode')}{' '}
              {aiPreview.workflow.startNodeId ?? t('ui.designer.tasksView.notSet')}
            </Typography.Paragraph>
            {aiPreview.warnings.length > 0 ? (
              <Alert
                type="warning"
                showIcon
                title={t('ui.designer.tasksView.generatePrompt')}
                description={aiPreview.warnings.join(' ')}
              />
            ) : null}
            <Alert
              type="info"
              showIcon
              title={t('ui.designer.tasksView.passedWorkflowSchemaVerification')}
              description={t('ui.designer.tasksView.youCanCreateATaskDirectlyOrConvert')}
            />
          </Space>
        ) : null}
      </Modal>

      <Modal
        open={importPreview !== null}
        width={560}
        title={t('ui.designer.tasksView.importProcessPackage')}
        okText={
          importMode === 'draft'
            ? t('ui.designer.tasksView.importAsDraft')
            : t('ui.designer.tasksView.importAsTask')
        }
        cancelText={t('ui.designer.tasksView.cancel')}
        onCancel={() => {
          setImportPreview(null);
          setImportError('');
        }}
        onOk={() => {
          if (!importPreview) {
            return;
          }
          if (!importName.trim()) {
            setImportError(t('ui.designer.tasksView.pleaseFillInTheTaskName'));
            return;
          }
          if (importMode === 'draft') {
            const converted = draftFromImportedWorkflow(importPreview.pkg.workflow, importName);
            if (converted.warnings.length > 0) {
              message.warning(converted.warnings.join(' '));
            }
            onImportDraft(converted.draft);
            setImportPreview(null);
            setImportError('');
            message.success(t('ui.designer.tasksView.importedDraft', { importName: importName }));
            return;
          }
          runtime.importTask({
            name: importName,
            workflow: importPreview.pkg.workflow,
            workflowLibrary: importPreview.pkg.workflowLibrary,
          });
          setImportPreview(null);
          setImportError('');
          if (!mode) setTab('published');
          message.success(t('ui.designer.tasksView.importedTask', { importName: importName }));
        }}
      >
        {importError ? <Alert type="error" showIcon title={importError} /> : null}
        {importPreview ? (
          <>
            <Typography.Paragraph type="secondary">
              {t('ui.designer.tasksView.source')}
              {importPreview.path}
              <br />
              {t('ui.designer.tasksView.process')}
              {importPreview.pkg.workflow.name} · {importPreview.pkg.workflow.nodes.length}{' '}
              {t('ui.designer.tasksView.nodes3')}
              {importPreview.pkg.workflowLibrary
                ? t('ui.designer.tasksView.subflows', {
                    length: Object.keys(importPreview.pkg.workflowLibrary).length,
                  })
                : ''}
            </Typography.Paragraph>
            <UiInput
              value={importName}
              onChange={(event) => setImportName(event.target.value)}
              placeholder={t('ui.designer.tasksView.nameAfterImport')}
              aria-label={t('ui.designer.tasksView.importName')}
            />
            <Segmented
              style={{ marginTop: 12 }}
              value={importMode}
              onChange={(value) => setImportMode(value as 'task' | 'draft')}
              options={[
                { value: 'task', label: t('ui.designer.tasksView.importAsTask') },
                { value: 'draft', label: t('ui.designer.tasksView.importAsEditableDraft') },
              ]}
            />
            <Typography.Paragraph type="secondary" className="hint">
              {importMode === 'task'
                ? t('ui.designer.tasksView.importedTasksCanBeRunAndScheduledDirectly')
                : t('ui.designer.tasksView.theImportedDraftWillEnterTheOrchestratorBranches')}
            </Typography.Paragraph>
          </>
        ) : null}
      </Modal>

      <Modal
        open={templateTask !== null}
        width={560}
        title={
          templateTask
            ? t('ui.designer.tasksView.publishEnterpriseCloudTemplate', { name: templateTask.name })
            : t('ui.designer.tasksView.releaseEnterpriseCloudTemplate')
        }
        okText={t('ui.designer.tasksView.release')}
        cancelText={t('ui.designer.tasksView.cancel')}
        confirmLoading={templateBusy}
        onOk={() => void publishTemplate()}
        onCancel={() => setTemplateTask(null)}
        destroyOnHidden
      >
        {templateError ? <Alert type="error" showIcon title={templateError} /> : null}
        <Form layout="vertical">
          <Form.Item label={t('ui.designer.tasksView.templateName')} required>
            <UiInput
              value={templateForm.name}
              onChange={(event) =>
                setTemplateForm((current) => ({ ...current, name: event.target.value }))
              }
            />
          </Form.Item>
          <Form.Item label={t('ui.designer.tasksView.version')} required>
            <UiInput
              value={templateForm.version}
              onChange={(event) =>
                setTemplateForm((current) => ({ ...current, version: event.target.value }))
              }
            />
          </Form.Item>
          <Form.Item label={t('ui.designer.tasksView.summary')}>
            <UiTextArea
              rows={3}
              value={templateForm.summary}
              onChange={(event) =>
                setTemplateForm((current) => ({ ...current, summary: event.target.value }))
              }
            />
          </Form.Item>
          <Space wrap size={16}>
            <Form.Item label={t('ui.designer.tasksView.icon')}>
              <UiInput
                value={templateForm.icon}
                onChange={(event) =>
                  setTemplateForm((current) => ({ ...current, icon: event.target.value }))
                }
              />
            </Form.Item>
            <Form.Item label={t('ui.designer.tasksView.estimatedTime')}>
              <UiInput
                value={templateForm.estimate}
                onChange={(event) =>
                  setTemplateForm((current) => ({ ...current, estimate: event.target.value }))
                }
              />
            </Form.Item>
          </Space>
        </Form>
        <Typography.Paragraph type="secondary" className="hint">
          {t('ui.designer.tasksView.theReleaseWillSubmitAWorkflowSnapshotOf')}
        </Typography.Paragraph>
      </Modal>

      {scheduleTask ? (
        <ScheduleDialog
          title={t('ui.designer.tasksView.whenDoesRun', { name: scheduleTask.name })}
          schedule={scheduleTask.schedule}
          inputVariables={Object.entries(scheduleTask.workflow.variables ?? {})
            .filter(([, variable]) => variable.input === true)
            .map(([name, variable]) => ({
              name,
              type: variable.type,
              description: variable.description,
              value: variable.value,
            }))}
          inputs={scheduleTask.scheduleInputs}
          missedRunPolicy={scheduleTask.missedRunPolicy ?? 'run'}
          onSave={(schedule, inputs, missedRunPolicy) => {
            runtime.changeSchedule(scheduleTask.id, schedule, inputs, missedRunPolicy);
            message.success(
              t('ui.designer.tasksView.runScheduleHasBeenUpdated', { name: scheduleTask.name }),
            );
            setScheduleTask(null);
          }}
          onClose={() => setScheduleTask(null)}
        />
      ) : null}

      <Modal
        open={settingsTask !== null}
        title={t('ui.designer.tasksView.taskSettings')}
        footer={null}
        width={560}
        onCancel={() => setSettingsTaskId(null)}
        destroyOnHidden
      >
        {settingsTask ? (
          <div className="task-settings-grid">
            <div className="task-settings-row">
              <span>{t('ui.designer.tasksView.settingFolder')}</span>
              <div className="task-settings-control">
                <TaskFolderEditor
                  folder={settingsTask.folder}
                  allFolders={allFolders}
                  onChange={(folder) => runtime.setTaskFolder(settingsTask.id, folder)}
                />
              </div>
            </div>
            <div className="task-settings-row">
              <span>{t('ui.designer.tasksView.settingTags')}</span>
              <div className="task-settings-control">
                <TaskTagsEditor
                  tags={settingsTask.tags}
                  allTags={allTags}
                  onChange={(tags) => runtime.setTaskTags(settingsTask.id, tags)}
                />
              </div>
            </div>
            <div className="task-settings-row">
              <span>{t('ui.designer.tasksView.settingProfile')}</span>
              <div className="task-settings-control">
                <TaskProfileEditor
                  profile={settingsTask.browserProfile}
                  allProfiles={allProfiles}
                  onChange={(profile) => runtime.setTaskBrowserProfile(settingsTask.id, profile)}
                />
              </div>
            </div>
            <div className="task-settings-row">
              <span title={t('ui.designer.tasksView.settingCompensationHint')}>
                {t('ui.designer.tasksView.settingCompensation')}
              </span>
              <div className="task-settings-control">
                <Select
                  allowClear
                  value={settingsTask.workflow.onFailure?.workflowId}
                  placeholder={t('ui.designer.tasksView.settingCompensationNone')}
                  options={compensationOptions}
                  onChange={(value) =>
                    runtime.setTaskCompensationWorkflow(settingsTask.id, value ?? '')
                  }
                />
              </div>
            </div>
            <div className="task-settings-row">
              <span>{t('ui.designer.tasksView.settingRelease')}</span>
              <div className="task-settings-control">
                <TaskReleaseEnvironmentEditor
                  environment={settingsTask.releaseEnvironment}
                  onChange={(environment) =>
                    runtime.setTaskReleaseEnvironment(settingsTask.id, environment)
                  }
                />
              </div>
            </div>
            <div className="task-settings-row">
              <span>{t('ui.designer.tasksView.settingDevices')}</span>
              <div className="task-settings-control task-settings-control--devices">
                <TaskMobileDevicesEditor
                  devices={settingsTask.mobileDevices ?? []}
                  allDevices={mobileDeviceOptions}
                  onChange={(devices) => runtime.setTaskMobileDevices(settingsTask.id, devices)}
                />
              </div>
            </div>
            <div className="task-settings-row">
              <span>{t('ui.designer.tasksView.settingPriority')}</span>
              <div className="task-settings-control">
                <Select
                  className="task-priority"
                  value={settingsTask.priority ?? 0}
                  onChange={(value) => runtime.setTaskPriority(settingsTask.id, Number(value))}
                  options={[
                    { value: 0, label: t('ui.designer.tasksView.ordinary') },
                    { value: 5, label: t('ui.designer.tasksView.higher') },
                    { value: 10, label: t('ui.designer.tasksView.high') },
                    { value: 20, label: t('ui.designer.tasksView.urgent') },
                  ]}
                />
              </div>
            </div>
          </div>
        ) : null}
        <div className="task-settings-footer">
          <UiButton type="button" className="secondary" onClick={() => setSettingsTaskId(null)}>
            {t('ui.designer.tasksView.close')}
          </UiButton>
        </div>
      </Modal>

      <MigrationCenter open={migrationOpen} onClose={() => setMigrationOpen(false)} />
    </div>
  );
}
