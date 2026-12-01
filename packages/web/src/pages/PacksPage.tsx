import { AppstoreOutlined, CloudDownloadOutlined, DesktopOutlined, InfoCircleOutlined } from '@ant-design/icons';
import { Alert, Button, Card, Col, Empty, Row, Space, Tag, Typography } from 'antd';
import { Link } from 'react-router-dom';
import type { PackSummary } from '@mclink/shared';
import { api } from '../api';
import { useAsync } from '../hooks';
import { useSession } from '../session';
import { formatBytes, relativeTime } from '../theme';

const { Title, Text, Paragraph } = Typography;

export default function PacksPage() {
  const { config } = useSession();
  const packs = useAsync(() => api.packs(), []);
  const primary = config?.branding.themeColor ?? '#1677ff';

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <Card>
        <Row gutter={[16, 16]} align="middle">
          <Col xs={24} md={14}>
            <Space direction="vertical" size={6}>
              <Title level={4} style={{ margin: 0 }}>
                <AppstoreOutlined style={{ color: primary, marginRight: 8 }} />
                {config?.branding.launcherName ?? '整合包'} 下载中心
              </Title>
              <Paragraph type="secondary" style={{ margin: 0 }}>
                所有整合包都由服主在管理面板上传，启动器会自动比对文件指纹（SHA-1）并只下载变化的文件。
                网页下载适合手动导入，推荐直接使用启动器一键安装与更新。
              </Paragraph>
            </Space>
          </Col>
          <Col xs={24} md={10}>
            <Space wrap style={{ justifyContent: 'flex-end', width: '100%' }}>
              {config?.launcher.downloads.windows ? (
                <Button
                  type="primary"
                  icon={<DesktopOutlined />}
                  onClick={() => window.open(config.launcher.downloads.windows, '_blank')}
                >
                  下载 Windows 启动器
                </Button>
              ) : null}
              {config?.launcher.downloads.linux ? (
                <Button icon={<CloudDownloadOutlined />} onClick={() => window.open(config.launcher.downloads.linux, '_blank')}>
                  下载 Linux 启动器
                </Button>
              ) : null}
            </Space>
          </Col>
        </Row>
      </Card>

      {packs.data && packs.data.items.length === 0 ? (
        <Card>
          <Empty
            description="服主还没有发布整合包"
            image={Empty.PRESENTED_IMAGE_SIMPLE}
          >
            <Text type="secondary">上传 zip 后就会出现在这里，并可以被启动器自动更新。</Text>
          </Empty>
        </Card>
      ) : null}

      <Row gutter={[16, 16]}>
        {(packs.data?.items ?? []).map((pack) => (
          <Col xs={24} sm={12} lg={8} key={pack.slug}>
            <PackCard pack={pack} primary={primary} />
          </Col>
        ))}
      </Row>

      {packs.error ? <Alert type="error" showIcon message={(packs.error as Error).message} /> : null}

      <Card size="small">
        <Space align="start">
          <InfoCircleOutlined style={{ color: '#8c8c8c', marginTop: 3 }} />
          <Text type="secondary" style={{ fontSize: 12 }}>
            手动安装：把整合包里的文件解压到 <Text code>.minecraft</Text> 目录即可；启动器会自动处理 <Text code>mods</Text>、
            <Text code>config</Text>、<Text code>resourcepacks</Text> 等目录，并在更新时清理旧版本残留的文件。
          </Text>
        </Space>
      </Card>
    </Space>
  );
}

function PackCard({ pack, primary }: { pack: PackSummary; primary: string }) {
  return (
    <Link to={`/packs/${pack.slug}`}>
      <Card className="mclink-card-hover" style={{ height: '100%' }}>
        <Space direction="vertical" size={8} style={{ width: '100%' }}>
          <Space style={{ width: '100%', justifyContent: 'space-between' }} align="start">
            <Title level={5} style={{ margin: 0 }}>
              {pack.name}
            </Title>
            <Tag color={primary} style={{ marginInlineEnd: 0 }}>
              {pack.loader.type}
              {pack.loader.version ? ` ${pack.loader.version}` : ''}
            </Tag>
          </Space>
          <Text type="secondary" style={{ fontSize: 13, minHeight: 40 }}>
            {pack.description || '暂无描述'}
          </Text>
          <Space size={6} wrap>
            <Tag>MC {pack.minecraft}</Tag>
            <Tag>Java {pack.javaMajor}</Tag>
            <Tag color="green">v{pack.latestVersion ?? '-'}</Tag>
          </Space>
          <Text type="secondary" style={{ fontSize: 12 }}>
            {pack.fileCount} 个文件 · {formatBytes(pack.totalSize)} · 更新于 {relativeTime(pack.updatedAt)}
          </Text>
        </Space>
      </Card>
    </Link>
  );
}
