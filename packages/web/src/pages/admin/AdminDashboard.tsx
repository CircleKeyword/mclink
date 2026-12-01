import {
  AppstoreOutlined,
  CommentOutlined,
  CloudServerOutlined,
  DatabaseOutlined,
  ReloadOutlined,
  TeamOutlined,
} from '@ant-design/icons';
import { Alert, Button, Card, Col, Descriptions, Row, Space, Statistic, Table, Tag, Typography } from 'antd';
import { api, type AuditEntry } from '../../api';
import { useAsync } from '../../hooks';
import { formatBytes, relativeTime } from '../../theme';

const { Title, Text } = Typography;

export default function AdminDashboard() {
  const overview = useAsync(() => api.adminOverview(), []);
  const data = overview.data;

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <Card>
        <Row gutter={[16, 16]} align="middle">
          <Col flex="auto">
            <Space direction="vertical" size={2}>
              <Title level={4} style={{ margin: 0 }}>
                管理概览
              </Title>
              <Text type="secondary">站点运行状态、内容统计与最近操作记录</Text>
            </Space>
          </Col>
          <Col flex="none">
            <Button icon={<ReloadOutlined />} onClick={overview.reload} loading={overview.loading}>
              刷新
            </Button>
          </Col>
        </Row>
      </Card>

      {overview.error ? <Alert type="error" showIcon message={overview.error.message} /> : null}

      <Row gutter={[16, 16]}>
        <Col xs={12} md={6}>
          <Card>
            <Statistic title="注册玩家" value={data?.users ?? 0} prefix={<TeamOutlined />} />
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card>
            <Statistic title="论坛主题" value={data?.threads ?? 0} suffix={`/ ${data?.posts ?? 0} 帖`} prefix={<CommentOutlined />} />
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card>
            <Statistic title="整合包" value={data?.packs ?? 0} prefix={<AppstoreOutlined />} />
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card>
            <Statistic title="整合包占用" value={formatBytes(data?.packBytes ?? 0)} prefix={<DatabaseOutlined />} />
          </Card>
        </Col>
      </Row>

      <Row gutter={[16, 16]}>
        <Col xs={24} lg={10}>
          <Card
            title={
              <Space>
                <CloudServerOutlined />
                运行环境
              </Space>
            }
          >
            <Descriptions column={1} size="small">
              <Descriptions.Item label="游戏服务器">
                {data?.minecraft ? (
                  <Space>
                    <Tag color={data.minecraft.online ? 'green' : 'default'}>
                      {data.minecraft.online ? '在线' : '离线'}
                    </Tag>
                    <Text>
                      {data.minecraft.players.online} / {data.minecraft.players.max} 人
                    </Text>
                  </Space>
                ) : (
                  '未配置'
                )}
              </Descriptions.Item>
              <Descriptions.Item label="Node 版本">{data?.versions.server ?? '-'}</Descriptions.Item>
              <Descriptions.Item label="运行平台">{data?.versions.platform ?? '-'}</Descriptions.Item>
              <Descriptions.Item label="已运行">
                {data ? `${Math.floor(data.uptimeSeconds / 3600)} 小时 ${Math.floor((data.uptimeSeconds % 3600) / 60)} 分` : '-'}
              </Descriptions.Item>
              <Descriptions.Item label="初始化状态">
                {data?.initialized ? <Tag color="green">已部署</Tag> : <Tag color="orange">待部署</Tag>}
              </Descriptions.Item>
            </Descriptions>
          </Card>
        </Col>

        <Col xs={24} lg={14}>
          <Card
            title="最近操作"
            extra={<Text type="secondary" style={{ fontSize: 12 }}>审计日志</Text>}
          >
            <Table<AuditEntry>
              size="small"
              rowKey="id"
              loading={overview.loading}
              dataSource={data?.recentAudit ?? []}
              pagination={false}
              columns={[
                { title: '动作', dataIndex: 'action', width: 200 },
                { title: '对象', dataIndex: 'target', render: (value: string | null) => value ?? '-' },
                {
                  title: '时间',
                  dataIndex: 'created_at',
                  width: 120,
                  render: (value: string) => <Text type="secondary">{relativeTime(value)}</Text>,
                },
              ]}
            />
          </Card>
        </Col>
      </Row>

      <Card size="small">
        <Space direction="vertical" size={4}>
          <Text strong>第一次部署？</Text>
          <Text type="secondary" style={{ fontSize: 13 }}>
            在「站点设置」里改站点名与启动器名，在「整合包管理」上传 zip 后玩家即可一键下载；插件与反向代理配置见「部署与接入」。
          </Text>
        </Space>
      </Card>
    </Space>
  );
}
