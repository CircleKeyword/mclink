import {
  CommentOutlined,
  EyeOutlined,
  FileTextOutlined,
  LockOutlined,
  PlusOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import { Button, Card, Col, Empty, Input, List, Pagination, Row, Space, Tag, Tooltip, Typography } from 'antd';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import type { ForumCategory, ThreadListItem } from '@mclink/shared';
import { api } from '../api';
import { SkinHead } from '../components/SkinPreview';
import { useAsync } from '../hooks';
import { useSession } from '../session';
import { relativeTime } from '../theme';

const { Title, Text } = Typography;

export default function ForumListPage() {
  const { slug } = useParams<{ slug: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user, config, isStaff } = useSession();
  const rawPage = Number(searchParams.get('page') ?? '1');
  const page = Number.isInteger(rawPage) && rawPage > 0 ? rawPage : 1;
  const q = searchParams.get('q') ?? '';
  const [keyword, setKeyword] = useState(q);
  const embedded = (() => {
    try {
      return new URLSearchParams(window.location.search).get('embed') === '1' || window.sessionStorage.getItem('mclink:embed') === '1';
    } catch {
      return false;
    }
  })();

  useEffect(() => {
    setKeyword(q);
  }, [q, slug]);

  const categories = useAsync(() => api.categories(), []);
  const threads = useAsync(() => api.threads({ category: slug, q: q || undefined, page }), [slug, q, page]);

  const current = useMemo<ForumCategory | undefined>(
    () => categories.data?.items.find((item) => item.slug === slug),
    [categories.data, slug],
  );

  const canPostHere = !current?.staffOnly || isStaff;

  const go = (next: { page?: number; q?: string; slug?: string }) => {
    const params = new URLSearchParams();
    const nextQ = next.q !== undefined ? next.q : q;
    const nextPage = next.page !== undefined ? next.page : page;
    const targetSlug = next.slug !== undefined ? next.slug : slug;
    if (nextQ) params.set('q', nextQ);
    if (nextPage > 1) params.set('page', String(nextPage));
    const qs = params.toString();
    if (targetSlug) {
      navigate(`/forum/c/${targetSlug}${qs ? `?${qs}` : ''}`);
      return;
    }
    setSearchParams(params);
  };

  return (
    <Row gutter={[16, 16]}>
      <Col xs={24} md={7} lg={6}>
        <Card title="版块" size="small" bodyStyle={{ padding: 8 }}>
          <Space direction="vertical" size={2} style={{ width: '100%' }}>
            <CategoryItem
              active={!slug}
              name="全部主题"
              description="所有版块的帖子"
              icon={<CommentOutlined />}
              onClick={() => navigate('/forum')}
              count={categories.data?.items.reduce((sum, item) => sum + item.threadCount, 0)}
            />
            {categories.data?.items.map((category) => (
              <CategoryItem
                key={category.id}
                active={category.slug === slug}
                name={category.name}
                description={category.description}
                icon={category.staffOnly ? <LockOutlined /> : <FileTextOutlined />}
                staffOnly={category.staffOnly}
                count={category.threadCount}
                onClick={() => navigate(`/forum/c/${category.slug}`)}
              />
            ))}
          </Space>
        </Card>
        <Card size="small" style={{ marginTop: 16 }}>
          <Text type="secondary" style={{ fontSize: 12 }}>
            论坛与游戏账号打通：注册即可发言，帖子会同步显示在启动器右侧的论坛面板里。
          </Text>
        </Card>
      </Col>

      <Col xs={24} md={17} lg={18}>
        <Card
          title={
            <Space direction="vertical" size={0}>
              <Space size={6} align="center">
                <Title level={4} style={{ margin: 0 }}>
                  {current?.name ?? '全部主题'}
                </Title>
                {current?.staffOnly ? (
                  <Tooltip title="仅管理员和版主可在此版块发布主题">
                    <Tag icon={<LockOutlined />} color="orange" style={{ marginInlineEnd: 0 }}>
                      仅管理组发帖
                    </Tag>
                  </Tooltip>
                ) : null}
              </Space>
              <Text type="secondary" style={{ fontSize: 12, fontWeight: 400 }}>
                {current?.description ?? '服务器公告、玩法讨论与问题求助'}
              </Text>
            </Space>
          }
          extra={
            <Space wrap>
              <Input
                allowClear
                prefix={<SearchOutlined />}
                placeholder="搜索标题或内容"
                value={keyword}
                onChange={(event) => {
                  const next = event.target.value;
                  setKeyword(next);
                  if (next === '' && q) go({ q: '', page: 1 });
                }}
                onPressEnter={() => go({ q: keyword, page: 1 })}
                style={{ width: 200 }}
              />
              {user ? (
                canPostHere ? (
                  <Button
                    type="primary"
                    icon={<PlusOutlined />}
                    onClick={() => navigate(`/forum/new${slug ? `?category=${encodeURIComponent(slug)}` : ''}`)}
                  >
                    发帖
                  </Button>
                ) : (
                  <Tooltip title="仅管理员和版主可在此版块发布主题">
                    <Button type="primary" icon={<LockOutlined />} disabled>
                      发帖
                    </Button>
                  </Tooltip>
                )
              ) : embedded ? (
                <Tooltip title="请在启动器右上角登录账号后再发帖">
                  <Button icon={<PlusOutlined />} disabled>
                    登录后发帖
                  </Button>
                </Tooltip>
              ) : (
                <Button icon={<PlusOutlined />} onClick={() => navigate('/login')}>
                  登录后发帖
                </Button>
              )}
            </Space>
          }
        >
          {threads.error ? (
            <Empty description={(threads.error as Error).message} />
          ) : (
            <>
              <List
                loading={threads.loading}
                itemLayout="horizontal"
                dataSource={threads.data?.items ?? []}
                locale={{ emptyText: <Empty description="这个版块还没有帖子" image={Empty.PRESENTED_IMAGE_SIMPLE} /> }}
                renderItem={(thread: ThreadListItem) => (
                  <List.Item
                    actions={[
                      <Space key="count" size={4}>
                        <EyeOutlined style={{ color: '#bfbfbf' }} />
                        <Text type="secondary" style={{ fontSize: 12 }}>
                          {thread.viewCount}
                        </Text>
                      </Space>,
                      <Text key="replies" type="secondary" style={{ fontSize: 12 }}>
                        {thread.replyCount} 回复
                      </Text>,
                      <Text key="time" type="secondary" style={{ fontSize: 12 }}>
                        {relativeTime(thread.lastPostAt)}
                      </Text>,
                    ]}
                  >
                    <List.Item.Meta
                      avatar={
                        <SkinHead
                          skinUrl={thread.author.skinUrl}
                          size={36}
                          fallbackColor={thread.author.avatarColor}
                          fallbackText={thread.author.mcName.slice(0, 1).toUpperCase()}
                        />
                      }
                      title={
                        <Space size={6} wrap>
                          {thread.pinned ? <Tag color="volcano">置顶</Tag> : null}
                          {thread.locked ? <Tag>已锁定</Tag> : null}
                          {!slug ? <Tag color={config?.branding.themeColor ?? 'blue'}>{thread.categoryName}</Tag> : null}
                          <Link to={`/forum/t/${thread.id}`} style={{ fontWeight: 600 }}>
                            {thread.title}
                          </Link>
                        </Space>
                      }
                      description={
                        <Space direction="vertical" size={2} style={{ width: '100%' }}>
                          <Text type="secondary" style={{ fontSize: 12 }}>
                            {thread.author.mcName} · {relativeTime(thread.createdAt)}
                          </Text>
                          {thread.excerpt ? (
                            <Text type="secondary" style={{ fontSize: 13 }} ellipsis>
                              {thread.excerpt}
                            </Text>
                          ) : null}
                        </Space>
                      }
                    />
                  </List.Item>
                )}
              />
              {(threads.data?.pageCount ?? 1) > 1 ? (
                <div style={{ display: 'flex', justifyContent: 'center', marginTop: 16 }}>
                  <Pagination
                    current={page}
                    pageSize={threads.data?.pageSize ?? 20}
                    total={threads.data?.total ?? 0}
                    showSizeChanger={false}
                    onChange={(next) => go({ page: next })}
                  />
                </div>
              ) : null}
            </>
          )}
        </Card>
      </Col>
    </Row>
  );
}

function CategoryItem({
  active,
  name,
  description,
  icon,
  staffOnly,
  count,
  onClick,
}: {
  active: boolean;
  name: string;
  description?: string;
  icon: ReactNode;
  staffOnly?: boolean;
  count?: number;
  onClick: () => void;
}) {
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onClick}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') onClick();
      }}
      style={{
        cursor: 'pointer',
        borderRadius: 8,
        padding: '8px 10px',
        background: active ? 'rgba(22,119,255,0.08)' : 'transparent',
        transition: 'background 0.15s ease',
      }}
    >
      <Space style={{ width: '100%', justifyContent: 'space-between' }} size={6}>
        <Space size={8}>
          <span style={{ color: active ? '#1677ff' : '#8c8c8c' }}>{icon}</span>
          <div style={{ lineHeight: 1.3 }}>
            <div style={{ fontWeight: active ? 600 : 500, fontSize: 13 }}>
              {name}
              {staffOnly ? (
                <Text type="secondary" style={{ fontSize: 11, fontWeight: 400, marginLeft: 4 }}>
                  公告
                </Text>
              ) : null}
            </div>
            {description ? (
              <div style={{ fontSize: 11, color: '#8c8c8c', maxWidth: 150, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {description}
              </div>
            ) : null}
          </div>
        </Space>
        {typeof count === 'number' ? (
          <Text type="secondary" style={{ fontSize: 12 }}>
            {count}
          </Text>
        ) : null}
      </Space>
    </div>
  );
}
