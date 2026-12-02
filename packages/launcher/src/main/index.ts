import { app, BrowserWindow, Menu, shell } from 'electron';
import path from 'node:path';
import { bindWindow, initialAccount, prepareForumSession, registerIpc } from './ipc.js';
import { getLogPath, initLog, installCrashLogging, logEvent } from './log.js';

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
    registerIpc();
    initialAccount();
    await prepareForumSession();
    createWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
