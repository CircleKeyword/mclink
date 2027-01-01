import type {
  ForumAuthor,
  ForumCategory,
  ForumPost,
  Paginated,
  Role,
  ThreadDetail,
  ThreadListItem,
} from '@mclink/shared';
import { all, get, run, tx } from '../db.js';
import { forbidden, notFound } from '../lib/errors.js';
import { textureUrlPath } from './textures.js';

export interface CategoryRow {
  id: number;
  slug: string;
  name: string;
  description: string;
  sort: number;
  staff_only: number;
  created_at: string;
}

interface ThreadRow {
  id: number;
  category_id: number;
  user_id: number;
  title: string;
  pinned: number;
  locked: number;
  deleted: number;
  view_count: number;
  reply_count: number;
  created_at: string;
  last_post_at: string;
  last_post_user_id: number | null;
  category_slug: string;
  category_name: string;
  author_username: string;
  author_mc_name: string;
  author_role: Role;
  author_color: string;
  author_skin_hash: string | null;
  excerpt: string | null;
}

interface PostRow {
  id: number;
  thread_id: number;
  user_id: number;
  content: string;
  floor: number;
  deleted: number;
  created_at: string;
  updated_at: string;
  author_username: string;
  author_mc_name: string;
  author_role: Role;
  author_color: string;
  author_skin_hash: string | null;
}

const THREAD_PAGE_SIZE = 20;
const POST_PAGE_SIZE = 15;

function excerptOf(content: string | null): string {
  if (!content) return '';
  return content
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#>*_`~\-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);
}

function toAuthor(row: {
  author_username: string;
  author_mc_name: string;
  author_role: Role;
  author_color: string;
  author_skin_hash: string | null;
  user_id: number;
}): ForumAuthor {
  return {
    id: row.user_id,
    username: row.author_username,
    mcName: row.author_mc_name,
    role: row.author_role,
    avatarColor: row.author_color,
    skinUrl: row.author_skin_hash ? textureUrlPath(row.author_skin_hash) : null,
  };
}

export function listCategories(): ForumCategory[] {
  const rows = all<{
    id: number;
    slug: string;
    name: string;
    description: string;
    sort: number;
    staff_only: number;
    thread_count: number;
    post_count: number;
  }>(
    `SELECT c.id, c.slug, c.name, c.description, c.sort, c.staff_only,
       (SELECT COUNT(*) FROM threads t WHERE t.category_id = c.id AND t.deleted = 0) AS thread_count,
       (SELECT COUNT(*) FROM threads t JOIN posts p ON p.thread_id = t.id
         WHERE t.category_id = c.id AND t.deleted = 0 AND p.deleted = 0) AS post_count
     FROM categories c ORDER BY c.sort ASC, c.id ASC`,
  );
  return rows.map((row) => ({
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    sort: row.sort,
    staffOnly: row.staff_only === 1,
    threadCount: row.thread_count,
    postCount: row.post_count,
  }));
}

export function getCategory(idOrSlug: number | string): CategoryRow {
  const row =
    typeof idOrSlug === 'number'
      ? get<CategoryRow>('SELECT * FROM categories WHERE id = ?', idOrSlug)
      : get<CategoryRow>('SELECT * FROM categories WHERE slug = ?', idOrSlug);
  if (!row) throw notFound('板块不存在');
  return row;
}

export function createCategory(input: {
  slug: string;
  name: string;
  description?: string;
  sort?: number;
  staffOnly?: boolean;
}): CategoryRow {
  const now = new Date().toISOString();
  const result = run(
    'INSERT INTO categories (slug, name, description, sort, staff_only, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    input.slug,
    input.name,
    input.description ?? '',
    input.sort ?? 0,
    input.staffOnly ? 1 : 0,
    now,
  );
  return getCategory(result.lastInsertRowid);
}

export function updateCategory(
  id: number,
  patch: { name?: string; description?: string; sort?: number; staffOnly?: boolean },
): CategoryRow {
  const category = getCategory(id);
  run(
    'UPDATE categories SET name = ?, description = ?, sort = ?, staff_only = ? WHERE id = ?',
    patch.name ?? category.name,
    patch.description ?? category.description,
    patch.sort ?? category.sort,
    patch.staffOnly !== undefined ? (patch.staffOnly ? 1 : 0) : category.staff_only,
    id,
  );
  return getCategory(id);
}

