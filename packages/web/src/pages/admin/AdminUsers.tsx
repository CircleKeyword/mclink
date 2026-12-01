import { DeleteOutlined, EditOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import {
  App as AntApp,
  Avatar,
  Button,
  Card,
  Form,
  Input,
  Modal,
  Popconfirm,
  Select,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import { useState } from 'react';
import { api, ApiError, type AdminUser } from '../../api';
import { useAsync } from '../../hooks';
import { relativeTime } from '../../theme';

const { Text } = Typography;

interface EditForm {
  mcName: string;
  mcUuid?: string;
  email?: string;
  role: 'member' | 'moderator' | 'admin';
  status: 'active' | 'banned';
  banReason?: string;
  password?: string;
}

export default function AdminUsers() {
  const { message } = AntApp.useApp();
  const [page, setPage] = useState(1);
  const [q, setQ] = useState('');
  const [keyword, setKeyword] = useState('');
  const [editing, setEditing] = useState<AdminUser | null>(null);
  const [form] = Form.useForm<EditForm>();
  const [saving, setSaving] = useState(false);

  const users = useAsync(() => api.adminUsers({ q: q || undefined, page, pageSize: 20 }), [q, page]);

  const openEdit = (user: AdminUser) => {
    setEditing(user);
    form.setFieldsValue({
      mcName: user.mcName,
      mcUuid: user.mcUuid ?? '',
      email: user.email ?? '',
      role: user.role,
      status: user.status,
      banReason: user.banReason ?? '',
      password: '',
    });
  };

  const save = async () => {
    if (!editing) return;
    const values = await form.validateFields();
    setSaving(true);
    try {
      await api.adminUpdateUser(editing.id, {
        mcName: values.mcName,
        mcUuid: values.mcUuid?.trim() || null,
        email: values.email?.trim() || null,
        role: values.role,
        status: values.status,
        banReason: values.status === 'banned' ? values.banReason ?? '' : null,
        ...(values.password ? { password: values.password } : {}),
      });
      message.success('已保存');
      setEditing(null);
      users.reload();
    } catch (error) {
      message.error(error instanceof ApiError ? error.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const remove = async (user: AdminUser) => {
    try {
      await api.adminDeleteUser(user.id);
      message.success('已删除');
      users.reload();
    } catch (error) {
      message.error(error instanceof ApiError ? error.message : '删除失败');
    }
  };

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <Card
        title="用户管理"
        extra={
          <Space>
            <Input
              allowClear
              prefix={<SearchOutlined />}
              placeholder="搜索账号 / 游戏名 / 邮箱"
              value={keyword}
              onChange={(event) => setKeyword(event.target.value)}
              onPressEnter={() => {
                setPage(1);
                setQ(keyword.trim());
              }}
              style={{ width: 240 }}
            />
            <Button
              onClick={() => {
                setPage(1);
                setQ(keyword.trim());
              }}
            >
              搜索
            </Button>
            <Button icon={<ReloadOutlined />} onClick={users.reload} />
          </Space>
        }
      >
        <Table<AdminUser>
          rowKey="id"
          loading={users.loading}
          dataSource={users.data?.items ?? []}
          pagination={{
            current: page,
            pageSize: 20,
            total: users.data?.total ?? 0,
            onChange: setPage,
            showSizeChanger: false,
          }}
          columns={[
            {
              title: '玩家',
              render: (_value, record) => (
                <Space>
                  <Avatar style={{ background: record.avatarColor }}>{record.username.slice(0, 1).toUpperCase()}</Avatar>
                  <div style={{ lineHeight: 1.3 }}>
                    <div style={{ fontWeight: 600 }}>{record.mcName}</div>
                    <Text type="secondary" style={{ fontSize: 12 }}>
                      {record.username}
                      {record.email ? ` · ${record.email}` : ''}
                    </Text>
                  </div>
                </Space>
              ),
            },
            {
              title: '角色',
              dataIndex: 'role',
              width: 100,
              render: (role: string) => (
                <Tag color={role === 'admin' ? 'red' : role === 'moderator' ? 'gold' : 'blue'}>
                  {role === 'admin' ? '管理员' : role === 'moderator' ? '版主' : '成员'}
                </Tag>
              ),
            },
            {
              title: '状态',
              dataIndex: 'status',
              width: 100,
              render: (status: string) => (status === 'active' ? <Tag color="green">正常</Tag> : <Tag>已封禁</Tag>),
            },
            {
              title: 'UUID',
              dataIndex: 'mcUuid',
              width: 130,
              render: (uuid: string) => (
                <Text type="secondary" style={{ fontSize: 11, fontFamily: 'monospace' }} copyable={{ text: uuid }}>
                  {uuid.slice(0, 10)}…
                </Text>
              ),
            },
            {
              title: '最近登录',
              dataIndex: 'lastLoginAt',
              width: 120,
              render: (value: string | null) => (
                <Text type="secondary" style={{ fontSize: 12 }}>
                  {value ? relativeTime(value) : '从未'}
                </Text>
              ),
            },
            {
              title: '操作',
              width: 150,
              render: (_value, record) => (
                <Space size={4}>
                  <Button size="small" type="link" icon={<EditOutlined />} onClick={() => openEdit(record)}>
                    编辑
                  </Button>
                  <Popconfirm title={`删除 ${record.mcName}？`} description="账号与游戏角色将同时被移除，无法恢复。" onConfirm={() => void remove(record)}>
                    <Button size="small" type="link" danger icon={<DeleteOutlined />} />
                  </Popconfirm>
                </Space>
              ),
            },
          ]}
        />
      </Card>

      <Modal
        title={`编辑用户：${editing?.mcName ?? ''}`}
        open={editing !== null}
        onCancel={() => setEditing(null)}
        onOk={() => void save()}
        confirmLoading={saving}
        okText="保存"
        destroyOnClose
      >
        <Form form={form} layout="vertical" requiredMark={false} preserve={false}>
          <Form.Item
            name="mcName"
            label="游戏内角色名"
            rules={[{ pattern: /^[A-Za-z0-9_]{3,16}$/, message: '3-16 位字母、数字或下划线' }]}
          >
            <Input />
          </Form.Item>
          <Form.Item
            name="mcUuid"
            label="游戏 UUID（迁移时保留老存档用）"
            rules={[{ pattern: /^[0-9a-fA-F-]{32,36}$/, message: 'UUID 格式不正确' }]}
          >
            <Input placeholder="留空则按角色名自动生成" />
          </Form.Item>
          <Form.Item name="email" label="邮箱" rules={[{ type: 'email', message: '邮箱格式不正确' }]}>
            <Input placeholder="可留空" />
          </Form.Item>
          <Space size={12} style={{ display: 'flex' }}>
            <Form.Item name="role" label="角色" style={{ flex: 1 }}>
              <Select
                options={[
                  { value: 'member', label: '成员' },
                  { value: 'moderator', label: '版主' },
                  { value: 'admin', label: '管理员' },
                ]}
              />
            </Form.Item>
            <Form.Item name="status" label="状态" style={{ flex: 1 }}>
              <Select
                options={[
                  { value: 'active', label: '正常' },
                  { value: 'banned', label: '封禁' },
                ]}
              />
            </Form.Item>
          </Space>
          <Form.Item noStyle shouldUpdate={(prev, next) => prev.status !== next.status}>
            {({ getFieldValue }) =>
              getFieldValue('status') === 'banned' ? (
                <Form.Item name="banReason" label="封禁原因">
                  <Input placeholder="会展示给该玩家" />
                </Form.Item>
              ) : null
            }
          </Form.Item>
          <Form.Item
            name="password"
            label="重置密码"
            extra="留空则不修改；修改后该用户的所有登录会话会失效"
            rules={[{ min: 8, message: '至少 8 位' }]}
          >
            <Input.Password placeholder="输入新密码" autoComplete="new-password" />
          </Form.Item>
        </Form>
      </Modal>
    </Space>
  );
}
