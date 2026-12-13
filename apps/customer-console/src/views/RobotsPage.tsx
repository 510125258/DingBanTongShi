import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  App as AntdApp,
  Button,
  Card,
  Dropdown,
  Flex,
  Form,
  Input,
  InputNumber,
  Modal,
  Select,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import { PlusOutlined, ReloadOutlined } from '@ant-design/icons';

import {
  changeRobotStatus,
  createRobotGroup,
  fetchDevices,
  fetchRobotGroups,
  fetchRobots,
  heartbeatRobot,
  registerRobot,
  setRobotDraining,
  updateRobotPolicy,
  type OrgDevice,
  type OrgRobot,
  type OrgRobotGroup,
} from '../api';

const CAPABILITY_OPTIONS = [
  { value: 'browser', label: '浏览器' },
  { value: 'desktop', label: '桌面软件' },
  { value: 'data', label: '数据处理' },
  { value: 'file', label: '文件操作' },
  { value: 'ocr', label: '图像识别' },
  { value: 'excel', label: 'Excel' },
];

function statusTag(robot: OrgRobot) {
  if (robot.draining) return <Tag color="orange">排空中</Tag>;
  if (robot.status === 'online') return <Tag color="green">在线</Tag>;
  if (robot.status === 'busy') return <Tag color="blue">忙碌</Tag>;
  if (robot.status === 'disabled') return <Tag color="red">已禁用</Tag>;
  return <Tag>离线</Tag>;
}

