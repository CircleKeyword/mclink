import {
  AppstoreOutlined,
  CloudServerOutlined,
  CommentOutlined,
  DashboardOutlined,
  SettingOutlined,
  TeamOutlined,
} from '@ant-design/icons';
import { Layout, Menu } from 'antd';
import { Link, Outlet, useLocation } from 'react-router-dom';

const { Sider, Content } = Layout;

const items = [
  { key: '/admin', icon: <DashboardOutlined />, label: <Link to="/admin">概览</Link> },
  { key: '/admin/users', icon: <TeamOutlined />, label: <Link to="/admin/users">用户管理</Link> },
  { key: '/admin/packs', icon: <AppstoreOutlined />, label: <Link to="/admin/packs">整合包管理</Link> },
  { key: '/admin/forum', icon: <CommentOutlined />, label: <Link to="/admin/forum">论坛版块</Link> },
  { key: '/admin/settings', icon: <SettingOutlined />, label: <Link to="/admin/settings">站点设置</Link> },
  { key: '/admin/deploy', icon: <CloudServerOutlined />, label: <Link to="/admin/deploy">部署与接入</Link> },
];

export default function AdminLayout() {
  const location = useLocation();
  const selected = [...items]
    .sort((a, b) => b.key.length - a.key.length)
    .find((item) => location.pathname === item.key || location.pathname.startsWith(`${item.key}/`))?.key;

  return (
    <Layout style={{ background: 'transparent', gap: 16 }}>
      <Sider width={200} style={{ background: 'transparent', borderRadius: 12, overflow: 'hidden', height: 'fit-content' }}>
        <Menu mode="inline" selectedKeys={selected ? [selected] : ['/admin']} items={items} style={{ borderInlineEnd: 'none' }} />
      </Sider>
      <Content style={{ minWidth: 0 }}>
        <Outlet />
      </Content>
    </Layout>
  );
}
