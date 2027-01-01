import {
  ApiOutlined,
  CopyOutlined,
  DeleteOutlined,
  IdcardOutlined,
  InfoCircleOutlined,
  KeyOutlined,
  LogoutOutlined,
  SafetyOutlined,
  SkinOutlined,
  UploadOutlined,
  UserOutlined,
} from '@ant-design/icons';
import {
  Alert,
  App as AntApp,
  Button,
  Card,
  Col,
  Descriptions,
  Form,
  Input,
  Radio,
  Row,
  Space,
  Tag,
  Typography,
  Upload,
} from 'antd';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { PublicUser, SkinModel } from '@mclink/shared';
import { api, ApiError } from '../api';
import { useSession } from '../session';
import { SkinBodyPreview, SkinHead } from '../components/SkinPreview';

const { Title, Text, Paragraph } = Typography;

export default function ProfilePage() {
  const { message, modal } = AntApp.useApp();
  const { user, config, signOut, applyUser } = useSession();
  const navigate = useNavigate();
  const [profileForm] = Form.useForm<{ email?: string; emailCode?: string; mcName: string }>();
  const [passwordForm] = Form.useForm<{ currentPassword: string; newPassword: string; confirm: string }>();
  const [savingProfile, setSavingProfile] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);
  const [savingTexture, setSavingTexture] = useState(false);
  const [sendingEmailCode, setSendingEmailCode] = useState(false);
  const [emailCooldown, setEmailCooldown] = useState(0);
  const watchedEmail = Form.useWatch('email', profileForm);

  if (!user) return null;

  const skinModel: SkinModel = user.skinModel === 'slim' ? 'slim' : 'default';

  const handleUploadSkin = async (file: File) => {
    setSavingTexture(true);
    try {
      const result = await api.uploadSkin(file, skinModel);
      applyUser(result.user);
      message.success('皮肤已更新');
    } catch (error) {
      message.error(error instanceof ApiError ? error.message : '皮肤上传失败');
    } finally {
      setSavingTexture(false);
    }
  };

  const handleChangeModel = async (model: SkinModel) => {
    setSavingTexture(true);
    try {
      const result = await api.updateSkinModel(model);
      applyUser(result.user);
      message.success(model === 'slim' ? '已切换为纤细模型（Alex）' : '已切换为经典模型（Steve）');
    } catch (error) {
      message.error(error instanceof ApiError ? error.message : '切换模型失败');
    } finally {
      setSavingTexture(false);
    }
  };

  const handleDeleteSkin = async () => {
    setSavingTexture(true);
    try {
      const result = await api.deleteSkin();
      applyUser(result.user);
      message.success('已清除自定义皮肤');
    } catch (error) {
      message.error(error instanceof ApiError ? error.message : '清除失败');
    } finally {
      setSavingTexture(false);
    }
  };

  const handleUploadCape = async (file: File) => {
    setSavingTexture(true);
    try {
      const result = await api.uploadCape(file);
      applyUser(result.user);
      message.success('披风已更新');
    } catch (error) {
      message.error(error instanceof ApiError ? error.message : '披风上传失败');
    } finally {
      setSavingTexture(false);
    }
  };

  const handleDeleteCape = async () => {
    setSavingTexture(true);
    try {
      const result = await api.deleteCape();
      applyUser(result.user);
      message.success('已清除披风');
    } catch (error) {
      message.error(error instanceof ApiError ? error.message : '清除失败');
    } finally {
      setSavingTexture(false);
    }
  };

  const normalizedWatchedEmail = (watchedEmail ?? '').trim().toLowerCase();
  const normalizedCurrentEmail = (user.email ?? '').trim().toLowerCase();
  const emailChanged = normalizedWatchedEmail !== '' && normalizedWatchedEmail !== normalizedCurrentEmail;

  const sendEmailChangeCode = async () => {
    const rawEmail = (profileForm.getFieldValue('email') ?? '').trim();
    if (!rawEmail) {
      message.warning('请先填写新邮箱');
      return;
    }
    setSendingEmailCode(true);
    try {
      await api.sendCode(rawEmail, 'change_email');
      message.success('验证码已发送到新邮箱');
      setEmailCooldown(60);
      const timer = window.setInterval(() => {
        setEmailCooldown((prev) => {
          if (prev <= 1) {
            window.clearInterval(timer);
            return 0;
          }
          return prev - 1;
        });
      }, 1000);
    } catch (error) {
      message.error(error instanceof ApiError ? error.message : '发送验证码失败');
    } finally {
      setSendingEmailCode(false);
    }
  };

  const updateProfile = async (values: { email?: string; emailCode?: string; mcName: string }) => {
    setSavingProfile(true);
    try {
      const result = await api.updateProfile({
        email: values.email?.trim() || null,
        emailCode: emailChanged ? values.emailCode?.trim() || undefined : undefined,
        mcName: values.mcName?.trim() || user.mcName,
      });
      applyUser(result.user as PublicUser);
      profileForm.setFieldValue('emailCode', '');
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
            <SkinHead
              skinUrl={user.skinUrl}
              size={72}
              fallbackColor={user.avatarColor}
              fallbackText={user.username.slice(0, 1).toUpperCase()}
            />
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
              {emailChanged ? (
                <Form.Item
                  name="emailCode"
                  label="新邮箱验证码"
                  rules={[
                    { required: true, message: '请输入新邮箱收到的 6 位验证码' },
                    { pattern: /^\d{6}$/, message: '验证码为 6 位数字' },
                  ]}
                >
                  <Space.Compact style={{ width: '100%' }}>
                    <Input placeholder="6 位数字验证码" maxLength={6} />
                    <Button
                      loading={sendingEmailCode}
                      disabled={emailCooldown > 0}
                      onClick={() => void sendEmailChangeCode()}
                    >
                      {emailCooldown > 0 ? `${emailCooldown}s` : '发送验证码'}
                    </Button>
                  </Space.Compact>
                </Form.Item>
              ) : null}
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
            <SkinOutlined />
            皮肤与披风
          </Space>
        }
      >
        <Row gutter={[20, 16]}>
          <Col xs={24} md={13}>
            <Space direction="vertical" size={10} style={{ width: '100%' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <Text strong>角色皮肤</Text>
                <Tag style={{ marginInlineEnd: 0 }}>{skinModel === 'slim' ? '纤细 3px' : '经典 4px'}</Tag>
              </div>
              <div
                style={{
                  height: 176,
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 6,
                  backgroundColor: '#ffffff',
                  backgroundImage:
                    'linear-gradient(45deg, #f5f7fa 25%, transparent 25%), linear-gradient(-45deg, #f5f7fa 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #f5f7fa 75%), linear-gradient(-45deg, transparent 75%, #f5f7fa 75%)',
                  backgroundSize: '16px 16px',
                  backgroundPosition: '0 0, 0 8px, 8px -8px, -8px 0',
                  border: '1px dashed #d9d9d9',
                  borderRadius: 10,
                  padding: 12,
                }}
              >
                {user.skinUrl || user.capeUrl ? (
                  <>
                    <SkinBodyPreview
                      skinUrl={user.skinUrl}
                      capeUrl={user.capeUrl}
                      model={skinModel}
                      scale={4}
                    />
                    <Text type="secondary" style={{ fontSize: 11 }}>
                      {user.skinUrl && user.capeUrl ? '正面 · 背面（含披风叠加）' : user.skinUrl ? '正面 · 背面' : '仅披风预览'}
                    </Text>
                  </>
                ) : (
                  <Text type="secondary">未设置自定义皮肤</Text>
                )}
              </div>
              <Radio.Group
                value={skinModel}
                disabled={savingTexture}
                onChange={(event) => void handleChangeModel(event.target.value as SkinModel)}
              >
                <Radio value="default">经典（Steve 4px）</Radio>
                <Radio value="slim">纤细（Alex 3px）</Radio>
              </Radio.Group>
              <Space>
                <Upload
                  accept=".png,image/png"
                  showUploadList={false}
                  beforeUpload={(file) => {
                    void handleUploadSkin(file);
                    return false;
                  }}
                >
                  <Button type="primary" icon={<UploadOutlined />} loading={savingTexture}>
                    上传皮肤 PNG
                  </Button>
                </Upload>
                {user.skinUrl ? (
                  <Button
                    danger
                    icon={<DeleteOutlined />}
                    disabled={savingTexture}
                    onClick={() => void handleDeleteSkin()}
                  >
                    清除
                  </Button>
                ) : null}
              </Space>
              <Text type="secondary" style={{ fontSize: 12 }}>
                支持 64×64、64×32、128×128 或 128×64 PNG，不超过 256 KB。
              </Text>
            </Space>
          </Col>

          <Col xs={24} md={11}>
            <Space direction="vertical" size={10} style={{ width: '100%' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <Text strong>披风</Text>
                <Tag color={user.capeUrl ? 'green' : 'default'} style={{ marginInlineEnd: 0 }}>
                  {user.capeUrl ? '已启用' : '未设置'}
                </Tag>
              </div>
              <div
                style={{
                  height: 176,
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 6,
                  backgroundColor: '#ffffff',
                  backgroundImage:
                    'linear-gradient(45deg, #f5f7fa 25%, transparent 25%), linear-gradient(-45deg, #f5f7fa 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #f5f7fa 75%), linear-gradient(-45deg, transparent 75%, #f5f7fa 75%)',
                  backgroundSize: '16px 16px',
                  backgroundPosition: '0 0, 0 8px, 8px -8px, -8px 0',
                  border: '1px dashed #d9d9d9',
                  borderRadius: 10,
                  padding: 12,
                }}
              >
                {user.capeUrl ? (
                  <>
                    <img
                      src={user.capeUrl}
                      alt="披风材质"
                      style={{ width: 128, height: 64, objectFit: 'contain', imageRendering: 'pixelated' }}
                    />
                    <Text type="secondary" style={{ fontSize: 11 }}>
                      披风贴图
                    </Text>
                  </>
                ) : (
                  <Text type="secondary">未设置披风</Text>
                )}
              </div>
              <div style={{ height: 22 }} />
              <Space>
                <Upload
                  accept=".png,image/png"
                  showUploadList={false}
                  beforeUpload={(file) => {
                    void handleUploadCape(file);
                    return false;
                  }}
                >
                  <Button icon={<UploadOutlined />} loading={savingTexture}>
                    上传披风 PNG
                  </Button>
                </Upload>
                {user.capeUrl ? (
                  <Button
                    danger
                    icon={<DeleteOutlined />}
                    disabled={savingTexture}
                    onClick={() => void handleDeleteCape()}
                  >
                    清除
                  </Button>
                ) : null}
              </Space>
              <Text type="secondary" style={{ fontSize: 12 }}>
                支持 64×32 或 128×64 PNG，不超过 256 KB。
              </Text>
            </Space>
          </Col>
        </Row>
        <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid rgba(128, 128, 128, 0.2)' }}>
          <Text type="secondary" style={{ fontSize: 12 }}>
            <InfoCircleOutlined style={{ marginRight: 6 }} />
            上传后重进游戏即可生效（自动同步 Yggdrasil 签名）
          </Text>
        </div>
      </Card>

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
