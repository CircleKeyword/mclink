import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { categoryInputSchema, postInputSchema, threadInputSchema } from '@mclink/shared';
import { parse, toInt } from '../lib/validate.js';
import { badRequest } from '../lib/errors.js';
import { requireAdmin, requireAuth, requireStaff } from '../lib/auth.js';
import {
  createCategory,
  createReply,
  createThread,
  deleteCategory,
  deletePost,
  deleteThread,
  forumStats,
  getThread,
  listCategories,
  listThreads,
  setThreadFlags,
  updateCategory,
  updatePost,
} from '../services/forum.js';
import { getCategory } from '../services/forum.js';
import { audit } from '../services/audit.js';

const flagsSchema = z.object({
  pinned: z.boolean().optional(),
  locked: z.boolean().optional(),
});

const forumRoutes: FastifyPluginAsync = async (app) => {
  app.get('/api/forum/categories', async () => ({ items: listCategories() }));

  app.post(
    '/api/forum/categories',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (request) => {
      const user = requireStaff(request);
      const input = parse(categoryInputSchema, request.body);
      const category = createCategory(input);
      audit(user.id, 'forum.category.create', `category:${category.id}`, { slug: category.slug, staffOnly: input.staffOnly });
      return { category };
    },
  );

  app.patch('/api/forum/categories/:id', async (request) => {
    const user = requireStaff(request);
    const { id } = request.params as { id: string };
    const input = parse(categoryInputSchema.omit({ slug: true }).partial(), request.body);
    const category = updateCategory(toInt(id, 0), input);
    audit(user.id, 'forum.category.update', `category:${category.id}`);
    return { category };
  });

  app.delete('/api/forum/categories/:id', async (request) => {
    const user = requireAdmin(request);
    const { id } = request.params as { id: string };
    const category = getCategory(toInt(id, 0));
    deleteCategory(category.id);
    audit(user.id, 'forum.category.delete', `category:${category.id}`, { slug: category.slug });
    return { ok: true };
  });

  app.get('/api/forum/threads', async (request) => {
    const query = (request.query ?? {}) as Record<string, string | undefined>;
    const page = toInt(query.page, 1);
    const pageSize = Math.min(50, Math.max(1, toInt(query.pageSize, 20)));
    let authorId: number | undefined;
    if (query.authorId !== undefined && query.authorId !== '') {
      const parsed = toInt(query.authorId, 0);
      if (parsed <= 0) throw badRequest('authorId 参数无效');
      authorId = parsed;
    }
    return listThreads({
      categorySlug: query.category,
      q: query.q,
      page: Math.max(1, page),
      pageSize,
      authorId,
    });
  });

  app.post(
    '/api/forum/threads',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (request) => {
      const user = requireAuth(request);
      const input = parse(threadInputSchema, request.body);
      const threadId = createThread({
        userId: user.id,
        userRole: user.role,
        categoryId: input.categoryId,
        title: input.title,
        content: input.content,
      });
      audit(user.id, 'forum.thread.create', `thread:${threadId}`);
      return getThread(threadId, { countView: false });
    },
  );

  app.get('/api/forum/threads/:id', async (request) => {
    const { id } = request.params as { id: string };
    const query = (request.query ?? {}) as Record<string, string | undefined>;
    return getThread(toInt(id, 0), { page: Math.max(1, toInt(query.page, 1)), countView: true });
  });

  app.post(
    '/api/forum/threads/:id/posts',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (request) => {
      const user = requireAuth(request);
      const { id } = request.params as { id: string };
      const input = parse(postInputSchema, request.body);
      const post = createReply({
        threadId: toInt(id, 0),
        userId: user.id,
        userRole: user.role,
        content: input.content,
      });
      audit(user.id, 'forum.post.create', `post:${post.id}`);
      return { post };
    },
  );

  app.patch('/api/forum/posts/:id', async (request) => {
    const user = requireAuth(request);
    const { id } = request.params as { id: string };
    const postId = toInt(id, 0);
    const input = parse(postInputSchema, request.body);
    updatePost(postId, { id: user.id, role: user.role }, input.content);
    audit(user.id, 'forum.post.update', `post:${postId}`);
    return { ok: true };
  });

  app.delete('/api/forum/posts/:id', async (request) => {
    const user = requireAuth(request);
    const { id } = request.params as { id: string };
    const postId = toInt(id, 0);
    deletePost(postId, { id: user.id, role: user.role });
    audit(user.id, 'forum.post.delete', `post:${postId}`);
    return { ok: true };
  });

  app.patch('/api/forum/threads/:id', async (request) => {
    const user = requireStaff(request);
    const { id } = request.params as { id: string };
    const threadId = toInt(id, 0);
    const flags = parse(flagsSchema, request.body);
    setThreadFlags(threadId, flags);
    audit(user.id, 'forum.thread.flags', `thread:${threadId}`, flags);
    return { ok: true };
  });

  app.delete('/api/forum/threads/:id', async (request) => {
    const user = requireStaff(request);
    const { id } = request.params as { id: string };
    deleteThread(toInt(id, 0));
    audit(user.id, 'forum.thread.delete', `thread:${id}`);
    return { ok: true };
  });

  app.get('/api/forum/stats', async () => forumStats());
};

export default forumRoutes;
