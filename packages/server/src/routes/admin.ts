import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { siteSettingsSchema } from '@mclink/shared';
import { defaultLauncherName, getConfig, resolveDataDir, resolveWebDist, updateConfig, type AppConfig } from '../config.js';
import { parse, toBool, toInt } from '../lib/validate.js';
import { badRequest, notFound } from '../lib/errors.js';
import { requireAdmin } from '../lib/auth.js';
import { readZipUpload, removeUpload } from '../lib/upload.js';
import {
  createPack,
  createVersionFromZip,
  deletePack,
  deleteVersion,
  getPackById,
  getPackBySlug,
  getPackDetail,
  listPacks,
  setVersionFlags,
  toSummary,
  totalPackSize,
  updatePack,
} from '../services/packs.js';
import {
  countUsers,
  deleteUser,
  listUsers,
  revokeAllSessions,
  updatePassword,
  updateUserFields,
} from '../services/users.js';
import { audit, listAudit } from '../services/audit.js';
import { forumStats } from '../services/forum.js';
import { pingMinecraft } from '../services/mc.js';
import { tmpRoot } from '../lib/paths.js';

const userPatchSchema = z.object({
  email: z.string().trim().email().nullable().optional(),
  mcName: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_]{3,16}$/)
    .optional(),
  mcUuid: z
    .string()
    .trim()
    .regex(/^[0-9a-fA-F-]{32,36}$/)
    .nullable()
    .optional(),
  role: z.enum(['admin', 'moderator', 'member']).optional(),
  status: z.enum(['active', 'banned']).optional(),
  banReason: z.string().trim().max(200).nullable().optional(),
  password: z.string().min(8).max(128).optional(),
});

const packPatchSchema = z.object({
  name: z.string().trim().min(1).max(64).optional(),
  description: z.string().trim().max(500).optional(),
  minecraft: z.string().trim().max(32).optional(),
  loaderType: z.enum(['vanilla', 'fabric', 'quilt', 'forge']).optional(),
  loaderVersion: z.string().trim().max(32).nullable().optional(),
  javaMajor: z.coerce.number().int().min(8).max(32).optional(),
});

const versionFlagsSchema = z.object({
  published: z.boolean().optional(),
  latest: z.boolean().optional(),
});

function settingsFromConfig(config: AppConfig) {
  return {
    siteName: config.site.name,
    launcherName: config.branding.launcherName,
    description: config.site.description,
    themeColor: config.site.themeColor,
    logoUrl: config.site.logoUrl,
    publicUrl: config.site.publicUrl,
    mcHost: config.minecraft.host,
    mcPort: config.minecraft.port,
    mcVersion: config.minecraft.version,
    allowRegistration: config.features.registration,
    launcherLatestVersion: config.launcher.latestVersion,
    downloadWindows: config.launcher.downloads.windows,
    downloadLinux: config.launcher.downloads.linux,
    mail: {
      enabled: config.mail.enabled,
      host: config.mail.host,
      port: config.mail.port,
      secure: config.mail.secure,
      user: config.mail.user,
      from: config.mail.from,
      passConfigured: !!config.mail.pass,
    },
  };
}

