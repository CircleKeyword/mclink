import type {
  AuthResponse,
  ForumCategory,
  ForumPost,
  Paginated,
  PackDetail,
  PackManifest,
  PackSummary,
  PublicConfig,
  PublicUser,
  SkinModel,
  ThreadDetail,
  ThreadListItem,
} from '@mclink/shared';

const TOKEN_KEY = 'mclink.token';

export function getToken(): string | null {
  try {
    return window.localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setToken(token: string | null): void {
  try {
    if (token) window.localStorage.setItem(TOKEN_KEY, token);
    else window.localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* localStorage 不可用时降级为仅 cookie 会话 */
  }
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export interface RequestOptions {
  method?: string;
  body?: unknown;
  form?: FormData;
  signal?: AbortSignal;
}

export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = {};
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;

  let body: BodyInit | undefined;
  if (options.form) {
    body = options.form;
  } else if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(options.body);
  }

  const response = await fetch(path, {
    method: options.method ?? (body ? 'POST' : 'GET'),
    headers,
    body,
    credentials: 'include',
    signal: options.signal,
  });

  const text = await response.text();
  const payload = text ? safeJson(text) : null;

  if (!response.ok) {
    const code = (payload as { error?: string } | null)?.error ?? `http_${response.status}`;
    const message = (payload as { message?: string } | null)?.message ?? `请求失败（${response.status}）`;
    const details = (payload as { details?: unknown } | null)?.details;
    throw new ApiError(response.status, code, message, details);
  }

  return payload as T;
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export interface UploadProgress {
  /** 已发送字节 */
  loaded: number;
  /** 总字节（浏览器已知时） */
  total: number;
  /** 请求体已全部发出，正在等待服务器响应（解压/校验阶段） */
  waiting: boolean;
}

/**
 * 带上传进度的 FormData 提交。
 * fetch 没有上传进度事件，这里用 XMLHttpRequest 的 upload.onprogress 实现。
 */
export function requestUpload<T>(path: string, form: FormData, onProgress?: (progress: UploadProgress) => void): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', path);
    xhr.withCredentials = true;
    const token = getToken();
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress?.({ loaded: event.loaded, total: event.total, waiting: false });
    };
    xhr.upload.onload = () => {
      onProgress?.({ loaded: 1, total: 1, waiting: true });
    };

    xhr.onload = () => {
      const text = xhr.responseText;
      const payload = text ? safeJson(text) : null;
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(payload as T);
        return;
      }
      const code = (payload as { error?: string } | null)?.error ?? `http_${xhr.status}`;
      const message = (payload as { message?: string } | null)?.message ?? `请求失败（${xhr.status}）`;
      reject(new ApiError(xhr.status, code, message));
    };
    xhr.onerror = () => reject(new ApiError(0, 'network_error', '网络错误，上传中断'));
    xhr.onabort = () => reject(new ApiError(0, 'aborted', '上传已取消'));
    xhr.send(form);
  });
}

/* -------------------------------- 公共配置 -------------------------------- */

