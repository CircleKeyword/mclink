import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { loginInputSchema, registerInputSchema, sendCodeInputSchema, type AuthResponse } from '@mclink/shared';
import { getConfig } from '../config.js';
import { badGateway, badRequest, conflict, forbidden, notInitialized, unauthorized } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { parse } from '../lib/validate.js';
import { clearSessionCookie, setSessionCookie } from '../lib/session.js';
import {
  createSession,
  createUser,
  findUserByAccount,
  revokeAllSessions,
  revokeSessionToken,
  SESSION_COOKIE,
  toPublicUser,
  touchLogin,
  updatePassword,
  updateUserFields,
  verifyLogin,
} from '../services/users.js';
import { audit } from '../services/audit.js';
import { assertNotThrottled, emailConfigured, generateCode, sendEmail, storeCode, verifyCode } from '../services/email.js';
import { optionalAuth, requireAuth } from '../lib/auth.js';
import { verifyPassword } from '../lib/crypto.js';

const PASSWORD_MIN = 8;

const passwordSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: z.string().min(PASSWORD_MIN).max(128),
});

const profileSchema = z.object({
  email: z.string().trim().email().optional().or(z.literal('')),
  emailCode: z.string().trim().regex(/^\d{6}$/, '验证码为 6 位数字').optional(),
  mcName: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_]{3,16}$/, '游戏昵称为 3-16 位字母、数字或下划线')
    .optional(),
});

const authRoutes: FastifyPluginAsync = async (app) => {
  app.post(
    '/api/auth/send-code',
    { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } },
    async (request): Promise<{ ok: boolean }> => {
      const config = getConfig();
      if (!config.initialized) throw notInitialized();
      if (!emailConfigured(config.mail)) throw badRequest('站点尚未配置邮件服务，请联系管理员');

      const input = parse(sendCodeInputSchema, request.body);
      const purpose = input.purpose ?? 'register';
      if (purpose === 'register') {
        if (!config.features.registration) throw forbidden('站点当前未开放注册');
      } else {
        requireAuth(request);
      }

      const email = input.email.trim().toLowerCase();
      if (findUserByAccount(email)) throw conflict('该邮箱已被使用');

      assertNotThrottled(email, purpose);
      const code = generateCode();
      const siteName = config.site.name;
      const actionLabel = purpose === 'change_email' ? '更换邮箱' : '注册';
      try {
        await sendEmail(config.mail, {
          to: email,
          subject: `【${siteName}】邮箱验证码`,
          text: `你的${actionLabel}验证码是 ${code}，10 分钟内有效。若非本人操作，请忽略本邮件。`,
          html: `<p>你的${actionLabel}验证码是 <strong style="font-size:20px">${code}</strong>，10 分钟内有效。</p><p>若非本人操作，请忽略本邮件。</p>`,
        });
      } catch (error) {
        logger.error('发送验证码失败', error);
        throw badGateway('验证码发送失败，请稍后重试或联系管理员');
      }
      storeCode(email, code, purpose);
      return { ok: true };
    },
  );

  app.post(
    '/api/auth/register',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (request, reply): Promise<AuthResponse> => {
      const config = getConfig();
      if (!config.initialized) throw notInitialized();
      if (!config.features.registration) throw forbidden('站点当前未开放注册');

      const input = parse(registerInputSchema, request.body);
      if (!verifyCode(input.email, input.emailCode, 'register')) {
        logger.warn('注册验证码校验失败', { email: input.email, ip: request.ip });
        throw badRequest('邮箱验证码不正确或已过期');
      }
      const user = createUser({
        username: input.username,
        password: input.password,
        email: input.email,
        mcName: input.mcName?.trim() || input.username,
      });
      const session = createSession(user.id, { kind: 'web', ip: request.ip });
      setSessionCookie(reply, session.token, session.expiresAt, config.site.publicUrl.startsWith('https://'));
      audit(user.id, 'auth.register', `user:${user.id}`);

      return { token: session.token, user: toPublicUser(user), expiresAt: session.expiresAt };
    },
  );

  app.post(
    '/api/auth/login',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (request, reply): Promise<AuthResponse> => {
      const config = getConfig();
      if (!config.initialized) throw notInitialized();

      const input = parse(loginInputSchema, request.body);
      let user;
      try {
        user = verifyLogin(input.account, input.password);
      } catch (error) {
        logger.warn('网页登录失败', {
          account: input.account,
          ip: request.ip,
          reason: error instanceof Error ? error.message : String(error),
        });
        throw error;
      }
      touchLogin(user.id);
      const session = createSession(user.id, { kind: 'web', ip: request.ip });
      setSessionCookie(reply, session.token, session.expiresAt, config.site.publicUrl.startsWith('https://'));
      audit(user.id, 'auth.login', `user:${user.id}`);

      return { token: session.token, user: toPublicUser(user), expiresAt: session.expiresAt };
    },
  );

  app.post('/api/auth/logout', async (request, reply) => {
    const token =
      request.cookies?.[SESSION_COOKIE] ??
      (request.headers.authorization?.toLowerCase().startsWith('bearer ')
        ? request.headers.authorization.slice(7).trim()
        : null) ??
      null;
    if (token) revokeSessionToken(token);
    clearSessionCookie(reply);
    return { ok: true };
  });

  app.get('/api/auth/me', async (request) => {
    const user = optionalAuth(request);
    return { user: user ? toPublicUser(user) : null };
  });

  app.patch('/api/auth/profile', async (request) => {
    const user = requireAuth(request);
    const input = parse(profileSchema, request.body);
    if (input.email !== undefined && input.email !== '') {
      const nextEmail = input.email.trim().toLowerCase();
      const currentEmail = user.email?.trim().toLowerCase() ?? null;
      if (nextEmail !== currentEmail) {
        if (!input.emailCode || !verifyCode(nextEmail, input.emailCode, 'change_email')) {
          throw badRequest('修改邮箱需要先完成验证码校验');
        }
      }
    }
    const updated = updateUserFields(user.id, {
      email: input.email === undefined ? undefined : input.email || null,
      mcName: input.mcName,
    });
    return { user: toPublicUser(updated) };
  });

  app.post(
    '/api/auth/password',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (request) => {
      const user = requireAuth(request);
      const input = parse(passwordSchema, request.body);
      if (!verifyPassword(input.currentPassword, user.password_hash)) {
        throw unauthorized('当前密码不正确');
      }
      updatePassword(user.id, input.newPassword);
      revokeAllSessions(user.id);
      audit(user.id, 'auth.password', `user:${user.id}`);
      return { ok: true };
    },
  );
};

export default authRoutes;
