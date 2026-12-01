import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { getConfig, updateConfig, defaultLauncherName } from '../config.js';
import { parse } from '../lib/validate.js';
import { forbidden } from '../lib/errors.js';
import { countUsers, createSession, createUser, toPublicUser } from '../services/users.js';
import { audit } from '../services/audit.js';
import { buildPublicConfig } from '../services/site.js';
import { setSessionCookie } from '../lib/session.js';
import { randomToken } from '../lib/crypto.js';

const setupSchema = z.object({
  siteName: z.string().trim().min(1).max(64),
  launcherName: z.string().trim().max(64).optional(),
  description: z.string().trim().max(500).optional(),
  publicUrl: z.string().trim().url().optional().or(z.literal('')),
  mcHost: z.string().trim().min(1).max(255),
  mcPort: z.coerce.number().int().min(1).max(65535).default(25565),
  mcVersion: z.string().trim().max(32).optional(),
  adminUsername: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_]{3,16}$/, '管理员账号为 3-16 位字母、数字或下划线'),
  adminPassword: z.string().min(8).max(128),
  adminEmail: z.string().trim().email().optional().or(z.literal('')),
  allowRegistration: z.boolean().optional(),
  serverKey: z.string().trim().min(8).max(128).optional(),
  launcherLatestVersion: z.string().trim().max(32).optional(),
  downloadWindows: z.string().trim().max(500).optional(),
  downloadLinux: z.string().trim().max(500).optional(),
});

const setupRoutes: FastifyPluginAsync = async (app) => {
  app.get('/api/setup/status', async (request) => {
    const config = getConfig();
    const host = request.headers.host ?? 'localhost';
    const protocol = request.protocol || 'http';
    return {
      initialized: config.initialized,
      hasUsers: countUsers() > 0,
      suggestedPublicUrl: config.site.publicUrl || `${protocol}://${host}`,
      siteName: config.site.name,
      dataDirHint: 'data/',
    };
  });

  app.post('/api/setup/complete', async (request, reply) => {
    const config = getConfig();
    if (config.initialized) throw forbidden('站点已完成初始化，如需修改请登录管理面板');

    const input = parse(setupSchema, request.body);

    if (input.serverKey && input.serverKey !== config.secrets.serverKey) {
      updateConfig((current) => ({
        ...current,
        secrets: { ...current.secrets, serverKey: input.serverKey as string },
      }));
    }

    const admin = createUser({
      username: input.adminUsername,
      email: input.adminEmail || undefined,
      password: input.adminPassword,
      role: 'admin',
      mcName: input.adminUsername,
    });

    updateConfig((current) => {
      const publicUrl = (input.publicUrl || current.site.publicUrl || '').replace(/\/+$/, '');
      let hostForBrand = 'localhost';
      try {
        hostForBrand = new URL(publicUrl).host || hostForBrand;
      } catch {
        hostForBrand = current.minecraft.host;
      }
      return {
        ...current,
        initialized: true,
        site: {
          ...current.site,
          name: input.siteName,
          description: input.description ?? current.site.description,
          publicUrl: publicUrl || current.site.publicUrl,
        },
        minecraft: {
          host: input.mcHost,
          port: input.mcPort,
          version: input.mcVersion?.trim() || current.minecraft.version,
        },
        branding: {
          // 留空时按公开地址生成「<域名> 启动器」
          launcherName: input.launcherName?.trim() || defaultLauncherName(hostForBrand),
        },
        features: {
          ...current.features,
          registration: input.allowRegistration ?? current.features.registration,
        },
        launcher: {
          latestVersion: input.launcherLatestVersion?.trim() || current.launcher.latestVersion,
          downloads: {
            windows: input.downloadWindows?.trim() || current.launcher.downloads.windows,
            linux: input.downloadLinux?.trim() || current.launcher.downloads.linux,
          },
        },
        secrets: {
          session: current.secrets.session || randomToken(32),
          serverKey: current.secrets.serverKey,
        },
      };
    });

    const session = createSession(admin.id, { kind: 'web', ip: request.ip });
    const secure = getConfig().site.publicUrl.startsWith('https://');
    setSessionCookie(reply, session.token, session.expiresAt, secure);
    audit(admin.id, 'setup.complete', 'site');

    return {
      ok: true,
      token: session.token,
      expiresAt: session.expiresAt,
      user: toPublicUser(admin),
      config: buildPublicConfig(),
    };
  });
};

export default setupRoutes;
