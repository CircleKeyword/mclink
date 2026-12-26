import type { FastifyRequest } from 'fastify';
import { safeEqual } from './crypto.js';
import { forbidden, unauthorized } from './errors.js';
import { SESSION_COOKIE, resolveSession, type UserRow } from '../services/users.js';

export function readToken(request: FastifyRequest): string | null {
  const header = request.headers.authorization;
  if (header && header.toLowerCase().startsWith('bearer ')) {
    const token = header.slice(7).trim();
    if (token) return token;
  }
  const cookie = request.cookies?.[SESSION_COOKIE];
  return cookie && cookie.length > 0 ? cookie : null;
}

export function optionalAuth(request: FastifyRequest): UserRow | null {
  const token = readToken(request);
  if (!token) return null;
  const session = resolveSession(token);
  return session?.user ?? null;
}

export function requireAuth(request: FastifyRequest): UserRow {
  const user = optionalAuth(request);
  if (!user) throw unauthorized();
  return user;
}

export function requireStaff(request: FastifyRequest): UserRow {
  const user = requireAuth(request);
  if (user.role !== 'admin' && user.role !== 'moderator') throw forbidden('需要管理员或版主权限');
  return user;
}

export function requireAdmin(request: FastifyRequest): UserRow {
  const user = requireAuth(request);
  if (user.role !== 'admin') throw forbidden('需要管理员权限');
  return user;
}

/** 校验插件请求头里的服务器密钥 */
export function requireServerKey(request: FastifyRequest, expected: string): void {
  const provided = request.headers['x-server-key'];
  if (!expected || typeof provided !== 'string' || !safeEqual(provided, expected)) {
    throw unauthorized('服务器密钥不正确');
  }
}