const adminRoutes: FastifyPluginAsync = async (app) => {
  app.get('/api/admin/overview', async (request) => {
    requireAdmin(request);
    const config = getConfig();
    const stats = forumStats();
    const packs = listPacks();
    const mc = await pingMinecraft(config.minecraft.host, config.minecraft.port, 2500).catch(() => null);
    return {
      users: countUsers(),
      threads: stats.threads,
      posts: stats.posts,
      packs: packs.length,
      packBytes: totalPackSize(),
      minecraft: mc,
      initialized: config.initialized,
      recentAudit: listAudit(8),
      versions: {
        server: process.version,
        platform: `${process.platform}/${process.arch}`,
      },
      uptimeSeconds: Math.round(process.uptime()),
    };
  });

  app.get('/api/admin/users', async (request) => {
    requireAdmin(request);
    const query = (request.query ?? {}) as Record<string, string | undefined>;
    const page = Math.max(1, toInt(query.page, 1));
    const pageSize = Math.min(100, Math.max(1, toInt(query.pageSize, 20)));
    const { rows, total } = listUsers({ q: query.q, page, pageSize });
    return {
      items: rows.map((row) => ({
        id: row.id,
        username: row.username,
        email: row.email,
        role: row.role,
        status: row.status,
        mcName: row.mc_name,
        mcUuid: row.mc_uuid,
        createdAt: row.created_at,
        lastLoginAt: row.last_login_at,
        banReason: row.ban_reason,
      })),
      page,
      pageSize,
      total,
      pageCount: Math.max(1, Math.ceil(total / pageSize)),
    };
  });

  app.patch('/api/admin/users/:id', async (request) => {
    const actor = requireAdmin(request);
    const { id } = request.params as { id: string };
    const input = parse(userPatchSchema, request.body);
    const userId = toInt(id, 0);
    const updated = updateUserFields(userId, {
      email: input.email,
      mcName: input.mcName,
      mcUuid: input.mcUuid,
      role: input.role,
      status: input.status,
      banReason: input.banReason,
    });
    if (input.password) {
      updatePassword(userId, input.password);
      revokeAllSessions(userId);
    }
    if (input.status === 'banned') revokeAllSessions(userId);
    const { password: _redacted, ...safeInput } = input;
    audit(actor.id, 'admin.user.update', `user:${userId}`, {
      ...safeInput,
      ...(input.password ? { passwordChanged: true } : {}),
    });
    return {
      user: {
        id: updated.id,
        username: updated.username,
        role: updated.role,
        status: updated.status,
        mcName: updated.mc_name,
      },
    };
  });

  app.delete('/api/admin/users/:id', async (request) => {
    const actor = requireAdmin(request);
    const { id } = request.params as { id: string };
    const userId = toInt(id, 0);
    if (userId === actor.id) throw badRequest('不能删除当前登录的管理员');
    deleteUser(userId);
    audit(actor.id, 'admin.user.delete', `user:${userId}`);
    return { ok: true };
  });

  app.get('/api/admin/packs', async (request) => {
    requireAdmin(request);
    const packs = listPacks().map((summary) => {
      const detail = getPackDetail(summary.slug);
      return detail;
    });
    return { items: packs };
  });

  /** 一步创建整合包并导入首个版本 */
  app.post('/api/admin/packs', async (request) => {
    const actor = requireAdmin(request);
    const upload = await readZipUpload(request);
    try {
      const slug = (upload.fields.slug ?? '').trim();
      const name = (upload.fields.name ?? '').trim();
      const version = (upload.fields.version ?? '1.0.0').trim();
      if (!slug || !name) throw badRequest('缺少整合包标识或名称');
      if (!/^[a-z0-9][a-z0-9-]{1,31}$/.test(slug)) {
        throw badRequest('标识只能是小写字母、数字与短横线（2-32 位）');
      }
      let pack = getPackBySlug(slug);
      if (!pack) {
        pack = createPack({
          slug,
          name,
          description: upload.fields.description ?? '',
          minecraft: (upload.fields.minecraft ?? '1.20.1').trim(),
          loaderType: (['vanilla', 'fabric', 'quilt', 'forge'].includes(upload.fields.loaderType ?? '')
            ? upload.fields.loaderType
            : 'fabric') as 'vanilla' | 'fabric' | 'quilt' | 'forge',
          loaderVersion: upload.fields.loaderVersion || null,
          javaMajor: toInt(upload.fields.javaMajor, 17),
        });
      }
      const info = createVersionFromZip({
        packId: pack.id,
        zipPath: upload.path,
        version,
        notes: upload.fields.notes ?? '',
        publish: upload.fields.publish === undefined ? true : toBool(upload.fields.publish),
        makeLatest: upload.fields.makeLatest === undefined ? true : toBool(upload.fields.makeLatest),
      });
      audit(actor.id, 'admin.pack.createVersion', `pack:${pack.slug}`, { version: info.version });
      return { pack: toSummary(getPackBySlug(slug) ?? pack), version: info };
    } finally {
      removeUpload(upload.path);
    }
  });

  app.post('/api/admin/packs/:slug/versions', async (request) => {
    const actor = requireAdmin(request);
    const { slug } = request.params as { slug: string };
    const pack = getPackBySlug(slug);
    if (!pack) throw notFound('整合包不存在');
    const upload = await readZipUpload(request);
    try {
      const version = (upload.fields.version ?? '').trim();
      if (!version) throw badRequest('缺少版本号');
      const info = createVersionFromZip({
        packId: pack.id,
        zipPath: upload.path,
        version,
        notes: upload.fields.notes ?? '',
        publish: upload.fields.publish === undefined ? true : toBool(upload.fields.publish),
        makeLatest: upload.fields.makeLatest === undefined ? true : toBool(upload.fields.makeLatest),
      });
      audit(actor.id, 'admin.pack.createVersion', `pack:${pack.slug}`, { version: info.version });
      return { version: info };
    } finally {
      removeUpload(upload.path);
    }
  });

  app.patch('/api/admin/packs/:slug', async (request) => {
    const actor = requireAdmin(request);
    const { slug } = request.params as { slug: string };
    const pack = getPackBySlug(slug);
    if (!pack) throw notFound('整合包不存在');
    const input = parse(packPatchSchema, request.body);
    const updated = updatePack(pack.id, input);
    audit(actor.id, 'admin.pack.update', `pack:${slug}`);
    return { pack: toSummary(updated) };
  });

  app.delete('/api/admin/packs/:slug', async (request) => {
    const actor = requireAdmin(request);
    const { slug } = request.params as { slug: string };
    const pack = getPackBySlug(slug);
    if (!pack) throw notFound('整合包不存在');
    deletePack(pack.id);
    audit(actor.id, 'admin.pack.delete', `pack:${slug}`);
    return { ok: true };
  });

  app.patch('/api/admin/packs/versions/:id', async (request) => {
    const actor = requireAdmin(request);
    const { id } = request.params as { id: string };
    const flags = parse(versionFlagsSchema, request.body);
    const info = setVersionFlags(toInt(id, 0), flags);
    audit(actor.id, 'admin.pack.versionFlags', `version:${id}`, flags);
    return { version: info };
  });

  app.delete('/api/admin/packs/versions/:id', async (request) => {
    const actor = requireAdmin(request);
    const { id } = request.params as { id: string };
    deleteVersion(toInt(id, 0));
    audit(actor.id, 'admin.pack.deleteVersion', `version:${id}`);
    return { ok: true };
  });

  app.get('/api/admin/settings', async (request) => {
    requireAdmin(request);
    return { settings: settingsFromConfig(getConfig()) };
  });

  app.put('/api/admin/settings', async (request) => {
    const actor = requireAdmin(request);
    const input = parse(siteSettingsSchema, request.body);
    const publicUrl = input.publicUrl.replace(/\/+$/, '');
    const host = new URL(publicUrl).host;
    const updated = updateConfig((current) => ({
      ...current,
      site: {
        ...current.site,
        name: input.siteName,
        description: input.description,
        themeColor: input.themeColor,
        logoUrl: input.logoUrl,
        publicUrl,
      },
      minecraft: {
        host: input.mcHost,
        port: input.mcPort,
        version: input.mcVersion,
      },
      branding: {
        launcherName: input.launcherName?.trim() || defaultLauncherName(host),
      },
      features: {
        ...current.features,
        registration: input.allowRegistration,
      },
      launcher: {
        latestVersion: input.launcherLatestVersion ?? current.launcher.latestVersion,
        downloads: {
          windows: input.downloadWindows ?? current.launcher.downloads.windows,
          linux: input.downloadLinux ?? current.launcher.downloads.linux,
        },
      },
      mail: input.mail
        ? {
            enabled: input.mail.enabled ?? current.mail.enabled,
            host: input.mail.host ?? current.mail.host,
            port: input.mail.port ?? current.mail.port,
            secure: input.mail.secure ?? current.mail.secure,
            user: input.mail.user ?? current.mail.user,
            pass: input.mail.pass ? input.mail.pass : current.mail.pass,
            from: input.mail.from ?? current.mail.from,
          }
        : current.mail,
    }));
    audit(actor.id, 'admin.settings.update');
    return { settings: settingsFromConfig(updated) };
  });

  app.get('/api/admin/deployment', async (request) => {
    requireAdmin(request);
    const config = getConfig();
    return {
      publicUrl: config.site.publicUrl,
      launcherName: config.branding.launcherName,
      siteName: config.site.name,
      host: config.server.host,
      port: config.server.port,
      dataDir: resolveDataDir(),
      webDist: resolveWebDist(),
      uploadsDir: tmpRoot(),
      node: process.version,
      platform: `${process.platform}/${process.arch}`,
      pid: process.pid,
      uptimeSeconds: Math.round(process.uptime()),
      serverKeyMasked: maskKey(config.secrets.serverKey),
      initialized: config.initialized,
    };
  });

  app.get('/api/admin/audit', async (request) => {
    requireAdmin(request);
    const query = (request.query ?? {}) as Record<string, string | undefined>;
    return { items: listAudit(Math.min(200, Math.max(1, toInt(query.limit, 50)))) };
  });
};

function maskKey(key: string): string {
  if (key.length <= 8) return '********';
  return `${key.slice(0, 4)}${'*'.repeat(Math.max(4, key.length - 8))}${key.slice(-4)}`;
}

export default adminRoutes;