export function deleteCategory(id: number): void {
  getCategory(id);
  run('DELETE FROM categories WHERE id = ?', id);
}

export function listThreads(options: {
  categorySlug?: string;
  q?: string;
  page?: number;
  pageSize?: number;
  authorId?: number;
}): Paginated<ThreadListItem> {
  const page = Math.max(1, options.page ?? 1);
  const pageSize = Math.min(50, Math.max(5, options.pageSize ?? THREAD_PAGE_SIZE));
  const conditions = ['t.deleted = 0'];
  const params: Array<string | number> = [];

  if (options.categorySlug) {
    conditions.push('c.slug = ?');
    params.push(options.categorySlug);
  }
  if (options.authorId) {
    conditions.push('t.user_id = ?');
    params.push(options.authorId);
  }
  if (options.q) {
    const like = `%${options.q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
    conditions.push(
      `(t.title LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM posts p WHERE p.thread_id = t.id AND p.deleted = 0 AND p.content LIKE ? ESCAPE '\\'))`,
    );
    params.push(like, like);
  }

  const where = `WHERE ${conditions.join(' AND ')}`;
  const total =
    get<{ c: number }>(
      `SELECT COUNT(*) AS c FROM threads t JOIN categories c ON c.id = t.category_id ${where}`,
      ...params,
    )?.c ?? 0;

  const rows = all<ThreadRow>(
    `SELECT t.*, c.slug AS category_slug, c.name AS category_name,
            u.username AS author_username, u.mc_name AS author_mc_name,
            u.role AS author_role, u.avatar_color AS author_color, u.skin_hash AS author_skin_hash,
            (SELECT p.content FROM posts p WHERE p.thread_id = t.id AND p.deleted = 0 ORDER BY p.floor ASC, p.id ASC LIMIT 1) AS excerpt
     FROM threads t
     JOIN categories c ON c.id = t.category_id
     JOIN users u ON u.id = t.user_id
     ${where}
     ORDER BY t.pinned DESC, t.last_post_at DESC
     LIMIT ? OFFSET ?`,
    ...params,
    pageSize,
    (page - 1) * pageSize,
  );

  return {
    items: rows.map((row) => ({
      id: row.id,
      title: row.title,
      categoryId: row.category_id,
      categorySlug: row.category_slug,
      categoryName: row.category_name,
      author: toAuthor(row),
      pinned: row.pinned === 1,
      locked: row.locked === 1,
      replyCount: row.reply_count,
      viewCount: row.view_count,
      createdAt: row.created_at,
      lastPostAt: row.last_post_at,
      excerpt: excerptOf(row.excerpt),
    })),
    page,
    pageSize,
    total,
    pageCount: Math.max(1, Math.ceil(total / pageSize)),
  };
}

export function getThread(threadId: number, options: { page?: number; countView?: boolean } = {}): ThreadDetail {
  const page = Math.max(1, options.page ?? 1);
  const row = get<ThreadRow>(
    `SELECT t.*, c.slug AS category_slug, c.name AS category_name,
            u.username AS author_username, u.mc_name AS author_mc_name,
            u.role AS author_role, u.avatar_color AS author_color, u.skin_hash AS author_skin_hash,
            (SELECT p.content FROM posts p WHERE p.thread_id = t.id AND p.deleted = 0 ORDER BY p.floor ASC, p.id ASC LIMIT 1) AS excerpt
     FROM threads t
     JOIN categories c ON c.id = t.category_id
     JOIN users u ON u.id = t.user_id
     WHERE t.id = ? AND t.deleted = 0`,
    threadId,
  );
  if (!row) throw notFound('帖子不存在');

  const shouldCountView = options.countView !== false && page === 1;
  if (shouldCountView) {
    run('UPDATE threads SET view_count = view_count + 1 WHERE id = ?', threadId);
  }

  const totalPosts = get<{ c: number }>('SELECT COUNT(*) AS c FROM posts WHERE thread_id = ? AND deleted = 0', threadId)?.c ?? 0;
  const posts = all<PostRow>(
    `SELECT p.*, u.username AS author_username, u.mc_name AS author_mc_name,
            u.role AS author_role, u.avatar_color AS author_color, u.skin_hash AS author_skin_hash
     FROM posts p JOIN users u ON u.id = p.user_id
     WHERE p.thread_id = ? AND p.deleted = 0
     ORDER BY p.floor ASC, p.id ASC LIMIT ? OFFSET ?`,
    threadId,
    POST_PAGE_SIZE,
    (page - 1) * POST_PAGE_SIZE,
  );

  const thread: ThreadListItem = {
    id: row.id,
    title: row.title,
    categoryId: row.category_id,
    categorySlug: row.category_slug,
    categoryName: row.category_name,
    author: toAuthor(row),
    pinned: row.pinned === 1,
    locked: row.locked === 1,
    replyCount: row.reply_count,
    viewCount: row.view_count + (shouldCountView ? 1 : 0),
    createdAt: row.created_at,
    lastPostAt: row.last_post_at,
    excerpt: excerptOf(row.excerpt),
  };

  return {
    thread,
    posts: posts.map((post) => ({
      id: post.id,
      threadId: post.thread_id,
      author: toAuthor(post),
      content: post.content,
      createdAt: post.created_at,
      updatedAt: post.updated_at,
      deleted: post.deleted === 1,
      floor: post.floor,
    })),
    totalPosts,
    pageCount: Math.max(1, Math.ceil(totalPosts / POST_PAGE_SIZE)),
    page,
  };
}

function isStaffRole(role: Role): boolean {
  return role === 'admin' || role === 'moderator';
}

export function createThread(input: {
  userId: number;
  userRole: Role;
  categoryId: number;
  title: string;
  content: string;
}): number {
  const category = getCategory(input.categoryId);
  if (category.staff_only === 1 && !isStaffRole(input.userRole)) {
    throw forbidden('该版块仅管理员和版主可发布主题');
  }
  const now = new Date().toISOString();
  return tx(() => {
    const result = run(
      `INSERT INTO threads (category_id, user_id, title, created_at, last_post_at, last_post_user_id)
       VALUES (?, ?, ?, ?, ?, ?)`,
      category.id,
      input.userId,
      input.title.trim(),
      now,
      now,
      input.userId,
    );
    run(
      'INSERT INTO posts (thread_id, user_id, content, floor, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)',
      result.lastInsertRowid,
      input.userId,
      input.content.trim(),
      now,
      now,
    );
    return result.lastInsertRowid;
  });
}

export function createReply(input: { threadId: number; userId: number; userRole: Role; content: string }): ForumPost {
  const thread = get<{ id: number; locked: number; deleted: number; reply_count: number }>(
    'SELECT id, locked, deleted, reply_count FROM threads WHERE id = ?',
    input.threadId,
  );
  if (!thread || thread.deleted === 1) throw notFound('帖子不存在');
  if (thread.locked === 1 && !isStaffRole(input.userRole)) throw forbidden('该帖子已锁定，无法回复');

  const now = new Date().toISOString();
  const postId = tx(() => {
    const maxRow = get<{ m: number | null }>('SELECT MAX(floor) AS m FROM posts WHERE thread_id = ?', thread.id);
    const floor = (maxRow?.m ?? 1) + 1;
    const result = run(
      'INSERT INTO posts (thread_id, user_id, content, floor, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      thread.id,
      input.userId,
      input.content.trim(),
      floor,
      now,
      now,
    );
    run(
      'UPDATE threads SET reply_count = reply_count + 1, last_post_at = ?, last_post_user_id = ? WHERE id = ?',
      now,
      input.userId,
      thread.id,
    );
    return result.lastInsertRowid;
  });

  const row = get<PostRow>(
    `SELECT p.*, u.username AS author_username, u.mc_name AS author_mc_name,
            u.role AS author_role, u.avatar_color AS author_color, u.skin_hash AS author_skin_hash
     FROM posts p JOIN users u ON u.id = p.user_id WHERE p.id = ?`,
    postId,
  );
  if (!row) throw new Error('回复写入失败');
  return {
    id: row.id,
    threadId: row.thread_id,
    author: toAuthor(row),
    content: row.content,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deleted: row.deleted === 1,
    floor: row.floor,
  };
}

export function getPost(postId: number): PostRow {
  const row = get<PostRow>(
    `SELECT p.*, u.username AS author_username, u.mc_name AS author_mc_name,
            u.role AS author_role, u.avatar_color AS author_color, u.skin_hash AS author_skin_hash
     FROM posts p JOIN users u ON u.id = p.user_id WHERE p.id = ?`,
    postId,
  );
  if (!row) throw notFound('楼层不存在');
  return row;
}

export function updatePost(postId: number, actor: { id: number; role: Role }, content: string): void {
  const post = getPost(postId);
  if (post.deleted === 1) throw forbidden('已删除的楼层无法编辑');
  const thread = get<{ locked: number; deleted: number }>('SELECT locked, deleted FROM threads WHERE id = ?', post.thread_id);
  if (!thread || thread.deleted === 1) throw notFound('帖子不存在');
  const staff = isStaffRole(actor.role);
  if (thread.locked === 1 && !staff) throw forbidden('该帖子已锁定，无法编辑');
  if (post.user_id !== actor.id && !staff) throw forbidden('只能编辑自己的楼层');
  run('UPDATE posts SET content = ?, updated_at = ? WHERE id = ?', content.trim(), new Date().toISOString(), postId);
}

export function deletePost(postId: number, actor: { id: number; role: Role }): void {
  const post = getPost(postId);
  if (post.deleted === 1) throw forbidden('该楼层已被删除');
  const thread = get<{ id: number; locked: number; deleted: number }>(
    'SELECT id, locked, deleted FROM threads WHERE id = ?',
    post.thread_id,
  );
  if (!thread || thread.deleted === 1) throw notFound('帖子不存在');
  const staff = isStaffRole(actor.role);
  if (thread.locked === 1 && !staff) throw forbidden('该帖子已锁定，无法删除楼层');
  if (post.user_id !== actor.id && !staff) throw forbidden('只能删除自己的楼层');
  if (post.floor === 1) throw forbidden('不能删除主楼，请直接删除帖子');
  tx(() => {
    run('UPDATE posts SET deleted = 1, content = ? WHERE id = ?', '（该楼层已删除）', postId);
    const latest = get<{ user_id: number; created_at: string }>(
      'SELECT user_id, created_at FROM posts WHERE thread_id = ? AND deleted = 0 ORDER BY floor DESC, id DESC LIMIT 1',
      thread.id,
    );
    if (latest) {
      run(
        'UPDATE threads SET reply_count = MAX(0, reply_count - 1), last_post_at = ?, last_post_user_id = ? WHERE id = ?',
        latest.created_at,
        latest.user_id,
        thread.id,
      );
    } else {
      run('UPDATE threads SET reply_count = MAX(0, reply_count - 1) WHERE id = ?', thread.id);
    }
  });
}

export function setThreadFlags(threadId: number, flags: { pinned?: boolean; locked?: boolean }): void {
  const thread = get<{ id: number }>('SELECT id FROM threads WHERE id = ? AND deleted = 0', threadId);
  if (!thread) throw notFound('帖子不存在');
  if (flags.pinned !== undefined) run('UPDATE threads SET pinned = ? WHERE id = ?', flags.pinned ? 1 : 0, threadId);
  if (flags.locked !== undefined) run('UPDATE threads SET locked = ? WHERE id = ?', flags.locked ? 1 : 0, threadId);
}

export function deleteThread(threadId: number): void {
  const thread = get<{ id: number }>('SELECT id FROM threads WHERE id = ? AND deleted = 0', threadId);
  if (!thread) throw notFound('帖子不存在');
  run('UPDATE threads SET deleted = 1 WHERE id = ?', threadId);
}

export function forumStats(): { threads: number; posts: number; members: number } {
  return {
    threads: get<{ c: number }>('SELECT COUNT(*) AS c FROM threads WHERE deleted = 0')?.c ?? 0,
    posts: get<{ c: number }>('SELECT COUNT(*) AS c FROM posts WHERE deleted = 0')?.c ?? 0,
    members: get<{ c: number }>('SELECT COUNT(*) AS c FROM users')?.c ?? 0,
  };
}
