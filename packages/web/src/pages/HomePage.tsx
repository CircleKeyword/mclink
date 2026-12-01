import {
  ApiOutlined,
  ArrowRightOutlined,
  CloudServerOutlined,
  CommentOutlined,
  DownloadOutlined,
  WindowsOutlined,
} from '@ant-design/icons';
import { Alert, Button, Card, Col, Empty, List, Row, Space, Statistic, Tag, Typography } from 'antd';
import { Link } from 'react-router-dom';
import type { PackSummary, ThreadListItem } from '@mclink/shared';
import { api } from '../api';
import { useAsync } from '../hooks';
import { useSession } from '../session';
import { formatBytes, relativeTime } from '../theme';

const { Title, Paragraph, Text } = Typography;

export default function HomePage() {
  const { config } = useSession();
  const stats = useAsync(() => api.publicStats(), []);
  const status = useAsync(() => api.serverStatus(), []);
  const threads = useAsync(() => api.threads({ pageSize: 6 }), []);
  const packs = useAsync(() => api.packs(), []);

  const primary = config?.branding.themeColor ?? '#1677ff';
  const mc = status.data;

  return (
    <Space direction="vertical" size={20} style={{ width: '100%' }}>
      <div
        className="mclink-hero"
        style={{ background: `linear-gradient(120deg, ${primary} 0%, ${primary}cc 45%, #1f2937 130%)` }}
      >
        <Space direction="vertical" size={10} style={{ position: 'relative', zIndex: 1, maxWidth: 720 }}>
          <Tag color="rgba(255,255,255,0.18)" style={{ color: '#fff', border: 'none' }}>
            Minecraft 整合包 · 论坛 · 一键登录
          </Tag>
          <Title level={1} style={{ color: '#fff', margin: 0, fontSize: 34 }}>
            {config?.branding.siteName ?? '我的 Minecraft 服务器'}
          </Title>
          <Paragraph style={{ color: 'rgba(255,255,255,0.88)', fontSize: 15, marginBottom: 4 }}>
            {config?.branding.welcomeText ?? config?.server.description}
          </Paragraph>
          <Space wrap size={10} style={{ marginTop: 6 }}>
            <Link to="/packs">
              <Button size="large" icon={<DownloadOutlined />} ghost>
                下载整合包
              </Button>
            </Link>
            <Link to="/forum">
              <Button size="large" icon={<CommentOutlined />} ghost>
                进入论坛
              </Button>
            </Link>
            {config?.launcher.downloads.windows ? (
              <Button
                size="large"
                icon={<WindowsOutlined />}
                ghost
                onClick={() => window.open(config.launcher.downloads.windows, '_blank')}
              >
                下载启动器
              </Button>
            ) : null}
          </Space>
        </Space>
      </div>

      <Row gutter={[16, 16]}>
        <Col xs={24} md={9}>
          <Card
            title={
              <Space>
                <CloudServerOutlined />
                服务器状态
              </Space>
            }
            extra={
              mc ? (
                <Tag color={mc.online ? 'success' : 'default'}>{mc.online ? '在线' : '离线'}</Tag>
              ) : null
            }
          >
            <Space direction="vertical" size={14} style={{ width: '100%' }}>
              <div>
                <Text type="secondary">地址</Text>
                <div style={{ fontSize: 16, fontWeight: 600, wordBreak: 'break-all' }}>
                  {config?.minecraft.host}
                  {config?.minecraft.port && config.minecraft.port !== 25565 ? `:${config.minecraft.port}` : ''}
                </div>
              </div>
              <Row gutter={12}>
                <Col span={12}>
                  <Statistic
                    title="在线玩家"
                    value={mc?.players.online ?? 0}
                    suffix={mc ? `/ ${mc.players.max || '-'}` : ''}
                  />
                </Col>
                <Col span={12}>
                  <Statistic title="版本" value={mc?.version ?? config?.minecraft.version ?? '未设置'} />
                </Col>
              </Row>
              {mc?.motd ? (
                <Alert type="info" showIcon message={mc.motd} style={{ wordBreak: 'break-word' }} />
              ) : null}
              {mc && !mc.online ? (
                <Text type="secondary" style={{ fontSize: 12 }}>
                  服务器当前离线或未开放查询端口（Query）。这不影响玩家通过启动器进入游戏。
                </Text>
              ) : null}
            </Space>
          </Card>
        </Col>

        <Col xs={24} md={15}>
          <Card
            title={
              <Space>
                <DownloadOutlined />
                推荐整合包
              </Space>
            }
            extra={<Link to="/packs">全部整合包</Link>}
          >
            {packs.data && packs.data.items.length > 0 ? (
              <Row gutter={[16, 16]}>
                {packs.data.items.slice(0, 4).map((pack) => (
                  <Col xs={24} sm={12} key={pack.slug}>
                    <PackMiniCard pack={pack} primary={primary} />
                  </Col>
                ))}
              </Row>
            ) : (
              <Empty description="服主还没有上传整合包" image={Empty.PRESENTED_IMAGE_SIMPLE} />
            )}
          </Card>
        </Col>
      </Row>

      <Card
        title={
          <Space>
            <CommentOutlined />
            最新讨论
          </Space>
        }
        extra={<Link to="/forum">进入论坛</Link>}
      >
        {threads.data && threads.data.items.length > 0 ? (
          <List
            itemLayout="horizontal"
            dataSource={threads.data.items}
            renderItem={(thread: ThreadListItem) => (
              <List.Item
                actions={[
                  <Text key="replies" type="secondary">
                    {thread.replyCount} 回复
                  </Text>,
                  <Text key="time" type="secondary">
                    {relativeTime(thread.lastPostAt)}
                  </Text>,
                ]}
              >
                <List.Item.Meta
                  avatar={
                    <div
                      style={{
                        width: 34,
                        height: 34,
                        borderRadius: 10,
                        background: thread.author.avatarColor,
                        color: '#fff',
                        display: 'grid',
                        placeItems: 'center',
                        fontWeight: 600,
                      }}
                    >
                      {thread.author.mcName.slice(0, 1).toUpperCase()}
                    </div>
                  }
                  title={
                    <Space size={6}>
                      {thread.pinned ? <Tag color="volcano">置顶</Tag> : null}
                      {thread.locked ? <Tag>已锁定</Tag> : null}
                      <Link to={`/forum/t/${thread.id}`}>{thread.title}</Link>
                    </Space>
                  }
                  description={
                    <Space size={8} wrap>
                      <Tag>{thread.categoryName}</Tag>
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        {thread.author.mcName} · {relativeTime(thread.createdAt)}
                      </Text>
                    </Space>
                  }
                />
              </List.Item>
            )}
          />
        ) : (
          <Empty description="还没有人发帖，来抢第一楼吧" image={Empty.PRESENTED_IMAGE_SIMPLE} />
        )}
      </Card>

      <Row gutter={[16, 16]}>
        <Col xs={24} md={8}>
          <Card className="mclink-card-hover">
            <Statistic title="注册玩家" value={stats.data?.members ?? 0} prefix={<ApiOutlined />} />
          </Card>
        </Col>
        <Col xs={24} md={8}>
          <Card className="mclink-card-hover">
            <Statistic title="论坛主题" value={stats.data?.threads ?? 0} prefix={<CommentOutlined />} />
          </Card>
        </Col>
        <Col xs={24} md={8}>
          <Card className="mclink-card-hover">
            <Statistic
              title="整合包体积"
              value={formatBytes(packs.data?.items.reduce((sum, item) => sum + item.totalSize, 0) ?? 0)}
            />
          </Card>
        </Col>
      </Row>
    </Space>
  );
}

function PackMiniCard({ pack, primary }: { pack: PackSummary; primary: string }) {
  return (
    <Link to={`/packs/${pack.slug}`}>
      <Card size="small" className="mclink-card-hover" style={{ height: '100%' }}>
        <Space direction="vertical" size={6} style={{ width: '100%' }}>
          <Space style={{ width: '100%', justifyContent: 'space-between' }}>
            <Text strong ellipsis style={{ maxWidth: 150 }}>
              {pack.name}
            </Text>
            <Tag color={primary} style={{ marginInlineEnd: 0 }}>
              {pack.loader.type}
            </Tag>
          </Space>
          <Text type="secondary" style={{ fontSize: 12 }} ellipsis>
            {pack.minecraft} · v{pack.latestVersion ?? '-'} · {formatBytes(pack.totalSize)}
          </Text>
          <Space size={4}>
            <Text style={{ fontSize: 12, color: primary }}>
              立即下载 <ArrowRightOutlined style={{ fontSize: 10 }} />
            </Text>
          </Space>
        </Space>
      </Card>
    </Link>
  );
}
