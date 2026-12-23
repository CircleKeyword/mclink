import { Alert, App as AntApp, Button, Form, Input, Typography } from 'antd';
import { IdcardOutlined, LockOutlined, MailOutlined, SafetyOutlined, UserOutlined } from '@ant-design/icons';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { api, ApiError } from '../api';
import { useSession } from '../session';
import { AuthShell } from './LoginPage';

const { Text } = Typography;

interface RegisterForm {
  username: string;
  mcName?: string;
  email: string;
  emailCode: string;
  password: string;
  password2: string;
}

export default function RegisterPage() {
  const { message } = AntApp.useApp();
  const { signUp, config } = useSession();
  const navigate = useNavigate();
  const location = useLocation();
  const rawNext = new URLSearchParams(location.search).get('next');
  const safeNext = rawNext && rawNext.startsWith('/') && !rawNext.startsWith('//') ? rawNext : null;
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [countdown, setCountdown] = useState(0);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const [form] = Form.useForm<RegisterForm>();

  const allowRegistration = config?.features.registration ?? true;

  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, []);

  const startCountdown = () => {
    setCountdown(60);
    timerRef.current = setInterval(() => {
      setCountdown((v) => {
        if (v <= 1) {
          if (timerRef.current) clearInterval(timerRef.current);
          return 0;
        }
        return v - 1;
      });
    }, 1000);
  };

  const onSendCode = async () => {
    const values = await form.validateFields(['email']).catch(() => null);
    const email = (values as { email?: string } | null)?.email?.trim();
    if (!email) return;
    setSending(true);
    try {
      await api.sendCode(email);
      message.success('验证码已发送，请查收邮箱');
      startCountdown();
    } catch (error) {
      message.error(error instanceof ApiError ? error.message : '发送失败，请稍后再试');
    } finally {
      setSending(false);
    }
  };

  const onFinish = async (values: RegisterForm) => {
    setLoading(true);
    try {
      const user = await signUp({
        username: values.username.trim(),
        password: values.password,
        email: values.email.trim(),
        emailCode: values.emailCode.trim(),
        mcName: values.mcName?.trim() || values.username.trim(),
      });
      message.success(`注册成功，游戏内角色：${user.mcName}`);
      if (safeNext) {
        window.location.assign(safeNext);
        return;
      }
      navigate('/forum', { replace: true });
    } catch (error) {
      message.error(error instanceof ApiError ? error.message : '注册失败，请稍后再试');
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthShell title="注册账号" subtitle={`注册后即可登录${config?.branding.launcherName ?? '启动器'}并进入服务器`}>
      {!allowRegistration ? (
        <Alert
          type="warning"
          showIcon
          message="当前未开放注册"
          description="服主暂时关闭了注册入口，请联系管理员开通账号。"
        />
      ) : (
        <Form form={form} layout="vertical" onFinish={onFinish} requiredMark={false} size="large">
          <Form.Item
            name="username"
            label="登录账号"
            rules={[
              { required: true, message: '请输入账号' },
              { pattern: /^[A-Za-z0-9_]{3,16}$/, message: '3-16 位字母、数字或下划线' },
            ]}
          >
            <Input prefix={<UserOutlined />} placeholder="用于登录，注册后不可修改" autoComplete="username" />
          </Form.Item>
          <Form.Item
            name="mcName"
            label="游戏内角色名"
            tooltip="留空则与登录账号相同。这个名称会作为服务器里的玩家名，需符合 Minecraft 命名规则（3-16 位字母、数字、下划线）"
            rules={[{ pattern: /^[A-Za-z0-9_]{3,16}$/, message: '3-16 位字母、数字或下划线' }]}
          >
            <Input prefix={<IdcardOutlined />} placeholder="留空则使用登录账号" />
          </Form.Item>
          <Form.Item
            name="email"
            label="邮箱"
            rules={[
              { required: true, message: '请输入邮箱' },
              { type: 'email', message: '邮箱格式不正确' },
            ]}
          >
            <Input prefix={<MailOutlined />} placeholder="必填，用于接收验证码" autoComplete="email" />
          </Form.Item>
          <Form.Item
            name="emailCode"
            label="邮箱验证码"
            rules={[
              { required: true, message: '请输入验证码' },
              { pattern: /^\d{6}$/, message: '验证码为 6 位数字' },
            ]}
          >
            <Input
              prefix={<SafetyOutlined />}
              placeholder="6 位数字验证码"
              maxLength={6}
              suffix={
                <Button
                  type="link"
                  size="small"
                  style={{ paddingInline: 0 }}
                  disabled={countdown > 0 || sending}
                  onClick={() => void onSendCode()}
                >
                  {countdown > 0 ? `${countdown}s 后重发` : sending ? '发送中…' : '发送验证码'}
                </Button>
              }
            />
          </Form.Item>
          <Form.Item
            name="password"
            label="密码"
            rules={[
              { required: true, message: '请输入密码' },
              { min: 8, message: '至少 8 位' },
            ]}
          >
            <Input.Password prefix={<LockOutlined />} placeholder="至少 8 位" autoComplete="new-password" />
          </Form.Item>
          <Form.Item
            name="password2"
            label="确认密码"
            dependencies={['password']}
            rules={[
              { required: true, message: '请再次输入密码' },
              ({ getFieldValue }) => ({
                validator(_, value) {
                  if (!value || getFieldValue('password') === value) return Promise.resolve();
                  return Promise.reject(new Error('两次输入的密码不一致'));
                },
              }),
            ]}
          >
            <Input.Password prefix={<LockOutlined />} placeholder="再输一次" autoComplete="new-password" />
          </Form.Item>
          <Button type="primary" htmlType="submit" block loading={loading}>
            注册并登录
          </Button>
        </Form>
      )}
      <div style={{ marginTop: 16, textAlign: 'center' }}>
        <Text type="secondary">已经有账号了？</Text>{' '}
        <Link to="/login">
          <Button type="link" style={{ padding: 0 }}>
            去登录
          </Button>
        </Link>
      </div>
    </AuthShell>
  );
}
