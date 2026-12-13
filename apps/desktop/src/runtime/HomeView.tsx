import {
  Alert,
  Descriptions,
  Empty,
  Flex,
  List,
  Space,
  Statistic,
  Steps,
  Tag,
  Typography,
} from 'antd';
import {
  AppstoreOutlined,
  HistoryOutlined,
  PlusSquareOutlined,
  VideoCameraOutlined,
} from '@ant-design/icons';
import { UiButton, UiCard } from '../ui/antd';
import { PageHeader } from '../ui/PageHeader';
import { RunTrendChart } from './RunTrendChart';
import { nextRunText, scheduleText } from './scheduleText';

import type { AppInfo } from '../types';

import { useI18n } from '../i18n';
import { useRuntime } from './RuntimeContext';
import type { LocalRun, LocalTask } from './model';

interface HomeViewProps {
  info: AppInfo | null;
  status: string;
  onNewTask: () => void;
  onTemplates: () => void;
  onRecord: () => void;
  onOpenTasks: () => void;
  onOpenRuns: () => void;
  onOpenSettings: () => void;
}

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

const STATUS_KEY = {
  success: 'home.status.success',
  failed: 'home.status.failed',
  cancelled: 'home.status.cancelled',
} as const;

function formatTime(value: string, language: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleString(language, {
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      });
}

function successRate(runs: LocalRun[]): string {
  if (runs.length === 0) {
    return '—';
  }
  const ok = runs.filter((run) => run.status === 'success').length;
  return `${Math.round((ok / runs.length) * 100)}%`;
}

function taskRuns(task: LocalTask, runs: LocalRun[]): LocalRun[] {
  const cutoff = Date.now() - WEEK_MS;
  return runs.filter(
    (run) => run.taskId === task.id && new Date(run.startedAt).getTime() >= cutoff,
  );
}

