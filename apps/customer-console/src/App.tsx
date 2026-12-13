import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  Alert,
  Avatar,
  Button,
  Card,
  Empty,
  Flex,
  Layout,
  Menu,
  Result,
  Space,
  Spin,
  Tag,
  Typography,
} from 'antd';
import type { MenuProps } from 'antd';
import {
  AppstoreAddOutlined,
  AuditOutlined,
  BlockOutlined,
  DashboardOutlined,
  FileTextOutlined,
  FolderOpenOutlined,
  IdcardOutlined,
  KeyOutlined,
  LaptopOutlined,
  LineChartOutlined,
  LogoutOutlined,
  MonitorOutlined,
  PieChartOutlined,
  RobotOutlined,
  RocketOutlined,
  SafetyCertificateOutlined,
  TeamOutlined,
  UnorderedListOutlined,
} from '@ant-design/icons';

import { clearSession, fetchMe, loadSession, login, storeSsoSession, type Session } from './api';
import { BrandMark } from './BrandMark';
import { AuditPage } from './views/AuditPage';
import { ContentPage } from './views/ContentPage';
import { DevicesPage } from './views/DevicesPage';
import { ElementsPage } from './views/ElementsPage';
import { LicensePage } from './views/LicensePage';
import { LoginPage } from './views/LoginPage';
import { MarketplacePage } from './views/MarketplacePage';
import { MembersPage } from './views/MembersPage';
import { ObservabilityPage } from './views/ObservabilityPage';
import { OverviewPage } from './views/OverviewPage';
import { PermissionsPage } from './views/PermissionsPage';
import { QueuesPage } from './views/QueuesPage';
import { ReleasesPage } from './views/ReleasesPage';
import { RemoteSessionsPage } from './views/RemoteSessionsPage';
import { RobotsPage } from './views/RobotsPage';
import { SchedulerPage } from './views/SchedulerPage';
import { SsoPage } from './views/SsoPage';
import { SummariesPage } from './views/SummariesPage';
import { UsagePage } from './views/UsagePage';

interface MenuItem {
  key: string;
  label: string;
  icon: ReactNode;
  permission: string;
  group: string;
  description: string;
}

