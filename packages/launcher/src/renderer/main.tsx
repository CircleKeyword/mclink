import { ConfigProvider, App as AntApp, theme as antdTheme } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import App, { type ThemeMode } from './App';
import './styles.css';

const THEME_STORAGE_KEY = 'mclink:theme';

function readThemeMode(): ThemeMode {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'light' || saved === 'dark' || saved === 'system') return saved;
  } catch {
    /* ignore */
  }
  return 'system';
}

function getSystemDark(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

function Root(): JSX.Element {
  const [mode, setMode] = useState<ThemeMode>(() => readThemeMode());
  const [systemDark, setSystemDark] = useState<boolean>(() => getSystemDark());

  useEffect(() => {
    if (!window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (event: MediaQueryListEvent) => setSystemDark(event.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const isDark = mode === 'dark' || (mode === 'system' && systemDark);

  useEffect(() => {
    document.documentElement.dataset.theme = isDark ? 'dark' : 'light';
  }, [isDark]);

  const cycleTheme = () => {
    const order: ThemeMode[] = ['system', 'dark', 'light'];
    const next = order[(order.indexOf(mode) + 1) % order.length] ?? 'system';
    setMode(next);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      /* ignore */
    }
  };

  return (
    <ConfigProvider
      locale={zhCN}
      theme={{
        algorithm: isDark ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm,
        token: { colorPrimary: '#13c2c2', borderRadius: 10, fontSize: 14 },
        components: {
          Layout: {
            headerBg: isDark ? '#161b22' : '#ffffff',
            bodyBg: isDark ? '#0d1117' : '#f2f4f7',
          },
          Card: { borderRadiusLG: 14 },
        },
      }}
    >
      <AntApp>
        <App themeMode={mode} isDark={isDark} onCycleTheme={cycleTheme} />
      </AntApp>
    </ConfigProvider>
  );
}

const rootElement = document.getElementById('root');
if (!rootElement) throw new Error('缺少 #root 容器');

createRoot(rootElement).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
