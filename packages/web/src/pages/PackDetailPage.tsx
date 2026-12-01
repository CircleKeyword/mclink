import {
  ArrowLeftOutlined,
  DownloadOutlined,
  FileOutlined,
  HistoryOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import { Alert, Button, Card, Col, Descriptions, Divider, Empty, Row, Space, Table, Tag, Typography } from 'antd';
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import type { PackFile, PackVersionInfo } from '@mclink/shared';
import { api } from '../api';
import { useAsync } from '../hooks';
import { useSession } from '../session';
import { formatBytes, relativeTime } from '../theme';

const { Title, Text, Paragraph } = Typography;

export default function PackDetailPage() {
  const { slug = '' } = useParams<{ slug: string }>();
  const navigate = useNavigate();
  const { config } = useSession();
  const [version, setVersion] = useState<string | undefined>(undefined);
  const detail = useAsync(() => api.pack(slug), [slug]);
  const manifest = useAsync(() => api.manifest(slug, version), [slug, version]);
  const primary = config?.branding.themeColor ?? '#1677ff';

  const pack = detail.data;

  const downloadAll = async () => {
    const files = manifest.data?.files ?? [];
    for (const file of files) {
      window.open(file.url, '_blank');
      // 顺序触发，避免浏览器把连续下载当成弹窗拦截
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
  };

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <Space>
        <Button type="text" icon={<ArrowLeftOutlined />} onClick={() => navigate('/packs')}>
          返回整合包列表
        </Button>
      </Space>

      <Card loading={detail.loading && !pack}>
        {pack ? (
          <Row gutter={[24, 16]}>
            <Col xs={24} md={16}>
              <Space direction="vertical" size={8} style={{ width: '100%' }}>
                <Space size={8} wrap>
                  <Tag color={primary}>{pack.loader.type}</Tag>
                  <Tag>MC {pack.minecraft}</Tag>
                  <Tag>Java {pack.javaMajor}</Tag>
                  <Tag color="green">最新 v{pack.latestVersion}</Tag>
                </Space>
                <Title level={3} style={{ margin: 0 }}>
                  {pack.name}
                </Title>
                <Paragraph type="secondary" style={{ marginBottom: 0 }}>
                  {pack.description || '服主没有填写简介'}
                </Paragraph>
                <Space size={16} wrap style={{ fontSize: 12 }}>
                  <Text type="secondary">共 {pack.fileCount} 个文件</Text>
                  <Text type="secondary">{formatBytes(pack.totalSize)}</Text>
                  <Text type="secondary">更新于 {relativeTime(pack.updatedAt)}</Text>
                </Space>
              </Space>
            </Col>
            <Col xs={24} md={8}>
              <Space direction="vertical" size={8} style={{ width: '100%' }}>
                <Button type="primary" block size="large" icon={<ThunderboltOutlined />} onClick={() => void downloadAll()}>
                  逐一下载全部文件
                </Button>
                <Text type="secondary" style={{ fontSize: 12 }}>
                  推荐用启动器一键安装：自动校验文件、断点续传、只下载变化的文件。
                </Text>
              </Space>
            </Col>
          </Row>
        ) : (
          <Empty description={detail.error ? (detail.error as Error).message : '整合包不存在'} />
        )}
      </Card>

      {pack ? (
        <Row gutter={[16, 16]}>
          <Col xs={24} lg={15}>
            <Card
              title={
                <Space>
                  <FileOutlined />
                  文件清单
                </Space>
              }
              extra={
                <Space>
                  <SelectVersion
                    versions={pack.versions}
                    value={version ?? pack.latestVersion ?? undefined}
                    onChange={setVersion}
                  />
                  <Button
                    size="small"
                    icon={<DownloadOutlined />}
                    href={`/api/packs/${encodeURIComponent(slug)}/manifest${version ? `?version=${encodeURIComponent(version)}` : ''}`}
                    target="_blank"
                  >
                    清单 JSON
                  </Button>
                </Space>
              }
            >
              <Table<PackFile>
                size="small"
                rowKey="path"
                loading={manifest.loading}
                dataSource={manifest.data?.files ?? []}
                pagination={{ pageSize: 15, hideOnSinglePage: true }}
                columns={[
                  {
                    title: '路径',
                    dataIndex: 'path',
                    render: (path: string) => <Text style={{ fontSize: 13 }}>{path}</Text>,
                  },
                  {
                    title: '大小',
                    dataIndex: 'size',
                    width: 100,
                    render: (size: number) => <Text type="secondary">{formatBytes(size)}</Text>,
                  },
                  {
                    title: 'SHA-1',
                    dataIndex: 'sha1',
                    width: 130,
                    render: (sha1: string) => (
                      <Text type="secondary" style={{ fontSize: 11, fontFamily: 'monospace' }} copyable={{ text: sha1 }}>
                        {sha1.slice(0, 10)}…
                      </Text>
                    ),
                  },
                  {
                    title: '',
                    width: 60,
                    render: (_value, record) => (
                      <Button type="link" size="small" href={record.url} target="_blank" icon={<DownloadOutlined />} />
                    ),
                  },
                ]}
              />
            </Card>
          </Col>

          <Col xs={24} lg={9}>
            <Card
              title={
                <Space>
                  <HistoryOutlined />
                  版本历史
                </Space>
              }
            >
              <Table<PackVersionInfo>
                size="small"
                rowKey="id"
                dataSource={pack.versions}
                pagination={false}
                columns={[
                  {
                    title: '版本',
                    dataIndex: 'version',
                    render: (value: string, record) => (
                      <Space size={6}>
                        <Text strong={record.latest}>{value}</Text>
                        {record.latest ? <Tag color="green">最新</Tag> : null}
                      </Space>
                    ),
                  },
                  {
                    title: '时间',
                    dataIndex: 'createdAt',
                    render: (value: string) => <Text type="secondary">{relativeTime(value)}</Text>,
                  },
                  {
                    title: '',
                    width: 70,
                    render: (_value, record) => (
                      <Button
                        size="small"
                        type="link"
                        onClick={() => {
                          setVersion(record.version);
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }}
                      >
                        查看
                      </Button>
                    ),
                  },
                ]}
              />
              <Divider style={{ margin: '12px 0' }} />
              <Descriptions size="small" column={1} items={[
                { key: 'mc', label: '游戏版本', children: pack.minecraft },
                { key: 'loader', label: '加载器', children: `${pack.loader.type}${pack.loader.version ? ` ${pack.loader.version}` : ''}` },
                { key: 'java', label: 'Java 版本', children: `Java ${pack.javaMajor}+` },
                { key: 'slug', label: '标识', children: <Text code>{pack.slug}</Text> },
              ]} />
            </Card>
          </Col>
        </Row>
      ) : null}

      <Alert
        type="info"
        showIcon
        message="增量更新是怎么工作的"
        description="启动器读取当前版本的清单 JSON，逐个比对本地文件的 SHA-1：相同就跳过，不同就重新下载，清单里没有的旧文件会被删除。因此服主只需要上传完整的新版本 zip，玩家端会自动收敛到最新版本。"
      />
    </Space>
  );
}

function SelectVersion({
  versions,
  value,
  onChange,
}: {
  versions: PackVersionInfo[];
  value?: string;
  onChange: (value: string) => void;
}) {
  return (
    <select
      value={value ?? ''}
      onChange={(event) => onChange(event.target.value)}
      style={{
        padding: '3px 8px',
        borderRadius: 6,
        border: '1px solid #d9d9d9',
        fontSize: 13,
        background: '#fff',
      }}
    >
      {versions.map((item) => (
        <option key={item.id} value={item.version}>
          v{item.version}
          {item.latest ? '（最新）' : ''}
        </option>
      ))}
    </select>
  );
}