function formatTime(value: string | null | undefined): string {
  if (!value) {
    return '—';
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString('zh-CN');
}

interface GroupFormValues {
  name: string;
  description?: string;
}

interface RobotFormValues {
  name: string;
  deviceId?: string;
  groupId?: string;
  capabilities?: string[];
}

interface PolicyFormValues {
  targetVersion?: string;
  maxConcurrency: number;
}

export function RobotsPage() {
  const { message } = AntdApp.useApp();
  const [robots, setRobots] = useState<OrgRobot[]>([]);
  const [groups, setGroups] = useState<OrgRobotGroup[]>([]);
  const [devices, setDevices] = useState<OrgDevice[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [groupOpen, setGroupOpen] = useState(false);
  const [robotOpen, setRobotOpen] = useState(false);
  const [policyRobot, setPolicyRobot] = useState<OrgRobot | null>(null);
  const [groupForm] = Form.useForm<GroupFormValues>();
  const [robotForm] = Form.useForm<RobotFormValues>();
  const [policyForm] = Form.useForm<PolicyFormValues>();

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [nextRobots, nextGroups, nextDevices] = await Promise.all([
        fetchRobots(),
        fetchRobotGroups(),
        fetchDevices(),
      ]);
      setRobots(nextRobots);
      setGroups(nextGroups);
      setDevices(nextDevices);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const groupName = (id: string | null) =>
    (id && groups.find((group) => group.id === id)?.name) || '—';

  async function submitGroup(values: GroupFormValues): Promise<void> {
    setBusy('group');
    try {
      await createRobotGroup({
        name: values.name.trim(),
        description: values.description?.trim(),
      });
      setGroupOpen(false);
      groupForm.resetFields();
      await load();
      message.success('机器人组已创建');
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy('');
    }
  }

  async function submitRobot(values: RobotFormValues): Promise<void> {
    setBusy('robot');
    try {
      await registerRobot({
        name: values.name.trim(),
        ...(values.deviceId ? { deviceId: values.deviceId } : {}),
        ...(values.groupId ? { groupId: values.groupId } : {}),
        capabilities: values.capabilities ?? ['browser'],
      });
      setRobotOpen(false);
      robotForm.resetFields();
      await load();
      message.success('机器人已注册');
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy('');
    }
  }

  async function runAction(
    robot: OrgRobot,
    action: 'heartbeat' | 'online' | 'offline' | 'disable' | 'drain',
  ): Promise<void> {
    setBusy(robot.id);
    try {
      if (action === 'heartbeat') {
        await heartbeatRobot(robot.id);
      } else if (action === 'drain') {
        await setRobotDraining(robot.id, !robot.draining);
      } else {
        await changeRobotStatus(robot.id, action === 'disable' ? 'disabled' : action);
      }
      await load();
      message.success(`已更新 ${robot.name}`);
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy('');
    }
  }

  function openPolicy(robot: OrgRobot): void {
    setPolicyRobot(robot);
    policyForm.setFieldsValue({
      targetVersion: robot.targetVersion ?? '',
      maxConcurrency: robot.maxConcurrency ?? 1,
    });
  }

  async function submitPolicy(values: PolicyFormValues): Promise<void> {
    if (!policyRobot) {
      return;
    }
    setBusy(policyRobot.id);
    try {
      await updateRobotPolicy(policyRobot.id, {
        targetVersion: values.targetVersion?.trim() ?? '',
        maxConcurrency: values.maxConcurrency,
      });
      setPolicyRobot(null);
      await load();
      message.success('机器人策略已更新');
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy('');
    }
  }

  return (
    <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
      <Flex align="flex-start" justify="space-between" gap={16} wrap>
        <div>
          <Typography.Title level={3} style={{ margin: 0 }}>
            机器人管理
          </Typography.Title>
          <Typography.Text type="secondary">
            管理机器人组、在线状态、版本策略和排空。
          </Typography.Text>
        </div>
        <Space>
          <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void load()}>
            刷新
          </Button>
          <Button
            onClick={() => {
              groupForm.resetFields();
              setGroupOpen(true);
            }}
          >
            新建机器人组
          </Button>
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => {
              robotForm.resetFields();
              robotForm.setFieldsValue({ capabilities: ['browser'] });
              setRobotOpen(true);
            }}
          >
            注册机器人
          </Button>
        </Space>
      </Flex>

      {error ? <Alert type="error" showIcon title={error} /> : null}

      <Card title="机器人组">
        {groups.length === 0 ? (
          <Typography.Text type="secondary">还没有机器人组。</Typography.Text>
        ) : (
          <Space wrap size={[8, 8]}>
            {groups.map((group) => (
              <Tag key={group.id} color="geekblue">
                {group.name}
                {group.description ? ` · ${group.description}` : ''}
              </Tag>
            ))}
          </Space>
        )}
      </Card>

      <Card>
        <Table<OrgRobot>
          size="small"
          rowKey="id"
          loading={loading}
          dataSource={robots}
          pagination={{ pageSize: 10, showSizeChanger: true, pageSizeOptions: [10, 20, 50] }}
          scroll={{ x: 1180 }}
          columns={[
            {
              title: '名称',
              dataIndex: 'name',
              width: 240,
              render: (value: string, robot) => (
                <Flex vertical gap={2}>
                  <Typography.Text strong>{value}</Typography.Text>
                  <Typography.Text type="secondary" ellipsis>
                    {robot.id}
                  </Typography.Text>
                </Flex>
              ),
            },
            { title: '状态', width: 100, render: (_value, robot) => statusTag(robot) },
            {
              title: '机器人组',
              width: 150,
              render: (_value, robot) => groupName(robot.groupId),
            },
            {
              title: '能力',
              width: 220,
              render: (_value, robot) =>
                robot.capabilities.length
                  ? robot.capabilities.map((item) => <Tag key={item}>{item}</Tag>)
                  : '—',
            },
            { title: '版本', dataIndex: 'version', width: 90 },
            { title: '并发', width: 80, render: (_value, robot) => robot.maxConcurrency ?? 1 },
            {
              title: '最后心跳',
              dataIndex: 'lastHeartbeatAt',
              width: 170,
              render: (value: string | null) => formatTime(value),
            },
            {
              title: '操作',
              width: 110,
              render: (_value, robot) => (
                <Dropdown
                  trigger={['click']}
                  menu={{
                    items: [
                      { key: 'heartbeat', label: '刷新心跳' },
                      { key: 'online', label: '上线' },
                      { key: 'offline', label: '离线' },
                      {
                        key: 'drain',
                        label: robot.draining ? '取消排空' : '排空',
                      },
                      { key: 'policy', label: '版本与并发策略' },
                      { type: 'divider' },
                      { key: 'disable', label: '禁用', danger: true },
                    ],
                    onClick: ({ key }) => {
                      if (key === 'policy') {
                        openPolicy(robot);
                        return;
                      }
                      void runAction(
                        robot,
                        key as 'heartbeat' | 'online' | 'offline' | 'disable' | 'drain',
                      );
                    },
                  }}
                >
                  <Button size="small" loading={busy === robot.id}>
                    操作
                  </Button>
                </Dropdown>
              ),
            },
          ]}
        />
      </Card>

      <Modal
        open={groupOpen}
        title="新建机器人组"
        okText="创建"
        cancelText="取消"
        confirmLoading={busy === 'group'}
        onOk={() => groupForm.submit()}
        onCancel={() => setGroupOpen(false)}
        destroyOnHidden
      >
        <Form<GroupFormValues>
          form={groupForm}
          layout="vertical"
          requiredMark="optional"
          onFinish={(values) => void submitGroup(values)}
        >
          <Form.Item
            label="机器人组名称"
            name="name"
            rules={[{ required: true, message: '请填写机器人组名称' }]}
          >
            <Input />
          </Form.Item>
          <Form.Item label="说明" name="description">
            <Input placeholder="可选" />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        open={robotOpen}
        title="注册机器人"
        okText="注册"
        cancelText="取消"
        confirmLoading={busy === 'robot'}
        onOk={() => robotForm.submit()}
        onCancel={() => setRobotOpen(false)}
        destroyOnHidden
      >
        <Form<RobotFormValues>
          form={robotForm}
          layout="vertical"
          requiredMark="optional"
          onFinish={(values) => void submitRobot(values)}
        >
          <Form.Item
            label="机器人名称"
            name="name"
            rules={[{ required: true, message: '请填写机器人名称' }]}
          >
            <Input />
          </Form.Item>
          <Form.Item label="绑定设备" name="deviceId">
            <Select
              allowClear
              placeholder="可选"
              options={devices.map((device) => ({
                value: device.id,
                label: `${device.name}（${device.status}）`,
              }))}
            />
          </Form.Item>
          <Form.Item label="机器人组" name="groupId">
            <Select
              allowClear
              placeholder="可选"
              options={groups.map((group) => ({ value: group.id, label: group.name }))}
            />
          </Form.Item>
          <Form.Item label="能力" name="capabilities">
            <Select mode="tags" options={CAPABILITY_OPTIONS} />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        open={policyRobot !== null}
        title={`机器人策略 · ${policyRobot?.name ?? ''}`}
        okText="保存"
        cancelText="取消"
        confirmLoading={busy === policyRobot?.id}
        onOk={() => policyForm.submit()}
        onCancel={() => setPolicyRobot(null)}
        destroyOnHidden
      >
        <Form<PolicyFormValues>
          form={policyForm}
          layout="vertical"
          requiredMark="optional"
          onFinish={(values) => void submitPolicy(values)}
        >
          <Form.Item label="目标版本" name="targetVersion">
            <Input placeholder="留空表示不锁定版本" />
          </Form.Item>
          <Form.Item label="最大并发" name="maxConcurrency">
            <InputNumber min={1} max={16} style={{ width: '100%' }} />
          </Form.Item>
        </Form>
      </Modal>
    </Space>
  );
}
