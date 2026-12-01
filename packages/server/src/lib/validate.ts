import type { ZodTypeAny, z } from 'zod';
import { badRequest } from './errors.js';

export function parse<T extends ZodTypeAny>(schema: T, data: unknown): z.infer<T> {
  const result = schema.safeParse(data);
  if (!result.success) {
    throw badRequest('请求参数不正确', result.error.flatten());
  }
  return result.data;
}

export function toInt(value: unknown, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.trunc(parsed) : fallback;
}

export function toBool(value: unknown): boolean {
  return value === true || value === 'true' || value === '1' || value === 1;
}
