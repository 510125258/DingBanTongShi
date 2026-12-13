import {
  App as AntdApp,
  Avatar,
  Badge,
  Button,
  Dropdown,
  Empty,
  Flex,
  Layout,
  Menu,
  Space,
  Spin,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import type { MenuProps } from 'antd';
import {
  AppstoreAddOutlined,
  AppstoreOutlined,
  AuditOutlined,
  BellOutlined,
  BugOutlined,
  BulbOutlined,
  DashboardOutlined,
  DatabaseOutlined,
  DesktopOutlined,
  DownOutlined,
  FileTextOutlined,
  FolderOpenOutlined,
  GlobalOutlined,
  HistoryOutlined,
  HomeOutlined,
  IdcardOutlined,
  KeyOutlined,
  LaptopOutlined,
  LineChartOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  PlayCircleOutlined,
  PlusOutlined,
  RobotOutlined,
  RocketOutlined,
  SafetyCertificateOutlined,
  SettingOutlined,
  TeamOutlined,
  UnorderedListOutlined,
  VideoCameraOutlined,
} from '@ant-design/icons';
import type { ComponentType } from 'react';
import { UiButton, UiCard } from './ui/antd';
import { lazy, Suspense, useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import type { Workflow } from '@dingbantongshi/workflow-schema';

import { featureFlags } from './config';
import { simulateFrontendCrash } from './crash';
import {
  createDraft,
  draftFromImportedWorkflow,
  draftFromRecordedWorkflow,
  toWorkflow,
  type WorkflowDraft,
  type WorkspaceStore,
} from './designer/model';
import {
  deleteDraft,
  loadWorkspace,
  publishDraft,
  rollbackDraft,
  saveWorkspace,
  upsertDraft,
  versionsFor,
} from './designer/storage';
const DesignerPage = lazy(() =>
  import('./designer/DesignerPage').then((module) => ({ default: module.DesignerPage })),
);
const RecordView = lazy(() =>
  import('./designer/RecordView').then((module) => ({ default: module.RecordView })),
);
const TasksView = lazy(() =>
  import('./designer/TasksView').then((module) => ({ default: module.TasksView })),
);
const TemplatesView = lazy(() =>
  import('./designer/TemplatesView').then((module) => ({ default: module.TemplatesView })),
);
const RunsView = lazy(() =>
  import('./runtime/RunsView').then((module) => ({ default: module.RunsView })),
);
const SettingsView = lazy(() =>
  import('./SettingsView').then((module) => ({ default: module.SettingsView })),
);
const EnterpriseView = lazy(() =>
  import('./runtime/EnterpriseView').then((module) => ({ default: module.EnterpriseView })),
);

import { logger } from './logger';
import { HomeView } from './runtime/HomeView';
import { HumanConfirmationDialog } from './runtime/HumanConfirmationDialog';
import { NotificationsPanel } from './runtime/NotificationsPanel';
import { availableLanguages, useI18n, type Language } from './i18n';
import { BRAND_PINYIN, BRAND_ZH } from './i18n/brand';
import { useRuntime } from './runtime/RuntimeContext';
import type { SettingsSection } from './SettingsView';
import type { EnterpriseTab } from './runtime/EnterpriseView';
import type { RunsTab } from './runtime/RunsView';
import WindowControls from './WindowControls';
import type { AppInfo, Role } from './types';

type View =
  | 'home'
  | 'new'
  | 'record'
  | 'tasks'
  | 'drafts'
  | 'templates'
  | 'runs-current'
  | 'runs-history'
  | 'runs-diagnostics'
  | 'enterprise-overview'
  | 'enterprise-observability'
  | 'enterprise-queues'
  | 'enterprise-robots'
  | 'enterprise-releases'
  | 'enterprise-summaries'
  | 'enterprise-members'
  | 'enterprise-access'
  | 'enterprise-sso'
  | 'enterprise-devices'
  | 'enterprise-content'
  | 'enterprise-audit'
  | 'enterprise-license'
  | 'settings-general'
  | 'settings-runtime'
  | 'settings-data'
  | 'settings-security'
  | 'settings-intelligence'
  | 'settings-extensions'
  | 'settings-diagnostics';

type NavKey =
  | 'nav.home'
  | 'nav.new'
  | 'nav.record'
  | 'nav.tasks'
  | 'nav.drafts'
  | 'nav.templates'
  | 'nav.runsCurrent'
  | 'nav.runsHistory'
  | 'nav.runsDiagnostics'
  | 'nav.enterpriseOverview'
  | 'nav.enterpriseObservability'
  | 'nav.enterpriseQueues'
  | 'nav.enterpriseRobots'
  | 'nav.enterpriseReleases'
  | 'nav.enterpriseSummaries'
  | 'nav.enterpriseMembers'
  | 'nav.enterpriseAccess'
  | 'nav.enterpriseSso'
  | 'nav.enterpriseDevices'
  | 'nav.enterpriseContent'
  | 'nav.enterpriseAudit'
  | 'nav.enterpriseLicense'
  | 'nav.settingsGeneral'
  | 'nav.settingsRuntime'
  | 'nav.settingsData'
  | 'nav.settingsSecurity'
  | 'nav.settingsIntelligence'
  | 'nav.settingsExtensions'
  | 'nav.settingsDiagnostics';

type NavGroupKey =
  | 'nav.group.workspace'
  | 'nav.group.automation'
  | 'nav.group.runs'
  | 'nav.group.organization'
  | 'nav.group.system';

interface NavSection {
  key: string;
  labelKey: NavGroupKey;
  items: Array<{ id: View; labelKey: NavKey; icon: ComponentType }>;
}

const navSections: NavSection[] = [
  {
    key: 'workspace',
    labelKey: 'nav.group.workspace',
    items: [{ id: 'home', labelKey: 'nav.home', icon: HomeOutlined }],
  },
  {
    key: 'automation',
    labelKey: 'nav.group.automation',
    items: [
      { id: 'tasks', labelKey: 'nav.tasks', icon: UnorderedListOutlined },
      { id: 'drafts', labelKey: 'nav.drafts', icon: FileTextOutlined },
      { id: 'templates', labelKey: 'nav.templates', icon: AppstoreOutlined },
      { id: 'record', labelKey: 'nav.record', icon: VideoCameraOutlined },
    ],
  },
  {
    key: 'runs',
    labelKey: 'nav.group.runs',
    items: [
      { id: 'runs-current', labelKey: 'nav.runsCurrent', icon: PlayCircleOutlined },
      { id: 'runs-history', labelKey: 'nav.runsHistory', icon: HistoryOutlined },
      { id: 'runs-diagnostics', labelKey: 'nav.runsDiagnostics', icon: BugOutlined },
    ],
  },
  {
    key: 'organization',
    labelKey: 'nav.group.organization',
    items: [
      { id: 'enterprise-overview', labelKey: 'nav.enterpriseOverview', icon: DashboardOutlined },
      {
        id: 'enterprise-observability',
        labelKey: 'nav.enterpriseObservability',
        icon: LineChartOutlined,
      },
      { id: 'enterprise-queues', labelKey: 'nav.enterpriseQueues', icon: UnorderedListOutlined },
      { id: 'enterprise-robots', labelKey: 'nav.enterpriseRobots', icon: RobotOutlined },
      { id: 'enterprise-releases', labelKey: 'nav.enterpriseReleases', icon: RocketOutlined },
      {
        id: 'enterprise-summaries',
        labelKey: 'nav.enterpriseSummaries',
        icon: FileTextOutlined,
      },
      { id: 'enterprise-members', labelKey: 'nav.enterpriseMembers', icon: TeamOutlined },
      {
        id: 'enterprise-access',
        labelKey: 'nav.enterpriseAccess',
        icon: SafetyCertificateOutlined,
      },
      { id: 'enterprise-sso', labelKey: 'nav.enterpriseSso', icon: KeyOutlined },
      { id: 'enterprise-devices', labelKey: 'nav.enterpriseDevices', icon: LaptopOutlined },
      { id: 'enterprise-content', labelKey: 'nav.enterpriseContent', icon: FolderOpenOutlined },
      { id: 'enterprise-audit', labelKey: 'nav.enterpriseAudit', icon: AuditOutlined },
      { id: 'enterprise-license', labelKey: 'nav.enterpriseLicense', icon: IdcardOutlined },
    ],
  },
  {
    key: 'system',
    labelKey: 'nav.group.system',
    items: [
      { id: 'settings-general', labelKey: 'nav.settingsGeneral', icon: SettingOutlined },
      { id: 'settings-runtime', labelKey: 'nav.settingsRuntime', icon: DesktopOutlined },
      { id: 'settings-data', labelKey: 'nav.settingsData', icon: DatabaseOutlined },
      {
        id: 'settings-security',
        labelKey: 'nav.settingsSecurity',
        icon: SafetyCertificateOutlined,
      },
      {
        id: 'settings-intelligence',
        labelKey: 'nav.settingsIntelligence',
        icon: BulbOutlined,
      },
      {
        id: 'settings-extensions',
        labelKey: 'nav.settingsExtensions',
        icon: AppstoreAddOutlined,
      },
      { id: 'settings-diagnostics', labelKey: 'nav.settingsDiagnostics', icon: BugOutlined },
    ],
  },
];

type ViewKey =
  | 'view.home'
  | 'view.new'
  | 'view.record'
  | 'view.tasks'
  | 'view.drafts'
  | 'view.templates'
  | 'view.runsCurrent'
  | 'view.runsHistory'
  | 'view.runsDiagnostics'
  | 'view.enterpriseOverview'
  | 'view.enterpriseObservability'
  | 'view.enterpriseQueues'
  | 'view.enterpriseRobots'
  | 'view.enterpriseReleases'
  | 'view.enterpriseSummaries'
  | 'view.enterpriseMembers'
  | 'view.enterpriseAccess'
  | 'view.enterpriseSso'
  | 'view.enterpriseDevices'
  | 'view.enterpriseContent'
  | 'view.enterpriseAudit'
  | 'view.enterpriseLicense'
  | 'view.settingsGeneral'
  | 'view.settingsRuntime'
  | 'view.settingsData'
  | 'view.settingsSecurity'
  | 'view.settingsIntelligence'
  | 'view.settingsExtensions'
  | 'view.settingsDiagnostics';

const viewTitles: Record<View, ViewKey> = {
  home: 'view.home',
  new: 'view.new',
  record: 'view.record',
  tasks: 'view.tasks',
  drafts: 'view.drafts',
  templates: 'view.templates',
  'runs-current': 'view.runsCurrent',
  'runs-history': 'view.runsHistory',
  'runs-diagnostics': 'view.runsDiagnostics',
  'enterprise-overview': 'view.enterpriseOverview',
  'enterprise-observability': 'view.enterpriseObservability',
  'enterprise-queues': 'view.enterpriseQueues',
  'enterprise-robots': 'view.enterpriseRobots',
  'enterprise-releases': 'view.enterpriseReleases',
  'enterprise-summaries': 'view.enterpriseSummaries',
  'enterprise-members': 'view.enterpriseMembers',
  'enterprise-access': 'view.enterpriseAccess',
  'enterprise-sso': 'view.enterpriseSso',
  'enterprise-devices': 'view.enterpriseDevices',
  'enterprise-content': 'view.enterpriseContent',
  'enterprise-audit': 'view.enterpriseAudit',
  'enterprise-license': 'view.enterpriseLicense',
  'settings-general': 'view.settingsGeneral',
  'settings-runtime': 'view.settingsRuntime',
  'settings-data': 'view.settingsData',
  'settings-security': 'view.settingsSecurity',
  'settings-intelligence': 'view.settingsIntelligence',
  'settings-extensions': 'view.settingsExtensions',
  'settings-diagnostics': 'view.settingsDiagnostics',
};

function settingsSection(view: View): SettingsSection | null {
  return view.startsWith('settings-') ? (view.slice('settings-'.length) as SettingsSection) : null;
}

function enterpriseTab(view: View): EnterpriseTab | null {
  return view.startsWith('enterprise-')
    ? (view.slice('enterprise-'.length) as EnterpriseTab)
    : null;
}

function runsTab(view: View): RunsTab | null {
  return view.startsWith('runs-') ? (view.slice('runs-'.length) as RunsTab) : null;
}

const ROLE_KEY = 'dingbantongshi.user.role';
const VIEW_KEY = 'dingbantongshi.ui.view';
const ACTIVE_DRAFT_KEY = 'dingbantongshi.ui.activeDraft';

function loadRole(): Role {
  try {
    return localStorage.getItem(ROLE_KEY) === 'member' ? 'member' : 'admin';
  } catch {
    return 'admin';
  }
}

function loadView(): View {
  try {
    const stored = localStorage.getItem(VIEW_KEY);
    if (stored && stored in viewTitles) return stored as View;
  } catch {
    // Storage may be unavailable; fall back to the home page.
  }
  return 'home';
}

function loadActiveDraft(workspace: WorkspaceStore): WorkflowDraft | null {
  try {
    const id = localStorage.getItem(ACTIVE_DRAFT_KEY);
    return id ? (workspace.drafts.find((draft) => draft.id === id) ?? null) : null;
  } catch {
    return null;
  }
}

function App() {
  const { t, language, setLanguage } = useI18n();
  const languages = availableLanguages();
  const currentLanguage = languages.find((item) => item.code === language);
  const [view, setView] = useState<View>(() => loadView());
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [status, setStatus] = useState('');
  const [workspace, setWorkspace] = useState<WorkspaceStore>(() => loadWorkspace());
  const [activeDraft, setActiveDraft] = useState<WorkflowDraft | null>(() =>
    loadActiveDraft(workspace),
  );
  const [role, setRole] = useState<Role>(() => loadRole());
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [autostart, setAutostart] = useState<boolean | null>(null);
  const [autostartBusy, setAutostartBusy] = useState(false);
  const [navCollapsed, setNavCollapsed] = useState(false);
  const { message } = AntdApp.useApp();
  const runtime = useRuntime();

  useEffect(() => {
    saveWorkspace(workspace);
  }, [workspace]);

  useEffect(() => {
    try {
      localStorage.setItem(VIEW_KEY, view);
    } catch {
      // Storage may be unavailable; keep the page usable without persistence.
    }
  }, [view]);

  useEffect(() => {
    try {
      if (activeDraft) localStorage.setItem(ACTIVE_DRAFT_KEY, activeDraft.id);
      else localStorage.removeItem(ACTIVE_DRAFT_KEY);
    } catch {
      // Storage may be unavailable; keep the page usable without persistence.
    }
  }, [activeDraft]);

  async function loadInfo(): Promise<void> {
    try {
      const next = await invoke<AppInfo>('get_app_info');
      setInfo(next);
      setStatus('');
    } catch (cause) {
      setStatus(t('ui.app.unableToReadAppInformation', { value: String(cause) }));
    }
  }

  useEffect(() => {
    void loadInfo();
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) {
      return;
    }
    void invoke<boolean>('get_autostart')
      .then(setAutostart)
      .catch(() => setAutostart(false));
  }, []);

  async function handleAutostartChange(enabled: boolean): Promise<void> {
    setAutostartBusy(true);
    try {
      await invoke('set_autostart', { enabled });
      setAutostart(enabled);
      setStatus(
        enabled
          ? t('ui.app.automaticStartupAfterLoggingIntoWindowsIsTurned')
          : t('ui.app.loginAutoStartIsDisabled'),
      );
    } catch (cause) {
      setStatus(t('ui.app.failedToConfigureLaunchAtLogin', { value: String(cause) }));
    } finally {
      setAutostartBusy(false);
    }
  }

  function openDraft(draft: WorkflowDraft): void {
    setActiveDraft(draft);
    setView('new');
  }

  function handleNewTask(): void {
    const draft = createDraft();
    setWorkspace((current) => upsertDraft(current, draft));
    openDraft(draft);
  }

  function handleDraftChange(draft: WorkflowDraft): void {
    setActiveDraft(draft);
    setWorkspace((current) => upsertDraft(current, draft));
  }

  function handleSaveDraft(draft: WorkflowDraft): void {
    setWorkspace((current) => upsertDraft(current, draft));
    setStatus(t('ui.app.theDraftHasBeenSavedToThisComputer'));
  }

  function handlePublish(draft: WorkflowDraft): void {
    const next = publishDraft(workspace, draft);
    setWorkspace(next);
    const saved = next.drafts.find((item) => item.id === draft.id);
    if (saved) {
      setActiveDraft(saved);
      runtime.publishTask({
        draftId: saved.id,
        name: saved.name,
        workflow: toWorkflow(saved),
        schedule: saved.schedule,
      });
    }
    setStatus(t('ui.app.aNewVersionHasBeenReleasedAndThe'));
  }

  function changeRole(nextRole: Role): void {
    setRole(nextRole);
    try {
      localStorage.setItem(ROLE_KEY, nextRole);
    } catch {
      // Role preference is best-effort.
    }
    message.success(
      nextRole === 'admin'
        ? t('ui.app.switchedToTheEnterpriseAdministratorPerspective')
        : t('ui.app.switchedToOrdinaryMemberPerspective'),
    );
    if (nextRole === 'member') {
      setView('home');
    }
  }

  function handleEditTask(draftId: string): void {
    const draft = workspace.drafts.find((item) => item.id === draftId);
    if (!draft) {
      setStatus(t('ui.app.theCorrespondingDraftCannotBeFoundItMay'));
      return;
    }
    openDraft(draft);
  }

  function handleImportDraft(draft: WorkflowDraft): void {
    setWorkspace((current) => upsertDraft(current, draft));
    openDraft(draft);
  }

  function handleUpdateDraft(draft: WorkflowDraft): void {
    setWorkspace((current) => upsertDraft(current, draft));
    if (activeDraft?.id === draft.id) {
      setActiveDraft(draft);
    }
  }

  function handleDeleteDraft(draftId: string): void {
    setWorkspace((current) => deleteDraft(current, draftId));
    if (activeDraft?.id === draftId) {
      setActiveDraft(null);
    }
    setStatus(t('ui.app.draftHasBeenDeleted'));
  }

  function handleRollback(version: number): void {
    if (!activeDraft) {
      return;
    }
    const next = rollbackDraft(workspace, activeDraft.id, version);
    setWorkspace(next);
    const saved = next.drafts.find((item) => item.id === activeDraft.id);
    if (saved) {
      setActiveDraft(saved);
    }
    setStatus(t('ui.app.rolledBackToV', { version: version }));
  }

  function handleUseCloudTemplate(workflow: Workflow, name: string): void {
    const converted = draftFromImportedWorkflow(workflow, name);
    setWorkspace((current) => upsertDraft(current, converted.draft));
    setStatus(
      converted.warnings.length > 0
        ? t('ui.app.importedCloudTemplateAsADraft', {
            name: name,
            value: converted.warnings.join(' '),
          })
        : t('ui.app.importedCloudTemplateAsAnEditableDraft', { name: name }),
    );
    openDraft(converted.draft);
  }

  function handleImportRecordedWorkflow(workflow: Workflow): void {
    const draft = draftFromRecordedWorkflow(workflow);
    setWorkspace((current) => upsertDraft(current, draft));
    setStatus(
      t('ui.app.importedRecordedStepsAsADraftPleaseCheck', { length: workflow.nodes.length }),
    );
    openDraft(draft);
  }

  function handleTestLog(): void {
    logger.info('M0-T06 manual log entry', {
      view,
      at: new Date().toISOString(),
    });
    setStatus(t('ui.app.aTestLogHasBeenWrittenPleaseOpen'));
  }

  function handleFrontendCrash(): void {
    setStatus(t('ui.app.aFrontEndErrorHasBeenTriggeredAnd'));
    simulateFrontendCrash();
  }

  async function handleRustPanic(): Promise<void> {
    setStatus(t('ui.app.triggeringRustPanic'));
    try {
      await invoke('simulate_panic');
    } catch (cause) {
      setStatus(t('ui.app.rustPanicTriggered', { value: String(cause) }));
    }
  }

  async function handleBrowserSmoke(): Promise<void> {
    setStatus(t('ui.app.startingNodeSidecarViaTauriAndRunningPlaywright'));
    try {
      const result = await invoke<string>('run_browser_smoke');
      setStatus(t('ui.app.playwrightSmokeTestCompleted', { result: result }));
    } catch (cause) {
      setStatus(t('ui.app.playwrightSmokeTestFailed', { value: String(cause) }));
    }
  }

  async function handleDesktopSmoke(): Promise<void> {
    setStatus(t('ui.app.startingPythonSidecarAndRunningUiaViaTauri'));
    try {
      const result = await invoke<string>('run_desktop_smoke');
      setStatus(t('ui.app.desktopUiaSmokeTestCompleted', { result: result }));
    } catch (cause) {
      setStatus(t('ui.app.desktopUiaSmokeTestFailed', { value: String(cause) }));
    }
  }

  async function handleRunWorkflowDemo(): Promise<void> {
    setStatus(t('ui.app.runningTheSampleProcessThroughNodeSidecarAnd'));
    try {
      const result = await invoke<string>('run_workflow_demo');
      const parsed = JSON.parse(result) as {
        status?: string;
        steps?: unknown[];
        runId?: number;
      };
      setStatus(
        t('ui.app.sampleFlowStepsLocalRunRecord', {
          value: parsed.status === 'success' ? t('ui.app.complete') : t('ui.app.failed'),
          value2: parsed.steps?.length ?? 0,
          value3: parsed.runId ?? '-',
        }),
      );
    } catch (cause) {
      setStatus(t('ui.app.exampleWorkflowFailed', { value: String(cause) }));
    }
  }

  async function handleOpenDirectory(kind: 'logs' | 'crashes'): Promise<void> {
    try {
      await invoke('open_directory', { kind });
      setStatus(
        t('ui.app.openedDirectory', {
          value: kind === 'logs' ? t('ui.app.log') : t('ui.app.crash'),
        }),
      );
    } catch (cause) {
      setStatus(t('ui.app.failedToOpenDirectory', { value: String(cause) }));
    }
  }

  const canSeeEnterprise = featureFlags.enterpriseWorkspace && role === 'admin';
  const visibleSections = navSections.filter(
    (section) => section.key !== 'organization' || canSeeEnterprise,
  );
  const selectedNavKey = view === 'new' ? 'tasks' : view;
  const activeSection = visibleSections.find((section) =>
    section.items.some((item) => item.id === selectedNavKey),
  );
  const sectionLabel = t(activeSection?.labelKey ?? 'nav.group.workspace');
  const pageTitle = view === 'new' ? (activeDraft?.name ?? t('nav.new')) : t(viewTitles[view]);
  const activeSettingsSection = settingsSection(view);
  const activeEnterpriseTab = enterpriseTab(view);
  const activeRunsTab = runsTab(view);
  const menuItems: MenuProps['items'] = visibleSections.map((section) => ({
    type: 'group' as const,
    key: `group-${section.key}`,
    label: t(section.labelKey),
    children: [...section.items]
      .sort((left, right) => t(left.labelKey).length - t(right.labelKey).length)
      .map((item) => {
        const Icon = item.icon;
        return {
          key: item.id,
          icon: <Icon />,
          label: t(item.labelKey),
        };
      }),
  }));

  return (
    <Layout className="app-shell">
      <Layout.Sider
        className="sidebar"
        width={248}
        collapsedWidth={76}
        collapsed={navCollapsed}
        onCollapse={setNavCollapsed}
        breakpoint="lg"
        trigger={null}
        theme="light"
      >
        <div className="sider-brand" data-tauri-drag-region>
          <div className="sider-brand-mark" aria-hidden="true">
            <svg viewBox="10 7 76 70">
              <circle cx="34" cy="26" r="10" fill="#0e5f54" />
              <path d="M14 72 C14 54 22 44 34 44 C46 44 54 54 54 72 Z" fill="#0e5f54" />
              <circle cx="62" cy="26" r="10" fill="none" stroke="#f25a2b" strokeWidth="5" />
              <path
                d="M42 72 C42 54 50 44 62 44 C74 44 82 54 82 72"
                fill="none"
                stroke="#f25a2b"
                strokeWidth="5"
                strokeLinecap="round"
              />
            </svg>
          </div>
          {!navCollapsed ? (
            <div
              className={`sider-brand-text${language === 'en-US' ? ' brand-en' : ''}`}
              data-tauri-drag-region
              aria-label={`${BRAND_ZH} ${BRAND_PINYIN}`}
            >
              {(language === 'en-US'
                ? [
                    { text: BRAND_PINYIN, pinyin: true },
                    { text: BRAND_ZH, pinyin: false },
                  ]
                : [
                    { text: BRAND_ZH, pinyin: false },
                    { text: BRAND_PINYIN, pinyin: true },
                  ]
              ).map((row) => (
                <span
                  className={`brand-line ${row.pinyin ? 'brand-pinyin' : 'brand-zh'}`}
                  key={row.text}
                >
                  {(row.pinyin ? row.text.split(' ') : Array.from(row.text)).map((part, index) => (
                    <span key={`${part}-${index}`}>{part}</span>
                  ))}
                </span>
              ))}
            </div>
          ) : null}
        </div>

        {navCollapsed ? (
          <Flex justify="center">
            <Tooltip title={t('common.newTask')} placement="right">
              <Button
                type="primary"
                icon={<PlusOutlined />}
                onClick={handleNewTask}
                aria-label={t('common.newTask')}
              />
            </Tooltip>
          </Flex>
        ) : (
          <Button type="primary" block icon={<PlusOutlined />} onClick={handleNewTask}>
            {t('common.newTask')}
          </Button>
        )}

        <Menu
          className="sider-menu"
          mode="inline"
          selectedKeys={[selectedNavKey]}
          items={menuItems}
          onClick={({ key }) => {
            if (key === 'new') {
              handleNewTask();
            } else {
              setView(key as View);
            }
          }}
        />

        <div className="sider-bottom">
          {navCollapsed ? (
            <Tooltip title={t(runtime.offline ? 'app.offline' : 'app.online')} placement="right">
              <Tag
                className={`build-tag build-tag-collapsed${runtime.offline ? ' is-offline' : ''}`}
              >
                <span className="sider-status-dot" />
              </Tag>
            </Tooltip>
          ) : (
            <Tag className={`build-tag${runtime.offline ? ' is-offline' : ''}`}>
              <span className="sider-status-dot" />
              <span className="build-tag-status">
                {t(runtime.offline ? 'app.offline' : 'app.online')}
              </span>
              <span className="build-tag-sep">·</span>
              <span>{t('app.buildTag')}</span>
            </Tag>
          )}
        </div>
      </Layout.Sider>

      <Layout className="main">
        <Layout.Header className="topbar" data-tauri-drag-region>
          <div className="topbar-left" data-tauri-drag-region>
            <Button
              type="text"
              className="collapse-button"
              icon={navCollapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
              onClick={() => setNavCollapsed((collapsed) => !collapsed)}
              aria-label={navCollapsed ? t('shell.expandNav') : t('shell.collapseNav')}
            />
            <div className="topbar-heading" data-tauri-drag-region>
              <Typography.Text type="secondary" className="topbar-section" data-tauri-drag-region>
                {sectionLabel}
              </Typography.Text>
              <span className="topbar-separator" aria-hidden="true" data-tauri-drag-region>
                /
              </span>
              <Typography.Title level={4} className="topbar-title" ellipsis data-tauri-drag-region>
                {pageTitle}
              </Typography.Title>
            </div>
          </div>
          <div className="topbar-right" data-tauri-drag-region>
            <Dropdown
              trigger={['click']}
              placement="bottomRight"
              menu={{
                selectable: true,
                selectedKeys: [language],
                items: languages.map((item) => ({ key: item.code, label: item.label })),
                onClick: ({ key }) => setLanguage(key as Language),
              }}
            >
              <Button type="text" className="topbar-language" icon={<GlobalOutlined />}>
                {currentLanguage?.label ?? language}
                <DownOutlined className="topbar-language-arrow" />
              </Button>
            </Dropdown>
            <Badge
              className="notification-badge"
              count={runtime.unread}
              size="small"
              offset={[0, 0]}
            >
              <Button
                type="text"
                className="notification-button"
                icon={<BellOutlined />}
                aria-label={t('shell.notifications')}
                onClick={() => setNotificationsOpen((open) => !open)}
              />
            </Badge>
            <Avatar className="avatar" aria-label={t('shell.currentUser')}>
              {role === 'admin' ? t('ui.app.zhang') : t('ui.app.li')}
            </Avatar>
            <WindowControls />
          </div>
        </Layout.Header>

        {notificationsOpen ? (
          <NotificationsPanel onClose={() => setNotificationsOpen(false)} />
        ) : null}

        <Layout.Content className={`content ${view === 'new' ? 'content-designer' : ''}`}>
          <div className="page-container">
            <Suspense
              fallback={
                <div className="page page-loading">
                  <Spin size="large" />
                  <Typography.Text type="secondary">{t('app.loadingView')}</Typography.Text>
                </div>
              }
            >
              {view === 'home' ? (
                <HomeView
                  info={info}
                  status={status}
                  onNewTask={handleNewTask}
                  onTemplates={() => setView('templates')}
                  onRecord={() => setView('record')}
                  onOpenTasks={() => setView('tasks')}
                  onOpenRuns={() => setView('runs-current')}
                  onOpenSettings={() => setView('settings-general')}
                />
              ) : view === 'record' ? (
                <RecordView
                  onBack={() => setView('templates')}
                  onImport={handleImportRecordedWorkflow}
                />
              ) : view === 'new' ? (
                activeDraft ? (
                  <DesignerPage
                    draft={activeDraft}
                    versions={versionsFor(workspace, activeDraft.id)}
                    workflowLibrary={Object.fromEntries(
                      runtime.tasks.map((task) => [task.workflow.workflowId, task.workflow]),
                    )}
                    onOpenSubflow={handleEditTask}
                    onDraftChange={handleDraftChange}
                    onSave={handleSaveDraft}
                    onPublish={handlePublish}
                    onRollback={handleRollback}
                  />
                ) : (
                  <EmptyDesigner onNew={handleNewTask} onTemplates={() => setView('templates')} />
                )
              ) : view === 'templates' ? (
                <TemplatesView
                  onUseWorkflow={handleUseCloudTemplate}
                  onCreateBlank={handleNewTask}
                />
              ) : view === 'tasks' || view === 'drafts' ? (
                <TasksView
                  key={view}
                  mode={view === 'drafts' ? 'drafts' : 'published'}
                  drafts={workspace.drafts}
                  onNew={handleNewTask}
                  onEditTask={handleEditTask}
                  onUpdateDraft={handleUpdateDraft}
                  onImportDraft={handleImportDraft}
                  onDeleteDraft={handleDeleteDraft}
                  onOpenRuns={() => setView('runs-current')}
                />
              ) : activeRunsTab ? (
                <RunsView
                  tab={activeRunsTab}
                  onNavigate={(next) => setView(`runs-${next}` as View)}
                />
              ) : activeEnterpriseTab ? (
                <EnterpriseView
                  role={role}
                  tab={activeEnterpriseTab}
                  onNavigate={(next) => setView(`enterprise-${next}` as View)}
                />
              ) : activeSettingsSection ? (
                <SettingsView
                  section={activeSettingsSection}
                  info={info}
                  status={status}
                  role={role}
                  autostart={autostart}
                  autostartBusy={autostartBusy}
                  onAutostartChange={(enabled) => void handleAutostartChange(enabled)}
                  onRoleChange={changeRole}
                  onRefresh={() => void loadInfo()}
                  onOpenDirectory={(kind) => void handleOpenDirectory(kind)}
                  onTestLog={handleTestLog}
                  onFrontendCrash={handleFrontendCrash}
                  onRustPanic={() => void handleRustPanic()}
                  onBrowserSmoke={() => void handleBrowserSmoke()}
                  onDesktopSmoke={() => void handleDesktopSmoke()}
                  onRunWorkflowDemo={() => void handleRunWorkflowDemo()}
                />
              ) : (
                <PlaceholderView title={t(viewTitles[view])} />
              )}
            </Suspense>
          </div>
        </Layout.Content>
      </Layout>
      <HumanConfirmationDialog
        confirmation={runtime.humanConfirmation}
        onAnswer={runtime.answerHumanConfirmation}
      />
    </Layout>
  );
}

interface EmptyDesignerProps {
  onNew: () => void;
  onTemplates: () => void;
}

function EmptyDesigner({ onNew, onTemplates }: EmptyDesignerProps) {
  const { t } = useI18n();
  return (
    <div className="page">
      <UiCard className="empty-state designer-start">
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={
            <>
              <Typography.Title level={1}>{t('emptyDesigner.title')}</Typography.Title>
              <Typography.Paragraph type="secondary">
                {t('emptyDesigner.description')}
              </Typography.Paragraph>
            </>
          }
        >
          <Space>
            <UiButton type="button" className="primary" onClick={onNew}>
              {t('emptyDesigner.newBlank')}
            </UiButton>
            <UiButton type="button" className="secondary" onClick={onTemplates}>
              {t('emptyDesigner.fromTemplate')}
            </UiButton>
          </Space>
        </Empty>
      </UiCard>
    </div>
  );
}

function PlaceholderView({ title }: { title: string }) {
  const { t } = useI18n();
  return (
    <div className="page">
      <Flex align="flex-start" justify="space-between" gap={16} className="page-heading">
        <div>
          <Typography.Title level={1}>{title}</Typography.Title>
          <Typography.Paragraph className="subtitle">
            {t('placeholder.description')}
          </Typography.Paragraph>
        </div>
      </Flex>
      <UiCard className="empty-state">
        <Empty description={t('placeholder.empty')} />
      </UiCard>
    </div>
  );
}

export default App;