export const api = {
  publicConfig: () => request<PublicConfig>('/api/public/config'),
  publicStats: () =>
    request<{
      threads: number;
      posts: number;
      members: number;
      packs: number;
      minecraft: { online: boolean; players: { online: number; max: number }; version: string | null };
    }>('/api/public/stats'),
  serverStatus: () =>
    request<{ online: boolean; host: string; port: number; version: string | null; players: { online: number; max: number }; motd: string | null; latencyMs: number | null }>(
      '/api/public/status',
    ),

  /* -------------------------------- 部署向导 ------------------------------- */
  setupStatus: () =>
    request<{ initialized: boolean; hasUsers: boolean; suggestedPublicUrl: string; siteName: string; dataDirHint: string }>(
      '/api/setup/status',
    ),
  completeSetup: (input: Record<string, unknown>) =>
    request<{ ok: boolean; token: string; expiresAt: string; user: PublicUser; config: PublicConfig }>(
      '/api/setup/complete',
      { body: input },
    ),

  /* --------------------------------- 账号 --------------------------------- */
  login: (account: string, password: string) =>
    request<AuthResponse>('/api/auth/login', { body: { account, password } }),
  register: (input: { username: string; password: string; email: string; emailCode: string; mcName?: string }) =>
    request<AuthResponse>('/api/auth/register', { body: input }),
  sendCode: (email: string, purpose: 'register' | 'change_email' = 'register') =>
    request<{ ok: boolean }>('/api/auth/send-code', { body: { email, purpose } }),
  logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),
  me: () => request<{ user: PublicUser | null }>('/api/auth/me'),
  updateProfile: (input: { email?: string | null; emailCode?: string; mcName?: string }) =>
    request<{ user: PublicUser }>('/api/auth/profile', { method: 'PATCH', body: input }),
  changePassword: (currentPassword: string, newPassword: string) =>
    request<{ ok: boolean }>('/api/auth/password', { body: { currentPassword, newPassword } }),
  uploadSkin: (file: File, model: SkinModel) => {
    const form = new FormData();
    form.append('file', file);
    form.append('model', model);
    return request<{ user: PublicUser }>('/api/auth/textures/skin', { method: 'POST', form });
  },
  updateSkinModel: (model: SkinModel) =>
    request<{ user: PublicUser }>('/api/auth/textures/skin/model', { method: 'PATCH', body: { model } }),
  deleteSkin: () => request<{ user: PublicUser }>('/api/auth/textures/skin', { method: 'DELETE' }),
  uploadCape: (file: File) => {
    const form = new FormData();
    form.append('file', file);
    return request<{ user: PublicUser }>('/api/auth/textures/cape', { method: 'POST', form });
  },
  deleteCape: () => request<{ user: PublicUser }>('/api/auth/textures/cape', { method: 'DELETE' }),

  /* --------------------------------- 论坛 --------------------------------- */
  categories: () => request<{ items: ForumCategory[] }>('/api/forum/categories'),
  createCategory: (input: { slug: string; name: string; description?: string; sort?: number; staffOnly?: boolean }) =>
    request<{ category: ForumCategory }>('/api/forum/categories', { body: input }),
  updateCategory: (
    id: number,
    patch: { name?: string; description?: string; sort?: number; staffOnly?: boolean },
  ) => request<{ category: ForumCategory }>(`/api/forum/categories/${id}`, { method: 'PATCH', body: patch }),
  deleteCategory: (id: number) => request<{ ok: boolean }>(`/api/forum/categories/${id}`, { method: 'DELETE' }),
  threads: (params: { category?: string; q?: string; page?: number; pageSize?: number } = {}) => {
    const search = new URLSearchParams();
    if (params.category) search.set('category', params.category);
    if (params.q) search.set('q', params.q);
    if (params.page) search.set('page', String(params.page));
    if (params.pageSize) search.set('pageSize', String(params.pageSize));
    const qs = search.toString();
    return request<Paginated<ThreadListItem>>(`/api/forum/threads${qs ? `?${qs}` : ''}`);
  },
  thread: (id: number, page = 1) => request<ThreadDetail>(`/api/forum/threads/${id}?page=${page}`),
  createThread: (input: { categoryId: number; title: string; content: string }) =>
    request<ThreadDetail>('/api/forum/threads', { body: input }),
  createPost: (threadId: number, content: string) =>
    request<{ post: ForumPost }>(`/api/forum/threads/${threadId}/posts`, { body: { content } }),
  updatePost: (postId: number, content: string) =>
    request<{ post: ForumPost }>(`/api/forum/posts/${postId}`, { method: 'PATCH', body: { content } }),
  deletePost: (postId: number) => request<{ ok: boolean }>(`/api/forum/posts/${postId}`, { method: 'DELETE' }),
  updateThread: (threadId: number, flags: { pinned?: boolean; locked?: boolean }) =>
    request<{ ok: boolean }>(`/api/forum/threads/${threadId}`, { method: 'PATCH', body: flags }),
  deleteThread: (threadId: number) =>
    request<{ ok: boolean }>(`/api/forum/threads/${threadId}`, { method: 'DELETE' }),

  /* -------------------------------- 整合包 -------------------------------- */
  packs: () => request<{ items: PackSummary[] }>('/api/packs'),
  pack: (slug: string) => request<PackDetail>(`/api/packs/${encodeURIComponent(slug)}`),
  manifest: (slug: string, version?: string) =>
    request<PackManifest>(
      `/api/packs/${encodeURIComponent(slug)}/manifest${version ? `?version=${encodeURIComponent(version)}` : ''}`,
    ),

  /* -------------------------------- 管理端 -------------------------------- */
  adminOverview: () =>
    request<{
      users: number;
      threads: number;
      posts: number;
      packs: number;
      packBytes: number;
      initialized: boolean;
      minecraft: { online: boolean; players: { online: number; max: number }; version: string | null } | null;
      versions: { server: string; platform: string };
      uptimeSeconds: number;
      recentAudit: AuditEntry[];
    }>('/api/admin/overview'),
  adminUsers: (params: { q?: string; page?: number; pageSize?: number } = {}) => {
    const search = new URLSearchParams();
    if (params.q) search.set('q', params.q);
    if (params.page) search.set('page', String(params.page));
    if (params.pageSize) search.set('pageSize', String(params.pageSize));
    const qs = search.toString();
    return request<Paginated<AdminUser>>(`/api/admin/users${qs ? `?${qs}` : ''}`);
  },
  adminUpdateUser: (id: number, patch: Record<string, unknown>) =>
    request<{ user: AdminUser }>(`/api/admin/users/${id}`, { method: 'PATCH', body: patch }),
  adminDeleteUser: (id: number) => request<{ ok: boolean }>(`/api/admin/users/${id}`, { method: 'DELETE' }),
  adminPacks: () => request<{ items: PackDetail[] }>('/api/admin/packs'),
  adminCreatePack: (form: FormData, onProgress?: (progress: UploadProgress) => void) =>
    requestUpload<{ pack: PackSummary; version: unknown }>('/api/admin/packs', form, onProgress),
  adminAddVersion: (slug: string, form: FormData, onProgress?: (progress: UploadProgress) => void) =>
    requestUpload<{ version: unknown }>(`/api/admin/packs/${encodeURIComponent(slug)}/versions`, form, onProgress),
  adminUpdatePack: (slug: string, patch: Record<string, unknown>) =>
    request<{ pack: PackSummary }>(`/api/admin/packs/${encodeURIComponent(slug)}`, { method: 'PATCH', body: patch }),
  adminDeletePack: (slug: string) =>
    request<{ ok: boolean }>(`/api/admin/packs/${encodeURIComponent(slug)}`, { method: 'DELETE' }),
  adminSetVersionFlags: (versionId: number, flags: { published?: boolean; latest?: boolean }) =>
    request<{ ok: boolean }>(`/api/admin/packs/versions/${versionId}`, { method: 'PATCH', body: flags }),
  adminDeleteVersion: (versionId: number) =>
    request<{ ok: boolean }>(`/api/admin/packs/versions/${versionId}`, { method: 'DELETE' }),
  adminSettings: () => request<{ settings: SiteSettings }>('/api/admin/settings'),
  adminSaveSettings: (settings: SiteSettings) =>
    request<{ settings: SiteSettings }>('/api/admin/settings', { method: 'PUT', body: settings }),
  adminDeployment: () => request<DeploymentInfo>('/api/admin/deployment'),
  adminAudit: (limit = 50) => request<{ items: AuditEntry[] }>(`/api/admin/audit?limit=${limit}`),
};

export interface AdminUser extends PublicUser {
  lastLoginAt: string | null;
  banReason: string | null;
}

export interface MailSettings {
  enabled: boolean;
  host: string;
  port: number;
  secure: boolean;
  user: string;
  from: string;
  passConfigured: boolean;
}

export interface SiteSettings {
  siteName: string;
  launcherName: string;
  description: string;
  themeColor: string;
  logoUrl: string;
  publicUrl: string;
  mcHost: string;
  mcPort: number;
  mcVersion: string;
  allowRegistration: boolean;
  launcherLatestVersion: string;
  downloadWindows: string;
  downloadLinux: string;
  mail: MailSettings;
}

export interface DeploymentInfo {
  publicUrl: string;
  launcherName: string;
  siteName: string;
  host: string;
  port: number;
  dataDir: string;
  webDist: string | null;
  uploadsDir: string;
  node: string;
  platform: string;
  pid: number;
  uptimeSeconds: number;
  serverKeyMasked: string;
  initialized: boolean;
}

export interface AuditEntry {
  id: number;
  actor_id: number | null;
  action: string;
  target: string | null;
  detail: string | null;
  created_at: string;
}
