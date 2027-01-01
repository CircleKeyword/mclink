import {
  ArrowLeftOutlined,
  DeleteOutlined,
  EditOutlined,
  LockOutlined,
  PushpinOutlined,
  UnlockOutlined,
} from '@ant-design/icons';
import {
  App as AntApp,
  Button,
  Card,
  Divider,
  Empty,
  Input,
  Pagination,
  Popconfirm,
  Space,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import type { ForumPost } from '@mclink/shared';
import { api, ApiError } from '../api';
import { useAsync } from '../hooks';
import { useSession } from '../session';
import { relativeTime } from '../theme';
import { MarkdownView } from '../components/MarkdownView';
import { SkinHead } from '../components/SkinPreview';

const { Title, Text, Paragraph } = Typography;

export default function ThreadPage() {
  const { id } = useParams<{ id: string }>();
  const threadId = Number(id);
  const [searchParams, setSearchParams] = useSearchParams();
  const rawPage = Number(searchParams.get('page') ?? '1');
  const page = Number.isInteger(rawPage) && rawPage > 0 ? rawPage : 1;
  const embedded = (() => {
    try {
      return new URLSearchParams(window.location.search).get('embed') === '1' || window.sessionStorage.getItem('mclink:embed') === '1';
    } catch {
      return false;
    }
  })();
  const navigate = useNavigate();
  const { message } = AntApp.useApp();
  const { user, isStaff } = useSession();

  const detail = useAsync(() => api.thread(threadId, page), [threadId, page]);
  const [reply, setReply] = useState('');
  const [sending, setSending] = useState(false);
  const [editing, setEditing] = useState<{ id: number; content: string } | null>(null);

  if (!Number.isFinite(threadId)) {
    return <Empty description="帖子不存在" />;
  }

  const thread = detail.data?.thread;
  const posts = detail.data?.posts ?? [];

  const sendReply = async () => {
    if (!reply.trim()) {
      message.warning('回复内容不能为空');
      return;
    }
    setSending(true);
    try {
      await api.createPost(threadId, reply.trim());
      setReply('');
      message.success('回复成功');
      const nextTotal = (detail.data?.totalPosts ?? 0) + 1;
      const lastPage = Math.max(1, Math.ceil(nextTotal / 15));
      if (lastPage > page) {
        setSearchParams({ page: String(lastPage) });
      } else {
        detail.reload();
      }
    } catch (error) {
      message.error(error instanceof ApiError ? error.message : '回复失败');
    } finally {
      setSending(false);
    }
  };

  const saveEdit = async () => {
    if (!editing) return;
    const trimmed = editing.content.trim();
    if (!trimmed) {
      message.warning('内容不能为空');
      return;
    }
    try {
      await api.updatePost(editing.id, trimmed);
      setEditing(null);
      message.success('已保存修改');
      detail.reload();
    } catch (error) {
      message.error(error instanceof ApiError ? error.message : '保存失败');
    }
  };

  const removePost = async (postId: number) => {
    try {
      await api.deletePost(postId);
      message.success('已删除');
      if (posts.length <= 1 && page > 1) {
        setSearchParams(page - 1 > 1 ? { page: String(page - 1) } : {});
      } else {
        detail.reload();
      }
    } catch (error) {
      message.error(error instanceof ApiError ? error.message : '删除失败');
    }
  };

  const toggleFlag = async (flag: 'pinned' | 'locked', value: boolean) => {
    try {
      await api.updateThread(threadId, { [flag]: value });
      message.success('已更新帖子状态');
      detail.reload();
    } catch (error) {
      message.error(error instanceof ApiError ? error.message : '操作失败');
    }
  };

  const deleteThread = async () => {
    try {
      await api.deleteThread(threadId);
      message.success('帖子已删除');
      navigate('/forum');
    } catch (error) {
      message.error(error instanceof ApiError ? error.message : '删除失败');
    }
  };

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <Space>
        <Button
          type="text"
          icon={<ArrowLeftOutlined />}
          onClick={() => navigate(thread ? `/forum/c/${thread.categorySlug}` : '/forum')}
        >
          {thread ? `返回 ${thread.categoryName}` : '返回论坛'}
        </Button>
      </Space>

      <Card
        loading={detail.loading && !thread}
        title={
          thread ? (
            <Space direction="vertical" size={4}>
              <Space size={6} wrap>
                {thread.pinned ? <Tag color="volcano">置顶</Tag> : null}
                {thread.locked ? <Tag>已锁定</Tag> : null}
                <Tag color="blue">{thread.categoryName}</Tag>
              </Space>
              <Title level={4} style={{ margin: 0 }}>
                {thread.title}
              </Title>
              <Text type="secondary" style={{ fontSize: 12, fontWeight: 400 }}>
                {thread.author.mcName} 发表于 {new Date(thread.createdAt).toLocaleString('zh-CN')} · {thread.viewCount} 次浏览
              </Text>
            </Space>
          ) : (
            '帖子'
          )
        }
        extra={
          isStaff && thread ? (
            <Space wrap>
              <Tooltip title={thread.pinned ? '取消置顶' : '置顶'}>
                <Button
                  size="small"
                  icon={<PushpinOutlined />}
                  onClick={() => void toggleFlag('pinned', !thread.pinned)}
                >
                  {thread.pinned ? '取消置顶' : '置顶'}
                </Button>
              </Tooltip>
              <Tooltip title={thread.locked ? '解锁' : '锁定'}>
                <Button
                  size="small"
                  icon={thread.locked ? <UnlockOutlined /> : <LockOutlined />}
                  onClick={() => void toggleFlag('locked', !thread.locked)}
                >
                  {thread.locked ? '解锁' : '锁定'}
                </Button>
              </Tooltip>
              <Popconfirm title="确定删除这个帖子？" onConfirm={() => void deleteThread()}>
                <Button size="small" danger icon={<DeleteOutlined />}>
                  删除
                </Button>
              </Popconfirm>
            </Space>
          ) : null
        }
      >
        {thread ? (
          <>
            {posts.map((post) => (
              <div key={post.id} style={{ padding: '14px 0', borderTop: post.floor === 1 ? 'none' : '1px solid rgba(128, 128, 128, 0.2)' }}>
                <Space align="start" size={12} style={{ width: '100%' }}>
                  <SkinHead
                    skinUrl={post.author.skinUrl}
                    size={36}
                    fallbackColor={post.author.avatarColor}
                    fallbackText={post.author.mcName.slice(0, 1).toUpperCase()}
                  />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <Space size={8} wrap style={{ marginBottom: 6 }}>
                      <Text strong>{post.author.mcName}</Text>
                      {post.author.role === 'admin' ? <Tag color="red">管理员</Tag> : null}
                      {post.author.role === 'moderator' ? <Tag color="gold">版主</Tag> : null}
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        #{post.floor} · {relativeTime(post.createdAt)}
                        {post.updatedAt !== post.createdAt ? '（已编辑）' : ''}
                      </Text>
                    </Space>

                    {editing?.id === post.id ? (
                      <Space direction="vertical" size={8} style={{ width: '100%' }}>
                        <Input.TextArea
                          rows={5}
                          showCount
                          maxLength={20000}
                          value={editing.content}
                          onChange={(event) => setEditing({ id: post.id, content: event.target.value })}
                        />
                        <Space>
                          <Button type="primary" size="small" onClick={() => void saveEdit()}>
                            保存
                          </Button>
                          <Button size="small" onClick={() => setEditing(null)}>
                            取消
                          </Button>
                        </Space>
                      </Space>
                    ) : (
                      <>
                        {post.deleted ? (
                          <Paragraph type="secondary" italic>
                            该楼层已被删除
                          </Paragraph>
                        ) : (
                          <MarkdownView content={post.content} />
                        )}
                        {user && !post.deleted && (isStaff || (post.author.id === user.id && !thread.locked)) ? (
                          <Space size={4} style={{ marginTop: 8 }}>
                            <Button
                              type="link"
                              size="small"
                              icon={<EditOutlined />}
                              onClick={() => setEditing({ id: post.id, content: post.content })}
                            >
                              编辑
                            </Button>
                            {post.floor !== 1 ? (
                              <Popconfirm title="删除这个楼层？" onConfirm={() => void removePost(post.id)}>
                                <Button type="link" size="small" danger icon={<DeleteOutlined />}>
                                  删除
                                </Button>
                              </Popconfirm>
                            ) : null}
                          </Space>
                        ) : null}
                      </>
                    )}
                  </div>
                </Space>
              </div>
            ))}

            <Divider style={{ margin: '8px 0 16px' }} />

            {user ? (
              thread.locked && !isStaff ? (
                <Text type="secondary">该帖子已锁定，无法回复。</Text>
              ) : (
                <Space direction="vertical" size={8} style={{ width: '100%' }}>
                  <Space size={8}>
                    <Text strong>发表回复</Text>
                    {thread.locked ? (
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        当前帖子已锁定，仅管理员和版主可回复
                      </Text>
                    ) : null}
                  </Space>
                  <Input.TextArea
                    rows={4}
                    showCount
                    maxLength={20000}
                    value={reply}
                    onChange={(event) => setReply(event.target.value)}
                    placeholder="支持 Markdown：**加粗**、`代码`、[链接](https://example.com)"
                  />
                  <Space>
                    <Button type="primary" loading={sending} onClick={() => void sendReply()}>
                      发布回复
                    </Button>
                    <Text type="secondary" style={{ fontSize: 12 }}>
                      当前角色名：{user.mcName}
                    </Text>
                  </Space>
                </Space>
              )
            ) : embedded ? (
              <Text type="secondary">请在启动器右上角登录账号后再回复这个帖子。</Text>
            ) : (
              <Space>
                <Text type="secondary">登录后可以回复这个帖子。</Text>
                <Link to="/login">
                  <Button size="small">去登录</Button>
                </Link>
              </Space>
            )}

            {(detail.data?.pageCount ?? 1) > 1 ? (
              <div style={{ display: 'flex', justifyContent: 'center', marginTop: 18 }}>
                <Pagination
                  current={page}
                  pageSize={15}
                  total={detail.data?.totalPosts ?? 0}
                  showSizeChanger={false}
                  onChange={(next) => setSearchParams(next > 1 ? { page: String(next) } : {})}
                />
              </div>
            ) : null}
          </>
        ) : detail.error ? (
          <Empty description={(detail.error as Error).message} />
        ) : null}
      </Card>
    </Space>
  );
}