export function HomeView({
  info,
  status,
  onNewTask,
  onTemplates,
  onRecord,
  onOpenTasks,
  onOpenRuns,
  onOpenSettings,
}: HomeViewProps) {
  const runtime = useRuntime();
  const { t, language } = useI18n();
  const now = Date.now();
  const dayStart = new Date();
  dayStart.setHours(0, 0, 0, 0);
  const todayRuns = runtime.runs.filter(
    (run) => new Date(run.startedAt).getTime() >= dayStart.getTime(),
  );
  const weekRuns = runtime.runs.filter((run) => new Date(run.startedAt).getTime() >= now - WEEK_MS);
  const failedWeek = weekRuns.filter((run) => run.status === 'failed').length;
  const enabledTasks = runtime.tasks.filter((task) => task.enabled);
  const nextTask = [...runtime.tasks]
    .filter((task) => task.enabled && task.nextRunAt)
    .sort((left, right) => (left.nextRunAt ?? '').localeCompare(right.nextRunAt ?? ''))[0];
  const recentRuns = [...runtime.runs]
    .sort((left, right) => right.startedAt.localeCompare(left.startedAt))
    .slice(0, 5);
  const trend = Array.from({ length: 7 }, (_, index) => {
    const day = new Date();
    day.setHours(0, 0, 0, 0);
    day.setDate(day.getDate() - (6 - index));
    const start = day.getTime();
    const end = start + 24 * 60 * 60 * 1000;
    const dayRuns = runtime.runs.filter((run) => {
      const time = new Date(run.startedAt).getTime();
      return time >= start && time < end;
    });
    return {
      label: `${day.getMonth() + 1}/${day.getDate()}`,
      success: dayRuns.filter((run) => run.status === 'success').length,
      failed: dayRuns.filter((run) => run.status === 'failed').length,
    };
  });
  const healthTasks = [...runtime.tasks]
    .map((task) => ({ task, runs: taskRuns(task, runtime.runs) }))
    .sort((left, right) => {
      const leftLast = left.task.lastRunAt ?? '';
      const rightLast = right.task.lastRunAt ?? '';
      return rightLast.localeCompare(leftLast);
    })
    .slice(0, 5);

  const statusLabel = (runStatus: LocalRun['status']): string => t(STATUS_KEY[runStatus]);

  const issues: Array<{ tone: 'danger' | 'warn' | 'info'; title: string; detail: string }> = [];
  if (runtime.pausedRun) {
    issues.push({
      tone: 'danger',
      title: t('home.issues.pausedTitle', { name: runtime.pausedRun.taskName }),
      detail: runtime.pausedRun.error?.businessMessage ?? t('home.issues.pausedDetail'),
    });
  }
  if (failedWeek > 0 && !runtime.pausedRun) {
    issues.push({
      tone: 'warn',
      title: t('home.issues.failedWeek', { count: failedWeek }),
      detail: t('home.issues.failedWeekDetail'),
    });
  }
  if (runtime.pendingSummaries > 0) {
    issues.push({
      tone: 'info',
      title: t('home.issues.pendingSummaries', { count: runtime.pendingSummaries }),
      detail: t('home.issues.pendingDetail'),
    });
  }

  const trendCard = (
    <UiCard className="home-chart-card">
      <Flex align="center" justify="space-between" gap={12} className="card-head">
        <Typography.Title level={2}>{t('home.trend.title')}</Typography.Title>
        <Typography.Text type="secondary">{t('home.trend.subtitle')}</Typography.Text>
      </Flex>
      <RunTrendChart
        data={trend}
        successLabel={t('home.trend.success')}
        failedLabel={t('home.trend.failed')}
        emptyText={t('home.trend.empty')}
      />
    </UiCard>
  );

  if (runtime.tasks.length === 0) {
    return (
      <div className="page home-page">
        <PageHeader
          title={t('home.titleEmpty')}
          description={t('home.subtitleEmpty')}
          actions={
            <>
              <UiButton type="button" className="secondary" onClick={onRecord}>
                {t('home.recordWeb')}
              </UiButton>
              <UiButton type="button" className="secondary" onClick={onTemplates}>
                {t('home.browseTemplates')}
              </UiButton>
              <UiButton type="button" className="primary" onClick={onNewTask}>
                {t('home.newTask')}
              </UiButton>
            </>
          }
        />

        {status ? <Alert type="info" showIcon title={status} /> : null}

        <div className="grid home-stats">
          <UiCard className="stat-card">
            <Statistic title={t('home.stats.today')} value={todayRuns.length} />
          </UiCard>
          <UiCard className="stat-card">
            <Statistic title={t('home.stats.weekSuccess')} value={successRate(weekRuns)} />
          </UiCard>
          <UiCard className="stat-card">
            <Statistic
              title={t('home.stats.queue')}
              value={
                runtime.running.length > 0
                  ? t('home.stats.queueRunning', { count: runtime.running.length })
                  : runtime.queue.length > 0
                    ? t('home.stats.queueQueued', { count: runtime.queue.length })
                    : t('home.stats.queueIdle')
              }
            />
          </UiCard>
          <UiCard className="stat-card">
            <Statistic
              title={t('home.stats.enabled')}
              value={`${enabledTasks.length}/${runtime.tasks.length}`}
            />
          </UiCard>
        </div>

        {trendCard}

        <UiCard className="home-onboarding">
          <div className="home-onboarding-head">
            <div>
              <Tag color="blue">{t('home.onboardingTag')}</Tag>
              <Typography.Title level={2}>{t('home.onboardingTitle')}</Typography.Title>
              <Typography.Paragraph type="secondary">
                {t('home.onboardingDescription')}
              </Typography.Paragraph>
            </div>
            <Space wrap>
              <Tag>{t('home.tagLocal')}</Tag>
              <Tag>{t('home.tagActions')}</Tag>
              <Tag>{t('home.tagRecover')}</Tag>
            </Space>
          </div>
          <Steps
            size="small"
            items={[
              {
                title: t('home.step1Title'),
                content: t('home.step1Content'),
              },
              {
                title: t('home.step2Title'),
                content: t('home.step2Content'),
              },
              {
                title: t('home.step3Title'),
                content: t('home.step3Content'),
              },
            ]}
          />
          <div className="button-row">
            <UiButton type="button" className="primary" onClick={onRecord}>
              {t('home.recordOnce')}
            </UiButton>
            <UiButton type="button" className="secondary" onClick={onNewTask}>
              {t('home.startBlank')}
            </UiButton>
            <UiButton type="button" className="secondary" onClick={onTemplates}>
              {t('home.startTemplate')}
            </UiButton>
          </div>
        </UiCard>

        <div className="home-quick">
          <Typography.Title level={2}>{t('home.quick.title')}</Typography.Title>
          <div className="home-quick-grid">
            <UiCard className="home-quick-card" hoverable onClick={onRecord}>
              <VideoCameraOutlined className="home-quick-icon" />
              <strong>{t('home.quick.record')}</strong>
              <span>{t('home.quick.recordDesc')}</span>
            </UiCard>
            <UiCard className="home-quick-card" hoverable onClick={onTemplates}>
              <AppstoreOutlined className="home-quick-icon" />
              <strong>{t('home.quick.template')}</strong>
              <span>{t('home.quick.templateDesc')}</span>
            </UiCard>
            <UiCard className="home-quick-card" hoverable onClick={onNewTask}>
              <PlusSquareOutlined className="home-quick-icon" />
              <strong>{t('home.quick.blank')}</strong>
              <span>{t('home.quick.blankDesc')}</span>
            </UiCard>
            <UiCard className="home-quick-card" hoverable onClick={onOpenRuns}>
              <HistoryOutlined className="home-quick-icon" />
              <strong>{t('home.quick.runs')}</strong>
              <span>{t('home.quick.runsDesc')}</span>
            </UiCard>
          </div>
        </div>

        <div className="grid home-bottom-grid">
          <UiCard className="">
            <Typography.Title level={2}>{t('home.localStatus')}</Typography.Title>
            <Descriptions
              column={1}
              size="small"
              items={[
                {
                  key: 'version',
                  label: t('home.clientVersion'),
                  children: info?.version ?? '—',
                },
                { key: 'mode', label: t('home.executionMode'), children: t('home.localRun') },
                {
                  key: 'cloud',
                  label: t('home.cloudConnection'),
                  children: runtime.offline ? t('home.offlineAvailable') : t('home.online'),
                },
              ]}
            />
          </UiCard>
          <UiCard className="">
            <Flex align="center" justify="space-between" gap={12} className="card-head">
              <Typography.Title level={2}>{t('home.recent.title')}</Typography.Title>
              <UiButton type="button" className="secondary small" onClick={onOpenRuns}>
                {t('home.recent.all')}
              </UiButton>
            </Flex>
            {recentRuns.length === 0 ? (
              <Empty description={t('home.recent.empty')} />
            ) : (
              <List
                size="small"
                dataSource={recentRuns}
                renderItem={(run) => (
                  <List.Item
                    extra={
                      <Space size={12}>
                        <Typography.Text type="secondary">
                          {formatTime(run.startedAt, language)}
                        </Typography.Text>
                        <Typography.Text type="secondary">
                          {t('home.recent.seconds', {
                            seconds: (run.durationMs / 1000).toFixed(1),
                          })}
                        </Typography.Text>
                      </Space>
                    }
                  >
                    <Space>
                      <Tag
                        color={
                          run.status === 'success'
                            ? 'green'
                            : run.status === 'failed'
                              ? 'red'
                              : 'default'
                        }
                      >
                        {statusLabel(run.status)}
                      </Tag>
                      <Typography.Text strong>{run.taskName}</Typography.Text>
                    </Space>
                  </List.Item>
                )}
              />
            )}
          </UiCard>
          <UiCard className="">
            <Typography.Title level={2}>{t('home.ready')}</Typography.Title>
            <List
              size="small"
              dataSource={[t('home.ready1'), t('home.ready2'), t('home.ready3'), t('home.ready4')]}
              renderItem={(item) => <List.Item>{item}</List.Item>}
            />
          </UiCard>
        </div>
      </div>
    );
  }

  return (
    <div className="page home-page">
      <PageHeader
        title={t('home.title')}
        description={
          runtime.running.length > 0
            ? t('home.subtitleRunning', {
                count: runtime.running.length,
                names: runtime.running.map((item) => item.taskName).join(', '),
              })
            : runtime.queue.length > 0
              ? t('home.subtitleQueued', { count: runtime.queue.length })
              : t('home.subtitleIdle')
        }
        actions={
          <>
            <UiButton type="button" className="secondary" onClick={onRecord}>
              {t('home.record')}
            </UiButton>
            <UiButton type="button" className="secondary" onClick={onOpenTasks}>
              {t('home.myTasks')}
            </UiButton>
            <UiButton type="button" className="primary" onClick={onNewTask}>
              {t('home.newTask')}
            </UiButton>
          </>
        }
      />

      {status ? <Alert type="info" showIcon title={status} /> : null}

      <div className="grid home-stats">
        <UiCard className="stat-card">
          <Statistic title={t('home.stats.today')} value={todayRuns.length} />
        </UiCard>
        <UiCard className="stat-card">
          <Statistic title={t('home.stats.weekSuccess')} value={successRate(weekRuns)} />
        </UiCard>
        <UiCard className="stat-card">
          <Statistic
            title={t('home.stats.queue')}
            value={
              runtime.running.length > 0
                ? t('home.stats.queueRunning', { count: runtime.running.length })
                : runtime.queue.length > 0
                  ? t('home.stats.queueQueued', { count: runtime.queue.length })
                  : t('home.stats.queueIdle')
            }
          />
        </UiCard>
        <UiCard className="stat-card">
          <Statistic
            title={t('home.stats.enabled')}
            value={`${enabledTasks.length}/${runtime.tasks.length}`}
          />
        </UiCard>
      </div>

      {trendCard}

      <div className="grid">
        <UiCard className="home-attention">
          <Flex align="center" justify="space-between" gap={12} className="card-head">
            <Typography.Title level={2}>{t('home.attention.title')}</Typography.Title>
            <UiButton type="button" className="secondary small" onClick={onOpenRuns}>
              {t('home.attention.viewRuns')}
            </UiButton>
          </Flex>
          {issues.length === 0 ? (
            <Alert
              type="success"
              showIcon
              title={t('home.attention.allGood')}
              description={t('home.attention.allGoodDetail')}
            />
          ) : (
            <List
              dataSource={issues}
              renderItem={(issue) => (
                <List.Item
                  actions={[
                    <UiButton
                      key="action"
                      type="button"
                      className="secondary small"
                      onClick={issue.tone === 'info' ? onOpenSettings : onOpenRuns}
                    >
                      {issue.tone === 'info'
                        ? t('home.attention.openSettings')
                        : t('home.attention.handle')}
                    </UiButton>,
                  ]}
                >
                  <List.Item.Meta
                    avatar={
                      <Tag
                        color={
                          issue.tone === 'danger'
                            ? 'red'
                            : issue.tone === 'warn'
                              ? 'orange'
                              : 'blue'
                        }
                      >
                        {issue.tone === 'danger'
                          ? t('home.attention.tagFailed')
                          : issue.tone === 'warn'
                            ? t('home.attention.tagWarn')
                            : t('home.attention.tagInfo')}
                      </Tag>
                    }
                    title={issue.title}
                    description={issue.detail}
                  />
                </List.Item>
              )}
            />
          )}
        </UiCard>

        <UiCard className="home-next">
          <Flex align="center" justify="space-between" gap={12} className="card-head">
            <Typography.Title level={2}>{t('home.next.title')}</Typography.Title>
            <Tag color={nextTask ? 'green' : 'default'}>
              {nextTask ? t('home.next.planned') : t('home.next.none')}
            </Tag>
          </Flex>
          {nextTask ? (
            <>
              <strong className="home-next-name">{nextTask.name}</strong>
              <p className="muted">{scheduleText(nextTask.schedule)}</p>
              <p className="home-next-time">{nextRunText(nextTask.nextRunAt)}</p>
              <UiButton type="button" className="secondary small" onClick={onOpenTasks}>
                {t('home.next.adjust')}
              </UiButton>
            </>
          ) : (
            <>
              <p className="muted">{t('home.next.empty')}</p>
              <UiButton type="button" className="secondary small" onClick={onOpenTasks}>
                {t('home.next.set')}
              </UiButton>
            </>
          )}
        </UiCard>

        <UiCard className="">
          <Flex align="center" justify="space-between" gap={12} className="card-head">
            <Typography.Title level={2}>{t('home.recent.title')}</Typography.Title>
            <UiButton type="button" className="secondary small" onClick={onOpenRuns}>
              {t('home.recent.all')}
            </UiButton>
          </Flex>
          {recentRuns.length === 0 ? (
            <Empty description={t('home.recent.empty')} />
          ) : (
            <List
              size="small"
              dataSource={recentRuns}
              renderItem={(run) => (
                <List.Item
                  extra={
                    <Space size={12}>
                      <Typography.Text type="secondary">
                        {formatTime(run.startedAt, language)}
                      </Typography.Text>
                      <Typography.Text type="secondary">
                        {t('home.recent.seconds', {
                          seconds: (run.durationMs / 1000).toFixed(1),
                        })}
                      </Typography.Text>
                    </Space>
                  }
                >
                  <Space>
                    <Tag
                      color={
                        run.status === 'success'
                          ? 'green'
                          : run.status === 'failed'
                            ? 'red'
                            : 'default'
                      }
                    >
                      {statusLabel(run.status)}
                    </Tag>
                    <Typography.Text strong>{run.taskName}</Typography.Text>
                  </Space>
                </List.Item>
              )}
            />
          )}
        </UiCard>

        <UiCard className="">
          <Flex align="center" justify="space-between" gap={12} className="card-head">
            <Typography.Title level={2}>{t('home.health.title')}</Typography.Title>
            <UiButton type="button" className="secondary small" onClick={onOpenTasks}>
              {t('home.health.manage')}
            </UiButton>
          </Flex>
          <List
            size="small"
            dataSource={healthTasks}
            locale={{ emptyText: t('home.health.empty') }}
            renderItem={({ task, runs }) => (
              <List.Item
                extra={
                  <Tag color={runs.some((run) => run.status === 'failed') ? 'orange' : 'green'}>
                    {runs.length
                      ? t('home.health.runs', { rate: successRate(runs), count: runs.length })
                      : '—'}
                  </Tag>
                }
              >
                <List.Item.Meta
                  title={task.name}
                  description={
                    task.lastRunAt
                      ? t('home.health.lastRun', {
                          time: formatTime(task.lastRunAt, language),
                        })
                      : t('home.health.never')
                  }
                />
              </List.Item>
            )}
          />
        </UiCard>
      </div>

      <Typography.Paragraph type="secondary" className="home-footer-hint">
        {t('home.footer')}
      </Typography.Paragraph>
    </div>
  );
}