const MENU_ITEMS: MenuItem[] = [
  {
    key: 'overview',
    label: '企业概览',
    icon: <DashboardOutlined />,
    permission: 'org:read',
    group: '概览',
    description: '企业信息、成员设备、运行和用量概况。',
  },
  {
    key: 'observability',
    label: '监控与告警',
    icon: <LineChartOutlined />,
    permission: 'metrics:read',
    group: '运营',
    description: '运行指标、SLO 目标和告警配置。',
  },
  {
    key: 'queues',
    label: '工作队列',
    icon: <UnorderedListOutlined />,
    permission: 'queue:read',
    group: '运营',
    description: '创建队列、添加事项和查看消费状态。',
  },
  {
    key: 'robots',
    label: '机器人管理',
    icon: <RobotOutlined />,
    permission: 'robot:read',
    group: '运营',
    description: '机器人组、在线状态、策略和远程会话。',
  },
  {
    key: 'releases',
    label: '发布与变更',
    icon: <RocketOutlined />,
    permission: 'release:read',
    group: '运营',
    description: '审批、部署和回滚本机上传的已发布任务。',
  },
  {
    key: 'summaries',
    label: '运行摘要',
    icon: <FileTextOutlined />,
    permission: 'summary:read',
    group: '运营',
    description: '运行摘要、失败证据和证据保留策略。',
  },
  {
    key: 'members',
    label: '成员管理',
    icon: <TeamOutlined />,
    permission: 'org:read',
    group: '成员与权限',
    description: '邀请成员、调整角色和部门。',
  },
  {
    key: 'permissions',
    label: '权限管理',
    icon: <SafetyCertificateOutlined />,
    permission: 'role:read',
    group: '成员与权限',
    description: '基础角色权限、自定义角色和成员例外授权。',
  },
  {
    key: 'sso',
    label: '单点登录',
    icon: <KeyOutlined />,
    permission: 'sso:read',
    group: '成员与权限',
    description: 'OIDC 配置和 SCIM 自动开通。',
  },
  {
    key: 'devices',
    label: '设备管理',
    icon: <LaptopOutlined />,
    permission: 'org:read',
    group: '设备与内容',
    description: '审批设备、解除绑定和查看设备状态。',
  },
  {
    key: 'content',
    label: '内容管理',
    icon: <FolderOpenOutlined />,
    permission: 'org:read',
    group: '设备与内容',
    description: '云端内容、模板和工作流快照。',
  },
  {
    key: 'audit',
    label: '审计日志',
    icon: <AuditOutlined />,
    permission: 'audit:read',
    group: '审计与许可',
    description: '企业操作审计、筛选和导出。',
  },
  {
    key: 'license',
    label: '许可证',
    icon: <IdcardOutlined />,
    permission: 'license:read',
    group: '审计与许可',
    description: '套餐、席位、到期时间和授权设备。',
  },
  {
    key: 'marketplace',
    label: '插件与连接器',
    icon: <AppstoreAddOutlined />,
    permission: 'org:read',
    group: '扩展',
    description: '提交和查看插件、连接器与模板。',
  },
  {
    key: 'elements',
    label: '共享元素库',
    icon: <BlockOutlined />,
    permission: 'element:read',
    group: '扩展',
    description: '维护企业共享的元素定位与截图。',
  },
  {
    key: 'usage',
    label: '用量与配额',
    icon: <PieChartOutlined />,
    permission: 'org:read',
    group: '扩展',
    description: '运行、存储、接口限额和成本。',
  },
  {
    key: 'remote-sessions',
    label: '远程会话',
    icon: <MonitorOutlined />,
    permission: 'robot:read',
    group: '扩展',
    description: '审批和结束机器人远程会话，不包含实时画面。',
  },
  {
    key: 'scheduler',
    label: '调度锁',
    icon: <UnorderedListOutlined />,
    permission: 'queue:read',
    group: '扩展',
    description: '查看队列调度锁和占用的机器人。',
  },
];

const GROUP_ORDER = ['概览', '运营', '成员与权限', '设备与内容', '审计与许可', '扩展'];

