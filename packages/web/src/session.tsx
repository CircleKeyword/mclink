import type { PublicConfig, PublicUser } from '@mclink/shared';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, getToken, setToken } from './api';

interface SessionContextValue {
  config: PublicConfig | null;
  user: PublicUser | null;
  loading: boolean;
  isAdmin: boolean;
  isStaff: boolean;
  reloadConfig: () => Promise<PublicConfig>;
  reloadUser: () => Promise<void>;
  signIn: (account: string, password: string) => Promise<PublicUser>;
  signUp: (input: { username: string; password: string; email: string; emailCode: string; mcName?: string }) => Promise<PublicUser>;
  signOut: () => Promise<void>;
  applyUser: (user: PublicUser | null) => void;
}

const SessionContext = createContext<SessionContextValue | null>(null);

export function useSession(): SessionContextValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error('useSession 必须在 SessionProvider 内使用');
  return value;
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [config, setConfig] = useState<PublicConfig | null>(null);
  const [user, setUser] = useState<PublicUser | null>(null);
  const [loading, setLoading] = useState(true);

  const reloadConfig = useCallback(async () => {
    const next = await api.publicConfig();
    setConfig(next);
    return next;
  }, []);

  const reloadUser = useCallback(async () => {
    // 没有本地 token 时也要问一次：启动器内嵌的论坛依赖 cookie 登录
    if (!getToken()) {
      try {
        const result = await api.me();
        setUser(result.user);
      } catch {
        setUser(null);
      }
      return;
    }
    try {
      const result = await api.me();
      setUser(result.user);
      if (!result.user) {
        setToken(null);
        try {
          const cookieResult = await api.me();
          setUser(cookieResult.user);
        } catch {
          /* ignore */
        }
      }
    } catch {
      setUser(null);
      setToken(null);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        await reloadConfig();
        if (!cancelled) await reloadUser();
      } catch {
        /* 服务端未就绪时页面自己会给出提示 */
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [reloadConfig, reloadUser]);

  const signIn = useCallback(
    async (account: string, password: string) => {
      const result = await api.login(account, password);
      setToken(result.token);
      setUser(result.user);
      return result.user;
    },
    [],
  );

  const signUp = useCallback(
    async (input: { username: string; password: string; email: string; emailCode: string; mcName?: string }) => {
      const result = await api.register(input);
      setToken(result.token);
      setUser(result.user);
      return result.user;
    },
    [],
  );

  const signOut = useCallback(async () => {
    try {
      await api.logout();
    } catch {
      /* 即使服务端会话已失效也要清掉本地令牌 */
    }
    setToken(null);
    setUser(null);
  }, []);

  const value = useMemo<SessionContextValue>(
    () => ({
      config,
      user,
      loading,
      isAdmin: user?.role === 'admin',
      isStaff: user?.role === 'admin' || user?.role === 'moderator',
      reloadConfig,
      reloadUser,
      signIn,
      signUp,
      signOut,
      applyUser: setUser,
    }),
    [config, user, loading, reloadConfig, reloadUser, signIn, signUp, signOut],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}
