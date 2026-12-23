import { App as AntApp, Button, Card, Form, Input, Space, Typography } from 'antd';
import { LockOutlined, UserOutlined } from '@ant-design/icons';
import { useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ApiError } from '../api';
import { useSession } from '../session';

const { Title, Text } = Typography;

export default function LoginPage() {
  const { message } = AntApp.useApp();
  const { signIn, config } = useSession();
  const navigate = useNavigate();
  const location = useLocation();
  const [loading, setLoading] = useState(false);
  const [form] = Form.useForm<{ account: string; password: string }>();

  // 登录后默认进论坛：注册与登录的终点都是「社区」
  const from = (location.state as { from?: string } | null)?.from ?? '/forum';
  const rawNext = new URLSearchParams(location.search).get('next');
  const safeNext = rawNext && rawNext.startsWith('/') && !rawNext.startsWith('//') ? rawNext : null;
  const redirectTo = safeNext ?? from;

  const onFinish = async (values: { account: string; password: string }) => {
    setLoading(true);
    try {
      const user = await signIn(values.account.trim(), values.password);
      message.success(`欢迎回来，${user.mcName}`);
      if (safeNext) {
        window.location.assign(safeNext);
        return;
      }
      navigate(redirectTo, { replace: true });
    } catch (error) {
      message.error(error instanceof ApiError ? error.message : '登录失败，请稍后再试');
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthShell title="登录 MCLink" subtitle={config?.branding.welcomeText ?? '登录后即可进入论坛并使用启动器'}>
      <Form form={form} layout="vertical" onFinish={onFinish} requiredMark={false} size="large">
        <Form.Item name="account" label="账号或游戏名" rules={[{ required: true, message: '请输入账号' }]}>
          <Input prefix={<UserOutlined />} placeholder="用户名 / 游戏名 / 邮箱" autoComplete="username" />
        </Form.Item>
        <Form.Item name="password" label="密码" rules={[{ required: true, message: '请输入密码' }]}>
          <Input.Password prefix={<LockOutlined />} placeholder="密码" autoComplete="current-password" />
        </Form.Item>
        <Button type="primary" htmlType="submit" block loading={loading} style={{ marginTop: 4 }}>
          登录
        </Button>
      </Form>
      <Space style={{ width: '100%', justifyContent: 'space-between', marginTop: 18 }}>
        <Text type="secondary">还没有账号？</Text>
        <Link to={safeNext ? `/register?next=${encodeURIComponent(safeNext)}` : '/register'}>
          <Button type="link" style={{ padding: 0 }}>
            立即注册
          </Button>
        </Link>
      </Space>
    </AuthShell>
  );
}

export function AuthShell({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
}) {
  const { config } = useSession();
  return (
    <div
      style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 24,
        background: `linear-gradient(140deg, ${config?.branding.themeColor ?? '#1677ff'}22 0%, #f7f9fc 55%, #eefaf7 100%)`,
      }}
    >
      <Card style={{ width: '100%', maxWidth: 420, boxShadow: '0 18px 48px rgba(15,23,42,0.10)' }}>
        <Space direction="vertical" size={2} style={{ width: '100%', marginBottom: 22 }}>
          <Title level={3} style={{ margin: 0 }}>
            {title}
          </Title>
          <Text type="secondary">{subtitle}</Text>
        </Space>
        {children}
        <div style={{ marginTop: 22, textAlign: 'center' }}>
          <Link to="/" style={{ fontSize: 13 }}>
            ← 返回首页
          </Link>
        </div>
      </Card>
    </div>
  );
}
