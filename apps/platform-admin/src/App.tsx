import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  Avatar,
  Button,
  Card,
  Empty,
  Flex,
  Layout,
  Menu,
  Result,
  Space,
  Tag,
  Typography,
} from 'antd';
import type { MenuProps } from 'antd';
import {
  ApiOutlined,
  AppstoreAddOutlined,
  AuditOutlined,
  BankOutlined,
  ClusterOutlined,
  DashboardOutlined,
  DownloadOutlined,
  FolderOpenOutlined,
  IdcardOutlined,
  LaptopOutlined,
  LogoutOutlined,
  TeamOutlined,
} from '@ant-design/icons';

import { clearSession, loadSession, login, type PlatformSession } from './api';
import { BrandMark } from './BrandMark';
import { AuditPage } from './views/AuditPage';
import { ConnectorsPage } from './views/ConnectorsPage';
import { ContentPage } from './views/ContentPage';
import { DevicesPage } from './views/DevicesPage';
import { InstancesPage } from './views/InstancesPage';
import { LeadsPage } from './views/LeadsPage';
import { LicensesPage } from './views/LicensesPage';
import { LoginPage } from './views/LoginPage';
import { OverviewPage } from './views/OverviewPage';
import { PluginsPage } from './views/PluginsPage';
import { PublishersPage } from './views/PublishersPage';
import { TenantsPage } from './views/TenantsPage';

interface MenuItem {
  key: string;
  label: string;
  icon: ReactNode;
  group: string;
  description: string;
}

const MENU_ITEMS: MenuItem[] = [
  {
    key: 'overview',
    label: '概览',
    icon: <DashboardOutlined />,
    group: '平台',
    description: '平台租户、运行质量与灾备状态。',
  },
  {
    key: 'tenants',
    label: '企业租户',
    icon: <BankOutlined />,
    group: '租户与许可',
    description: '创建企业、维护套餐和配额。',
  },
  {
    key: 'licenses',
    label: '许可证',
    icon: <IdcardOutlined />,
    group: '租户与许可',
    description: '签发、续期和撤销许可证。',
  },
  {
    key: 'devices',
    label: '设备',
    icon: <LaptopOutlined />,
    group: '租户与许可',
    description: '查看全平台设备与激活状态。',
  },
  {
    key: 'instances',
    label: '实例与容量',
    icon: <ClusterOutlined />,
    group: '运行与容量',
    description: '运行实例、容量趋势和跨实例日志。',
  },
  {
    key: 'content',
    label: '内容运营',
    icon: <FolderOpenOutlined />,
    group: '运行与容量',
    description: '平台内容、模板和发布记录。',
  },
  {
    key: 'plugins',
    label: '插件市场',
    icon: <AppstoreAddOutlined />,
    group: '市场与生态',
    description: '审核插件版本、吊销和下载。',
  },
  {
    key: 'publishers',
    label: '发布者',
    icon: <TeamOutlined />,
    group: '市场与生态',
    description: '发布者资质、公钥和结算信息。',
  },
  {
    key: 'connectors',
    label: '连接器注册表',
    icon: <ApiOutlined />,
    group: '市场与生态',
    description: '连接器与模板清单、审核状态。',
  },
  {
    key: 'leads',
    label: '线索与下载',
    icon: <DownloadOutlined />,
    group: '运营',
    description: '官网线索、下载和转化记录。',
  },
  {
    key: 'audit',
    label: '平台审计',
    icon: <AuditOutlined />,
    group: '运营',
    description: '全平台管理员操作审计。',
  },
];

const GROUP_ORDER = ['平台', '租户与许可', '运行与容量', '市场与生态', '运营'];

function readRoute(): string {
  const hash = window.location.hash.replace(/^#\/?/, '');
  return hash.split('?')[0] || 'overview';
}

export function App() {
  const [session, setSession] = useState<PlatformSession | null>(() => loadSession());
  const [route, setRoute] = useState(readRoute);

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
    setSession(result.session);
    navigate('overview');
    return { mfaRequired: false };
  }

  function logout(): void {
    clearSession();
    setSession(null);
  }

  const menuItems: MenuProps['items'] = useMemo(
    () =>
      GROUP_ORDER.map((group) => ({
        type: 'group' as const,
        key: `group-${group}`,
        label: group,
        children: MENU_ITEMS.filter((item) => item.group === group).map((item) => ({
          key: item.key,
          icon: item.icon,
          label: item.label,
        })),
      })).filter((group) => group.children.length > 0),
    [],
  );

  const activeItem = MENU_ITEMS.find((item) => item.key === route) ?? MENU_ITEMS[0]!;

  if (!session) {
    return <LoginPage onLogin={handleLogin} />;
  }

  return (
    <Layout className="admin-shell">
      <Layout.Sider className="admin-sider" width={236} theme="light" breakpoint="lg">
        <div className="admin-brand">
          <span className="admin-brand-mark">
            <BrandMark />
          </span>
          <div>
            <strong>顶班同事</strong>
            <span>平台运营</span>
          </div>
        </div>
        <Menu
          className="admin-menu"
          mode="inline"
          selectedKeys={[activeItem.key]}
          items={menuItems}
          onClick={({ key }) => navigate(key)}
        />
      </Layout.Sider>
      <Layout>
        <Layout.Header className="admin-header">
          <Flex align="center" justify="space-between" gap={16} style={{ width: '100%' }}>
            <div>
              <Typography.Text type="secondary" className="admin-breadcrumb">
                平台运营 / {activeItem.label}
              </Typography.Text>
            </div>
            <Space size={12}>
              <Tag color="blue">平台管理员</Tag>
              <Avatar>{session.user.name.slice(0, 1)}</Avatar>
              <Button icon={<LogoutOutlined />} onClick={logout}>
                退出
              </Button>
            </Space>
          </Flex>
        </Layout.Header>
        <Layout.Content className="admin-content">
          <div className="admin-page">
            {route === 'overview' ? (
              <OverviewPage />
            ) : route === 'tenants' ? (
              <TenantsPage />
            ) : route === 'licenses' ? (
              <LicensesPage />
            ) : route === 'devices' ? (
              <DevicesPage />
            ) : route === 'instances' ? (
              <InstancesPage />
            ) : route === 'content' ? (
              <ContentPage />
            ) : route === 'plugins' ? (
              <PluginsPage />
            ) : route === 'publishers' ? (
              <PublishersPage />
            ) : route === 'connectors' ? (
              <ConnectorsPage />
            ) : route === 'leads' ? (
              <LeadsPage />
            ) : route === 'audit' ? (
              <AuditPage />
            ) : (
              <Card title={activeItem.label}>
                <Result
                  status="info"
                  title={activeItem.label}
                  subTitle={activeItem.description}
                  extra={
                    <Empty
                      image={Empty.PRESENTED_IMAGE_SIMPLE}
                      description="该模块将在后续批次接入平台 API。"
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
