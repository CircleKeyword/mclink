import { App as AntApp, Button, Dropdown, Space, Tag, Tooltip, Typography } from 'antd';
import {
  ExportOutlined,
  GlobalOutlined,
  LogoutOutlined,
  MoonOutlined,
  ReloadOutlined,
  SettingOutlined,
  SkinOutlined,
  SunOutlined,
  UserOutlined,
} from '@ant-design/icons';
import { useEffect, useRef, useState } from 'react';
import type { AppState, LocalPackState } from '../shared/ipc';
import type { ThemeMode } from './App';
import { PackPanel } from './PackPanel';
import { resolveTextureUrl, SkinHead, SkinModal } from './SkinModal';
import mclinkLogo from './assets/logo-mclink.svg';

const { Text } = Typography;

const THEME_LABEL: Record<ThemeMode, string> = {
  system: '外观：跟随系统（点击切换）',
  dark: '外观：深色（点击切换）',
  light: '外观：浅色（点击切换）',
};

interface ForumView extends HTMLElement {
  reload?: () => void;
  getURL?: () => string;
}

export function Shell(props: {
  state: AppState;
  localPacks: LocalPackState[];
  onLocalPacks: (packs: LocalPackState[]) => void;
  onState: (state: AppState) => void;
  onSettings: () => void;
  onReload: () => void;
  themeMode: ThemeMode;
  isDark: boolean;
  onCycleTheme: () => void;
}): JSX.Element {
  const { modal } = AntApp.useApp();
  const viewRef = useRef<ForumView | null>(null);
  const brand = props.state.config?.branding;
  const forumUrl = props.state.config ? `${props.state.config.server.publicUrl.replace(/\/+$/, '')}/forum` : '';
  const embeddedForumUrl = forumUrl ? `${forumUrl}?embed=1` : '';
  // 登录状态一变就换 key，让 webview 整块重建：内嵌页面不会因为 cookie 变了自己刷新，
  // 不重建就会出现「刚登录完，论坛还当你是游客，点发帖被回一句请先登录」。
  const [authEpoch, setAuthEpoch] = useState(0);
  const [skinOpen, setSkinOpen] = useState(false);
  const headerSkinUrl = resolveTextureUrl(props.state.config?.server.publicUrl, props.state.account?.user.skinUrl);

  useEffect(() => {
    const off = window.mclink.onAuthChanged(() => setAuthEpoch((value) => value + 1));
    return off;
  }, []);

  const logout = () => {
    modal.confirm({
      title: '退出登录',
      content: '退出后会回到登录页面，游戏内账号不受影响。',
      okText: '退出',
      onOk: async () => {
        const next = await window.mclink.logout();
        props.onState(next);
      },
    });
  };

  const openWeb = () => {
    if (forumUrl) void window.mclink.openExternal(forumUrl);
  };

  return (
    <div className="mclink-shell">
      <div className="mclink-header">
        <div className="mclink-brand">
          {brand?.logoUrl ? <img src={brand.logoUrl} alt="" /> : <img src={mclinkLogo} alt="MCLink" />}
          <span>{brand?.launcherName ?? 'MCLink 启动器'}</span>
        </div>
        <Tag color="cyan" style={{ marginInlineEnd: 0 }}>
          {props.state.config?.minecraft.host}:{props.state.config?.minecraft.port}
        </Tag>
        <Tag color={props.state.serverReachable ? 'green' : 'red'}>{props.state.serverReachable ? '已连接' : '离线'}</Tag>
        <div style={{ flex: 1 }} />
        <Space>
          <Tooltip title="在浏览器中打开论坛">
            <Button size="small" type="text" icon={<ExportOutlined />} onClick={openWeb}>
              网页版
            </Button>
          </Tooltip>
          <Tooltip title={THEME_LABEL[props.themeMode]}>
            <Button
              size="small"
              type="text"
              icon={props.isDark ? <MoonOutlined /> : <SunOutlined />}
              onClick={props.onCycleTheme}
              aria-label={THEME_LABEL[props.themeMode]}
            />
          </Tooltip>
          <Tooltip title="刷新整合包与服务器信息">
            <Button size="small" type="text" icon={<ReloadOutlined />} onClick={props.onReload} />
          </Tooltip>
          <Dropdown
            menu={{
              items: [
                { key: 'skin', icon: <SkinOutlined />, label: '皮肤与披风' },
                { key: 'profile', icon: <UserOutlined />, label: '个人中心' },
                { key: 'settings', icon: <SettingOutlined />, label: '启动器设置' },
                { key: 'site', icon: <GlobalOutlined />, label: '打开服务器网页' },
                { type: 'divider' },
                { key: 'logout', icon: <LogoutOutlined />, label: '退出登录', danger: true },
              ],
              onClick: ({ key }) => {
                if (key === 'skin') setSkinOpen(true);
                if (key === 'settings') props.onSettings();
                if (key === 'logout') logout();
                if (key === 'site') openWeb();
                if (key === 'profile') {
                  const base = props.state.config?.server.publicUrl.replace(/\/+$/, '') ?? '';
                  void window.mclink.openExternal(`${base}/me`);
                }
              },
            }}
            trigger={['click']}
          >
            <Button size="small" type="text">
              <Space size={6}>
                <SkinHead
                  skinUrl={headerSkinUrl}
                  size={22}
                  fallbackColor={props.state.account?.user.avatarColor ?? '#1677ff'}
                  fallbackText={(props.state.account?.user.username ?? '?').slice(0, 1).toUpperCase()}
                />
                {props.state.account?.user.mcName ?? props.state.account?.user.username}
              </Space>
            </Button>
          </Dropdown>
        </Space>
      </div>

      <div className="mclink-body">
        <div className="mclink-forum">
          {forumUrl ? (
            <webview
              key={`forum-${authEpoch}`}
              ref={(element) => {
                viewRef.current = element as unknown as ForumView | null;
              }}
              src={embeddedForumUrl}
              partition="persist:mclink-forum"
            />
          ) : (
            <div style={{ padding: 24 }}>
              <Text type="secondary">无法读取服务器信息，请检查连接。</Text>
            </div>
          )}
        </div>

        <PackPanel
          state={props.state}
          localPacks={props.localPacks}
          onLocalPacks={props.onLocalPacks}
          onSettings={props.onSettings}
          onReload={props.onReload}
        />
      </div>

      <SkinModal
        open={skinOpen}
        state={props.state}
        onClose={() => setSkinOpen(false)}
        onState={props.onState}
      />
    </div>
  );
}
