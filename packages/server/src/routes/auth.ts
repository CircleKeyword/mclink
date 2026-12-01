import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { loginInputSchema, registerInputSchema, type AuthResponse } from '@mclink/shared';
import { getConfig } from '../config.js';
import { forbidden, notInitialized, unauthorized } from '../lib/errors.js';
import { parse } from '../lib/validate.js';
import { clearSessionCookie, setSessionCookie } from '../lib/session.js';
import {
  createSession,
  createUser,
  revokeSessionToken,
  SESSION_COOKIE,
  toPublicUser,
  touchLogin,
  updatePassword,
  updateUserFields,
  verifyLogin,
} from '../services/users.js';
import { audit } from '../services/audit.js';
import { optionalAuth, requireAuth } from '../lib/auth.js';
import { verifyPassword } from '../lib/crypto.js';

const PASSWORD_MIN = 8;

const passwordSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: z.string().min(PASSWORD_MIN).max(128),
});

const profileSchema = z.object({
  email: z.string().trim().email().optional().or(z.literal('')),
  mcName: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_]{3,16}$/, '游戏昵称为 3-16 位字母、数字或下划线')
    .optional(),
});

const authRoutes: FastifyPluginAsync = async (app) => {
  app.post(
    '/api/auth/register',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (request, reply): Promise<AuthResponse> => {
      const config = getConfig();
      if (!config.initialized) throw notInitialized();
      if (!config.features.registration) throw forbidden('站点当前未开放注册');

      const input = parse(registerInputSchema, request.body);
      const user = createUser({
        username: input.username,
        password: input.password,
        email: input.email || undefined,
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
      const user = verifyLogin(input.account, input.password);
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
      audit(user.id, 'auth.password', `user:${user.id}`);
      return { ok: true };
    },
  );
};

export default authRoutes;
