import { App as AntApp, ConfigProvider, Result, Spin } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AppShell } from './components/AppShell';
import { SessionProvider, useSession } from './session';
import { antdTheme, useThemeMode } from './theme';
import type { ReactNode } from 'react';

import HomePage from './pages/HomePage';
import SetupPage from './pages/SetupPage';
import LoginPage from './pages/LoginPage';
import RegisterPage from './pages/RegisterPage';
import ForumListPage from './pages/ForumListPage';
import ThreadPage from './pages/ThreadPage';
import NewThreadPage from './pages/NewThreadPage';
import PacksPage from './pages/PacksPage';
import PackDetailPage from './pages/PackDetailPage';
import ProfilePage from './pages/ProfilePage';
import AdminLayout from './pages/admin/AdminLayout';
import AdminDashboard from './pages/admin/AdminDashboard';
import AdminUsers from './pages/admin/AdminUsers';
import AdminPacks from './pages/admin/AdminPacks';
import AdminCategories from './pages/admin/AdminCategories';
import AdminSettings from './pages/admin/AdminSettings';
import AdminDeploy from './pages/admin/AdminDeploy';

function FullPageSpin() {
  return (
    <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center' }}>
      <Spin size="large" tip="正在连接 MCLink 服务端…">
        <div style={{ width: 240, height: 80 }} />
      </Spin>
    </div>
  );
}

/** 未完成部署向导时，除了 /setup 之外一律回向导页 */
function RequireInitialized({ children }: { children: ReactNode }) {
  const { config } = useSession();
  const location = useLocation();
  if (config && !config.initialized) {
    return <Navigate to="/setup" replace state={{ from: location.pathname }} />;
  }
  return <>{children}</>;
}

function RequireAuth({ children, staff = false }: { children: ReactNode; staff?: boolean }) {
  const { user, isStaff, loading } = useSession();
  const location = useLocation();
  if (loading) return <FullPageSpin />;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  if (staff && !isStaff) {
    return (
      <Result
        status="403"
        title="没有访问权限"
        subTitle="这个页面只有管理员或版主可以打开。"
      />
    );
  }
  return <>{children}</>;
}

function RequireAdmin({ children }: { children: ReactNode }) {
  const { user, isAdmin, loading } = useSession();
  const location = useLocation();
  if (loading) return <FullPageSpin />;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  if (!isAdmin) {
    return <Result status="403" title="需要管理员权限" subTitle="请使用管理员账号登录后再访问管理面板。" />;
  }
  return <>{children}</>;
}

function AppRoutes() {
  const { config, loading } = useSession();
  const themeState = useThemeMode();
  if (loading) return <FullPageSpin />;

  return (
    <ConfigProvider theme={antdTheme(config?.branding, themeState.isDark)} locale={zhCN}>
      <AntApp>
        <Routes>
          <Route path="/setup" element={<SetupPage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />

          <Route
            element={
              <RequireInitialized>
                <AppShell themeMode={themeState.mode} isDark={themeState.isDark} onCycleTheme={themeState.cycleMode} />
              </RequireInitialized>
            }
          >
            <Route path="/" element={<HomePage />} />
            <Route path="/forum" element={<ForumListPage />} />
            <Route path="/forum/c/:slug" element={<ForumListPage />} />
            <Route path="/forum/new" element={<RequireAuth><NewThreadPage /></RequireAuth>} />
            <Route path="/forum/t/:id" element={<ThreadPage />} />
            <Route path="/packs" element={<PacksPage />} />
            <Route path="/packs/:slug" element={<PackDetailPage />} />
            <Route path="/me" element={<RequireAuth><ProfilePage /></RequireAuth>} />

            <Route
              path="/admin"
              element={
                <RequireAdmin>
                  <AdminLayout />
                </RequireAdmin>
              }
            >
              <Route index element={<AdminDashboard />} />
              <Route path="users" element={<AdminUsers />} />
              <Route path="packs" element={<AdminPacks />} />
              <Route path="forum" element={<AdminCategories />} />
              <Route path="settings" element={<AdminSettings />} />
              <Route path="deploy" element={<AdminDeploy />} />
            </Route>

            <Route path="*" element={<Result status="404" title="页面不存在" subTitle="检查一下地址，或者回到首页。" />} />
          </Route>
        </Routes>
      </AntApp>
    </ConfigProvider>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <SessionProvider>
        <AppRoutes />
      </SessionProvider>
    </BrowserRouter>
  );
}
