import {
  ApiOutlined,
  CopyOutlined,
  IdcardOutlined,
  KeyOutlined,
  LogoutOutlined,
  SafetyOutlined,
  UserOutlined,
} from '@ant-design/icons';
import {
  Alert,
  App as AntApp,
  Avatar,
  Button,
  Card,
  Col,
  Descriptions,
  Form,
  Input,
  Row,
  Space,
  Tag,
  Typography,
} from 'antd';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { PublicUser } from '@mclink/shared';
import { api, ApiError } from '../api';
import { useSession } from '../session';

const { Title, Text, Paragraph } = Typography;

export default function ProfilePage() {
  const { message, modal } = AntApp.useApp();
  const { user, config, signOut, applyUser } = useSession();
  const navigate = useNavigate();
  const [profileForm] = Form.useForm<{ email?: string; mcName: string }>();
  const [passwordForm] = Form.useForm<{ currentPassword: string; newPassword: string; confirm: string }>();
  const [savingProfile, setSavingProfile] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);

  if (!user) return null;

  const updateProfile = async (values: { email?: string; mcName: string }) => {
    setSavingProfile(true);
    try {
      const result = await api.updateProfile({
        email: values.email?.trim() || null,
        mcName: values.mcName?.trim() || user.mcName,
      });
      applyUser(result.user as PublicUser);
      message.success('资料已更新');
    } catch (error) {
      message.error(error instanceof ApiError ? error.message : '保存失败');
    } finally {
      setSavingProfile(false);
    }
  };

  const changePassword = async (values: { currentPassword: string; newPassword: string; confirm: string }) => {
    if (values.newPassword !== values.confirm) {
      message.error('两次输入的新密码不一致');
      return;
    }
    setSavingPassword(true);
    try {
      await api.changePassword(values.currentPassword, values.newPassword);
      message.success('密码已更新');
      passwordForm.resetFields();
    } catch (error) {
      message.error(error instanceof ApiError ? error.message : '修改失败');
    } finally {
      setSavingPassword(false);
    }
  };

  const uuid = user.mcUuid;

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <Card>
        <Row gutter={[20, 16]} align="middle">
          <Col flex="none">
            <Avatar size={72} style={{ background: user.avatarColor, fontSize: 28 }}>
              {user.username.slice(0, 1).toUpperCase()}
            </Avatar>
          </Col>
          <Col flex="auto">
            <Space direction="vertical" size={4}>
              <Space size={8}>
                <Title level={4} style={{ margin: 0 }}>
                  {user.mcName}
                </Title>
                <Tag color={user.role === 'admin' ? 'red' : user.role === 'moderator' ? 'gold' : 'blue'}>
                  {user.role === 'admin' ? '管理员' : user.role === 'moderator' ? '版主' : '成员'}
                </Tag>
                {user.status !== 'active' ? <Tag color="default">已封禁</Tag> : null}
              </Space>
              <Text type="secondary">
                登录账号 {user.username} · 注册于 {new Date(user.createdAt).toLocaleDateString('zh-CN')}
              </Text>
            </Space>
          </Col>
          <Col flex="none">
            <Button
              icon={<LogoutOutlined />}
              onClick={() => {
                modal.confirm({
                  title: '退出登录？',
                  content: '启动器内已保存的登录状态不受影响，需要在启动器里单独退出。',
                  onOk: () => {
                    void signOut().then(() => navigate('/'));
                  },
                });
              }}
            >
              退出登录
            </Button>
          </Col>
        </Row>
      </Card>

      <Row gutter={[16, 16]}>
        <Col xs={24} lg={12}>
          <Card
            title={
              <Space>
                <UserOutlined />
                账号资料
              </Space>
            }
          >
            <Form
              form={profileForm}
              layout="vertical"
              initialValues={{ email: user.email ?? '', mcName: user.mcName }}
              onFinish={(values) => void updateProfile(values)}
            >
              <Form.Item
                name="mcName"
                label="游戏内角色名"
                tooltip="修改后进入游戏显示的名字会变，但已有的存档、白名单、领地数据不会自动迁移"
                rules={[{ pattern: /^[A-Za-z0-9_]{3,16}$/, message: '3-16 位字母、数字或下划线' }]}
              >
                <Input prefix={<IdcardOutlined />} />
              </Form.Item>
              <Form.Item name="email" label="邮箱" rules={[{ type: 'email', message: '邮箱格式不正确' }]}>
                <Input placeholder="可选，用于找回账号" />
              </Form.Item>
              <Button type="primary" htmlType="submit" loading={savingProfile}>
                保存资料
              </Button>
            </Form>
          </Card>
        </Col>

        <Col xs={24} lg={12}>
          <Card
            title={
              <Space>
                <KeyOutlined />
                修改密码
              </Space>
            }
          >
            <Form form={passwordForm} layout="vertical" onFinish={(values) => void changePassword(values)}>
              <Form.Item name="currentPassword" label="当前密码" rules={[{ required: true, message: '请输入当前密码' }]}>
                <Input.Password autoComplete="current-password" />
              </Form.Item>
              <Form.Item
                name="newPassword"
                label="新密码"
                rules={[
                  { required: true, message: '请输入新密码' },
                  { min: 8, message: '至少 8 位' },
                ]}
              >
                <Input.Password autoComplete="new-password" />
              </Form.Item>
              <Form.Item
                name="confirm"
                label="确认新密码"
                dependencies={['newPassword']}
                rules={[
                  { required: true, message: '请再次输入新密码' },
                  ({ getFieldValue }) => ({
                    validator(_, value) {
                      if (!value || getFieldValue('newPassword') === value) return Promise.resolve();
                      return Promise.reject(new Error('两次输入的密码不一致'));
                    },
                  }),
                ]}
              >
                <Input.Password autoComplete="new-password" />
              </Form.Item>
              <Button type="primary" htmlType="submit" loading={savingPassword}>
                更新密码
              </Button>
            </Form>
          </Card>
        </Col>
      </Row>

      <Card
        title={
          <Space>
            <SafetyOutlined />
            第三方认证（authlib-injector）
          </Space>
        }
      >
        <Alert
          type="success"
          showIcon
          style={{ marginBottom: 16 }}
          message="你的账号已经是这个服务器的正版账号"
          description="启动器会自动注入 authlib-injector 并完成登录，你不需要手动配置。下面的信息用于其它第三方启动器（HMCL、PCL2 等）接入。"
        />
        <Descriptions bordered size="small" column={1}>
          <Descriptions.Item label="认证服务器地址">
            <Space>
              <Text code>{config?.server.publicUrl ? `${config.server.publicUrl}/api/yggdrasil` : '-/api/yggdrasil'}</Text>
              <Button
                type="link"
                size="small"
                icon={<CopyOutlined />}
                onClick={() => {
                  void navigator.clipboard?.writeText(`${config?.server.publicUrl ?? ''}/api/yggdrasil`);
                  message.success('已复制');
                }}
              >
                复制
              </Button>
            </Space>
          </Descriptions.Item>
          <Descriptions.Item label="游戏内 UUID">
            <Space>
              <Text code>{uuid}</Text>
              <Button
                type="link"
                size="small"
                icon={<CopyOutlined />}
                onClick={() => {
                  void navigator.clipboard?.writeText(uuid);
                  message.success('已复制');
                }}
              >
                复制
              </Button>
            </Space>
          </Descriptions.Item>
          <Descriptions.Item label="登录方式">
            <Space>
              <Tag icon={<ApiOutlined />}>Yggdrasil 协议</Tag>
              <Tag>外置登录</Tag>
              <Tag>客户端 OAuth 登录</Tag>
            </Space>
          </Descriptions.Item>
          <Descriptions.Item label="authlib-injector">
            <Text code>/downloads/authlib-injector.jar</Text>
          </Descriptions.Item>
        </Descriptions>
        <Paragraph type="secondary" style={{ fontSize: 12, marginTop: 12, marginBottom: 0 }}>
          游戏内的昵称与 UUID 由 DC 前缀派生（与离线模式一致），因此换成第三方启动器登录时，原来的存档与物品仍然能用。
        </Paragraph>
      </Card>
    </Space>
  );
}
