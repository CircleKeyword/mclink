import {
  Alert,
  App as AntApp,
  Button,
  Card,
  Col,
  ColorPicker,
  Divider,
  Form,
  Input,
  InputNumber,
  Result,
  Row,
  Space,
  Steps,
  Switch,
  Typography,
} from 'antd';
import { useEffect, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, ApiError, setToken } from '../api';
import { useSession } from '../session';
import { useAsync } from '../hooks';

const { Title, Paragraph, Text } = Typography;

interface SetupForm {
  siteName: string;
  publicUrl: string;
  description: string;
  themeColor: string;
  launcherName: string;
  mcHost: string;
  mcPort: number;
  mcVersion: string;
  adminUsername: string;
  adminEmail: string;
  adminPassword: string;
  adminPassword2: string;
  allowRegistration: boolean;
}

export default function SetupPage() {
  const { message } = AntApp.useApp();
  const navigate = useNavigate();
  const { config, reloadConfig, reloadUser, applyUser } = useSession();
  const status = useAsync(() => api.setupStatus(), []);
  const [step, setStep] = useState(0);
  const [form] = Form.useForm<SetupForm>();
  const [submitting, setSubmitting] = useState(false);
  const [themeColor, setThemeColor] = useState('#1677ff');

  useEffect(() => {
    if (status.data && !form.isFieldTouched('publicUrl')) {
      form.setFieldsValue({ publicUrl: status.data.suggestedPublicUrl, siteName: status.data.siteName });
    }
  }, [status.data, form]);

  const initialized = config?.initialized || status.data?.initialized;

  const next = async () => {
    const fields: Array<keyof SetupForm> =
      step === 0
        ? ['siteName', 'publicUrl', 'description']
        : step === 1
          ? ['mcHost', 'mcPort', 'mcVersion']
          : [];
    await form.validateFields(fields);
    setStep((value) => Math.min(value + 1, 2));
  };

  const submit = async () => {
    const values = await form.validateFields();
    if (values.adminPassword !== values.adminPassword2) {
      message.error('两次输入的管理员密码不一致');
      return;
    }
    setSubmitting(true);
    try {
      const result = await api.completeSetup({
        siteName: values.siteName.trim(),
        launcherName: values.launcherName?.trim() || '',
        description: values.description ?? '',
        publicUrl: values.publicUrl.trim(),
        mcHost: values.mcHost.trim(),
        mcPort: Number(values.mcPort) || 25565,
        mcVersion: values.mcVersion ?? '',
        adminUsername: values.adminUsername.trim(),
        adminEmail: values.adminEmail?.trim() || '',
        adminPassword: values.adminPassword,
        allowRegistration: values.allowRegistration,
        themeColor,
      });
      setToken(result.token);
      applyUser(result.user);
      await reloadConfig();
      await reloadUser();
      message.success('部署完成，欢迎使用 MCLink！');
      navigate('/', { replace: true });
    } catch (error) {
      const detail = error instanceof ApiError ? error.message : '初始化失败，请检查服务端日志';
      message.error(detail);
      status.reload();
    } finally {
      setSubmitting(false);
    }
  };

  if (initialized) {
    return (
      <CenteredCard>
        <Result
          status="success"
          title="站点已完成初始化"
          subTitle="如需修改站点名称、服务器地址或启动器名称，请登录后台的「站点设置」页面。"
          extra={
            <Space>
              <Button type="primary" onClick={() => navigate('/')}>
                进入站点
              </Button>
              <Button onClick={() => navigate('/login')}>管理员登录</Button>
            </Space>
          }
        />
      </CenteredCard>
    );
  }

  return (
    <CenteredCard>
      <Space direction="vertical" size={4} style={{ width: '100%', marginBottom: 20 }}>
        <Title level={3} style={{ margin: 0 }}>
          部署向导
        </Title>
        <Text type="secondary">
          三步完成站点初始化：站点信息 → Minecraft 服务器 → 管理员账号。所有内容之后都可以在后台修改。
        </Text>
      </Space>

      <Steps
        current={step}
        size="small"
        items={[{ title: '站点信息' }, { title: '服务器信息' }, { title: '管理员账号' }]}
        style={{ marginBottom: 28 }}
      />

      <Form<SetupForm>
        form={form}
        layout="vertical"
        requiredMark={false}
        initialValues={{
          siteName: '我的 Minecraft 服务器',
          publicUrl: 'http://localhost:8787',
          description: '欢迎来到我们的服务器！',
          mcHost: '',
          mcPort: 25565,
          mcVersion: '1.20.1',
          launcherName: '',
          adminUsername: 'admin',
          adminEmail: '',
          allowRegistration: true,
          themeColor: '#1677ff',
        }}
        onValuesChange={(changed) => {
          if (changed.themeColor) setThemeColor(changed.themeColor as string);
        }}
      >
        <div style={{ display: step === 0 ? 'block' : 'none' }}>
          <Form.Item
            name="siteName"
            label="网站名称"
            rules={[{ required: true, message: '请填写网站名称' }, { max: 40, message: '名称太长了' }]}
          >
            <Input placeholder="例如：星尘大陆服务器" size="large" />
          </Form.Item>
          <Form.Item
            name="publicUrl"
            label="站点公开地址"
            tooltip="玩家在浏览器和启动器里访问的地址，也是 authlib-injector 的认证根地址"
            rules={[
              { required: true, message: '请填写公开地址' },
              { type: 'url', message: '必须是以 http:// 或 https:// 开头的完整地址' },
            ]}
          >
            <Input placeholder="https://mc.example.com" size="large" />
          </Form.Item>
          <Form.Item name="description" label="站点简介">
            <Input.TextArea rows={2} maxLength={200} showCount placeholder="一句话介绍你的服务器" />
          </Form.Item>
          <Form.Item label="主题色" tooltip="网站与启动器的主色调">
            <ColorPicker
              value={themeColor}
              onChange={(value) => {
                const hex = value.toHexString();
                setThemeColor(hex);
                form.setFieldValue('themeColor', hex);
              }}
              presets={[{ label: '推荐', colors: ['#1677ff', '#722ed1', '#13c2c2', '#52c41a', '#fa8c16', '#eb2f96'] }]}
              showText
            />
          </Form.Item>
        </div>

        <div style={{ display: step === 1 ? 'block' : 'none' }}>
          <Form.Item
            name="mcHost"
            label="Minecraft 服务器地址"
            rules={[{ required: true, message: '请填写服务器地址（域名或 IP）' }]}
          >
            <Input placeholder="play.example.com" size="large" />
          </Form.Item>
          <Row gutter={16}>
            <Col span={12}>
              <Form.Item name="mcPort" label="端口" rules={[{ required: true, message: '请填写端口' }]}>
                <InputNumber min={1} max={65535} style={{ width: '100%' }} size="large" />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="mcVersion" label="游戏版本">
                <Input placeholder="1.20.1" size="large" />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item
            name="launcherName"
            label="启动器名称"
            tooltip="留空则根据服务器地址自动生成，例如「play.example.com 启动器」"
          >
            <Input placeholder="留空自动生成" size="large" />
          </Form.Item>
        </div>

        <div style={{ display: step === 2 ? 'block' : 'none' }}>
          <Alert
            type="info"
            showIcon
            style={{ marginBottom: 20 }}
            message="管理员账号用于进入可视化面板"
            description="账号同时会作为游戏内的角色名：玩家在启动器登录后即以这个角色名进入服务器。"
          />
          <Form.Item
            name="adminUsername"
            label="管理员账号"
            rules={[
              { required: true, message: '请填写管理员账号' },
              { pattern: /^[A-Za-z0-9_]{3,16}$/, message: '3-16 位字母、数字或下划线' },
            ]}
          >
            <Input size="large" autoComplete="username" />
          </Form.Item>
          <Form.Item name="adminEmail" label="邮箱（可选）" rules={[{ type: 'email', message: '邮箱格式不正确' }]}>
            <Input size="large" placeholder="admin@example.com" />
          </Form.Item>
          <Row gutter={16}>
            <Col span={12}>
              <Form.Item
                name="adminPassword"
                label="密码"
                rules={[
                  { required: true, message: '请填写密码' },
                  { min: 8, message: '至少 8 位' },
                ]}
              >
                <Input.Password size="large" autoComplete="new-password" />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item
                name="adminPassword2"
                label="确认密码"
                dependencies={['adminPassword']}
                rules={[
                  { required: true, message: '请再次输入密码' },
                  ({ getFieldValue }) => ({
                    validator(_, value) {
                      if (!value || getFieldValue('adminPassword') === value) return Promise.resolve();
                      return Promise.reject(new Error('两次输入的密码不一致'));
                    },
                  }),
                ]}
              >
                <Input.Password size="large" autoComplete="new-password" />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="allowRegistration" label="开放注册" valuePropName="checked">
            <Switch checkedChildren="开放" unCheckedChildren="关闭" />
          </Form.Item>
        </div>
      </Form>

      <Divider style={{ margin: '4px 0 20px' }} />

      <Space style={{ width: '100%', justifyContent: 'space-between' }}>
        <Button disabled={step === 0} onClick={() => setStep((value) => Math.max(0, value - 1))}>
          上一步
        </Button>
        {step < 2 ? (
          <Button type="primary" onClick={() => void next()}>
            下一步
          </Button>
        ) : (
          <Button type="primary" loading={submitting} onClick={() => void submit()}>
            完成部署
          </Button>
        )}
      </Space>

      <Paragraph type="secondary" style={{ marginTop: 20, marginBottom: 0, fontSize: 12 }}>
        数据目录：{status.data?.dataDirHint ?? '加载中…'} · 初始化后请立刻备份 <Text code>config.json</Text> 与{' '}
        <Text code>mclink.db</Text>。
      </Paragraph>
    </CenteredCard>
  );
}

function CenteredCard({ children }: { children: ReactNode }) {
  return (
    <div
      style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 24,
        background: 'linear-gradient(140deg, #eef4ff 0%, #f7f9fc 55%, #eefaf7 100%)',
      }}
    >
      <Card style={{ width: '100%', maxWidth: 640, boxShadow: '0 18px 48px rgba(15,23,42,0.10)' }}>{children}</Card>
    </div>
  );
}
