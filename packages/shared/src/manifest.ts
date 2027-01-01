import { z } from 'zod';
import { SCHEMA_VERSION } from './types.js';

/** 单文件最大 512 MB，整个整合包最大 8 GB */
export const MAX_FILE_BYTES = 512 * 1024 * 1024;
export const MAX_PACK_BYTES = 8 * 1024 * 1024 * 1024;

const UNSAFE_SEGMENTS = new Set(['', '.', '..']);

/**
 * 判断一个相对路径是否安全（用于 zip 解压与客户端文件同步）。
 * 拒绝：绝对路径、盘符、反斜杠、空字节、`..`、Windows 保留名。
 */
export function isSafeRelativePath(input: string): boolean {
  if (!input || input.length > 512) return false;
  if (input.includes('\0') || input.includes('\\')) return false;
  if (input.startsWith('/') || input.startsWith('~')) return false;
  if (/^[a-zA-Z]:/.test(input)) return false;
  const segments = input.split('/');
  for (const segment of segments) {
    if (UNSAFE_SEGMENTS.has(segment)) return false;
    if (segment.includes(':')) return false;
    // Windows 保留设备名
    if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(segment)) return false;
  }
  return true;
}

export const packFileSchema = z.object({
  path: z.string().max(512).refine(isSafeRelativePath, '非法的文件路径'),
  size: z.number().int().nonnegative().max(MAX_FILE_BYTES),
  sha1: z.string().regex(/^[a-f0-9]{40}$/i, 'sha1 必须是 40 位十六进制'),
  url: z.string().min(1).max(2048),
});

export const packManifestSchema = z.object({
  schemaVersion: z.number().int().positive().default(SCHEMA_VERSION),
  pack: z.object({
    slug: z.string().regex(/^[a-z0-9][a-z0-9-]{1,47}$/),
    name: z.string().min(1).max(64),
    version: z.string().regex(/^[0-9A-Za-z._-]{1,32}$/),
    minecraft: z.string().min(1).max(32),
    loader: z.object({
      type: z.enum(['vanilla', 'fabric', 'quilt', 'forge']),
      version: z.string().max(32).nullable(),
    }),
    javaMajor: z.number().int().min(8).max(25),
  }),
  files: z.array(packFileSchema).max(20000),
  createdAt: z.string(),
});

export type PackManifestInput = z.infer<typeof packManifestSchema>;

/* ------------------------------ 表单输入校验 ------------------------------ */

export const usernamePattern = /^[A-Za-z0-9_]{3,16}$/;
export const mcNamePattern = /^[A-Za-z0-9_]{3,16}$/;

export const registerInputSchema = z.object({
  username: z
    .string()
    .regex(usernamePattern, '用户名需为 3-16 位字母、数字或下划线'),
  email: z.string().trim().email('邮箱格式不正确').max(200),
  emailCode: z.string().trim().regex(/^\d{6}$/, '验证码为 6 位数字'),
  password: z.string().min(8, '密码至少 8 位').max(200),
  mcName: z
    .string()
    .regex(mcNamePattern, '游戏内 ID 需为 3-16 位字母、数字或下划线')
    .optional(),
});

export const sendCodeInputSchema = z.object({
  email: z.string().trim().email('邮箱格式不正确').max(200),
  purpose: z.enum(['register', 'change_email']).default('register'),
});

/** 邮件服务（SMTP）配置：管理员在站点设置里填写 */
export const mailSettingsSchema = z.object({
  enabled: z.boolean().default(false),
  host: z.string().trim().max(200).default(''),
  port: z.coerce.number().int().min(1).max(65535).default(465),
  secure: z.boolean().default(true),
  user: z.string().trim().max(200).default(''),
  pass: z.string().max(500).default(''),
  from: z.string().trim().max(200).default(''),
});

export const loginInputSchema = z.object({
  account: z.string().min(1, '请输入用户名或邮箱').max(200),
  password: z.string().min(1, '请输入密码').max(200),
});

export const threadInputSchema = z.object({
  categoryId: z.number().int().positive(),
  title: z.string().trim().min(2, '标题至少 2 个字').max(120),
  content: z.string().trim().min(2, '内容至少 2 个字').max(20000),
});

export const postInputSchema = z.object({
  content: z.string().trim().min(1, '内容不能为空').max(20000),
});

export const categoryInputSchema = z.object({
  slug: z.string().regex(/^[a-z0-9][a-z0-9-]{0,47}$/, '分类标识只能是小写字母、数字与短横线'),
  name: z.string().trim().min(1).max(40),
  description: z.string().trim().max(200).default(''),
  sort: z.number().int().min(0).max(9999).default(0),
  staffOnly: z.boolean().default(false),
});

export const packCreateSchema = z.object({
  slug: z.string().regex(/^[a-z0-9][a-z0-9-]{1,47}$/, '整合包标识需为小写字母、数字与短横线'),
  name: z.string().trim().min(1).max(64),
  description: z.string().trim().max(2000).default(''),
  minecraft: z.string().trim().min(1).max(32),
  loaderType: z.enum(['vanilla', 'fabric', 'quilt', 'forge']).default('fabric'),
  loaderVersion: z.string().trim().max(32).optional(),
  javaMajor: z.number().int().min(8).max(25).default(17),
});

export const siteSettingsSchema = z.object({
  siteName: z.string().trim().min(1).max(64),
  launcherName: z.string().trim().max(64).optional(),
  description: z.string().trim().max(300).default(''),
  themeColor: z.string().regex(/^#[0-9a-fA-F]{6}$/, '主题色需为 #RRGGBB'),
  logoUrl: z.string().trim().max(500).default(''),
  publicUrl: z.string().trim().url('站点地址需为完整 URL').max(300),
  mcHost: z.string().trim().min(1).max(200),
  mcPort: z.number().int().min(1).max(65535),
  mcVersion: z.string().trim().max(32).default(''),
  allowRegistration: z.boolean().default(true),
  launcherLatestVersion: z.string().trim().max(32).default('0.1.0'),
  downloadWindows: z.string().trim().max(500).default(''),
  downloadLinux: z.string().trim().max(500).default(''),
  mail: mailSettingsSchema.optional(),
});
