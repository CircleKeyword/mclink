/**
 * MCLink 共享类型定义。
 * 服务端、网页端、启动器共用这一份接口约定，避免三端字段漂移。
 */

export const SCHEMA_VERSION = 1 as const;
export const DEFAULT_LAUNCHER_ID = 'mclink-launcher';

export type Role = 'admin' | 'moderator' | 'member';
export type UserStatus = 'active' | 'banned';
export type LoaderType = 'vanilla' | 'fabric' | 'quilt' | 'forge';
export type SkinModel = 'default' | 'slim';

export interface Branding {
  /** 启动器名称。默认由服主部署的服务器地址（MC 主机名）派生，可在后台覆盖。 */
  launcherName: string;
  siteName: string;
  themeColor: string;
  logoUrl: string;
  welcomeText: string;
}

export interface PublicUser {
  id: number;
  username: string;
  email: string | null;
  role: Role;
  status: UserStatus;
  mcName: string;
  mcUuid: string;
  avatarColor: string;
  skinModel?: SkinModel;
  skinUrl?: string | null;
  capeUrl?: string | null;
  createdAt: string;
}

export interface PublicConfig {
  schemaVersion: number;
  initialized: boolean;
  branding: Branding;
  server: {
    publicUrl: string;
    description: string;
  };
  minecraft: {
    host: string;
    port: number;
    version: string;
  };
  features: {
    registration: boolean;
    forum: boolean;
    packs: boolean;
  };
  packs: PackSummary[];
  launcher: LauncherReleaseInfo;
}

export interface LauncherReleaseInfo {
  latestVersion: string;
  downloads: {
    windows: string;
    linux: string;
  };
}

export interface PackSummary {
  slug: string;
  name: string;
  description: string;
  minecraft: string;
  loader: { type: LoaderType; version: string | null };
  javaMajor: number;
  latestVersion: string | null;
  fileCount: number;
  totalSize: number;
  updatedAt: string | null;
}

export interface PackVersionInfo {
  id: number;
  version: string;
  notes: string;
  published: boolean;
  latest: boolean;
  fileCount: number;
  totalSize: number;
  createdAt: string;
}

export interface PackDetail extends PackSummary {
  versions: PackVersionInfo[];
}

export interface PackFile {
  /** 相对整合包根目录的 posix 路径，例如 mods/sodium.jar */
  path: string;
  size: number;
  sha1: string;
  url: string;
}

export interface PackManifest {
  schemaVersion: number;
  pack: {
    slug: string;
    name: string;
    version: string;
    minecraft: string;
    loader: { type: LoaderType; version: string | null };
    javaMajor: number;
  };
  files: PackFile[];
  createdAt: string;
}

/* ---------------------------------- 论坛 ---------------------------------- */

export interface ForumCategory {
  id: number;
  slug: string;
  name: string;
  description: string;
  sort: number;
  staffOnly: boolean;
  threadCount: number;
  postCount: number;
}

export interface ForumAuthor {
  id: number;
  username: string;
  mcName: string;
  role: Role;
  avatarColor: string;
  skinUrl?: string | null;
}

export interface ThreadListItem {
  id: number;
  title: string;
  categoryId: number;
  categorySlug: string;
  categoryName: string;
  author: ForumAuthor;
  pinned: boolean;
  locked: boolean;
  replyCount: number;
  viewCount: number;
  createdAt: string;
  lastPostAt: string;
  excerpt: string;
}

export interface ForumPost {
  id: number;
  threadId: number;
  author: ForumAuthor;
  content: string;
  createdAt: string;
  updatedAt: string;
  deleted: boolean;
  floor: number;
}

export interface ThreadDetail {
  thread: ThreadListItem;
  posts: ForumPost[];
  totalPosts: number;
  pageCount: number;
  page: number;
}

export interface Paginated<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
  pageCount: number;
}

/* ---------------------------------- 认证 ---------------------------------- */

export interface AuthResponse {
  token: string;
  user: PublicUser;
  expiresAt: string;
}

export interface OAuthTokenResponse {
  access_token: string;
  refresh_token?: string;
  token_type: 'Bearer';
  expires_in: number;
  scope: string;
  user: PublicUser;
}

export interface McSession {
  /** 交给 authlib-injector 的 Yggdrasil accessToken */
  accessToken: string;
  clientToken: string;
  selectedProfile: {
    /** 32 位无连字符 UUID */
    id: string;
    name: string;
  };
  apiRoot: string;
  /** authlib-injector jar 的下载地址（服务端随包提供） */
  authlibDownload: string;
}

/* -------------------------------- 服务器状态 ------------------------------- */

export interface MinecraftServerStatus {
  online: boolean;
  host: string;
  port: number;
  version: string | null;
  players: { online: number; max: number };
  motd: string | null;
  latencyMs: number | null;
  checkedAt: string;
}

/* -------------------------------- 错误与通用 ------------------------------- */

export interface ApiErrorBody {
  error: string;
  message: string;
  details?: unknown;
}
