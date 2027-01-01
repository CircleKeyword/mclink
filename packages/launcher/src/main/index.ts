import { app, BrowserWindow, Menu, shell, dialog } from 'electron';
import { autoUpdater } from 'electron-updater';
import path from 'node:path';
import { bindWindow, getRuntimeSettings, initialAccount, prepareForumSession, registerIpc } from './ipc.js';
import { initLog, installCrashLogging, logEvent } from './log.js';

const isDev = process.env.MCLINK_DEV === '1';
const DEV_URL = process.env.MCLINK_DEV_URL ?? 'http://localhost:5273';

// 日志必须在最早期就绪：启动失败时也得留下痕迹
installCrashLogging();
logEvent('app', '启动 MCLink', {
  version: app.getVersion(),
  electron: process.versions.electron,
  chrome: process.versions.chrome,
  node: process.versions.node,
  platform: `${process.platform} ${process.arch}`,
  dev: isDev,
  log: initLog() || '(cannot write)',
});

let mainWindow: BrowserWindow | null = null;

function configureAutoUpdates(): void {
  if (isDev) return;
  autoUpdater.setFeedURL({ provider: 'github', owner: 'CircleKeyword', repo: 'mclink', releaseType: 'release' });
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;
  let updatePromptOpen = false;
  autoUpdater.on('update-available', async (info) => {
    if (updatePromptOpen) return;
    updatePromptOpen = true;
    logEvent('update', '发现启动器更新', { version: info.version });
    const options = {
      type: 'info' as const,
      title: '发现 MCLink 更新',
      message: `发现新版本 ${info.version}`,
      detail: '是否现在下载更新？下载完成后可立即重启安装。',
      buttons: ['下载更新', '稍后提醒'],
      defaultId: 0,
      cancelId: 1,
    };
    const choice = mainWindow ? await dialog.showMessageBox(mainWindow, options) : await dialog.showMessageBox(options);
    try {
      if (choice.response === 0) await autoUpdater.downloadUpdate();
    } catch (error) {
      dialog.showErrorBox('更新下载失败', error instanceof Error ? error.message : String(error));
    } finally {
      updatePromptOpen = false;
    }
  });
  autoUpdater.on('update-not-available', () => mainWindow?.webContents.send('update:not-available'));
  autoUpdater.on('download-progress', (progress) => mainWindow?.webContents.send('update:progress', progress.percent));
  autoUpdater.on('update-downloaded', async (info) => {
    logEvent('update', '启动器更新已下载', { version: info.version });
    const options = {
      type: 'info' as const,
      title: '更新已准备就绪',
      message: `MCLink ${info.version} 已下载完成`,
      detail: '重启启动器即可完成安装。',
      buttons: ['立即重启', '稍后重启'],
      defaultId: 0,
      cancelId: 1,
    };
    const choice = mainWindow ? await dialog.showMessageBox(mainWindow, options) : await dialog.showMessageBox(options);
    if (choice.response === 0) autoUpdater.quitAndInstall();
  });
  autoUpdater.on('error', (error) => {
    logEvent('update', `更新检查失败：${error.message}`);
    mainWindow?.webContents.send('update:error', error.message);
  });
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 1080,
    minHeight: 680,
    show: false,
    backgroundColor: '#f5f7fa',
    title: 'MCLink',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webviewTag: true,
      spellcheck: false,
    },
  });

  bindWindow(mainWindow);

  // 渲染进程的 console / 崩溃也写进同一个日志文件，玩家端出问题时才有据可查
  mainWindow.webContents.on('console-message', (_event, level, message, line, sourceId) => {
    if (level === 0) return; // 只记 warning 及以上，避免刷屏
    logEvent('renderer', message, { level, line, source: (sourceId ?? '').split('/').pop() });
  });
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    logEvent('renderer', `渲染进程退出：${details.reason}`, { exitCode: details.exitCode });
  });
  mainWindow.webContents.on('preload-error', (_event, preloadPath, error) => {
    logEvent('preload', `preload 加载失败：${preloadPath}`, { message: error.message });
  });
  mainWindow.webContents.on('did-fail-load', (_event, code, description, url) => {
    logEvent('renderer', `页面加载失败：${description}（${code}）`, { url });
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-attach-webview', (event, webPreferences, params) => {
    delete webPreferences.preload;
    webPreferences.nodeIntegration = false;
    webPreferences.contextIsolation = true;
    webPreferences.sandbox = true;
    const rawSrc = params.src ?? '';
    if (!/^https?:\/\//i.test(rawSrc)) {
      event.preventDefault();
      return;
    }
    const configured = getRuntimeSettings().serverUrl;
    if (configured) {
      try {
        if (new URL(rawSrc).origin !== new URL(configured).origin) {
          event.preventDefault();
        }
      } catch {
        event.preventDefault();
      }
    }
  });

  mainWindow.webContents.on('did-attach-webview', (_event, contents) => {
    contents.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
      return { action: 'deny' };
    });
    contents.on('will-navigate', (event, url) => {
      const configured = getRuntimeSettings().serverUrl;
      if (!configured || !/^https?:\/\//i.test(url)) {
        event.preventDefault();
        return;
      }
      try {
        if (new URL(url).origin !== new URL(configured).origin) {
          event.preventDefault();
          void shell.openExternal(url);
        }
      } catch {
        event.preventDefault();
      }
    });
  });

  if (isDev) {
    void mainWindow.loadURL(DEV_URL);
    mainWindow.webContents.openDevTools({ mode: 'detach' });
  } else {
    void mainWindow.loadFile(path.join(__dirname, '../../renderer/dist/index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    configureAutoUpdates();
    registerIpc();
    initialAccount();
    await prepareForumSession();
    createWindow();
    // 首次启动延迟检查，并每 6 小时自动检查一次；更新下载需用户确认。
    if (!isDev) {
      setTimeout(() => void autoUpdater.checkForUpdates().catch((error) => logEvent('update', '更新检查失败', { message: String(error) })), 8_000);
      setInterval(() => void autoUpdater.checkForUpdates().catch((error) => logEvent('update', '更新检查失败', { message: String(error) })), 6 * 60 * 60 * 1000);
    }

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
