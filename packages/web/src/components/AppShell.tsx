import { Dropdown, Layout, Menu, Space, Tooltip, Typography, Button, Tag } from 'antd';
import {
  AppstoreOutlined,
  CommentOutlined,
  DashboardOutlined,
  DownloadOutlined,
  HomeOutlined,
  LoginOutlined,
  LogoutOutlined,
  MoonOutlined,
  SettingOutlined,
  SunOutlined,
  UserOutlined,
} from '@ant-design/icons';
import { useEffect, useState } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useSession } from '../session';
import { brandText, type ThemeMode } from '../theme';
import { SkinHead } from './SkinPreview';

const { Header, Content, Footer } = Layout;

const THEME_LABEL: Record<ThemeMode, string> = {
  system: '外观：跟随系统（点击切换）',
  dark: '外观：深色（点击切换）',
  light: '外观：浅色（点击切换）',
};

export function AppShell({
  themeMode,
  isDark,
  onCycleTheme,
}: {
  themeMode: ThemeMode;
  isDark: boolean;
  onCycleTheme: () => void;
}) {
  const { config, user, isAdmin, signOut } = useSession();
  const location = useLocation();
  const navigate = useNavigate();
  const [embedded, setEmbedded] = useState(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get('embed') === '1') {
        window.sessionStorage.setItem('mclink:embed', '1');
        return true;
      }
      return window.sessionStorage.getItem('mclink:embed') === '1';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (params.get('embed') === '1') {
      try {
        window.sessionStorage.setItem('mclink:embed', '1');
      } catch {
        /* ignore */
      }
      setEmbedded(true);
    }
  }, [location.search]);

  const items = [
    { key: '/', icon: <HomeOutlined />, label: <Link to="/">首页</Link> },
    { key: '/forum', icon: <CommentOutlined />, label: <Link to="/forum">论坛</Link> },
    { key: '/packs', icon: <AppstoreOutlined />, label: <Link to="/packs">整合包</Link> },
    ...(isAdmin ? [{ key: '/admin', icon: <DashboardOutlined />, label: <Link to="/admin">管理</Link> }] : []),
  ];

  const selected = items
    .filter((item) => item.key !== '/' && location.pathname.startsWith(item.key))
    .map((item) => item.key);
  if (selected.length === 0) selected.push('/');

  return (
    <Layout style={{ minHeight: '100vh' }}>
      <Header
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 24,
          position: 'sticky',
          top: 0,
          zIndex: 20,
          boxShadow: '0 1px 4px rgba(0,21,41,0.08)',
        }}
      >
        <Link to="/" style={{ display: 'flex', alignItems: 'center', gap: 10, whiteSpace: 'nowrap' }}>
          {config?.branding.logoUrl ? (
            <img src={config.branding.logoUrl} alt="logo" style={{ height: 32, width: 32, objectFit: 'contain' }} />
          ) : (
            <div
              style={{
                width: 32,
                height: 32,
                borderRadius: 8,
                background: config?.branding.themeColor || '#1677ff',
                color: '#fff',
                display: 'grid',
                placeItems: 'center',
                fontWeight: 700,
              }}
            >
              MC
            </div>
          )}
          <Typography.Text strong style={{ fontSize: 17 }}>
            {brandText(config?.branding)}
          </Typography.Text>
        </Link>

        <Menu
          mode="horizontal"
          selectedKeys={selected}
          items={items}
          style={{ flex: 1, minWidth: 0, borderBottom: 'none' }}
        />

        <Tooltip title={THEME_LABEL[themeMode]}>
          <Button
            type="text"
            icon={isDark ? <MoonOutlined /> : <SunOutlined />}
            onClick={onCycleTheme}
            aria-label={THEME_LABEL[themeMode]}
          />
        </Tooltip>

        {!embedded ? (
        <Space size={12}>
          {config?.minecraft.host ? (
            <Tag color={config.features.packs ? 'green' : 'default'} style={{ marginInlineEnd: 0 }}>
              {config.minecraft.host}
              {config.minecraft.version ? ` · ${config.minecraft.version}` : ''}
            </Tag>
          ) : null}
          {user ? (
            <Dropdown
              menu={{
                items: [
                  { key: 'me', icon: <UserOutlined />, label: '个人中心', onClick: () => navigate('/me') },
                  { key: 'packs', icon: <DownloadOutlined />, label: '我的整合包', onClick: () => navigate('/packs') },
                  ...(isAdmin
                    ? [{ key: 'admin', icon: <SettingOutlined />, label: '管理面板', onClick: () => navigate('/admin') }]
                    : []),
                  { type: 'divider' as const },
                  {
                    key: 'logout',
                    icon: <LogoutOutlined />,
                    label: '退出登录',
                    onClick: () => {
                      void signOut().then(() => navigate('/'));
                    },
                  },
                ],
              }}
              placement="bottomRight"
            >
              <Space style={{ cursor: 'pointer' }}>
                <SkinHead
                  skinUrl={user.skinUrl}
                  size={34}
                  fallbackColor={user.avatarColor}
                  fallbackText={user.username.slice(0, 1).toUpperCase()}
                />
                <div style={{ lineHeight: 1.2 }}>
                  <div style={{ fontWeight: 600, fontSize: 13 }}>{user.mcName}</div>
                  <div style={{ fontSize: 12, color: '#8c8c8c' }}>
                    {user.role === 'admin' ? '管理员' : user.role === 'moderator' ? '版主' : '成员'}
                  </div>
                </div>
              </Space>
            </Dropdown>
          ) : (
            <Space>
              <Button icon={<LoginOutlined />} onClick={() => navigate('/login')}>
                登录
              </Button>
              <Button type="primary" onClick={() => navigate('/register')}>
                注册
              </Button>
            </Space>
          )}
        </Space>
        ) : null}
      </Header>

      <Content style={{ padding: '24px 24px 8px', maxWidth: 1180, width: '100%', margin: '0 auto' }}>
        <Outlet />
      </Content>

      <Footer style={{ textAlign: 'center', color: '#8c8c8c', background: 'transparent' }}>
        {brandText(config?.branding)} · 由 MCLink 驱动 · {config?.server.publicUrl ?? ''}
      </Footer>
    </Layout>
  );
}
