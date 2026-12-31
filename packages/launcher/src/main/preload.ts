import { contextBridge, ipcRenderer } from 'electron';
import type { LauncherApi, LaunchProgress, SyncProgress } from '../shared/ipc.js';

function subscribe<T>(channel: string, handler: (payload: T) => void): () => void {
  const listener = (_event: unknown, payload: T) => handler(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

const api: LauncherApi = {
  getState: () => ipcRenderer.invoke('state:get'),
  setServer: (url: string) => ipcRenderer.invoke('server:set', url),
  saveSettings: (patch) => ipcRenderer.invoke('settings:save', patch),
  login: () => ipcRenderer.invoke('auth:login'),
  logout: () => ipcRenderer.invoke('auth:logout'),
  refresh: () => ipcRenderer.invoke('config:refresh'),
  listLocalPacks: () => ipcRenderer.invoke('packs:local'),
  syncPack: (slug: string, version?: string) => ipcRenderer.invoke('pack:sync', slug, version),
  launch: (slug: string) => ipcRenderer.invoke('game:launch', slug),
  detectJava: (path?: string) => ipcRenderer.invoke('java:detect', path ?? null),
  listJava: () => ipcRenderer.invoke('java:list'),
  uploadTexture: (kind: 'skin' | 'cape') => ipcRenderer.invoke('texture:upload', kind),
  setSkinModel: (model) => ipcRenderer.invoke('texture:model', model),
  deleteTexture: (kind: 'skin' | 'cape') => ipcRenderer.invoke('texture:delete', kind),
  pickDirectory: () => ipcRenderer.invoke('dialog:directory'),
  pickFile: () => ipcRenderer.invoke('dialog:file'),
  openExternal: (url: string) => ipcRenderer.invoke('shell:external', url),
  openPath: (target: string) => ipcRenderer.invoke('shell:path', target),
  minimize: () => ipcRenderer.invoke('window:minimize'),
  quit: () => ipcRenderer.invoke('window:quit'),
  onSyncProgress: (handler: (progress: SyncProgress) => void) => subscribe('pack:progress', handler),
  onLaunchProgress: (handler: (progress: LaunchProgress) => void) => subscribe('launch:progress', handler),
  onGameLog: (handler: (line: string) => void) => subscribe('game:log', handler),
  onAuthChanged: (handler: () => void) => subscribe('auth:changed', handler),
};

contextBridge.exposeInMainWorld('mclink', api);