function readRoute(): string {
  const hash = window.location.hash.replace(/^#\/?/, '');
  if (!hash || hash.startsWith('sso=')) {
    return 'overview';
  }
  return hash.split('?')[0] || 'overview';
}

export function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [booting, setBooting] = useState(true);
  const [route, setRoute] = useState(readRoute);
  const [bootError, setBootError] = useState('');

  useEffect(() => {
    let active = true;
    async function boot(): Promise<void> {
      const hash = window.location.hash;
      if (hash.startsWith('#sso=')) {
        const payload = decodeURIComponent(hash.slice('#sso='.length));
        const stored = storeSsoSession(window.location.origin, payload);
        window.history.replaceState(null, '', `${window.location.pathname}#/overview`);
        if (!stored) {
          setBootError('SSO 登录信息无效，请重新登录。');
          setBooting(false);
          return;
        }
      }
      const existing = loadSession();
      if (existing) {
        try {
          const me = await fetchMe();
          if (active) {
            setSession(me);
          }
        } catch (cause) {
          if (active) {
            setBootError(cause instanceof Error ? cause.message : String(cause));
          }
          clearSession();
        }
      }
      if (active) {
        setBooting(false);
      }
    }
    void boot();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    function onHashChange(): void {
      setRoute(readRoute());
    }
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  function navigate(key: string): void {
    window.location.hash = `#/${key}`;
    setRoute(key);
  }

  async function handleLogin(
    baseUrl: string,
    email: string,
    password: string,
    totpCode?: string,
  ): Promise<{ mfaRequired: boolean }> {
    const result = await login(baseUrl, email, password, totpCode);
    if (result.mfaRequired) {
      return { mfaRequired: true };
    }
    const me = await fetchMe();
    setSession(me);
    navigate('overview');
    return { mfaRequired: false };
  }

  function logout(): void {
    clearSession();
    setSession(null);
  }

  const visibleItems = useMemo(() => {
    if (!session) {
      return [];
    }
    const permissions = new Set(session.permissions);
    return MENU_ITEMS.filter((item) => permissions.size === 0 || permissions.has(item.permission));
  }, [session]);

  const menuItems: MenuProps['items'] = useMemo(
    () =>
      GROUP_ORDER.map((group) => ({
        type: 'group' as const,
        key: `group-${group}`,
        label: group,
        children: visibleItems
          .filter((item) => item.group === group)
          .map((item) => ({
            key: item.key,
            icon: item.icon,
            label: item.label,
          })),
      })).filter((group) => group.children.length > 0),
    [visibleItems],
  );

  const activeItem =
    visibleItems.find((item) => item.key === route) ?? visibleItems[0] ?? MENU_ITEMS[0]!;

  if (booting) {
    return (
      <Flex className="console-boot" align="center" justify="center">
        <Spin size="large" />
      </Flex>
    );
  }

  if (!session) {
    return (
      <Space orientation="vertical" size={16} className="console-login-wrap">
        {bootError ? (
          <Alert type="error" showIcon title={bootError} className="console-boot-error" />
        ) : null}
        <LoginPage onLogin={handleLogin} />
      </Space>
    );
  }

  return (
    <Layout className="console-shell">
      <Layout.Sider className="console-sider" width={236} theme="light" breakpoint="lg">
        <div className="console-brand">
          <span className="console-brand-mark">
            <BrandMark />
          </span>
          <div>
            <strong>顶班同事</strong>
            <span>企业控制台</span>
          </div>
        </div>
        <Menu
          className="console-menu"
          mode="inline"
          selectedKeys={[activeItem.key]}
          items={menuItems}
          onClick={({ key }) => navigate(key)}
        />
      </Layout.Sider>
      <Layout>
        <Layout.Header className="console-header">
          <Flex align="center" justify="space-between" gap={16} style={{ width: '100%' }}>
            <div>
              <Typography.Text type="secondary" className="console-breadcrumb">
                {session.tenant.name} / {activeItem.label}
              </Typography.Text>
            </div>
            <Space size={12}>
              <Tag color="blue">{session.user.role}</Tag>
              <Avatar>{session.user.name.slice(0, 1)}</Avatar>
              <Button icon={<LogoutOutlined />} onClick={logout}>
                退出
              </Button>
            </Space>
          </Flex>
        </Layout.Header>
        <Layout.Content className="console-content">
          <div className="console-page">
            {route === 'overview' ? (
              <OverviewPage session={session} />
            ) : route === 'observability' ? (
              <ObservabilityPage />
            ) : route === 'queues' ? (
              <QueuesPage />
            ) : route === 'robots' ? (
              <RobotsPage />
            ) : route === 'releases' ? (
              <ReleasesPage />
            ) : route === 'summaries' ? (
              <SummariesPage />
            ) : route === 'members' ? (
              <MembersPage />
            ) : route === 'permissions' ? (
              <PermissionsPage />
            ) : route === 'sso' ? (
              <SsoPage />
            ) : route === 'devices' ? (
              <DevicesPage />
            ) : route === 'content' ? (
              <ContentPage />
            ) : route === 'audit' ? (
              <AuditPage />
            ) : route === 'license' ? (
              <LicensePage />
            ) : route === 'marketplace' ? (
              <MarketplacePage />
            ) : route === 'elements' ? (
              <ElementsPage />
            ) : route === 'usage' ? (
              <UsagePage />
            ) : route === 'remote-sessions' ? (
              <RemoteSessionsPage />
            ) : route === 'scheduler' ? (
              <SchedulerPage />
            ) : (
              <Card title={activeItem.label}>
                <Result
                  status="info"
                  title={activeItem.label}
                  subTitle={activeItem.description}
                  extra={
                    <Empty
                      image={Empty.PRESENTED_IMAGE_SIMPLE}
                      description="该模块将在后续批次接入云端 API。"
                    />
                  }
                />
              </Card>
            )}
          </div>
        </Layout.Content>
      </Layout>
    </Layout>
  );
}
