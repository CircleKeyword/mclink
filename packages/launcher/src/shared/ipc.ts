import type { PublicConfig, PublicUser, SkinModel } from '@mclink/shared';

export interface LauncherSettings {
  /** 服务器地址，例如 https://mc.example.com */
  serverUrl: string | null;
  /** 整合包与游戏文件的安装目录 */
  installDir: string;
  maxMemoryMb: number;
  minMemoryMb: number;
  /** 手动指定的 java 可执行文件，空则自动探测 */
  javaPath: string | null;
  /** 启动游戏后最小化启动器 */
  minimizeOnLaunch: boolean;
  lastPackSlug: string | null;
}

export interface AccountInfo {
  user: PublicUser;
  token: string;
  refreshToken?: string;
  expiresAt: string;
}

export interface AppState {
  launcherVersion: string;
  platform: string;
  settings: LauncherSettings;
  account: AccountInfo | null;
  config: PublicConfig | null;
  serverReachable: boolean;
  serverError: string | null;
}

export type SyncPhase = 'idle' | 'manifest' | 'download' | 'verify' | 'cleanup' | 'done' | 'error';

export interface SyncProgress {
  phase: SyncPhase;
  slug: string;
  version: string;
  current: number;
  total: number;
  fileName: string;
  bytesDone: number;
  bytesTotal: number;
  message: string;
}

export interface SyncResult {
  slug: string;
  version: string;
  files: number;
  downloaded: number;
  removed: number;
  path: string;
}

export interface LocalPackState {
  slug: string;
  version: string;
  installedAt: string;
  path: string;
  /** 当前版本清单里的文件（相对路径），用于下次更新时只清理自己写过的文件 */
  files?: string[];
}

export type LaunchPhase = 'prepare' | 'libraries' | 'assets' | 'jvm' | 'running' | 'exit' | 'error';

export interface LaunchProgress {
  phase: LaunchPhase;
  percent: number;
  message: string;
}

export interface JavaInfo {
  path: string;
  major: number;
  version: string;
}

export interface LauncherApi {
  getState(): Promise<AppState>;
  setServer(url: string): Promise<AppState>;
  saveSettings(patch: Partial<LauncherSettings>): Promise<AppState>;
  login(): Promise<AccountInfo>;
  logout(): Promise<AppState>;
  refresh(): Promise<AppState>;
  listLocalPacks(): Promise<LocalPackState[]>;
  syncPack(slug: string, version?: string): Promise<SyncResult>;
  launch(slug: string): Promise<{ pid: number }>;
  detectJava(path?: string): Promise<JavaInfo | null>;
  listJava(): Promise<JavaInfo[]>;
  uploadTexture(kind: 'skin' | 'cape'): Promise<AppState | null>;
  setSkinModel(model: SkinModel): Promise<AppState>;
  deleteTexture(kind: 'skin' | 'cape'): Promise<AppState>;
  pickDirectory(): Promise<string | null>;
  pickFile(): Promise<string | null>;
  openExternal(url: string): Promise<void>;
  openPath(target: string): Promise<void>;
  minimize(): Promise<void>;
  quit(): Promise<void>;
  onSyncProgress(handler: (progress: SyncProgress) => void): () => void;
  onLaunchProgress(handler: (progress: LaunchProgress) => void): () => void;
  onGameLog(handler: (line: string) => void): () => void;
  /** 登录/登出后触发：内嵌论坛要重新加载，否则还显示登录前的状态（会提示「请先登录」） */
  onAuthChanged(handler: () => void): () => void;
}

declare global {
  interface Window {
    mclink: LauncherApi;
  }
}
