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
  register: (input: { username: string; password: string; email?: string; mcName?: string }) =>
    request<AuthResponse>('/api/auth/register', { body: input }),
  logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),
  me: () => request<{ user: PublicUser | null }>('/api/auth/me'),
  updateProfile: (input: { email?: string | null; mcName?: string }) =>
    request<{ user: PublicUser }>('/api/auth/profile', { method: 'PATCH', body: input }),
  changePassword: (currentPassword: string, newPassword: string) =>
    request<{ ok: boolean }>('/api/auth/password', { body: { currentPassword, newPassword } }),

  /* --------------------------------- 论坛 --------------------------------- */
  categories: () => request<{ items: ForumCategory[] }>('/api/forum/categories'),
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
  adminCreatePack: (form: FormData) => request<{ pack: PackSummary; version: unknown }>('/api/admin/packs', { form }),
  adminAddVersion: (slug: string, form: FormData) =>
    request<{ version: unknown }>(`/api/admin/packs/${encodeURIComponent(slug)}/versions`, { form }),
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
