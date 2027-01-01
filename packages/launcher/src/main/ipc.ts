import { app, BrowserWindow, dialog, ipcMain, session, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import type { SkinModel } from '@mclink/shared';
import type {
  AccountInfo,
  AppState,
  LaunchProgress,
  LauncherSettings,
  SyncProgress,
} from '../shared/ipc.js';
import { ApiError, ServerApi } from './api.js';
import { ensureAuthlibInjector } from './authlib.js';
import { ensureInstallDir, loadAccount, loadSettings, saveAccount, saveSettings } from './config.js';
import { detectAllJava, detectJava } from './java.js';
import { cancelAllDownloads } from './download.js';
import { launchGame } from './minecraft.js';
import { logError, logEvent } from './log.js';
import { authorizeLoopback } from './oauth.js';
import { listLocalPacks, packDir, readLocalPack, syncPack } from './pack.js';

export const FORUM_PARTITION = 'persist:mclink-forum';

interface Runtime {
  settings: LauncherSettings;
  account: AccountInfo | null;
  serverError: string | null;
  config: import('@mclink/shared').PublicConfig | null;
  window: BrowserWindow | null;
}

const runtime: Runtime = {
  settings: loadSettings(),
  account: null,
  serverError: null,
  config: null,
  window: null,
};

let runningGamePid: number | null = null;

function send(channel: string, payload: unknown): void {
  const win = runtime.window;
  if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return;
  win.webContents.send(channel, payload);
}

function currentApi(): ServerApi | null {
  const url = runtime.settings.serverUrl;
  return url ? new ServerApi(url) : null;
}

async function buildState(): Promise<AppState> {
  const api = currentApi();
  let reachable = false;
  let error: string | null = runtime.serverError;
  if (api) {
    try {
      runtime.config = await api.getPublicConfig();
      reachable = true;
      error = null;
    } catch (cause) {
      reachable = false;
      runtime.config = null;
      error = cause instanceof Error ? cause.message : String(cause);
      logError('server', cause, { url: api.baseUrl });
    }
  }
  runtime.serverError = error;
  return {
    launcherVersion: app.getVersion(),
    platform: `${process.platform}/${process.arch}`,
    settings: runtime.settings,
    account: runtime.account,
    config: runtime.config,
    serverReachable: reachable,
    serverError: error,
  };
}

async function applyForumCookie(): Promise<void> {
  const base = runtime.settings.serverUrl;
  if (!base) return;
  const forum = session.fromPartition(FORUM_PARTITION);
  await forum.cookies.flushStore().catch(() => undefined);
  if (!runtime.account) {
    await forum.clearStorageData({ storages: ['cookies'] }).catch(() => undefined);
    return;
  }
  const expiration = Math.floor(new Date(runtime.account.expiresAt).getTime() / 1000);
  await forum.cookies
    .set({
      url: new ServerApi(base).baseUrl,
      name: 'mclink_session',
      value: runtime.account.token,
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure: base.startsWith('https://'),
      ...(Number.isFinite(expiration) ? { expirationDate: expiration } : {}),
    })
    .catch((error) => logError('forum-cookie', error, { url: base }));
}

export function bindWindow(window: BrowserWindow): void {
  runtime.window = window;
  window.once('closed', () => {
    // 窗口销毁后不能再向 webContents 发消息（否则主进程抛 TypeError: Object has been destroyed）
    if (runtime.window === window) runtime.window = null;
    // 关窗即取消进行中的下载，避免下载继续在后台跑并触发进度回调
    cancelAllDownloads();
  });
}

export function registerIpc(): void {
  ipcMain.handle('state:get', async () => {
    runtime.settings = loadSettings();
    await verifyOrRefreshAccount();
    return buildState();
  });

  ipcMain.handle('server:set', async (_event, url: string) => {
    const api = new ServerApi(url);
    const changed = api.baseUrl !== runtime.settings.serverUrl;
    logEvent('server', '切换服务器地址', { url: api.baseUrl, changed });
    runtime.settings = { ...runtime.settings, serverUrl: api.baseUrl };
    saveSettings(runtime.settings);
    runtime.serverError = null;
    runtime.config = null;
    if (changed && runtime.account) {
      runtime.account = null;
      saveAccount(null);
      runtime.window?.webContents.send('auth:changed');
    }
    await session.fromPartition(FORUM_PARTITION).clearStorageData({ storages: ['cookies'] }).catch(() => undefined);
    return buildState();
  });

  ipcMain.handle('settings:save', async (_event, patch: Partial<LauncherSettings>) => {
    const next: LauncherSettings = { ...runtime.settings, ...patch };
    next.minMemoryMb = Math.max(512, Math.min(next.minMemoryMb, next.maxMemoryMb));
    ensureInstallDir(next.installDir);
    runtime.settings = next;
    saveSettings(next);
    return buildState();
  });

  async function clearAccount(reason: string): Promise<void> {
    logEvent('auth', '清理本地登录态', { reason, userId: runtime.account?.user.id });
    runtime.account = null;
    saveAccount(null);
    await applyForumCookie();
    runtime.window?.webContents.send('auth:changed');
  }

  let refreshInFlight: Promise<AccountInfo | null> | null = null;

  async function tryRefreshAccount(api: ServerApi): Promise<AccountInfo | null> {
    if (refreshInFlight) return refreshInFlight;
    const current = runtime.account;
    if (!current?.refreshToken) return null;
    refreshInFlight = (async () => {
      try {
        const refreshed = await api.refreshToken(current.refreshToken!);
        const next: AccountInfo = {
          user: refreshed.user,
          token: refreshed.access_token,
          refreshToken: refreshed.refresh_token ?? current.refreshToken,
          expiresAt: new Date(Date.now() + refreshed.expires_in * 1000).toISOString(),
        };
        runtime.account = next;
        saveAccount(next);
        await applyForumCookie();
        logEvent('auth', '使用 refresh_token 自动续期成功', { userId: next.user.id });
        runtime.window?.webContents.send('auth:changed');
        return next;
      } catch (error) {
        logError('auth', error, { step: 'refreshToken' });
        if (error instanceof ApiError && (error.status === 401 || error.status === 400)) {
          await clearAccount('refresh_token_rejected');
          return null;
        }
        throw error;
      } finally {
        refreshInFlight = null;
      }
    })();
    return refreshInFlight;
  }

  async function verifyOrRefreshAccount(): Promise<void> {
    runtime.account = loadAccount();
    const api = currentApi();
    if (!api || !runtime.account) return;
    const expiresMs = new Date(runtime.account.expiresAt).getTime();
    const nearExpiry = Number.isFinite(expiresMs) && expiresMs - Date.now() < 5 * 60 * 1000;
    try {
      if (nearExpiry && runtime.account.refreshToken) {
        await tryRefreshAccount(api);
      } else {
        const user = await api.me(runtime.account.token);
        if (!user) {
          const refreshed = await tryRefreshAccount(api);
          if (!refreshed) await clearAccount('server_returned_null_user');
        } else {
          runtime.account = { ...runtime.account, user };
          saveAccount(runtime.account);
        }
      }
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        const refreshed = await tryRefreshAccount(api);
        if (!refreshed) await clearAccount('token_unauthorized_on_startup');
      } else {
        logError('auth', error, { step: 'verifyAccountOnStartup' });
      }
    }
  }

  ipcMain.handle('account:get', async () => {
    await verifyOrRefreshAccount();
    return buildState();
  });

  ipcMain.handle('auth:login', async () => {
    const api = currentApi();
    if (!api) throw new Error('请先填写服务器地址');
    logEvent('auth', '开始 OAuth 登录', { serverUrl: api.baseUrl });
    let step = 'loopback';
    try {
      const result = await authorizeLoopback(api.baseUrl);
      step = 'exchangeCode';
      const token = await api.exchangeCode({
        code: result.code,
        codeVerifier: result.verifier,
        redirectUri: result.redirectUri,
      });
      const user = token.user;
      const account: AccountInfo = {
        user,
        token: token.access_token,
        refreshToken: token.refresh_token,
        expiresAt: new Date(Date.now() + token.expires_in * 1000).toISOString(),
      };
      step = 'saveAccount';
      runtime.account = account;
      saveAccount(account);
      step = 'applyForumCookie';
      await applyForumCookie();
      logEvent('auth', '登录成功', { userId: user.id, mcName: user.mcName });
      // 通知渲染层重建内嵌论坛：webview 里的页面不会因为 cookie 变化自己刷新，
      // 不重建的话玩家登录完点发帖仍会被判「未登录」。
      runtime.window?.webContents.send('auth:changed');
      return account;
    } catch (error) {
      logError('auth', error, { step, serverUrl: api.baseUrl });
      throw error;
    }
  });

  ipcMain.handle('auth:logout', async () => {
    const token = runtime.account?.accessToken;
    const api = currentApi();
    logEvent('auth', '退出登录', { userId: runtime.account?.user.id });
    if (token && api) {
      await api.logout(token).catch(() => undefined);
    }
    runtime.account = null;
    saveAccount(null);
    await applyForumCookie();
    runtime.window?.webContents.send('auth:changed');
    return buildState();
  });

  ipcMain.handle('config:refresh', async () => buildState());

  ipcMain.handle('packs:local', async () => {
    ensureInstallDir(runtime.settings.installDir);
    return listLocalPacks(runtime.settings.installDir);
  });

  ipcMain.handle('pack:sync', async (_event, slug: string, version?: string) => {
    const api = currentApi();
    if (!api) throw new Error('请先填写服务器地址');
    ensureInstallDir(runtime.settings.installDir);
    logEvent('pack', '开始同步整合包', { slug, version: version ?? 'latest' });
    try {
      const result = await syncPack(api, {
        slug,
        version,
        installDir: runtime.settings.installDir,
        onProgress: (progress: SyncProgress) => send('pack:progress', progress),
      });
      runtime.settings = { ...runtime.settings, lastPackSlug: slug };
      saveSettings(runtime.settings);
      logEvent('pack', '整合包同步完成', {
        slug,
        version: result.version,
        files: result.files,
        downloaded: result.downloaded,
        removed: result.removed,
      });
      return result;
    } catch (error) {
      logError('pack', error, { slug, version: version ?? 'latest' });
      // 同步失败也丢进「游戏日志」面板：玩家截图/复制这一块就能把原因发出来
      const message = error instanceof Error ? error.message : String(error);
      send('game:log', `[同步失败] ${message}\n`);
      throw error;
    }
  });

  ipcMain.handle('game:launch', async (_event, slug: string) => {
    const api = currentApi();
    if (!api) throw new Error('请先填写服务器地址');
    if (!runtime.account) throw new Error('请先登录账号');
    if (runningGamePid !== null) throw new Error('游戏已经在运行中');

    const config = runtime.config ?? (await api.getPublicConfig());
    const pack = config.packs.find((item) => item.slug === slug);
    if (!pack) throw new Error('服务器上没有这个整合包');

    const local = readLocalPack(runtime.settings.installDir, slug);
    if (!local || local.version !== pack.latestVersion) {
      throw new Error('整合包还没有同步到最新版本，请先点击下载 / 更新');
    }

    const report = (progress: LaunchProgress) => send('launch:progress', progress);
    report({ phase: 'prepare', percent: 0, message: '准备启动…' });
    logEvent('launch', '开始启动游戏', { slug, version: local.version, mc: pack.minecraft, loader: pack.loader.type });

    try {
      let mcSession;
      try {
        mcSession = await api.getMcSession(runtime.account.token);
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) {
          const refreshed = await tryRefreshAccount(api);
          if (refreshed) {
            mcSession = await api.getMcSession(refreshed.token);
          } else {
            await clearAccount('mc_token_unauthorized');
            throw new Error('登录已过期，请点击「打开浏览器登录」重新登录');
          }
        } else {
          throw error;
        }
      }
      const authlib = await ensureAuthlibInjector(runtime.settings.installDir, (message) =>
        report({ phase: 'prepare', percent: 3, message }),
      );

      const targetDir = packDir(runtime.settings.installDir, slug);
      const game = await launchGame({
        installDir: runtime.settings.installDir,
        packDir: targetDir,
        minecraft: pack.minecraft,
        loader: { type: pack.loader.type, version: pack.loader.version ?? '' },
        javaMajor: pack.javaMajor || 17,
        javaPath: runtime.settings.javaPath,
        memory: { min: runtime.settings.minMemoryMb, max: runtime.settings.maxMemoryMb },
        account: { name: mcSession.selectedProfile.name, uuid: mcSession.selectedProfile.id },
        accessToken: mcSession.accessToken,
        clientToken: mcSession.clientToken,
        apiRoot: mcSession.apiRoot,
        authlibPath: authlib,
        onProgress: report,
        onLog: (line) => send('game:log', line),
      });

      runningGamePid = game.pid;
      logEvent('launch', '游戏进程已启动', { slug, pid: game.pid });
      game.process.on('exit', (code) => {
        runningGamePid = null;
        logEvent('launch', '游戏进程已退出', { slug, code: code ?? 0 });
        send('launch:progress', { phase: 'exit', percent: 100, message: `游戏已退出（代码 ${code ?? 0}）` });
      });

      if (runtime.settings.minimizeOnLaunch) {
        const win = runtime.window;
        if (win && !win.isDestroyed()) win.minimize();
      }
      return { pid: game.pid };
    } catch (error) {
      logError('launch', error, { slug });
      throw error;
    }
  });

  ipcMain.handle('java:detect', async (_event, explicit?: string | null) => detectJava(explicit ?? null));

  ipcMain.handle('java:list', async () => detectAllJava());

  async function withAuthRetry<T>(api: ServerApi, fn: (token: string) => Promise<T>): Promise<T> {
    if (!runtime.account) throw new Error('请先登录账号');
    try {
      return await fn(runtime.account.token);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        const refreshed = await tryRefreshAccount(api);
        if (refreshed) return fn(refreshed.token);
        await clearAccount('texture_unauthorized');
        throw new Error('登录已过期，请重新登录');
      }
      throw error;
    }
  }

  ipcMain.handle('texture:upload', async (_event, kind: 'skin' | 'cape') => {
    const api = currentApi();
    if (!api) throw new Error('请先填写服务器地址');
    if (!runtime.account) throw new Error('请先登录账号');
    const result = await dialog.showOpenDialog({
      properties: ['openFile'],
      filters: [{ name: 'PNG 图片', extensions: ['png'] }],
    });
    if (result.canceled || !result.filePaths[0]) return null;
    const filePath = result.filePaths[0];
    const stat = fs.statSync(filePath);
    if (stat.size > 256 * 1024) {
      throw new Error('材质文件不能超过 256 KB');
    }
    const buffer = fs.readFileSync(filePath);
    const filename = path.basename(filePath);
    const currentModel: SkinModel = runtime.account.user.skinModel === 'slim' ? 'slim' : 'default';
    const response = await withAuthRetry(api, (token) => api.uploadTexture(token, kind, buffer, filename, currentModel));
    runtime.account = { ...runtime.account, user: response.user };
    saveAccount(runtime.account);
    logEvent('auth', `更新${kind === 'skin' ? '皮肤' : '披风'}成功`, { userId: response.user.id });
    return buildState();
  });

  ipcMain.handle('texture:model', async (_event, model: SkinModel) => {
    const api = currentApi();
    if (!api) throw new Error('请先填写服务器地址');
    if (!runtime.account) throw new Error('请先登录账号');
    const response = await withAuthRetry(api, (token) => api.updateSkinModel(token, model));
    runtime.account = { ...runtime.account, user: response.user };
    saveAccount(runtime.account);
    return buildState();
  });

  ipcMain.handle('texture:delete', async (_event, kind: 'skin' | 'cape') => {
    const api = currentApi();
    if (!api) throw new Error('请先填写服务器地址');
    if (!runtime.account) throw new Error('请先登录账号');
    const response = await withAuthRetry(api, (token) => api.deleteTexture(token, kind));
    runtime.account = { ...runtime.account, user: response.user };
    saveAccount(runtime.account);
    logEvent('auth', `清除${kind === 'skin' ? '皮肤' : '披风'}成功`, { userId: response.user.id });
    return buildState();
  });

  ipcMain.handle('dialog:directory', async () => {
    const result = await dialog.showOpenDialog({
      properties: ['openDirectory', 'createDirectory'],
      defaultPath: runtime.settings.installDir,
    });
    return result.canceled ? null : (result.filePaths[0] ?? null);
  });

  ipcMain.handle('dialog:file', async () => {
    const result = await dialog.showOpenDialog({
      properties: ['openFile'],
      filters: process.platform === 'win32' ? [{ name: 'Java', extensions: ['exe'] }] : [],
    });
    return result.canceled ? null : (result.filePaths[0] ?? null);
  });

  ipcMain.handle('shell:external', async (_event, url: string) => {
    if (!/^https?:\/\//i.test(url)) throw new Error('只允许打开 http(s) 链接');
    await shell.openExternal(url);
  });

  ipcMain.handle('shell:path', async (_event, target: string) => {
    await shell.openPath(path.resolve(target));
  });

  ipcMain.handle('window:minimize', async () => runtime.window?.minimize());

  ipcMain.handle('window:quit', async () => {
    const { app } = await import('electron');
    app.quit();
  });
}

export function getRuntimeSettings(): LauncherSettings {
  return runtime.settings;
}

export function initialAccount(): AccountInfo | null {
  runtime.account = loadAccount();
  return runtime.account;
}

export async function prepareForumSession(): Promise<void> {
  await applyForumCookie();
}
