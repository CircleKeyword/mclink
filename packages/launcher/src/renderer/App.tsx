import { App as AntApp, Spin } from 'antd';
import { useEffect, useRef, useState } from 'react';
import type { AppState, LocalPackState } from '../shared/ipc';
import { LoginCard, Onboarding } from './Onboarding';
import { SettingsDrawer } from './SettingsDrawer';
import { Shell } from './Shell';

export type ThemeMode = 'system' | 'light' | 'dark';

export default function App(props: {
  themeMode: ThemeMode;
  isDark: boolean;
  onCycleTheme: () => void;
}): JSX.Element {
  const { message } = AntApp.useApp();
  const [state, setState] = useState<AppState | null>(null);
  const [localPacks, setLocalPacks] = useState<LocalPackState[]>([]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bootstrapped = useRef(false);

  const loadLocalPacks = async () => {
    try {
      setLocalPacks(await window.mclink.listLocalPacks());
    } catch {
      setLocalPacks([]);
    }
  };

  const refresh = async (notify = false) => {
    try {
      const next = await window.mclink.refresh();
      setState(next);
      await loadLocalPacks();
      if (notify) {
        if (next.serverReachable) message.success('已刷新服务器信息');
        else message.warning(next.serverError ?? '服务器暂时无法连接');
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  useEffect(() => {
    const off = window.mclink.onAuthChanged(() => {
      void refresh(false);
    });
    return off;
  }, []);

  useEffect(() => {
    if (bootstrapped.current) return;
    bootstrapped.current = true;
    void (async () => {
      try {
        const next = await window.mclink.getState();
        setState(next);
        await loadLocalPacks();
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause));
      }
    })();
  }, []);

  if (error) {
    return (
      <div className="mclink-onboarding">
        <div className="card">
          <h2 style={{ marginTop: 0 }}>启动器出错</h2>
          <p style={{ color: '#6b7280' }}>{error}</p>
        </div>
      </div>
    );
  }

  if (!state) {
    return (
      <div className="mclink-onboarding">
        <Spin size="large" tip="正在启动 MCLink…">
          <div style={{ width: 160, height: 80 }} />
        </Spin>
      </div>
    );
  }

  const needServer = !state.settings.serverUrl || !state.config;

  return (
    <>
      {needServer ? (
        <Onboarding state={state} onState={setState} />
      ) : !state.account ? (
        <LoginCard state={state} onState={setState} onBack={() => setState({ ...state, settings: { ...state.settings, serverUrl: null } })} />
      ) : (
        <Shell
          state={state}
          localPacks={localPacks}
          onLocalPacks={setLocalPacks}
          onState={setState}
          onSettings={() => setSettingsOpen(true)}
          onReload={() => void refresh(true)}
          themeMode={props.themeMode}
          isDark={props.isDark}
          onCycleTheme={props.onCycleTheme}
        />
      )}
      <SettingsDrawer open={settingsOpen} state={state} onClose={() => setSettingsOpen(false)} onState={setState} />
    </>
  );
}
