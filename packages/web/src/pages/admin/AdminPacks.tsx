import {
  CloudUploadOutlined,
  DeleteOutlined,
  InboxOutlined,
  PlusOutlined,
  ReloadOutlined,
  RocketOutlined,
} from '@ant-design/icons';
import {
  Alert,
  App as AntApp,
  Button,
  Card,
  Col,
  Divider,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Progress,
  Row,
  Select,
  Space,
  Switch,
  Table,
  Tag,
  Typography,
  Upload,
} from 'antd';
import { useState } from 'react';
import type { PackDetail, PackVersionInfo } from '@mclink/shared';
import { api, ApiError } from '../../api';
import { useAsync } from '../../hooks';
import { formatBytes, relativeTime } from '../../theme';

const { Text, Paragraph } = Typography;

interface CreateForm {
  slug: string;
  name: string;
  description: string;
  version: string;
  notes: string;
  minecraft: string;
  loaderType: 'vanilla' | 'fabric' | 'quilt' | 'forge';
  loaderVersion: string;
  javaMajor: number;
  publish: boolean;
  makeLatest: boolean;
}

export default function AdminPacks() {
  const { message } = AntApp.useApp();
  const packs = useAsync(() => api.adminPacks(), []);
  const [creating, setCreating] = useState(false);
  const [createFile, setCreateFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ loaded: number; total: number; waiting: boolean } | null>(null);
  const [form] = Form.useForm<CreateForm>();
  const [versionTarget, setVersionTarget] = useState<PackDetail | null>(null);
  const [versionFile, setVersionFile] = useState<File | null>(null);
  const [versionForm] = Form.useForm<{ version: string; notes: string; publish: boolean; makeLatest: boolean }>();

  const uploadPercent = (): number => {
    if (!progress) return 0;
    if (progress.waiting) return 100;
    if (!progress.total) return 0;
    return Math.min(100, Math.round((progress.loaded / progress.total) * 100));
  };

  const submitCreate = async () => {
    const values = await form.validateFields();
    if (!createFile) {
      message.error('请选择整合包 zip 文件');
      return;
    }
    setBusy(true);
    setProgress(null);
    try {
      const data = new FormData();
      data.set('slug', values.slug.trim());
      data.set('name', values.name.trim());
      data.set('version', values.version.trim());
      data.set('description', values.description ?? '');
      data.set('minecraft', values.minecraft.trim());
      data.set('loaderType', values.loaderType);
      data.set('loaderVersion', values.loaderVersion ?? '');
      data.set('javaMajor', String(values.javaMajor));
      data.set('notes', values.notes ?? '');
      data.set('publish', String(values.publish));
      data.set('makeLatest', String(values.makeLatest));
      data.set('file', createFile);
      await api.adminCreatePack(data, setProgress);
      message.success('整合包已创建');
      setCreating(false);
      setCreateFile(null);
      form.resetFields();
      packs.reload();
    } catch (error) {
      message.error(error instanceof ApiError ? error.message : '上传失败');
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  const submitVersion = async () => {
    if (!versionTarget) return;
    const values = await versionForm.validateFields();
    if (!versionFile) {
      message.error('请选择要上传的 zip 文件');
      return;
    }
    setBusy(true);
    setProgress(null);
    try {
      const data = new FormData();
      data.set('version', values.version.trim());
      data.set('notes', values.notes ?? '');
      data.set('publish', String(values.publish));
      data.set('makeLatest', String(values.makeLatest));
      data.set('file', versionFile);
      await api.adminAddVersion(versionTarget.slug, data, setProgress);
      message.success('新版本已上传');
      setVersionTarget(null);
      setVersionFile(null);
      versionForm.resetFields();
      packs.reload();
    } catch (error) {
      message.error(error instanceof ApiError ? error.message : '上传失败');
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  const toggleFlag = async (version: PackVersionInfo, flag: 'published' | 'latest', value: boolean) => {
    try {
      await api.adminSetVersionFlags(version.id, { [flag]: value });
      message.success('已更新');
      packs.reload();
    } catch (error) {
      message.error(error instanceof ApiError ? error.message : '更新失败');
    }
  };

  const deleteVersion = async (version: PackVersionInfo) => {
    try {
      await api.adminDeleteVersion(version.id);
      message.success('版本已删除');
      packs.reload();
    } catch (error) {
      message.error(error instanceof ApiError ? error.message : '删除失败');
    }
  };

  const deletePack = async (pack: PackDetail) => {
    try {
      await api.adminDeletePack(pack.slug);
      message.success('整合包已删除');
      packs.reload();
    } catch (error) {
      message.error(error instanceof ApiError ? error.message : '删除失败');
    }
  };

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <Card
        title="整合包管理"
        extra={
          <Space>
            <Button icon={<ReloadOutlined />} onClick={packs.reload} />
            <Button
              type="primary"
              icon={<PlusOutlined />}
              onClick={() => {
                form.setFieldsValue({
                  loaderType: 'fabric',
                  javaMajor: 17,
                  publish: true,
                  makeLatest: true,
                  description: '',
                  notes: '',
                });
                setCreating(true);
              }}
            >
              上传新整合包
            </Button>
          </Space>
        }
      >
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 16 }}
          message="上传 zip 即可发布"
          description="压缩包内的文件会按相对路径展开：如果所有文件都在同一个顶层文件夹里，会自动去掉这一层。整合包根目录通常直接放 mods/、config/、options.txt 等，不要嵌套多余目录。"
        />

        {packs.data && packs.data.items.length === 0 ? (
          <Text type="secondary">还没有整合包，点右上角上传第一个。</Text>
        ) : null}

        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          {(packs.data?.items ?? []).map((pack) => (
            <Card
              key={pack.slug}
              size="small"
              title={
                <Space wrap>
                  <Text strong>{pack.name}</Text>
                  <Tag>{pack.loader.type}</Tag>
                  <Tag>MC {pack.minecraft}</Tag>
                  <Tag color="green">v{pack.latestVersion ?? '-'}</Tag>
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    {pack.fileCount} 个文件 · {formatBytes(pack.totalSize)}
                  </Text>
                </Space>
              }
              extra={
                <Space>
                  <Button
                    size="small"
                    icon={<CloudUploadOutlined />}
                    onClick={() => {
                      versionForm.setFieldsValue({ publish: true, makeLatest: true, notes: '' });
                      setVersionTarget(pack);
                    }}
                  >
                    上传新版本
                  </Button>
                  <Popconfirm
                    title={`删除整合包「${pack.name}」？`}
                    description="会同时删除所有版本与磁盘文件。"
                    onConfirm={() => void deletePack(pack)}
                  >
                    <Button size="small" danger icon={<DeleteOutlined />} />
                  </Popconfirm>
                </Space>
              }
            >
              <Text type="secondary" style={{ fontSize: 12 }}>
                slug: <Text code>{pack.slug}</Text> · 最后更新 {relativeTime(pack.updatedAt)}
              </Text>
              <Divider style={{ margin: '10px 0' }} />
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
                        {!record.published ? <Tag color="orange">未发布</Tag> : null}
                      </Space>
                    ),
                  },
                  { title: '说明', dataIndex: 'notes', render: (value: string) => <Text type="secondary">{value || '-'}</Text> },
                  { title: '文件', dataIndex: 'fileCount', width: 70 },
                  {
                    title: '大小',
                    dataIndex: 'totalSize',
                    width: 90,
                    render: (value: number) => <Text type="secondary">{formatBytes(value)}</Text>,
                  },
                  {
                    title: '时间',
                    dataIndex: 'createdAt',
                    width: 110,
                    render: (value: string) => <Text type="secondary">{relativeTime(value)}</Text>,
                  },
                  {
                    title: '发布',
                    width: 70,
                    render: (_value, record) => (
                      <Switch
                        size="small"
                        checked={record.published}
                        onChange={(checked) => void toggleFlag(record, 'published', checked)}
                      />
                    ),
                  },
                  {
                    title: '设为最新',
                    width: 90,
                    render: (_value, record) => (
                      <Switch
                        size="small"
                        checked={record.latest}
                        onChange={(checked) => void toggleFlag(record, 'latest', checked)}
                      />
                    ),
                  },
                  {
                    title: '',
                    width: 50,
                    render: (_value, record) => (
                      <Popconfirm title="删除这个版本？" onConfirm={() => void deleteVersion(record)}>
                        <Button size="small" type="text" danger icon={<DeleteOutlined />} />
                      </Popconfirm>
                    ),
                  },
                ]}
              />
            </Card>
          ))}
        </Space>
      </Card>

      <Modal
        title="上传新整合包"
        open={creating}
        onCancel={() => setCreating(false)}
        onOk={() => void submitCreate()}
        confirmLoading={busy}
        okText="上传并发布"
        width={720}
        destroyOnClose
      >
        <Form form={form} layout="vertical" requiredMark={false} preserve={false}>
          <Row gutter={12}>
            <Col span={10}>
              <Form.Item
                name="slug"
                label="标识（slug）"
                tooltip="用于 URL 与启动器，创建后不可修改"
                rules={[
                  { required: true, message: '请填写标识' },
                  { pattern: /^[a-z0-9][a-z0-9-]{1,31}$/, message: '小写字母、数字与连字符，2-32 位' },
                ]}
              >
                <Input placeholder="survival-plus" />
              </Form.Item>
            </Col>
            <Col span={14}>
              <Form.Item name="name" label="显示名称" rules={[{ required: true, message: '请填写名称' }]}>
                <Input placeholder="生存增强整合包" />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="description" label="简介">
            <Input.TextArea rows={2} maxLength={300} showCount />
          </Form.Item>
          <Row gutter={12}>
            <Col span={8}>
              <Form.Item
                name="minecraft"
                label="游戏版本"
                rules={[{ required: true, message: '请填写游戏版本' }]}
              >
                <Input placeholder="1.20.1" />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="loaderType" label="加载器" rules={[{ required: true }]}>
                <Select
                  options={[
                    { value: 'vanilla', label: '原版 (vanilla)' },
                    { value: 'fabric', label: 'Fabric' },
                    { value: 'quilt', label: 'Quilt' },
                    { value: 'forge', label: 'Forge' },
                  ]}
                />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="javaMajor" label="Java 版本" rules={[{ required: true }]}>
                <Select
                  options={[8, 11, 17, 21].map((value) => ({ value, label: `Java ${value}` }))}
                />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item
            noStyle
            shouldUpdate={(prev, next) => prev.loaderType !== next.loaderType}
          >
            {({ getFieldValue }) =>
              getFieldValue('loaderType') !== 'vanilla' ? (
                <Form.Item name="loaderVersion" label="加载器版本" tooltip="留空则使用启动器内置的稳定版本号，建议填写如 0.15.11">
                  <Input placeholder="0.15.11" />
                </Form.Item>
              ) : null
            }
          </Form.Item>
          <Row gutter={12}>
            <Col span={8}>
              <Form.Item name="version" label="版本号" rules={[{ required: true, message: '请填写版本号' }]}>
                <Input placeholder="1.0.0" />
              </Form.Item>
            </Col>
            <Col span={16}>
              <Form.Item name="notes" label="更新说明">
                <Input placeholder="本次更新了什么" />
              </Form.Item>
            </Col>
          </Row>
          <Space size={24}>
            <Form.Item name="publish" label="立即发布" valuePropName="checked">
              <Switch />
            </Form.Item>
            <Form.Item name="makeLatest" label="设为最新版本" valuePropName="checked">
              <Switch />
            </Form.Item>
          </Space>
          <Form.Item label="整合包文件（.zip）" required>
            <Upload.Dragger
              accept=".zip"
              maxCount={1}
              beforeUpload={(file) => {
                setCreateFile(file);
                return false;
              }}
              onRemove={() => setCreateFile(null)}
              fileList={createFile ? [{ uid: '-1', name: createFile.name, status: 'done' as const }] : []}
            >
              <p className="ant-upload-drag-icon">
                <InboxOutlined />
              </p>
              <p className="ant-upload-text">点击或拖拽 zip 到这里</p>
              <p className="ant-upload-hint">建议压缩包根目录直接是 mods/、config/ 等目录</p>
            </Upload.Dragger>
          </Form.Item>
          {busy ? (
            <div style={{ marginBottom: 8 }}>
              <Progress
                percent={uploadPercent()}
                status={progress?.waiting ? 'active' : 'normal'}
                size="small"
              />
              <Paragraph type="secondary" style={{ fontSize: 12, marginBottom: 0 }}>
                {progress?.waiting
                  ? '文件已发送完毕，服务器正在解压并计算文件指纹…'
                  : progress && progress.total > 0
                    ? `正在上传 ${formatBytes(progress.loaded)} / ${formatBytes(progress.total)}`
                    : '正在上传…'}
              </Paragraph>
            </div>
          ) : null}
        </Form>
      </Modal>

      <Modal
        title={`上传新版本：${versionTarget?.name ?? ''}`}
        open={versionTarget !== null}
        onCancel={() => setVersionTarget(null)}
        onOk={() => void submitVersion()}
        confirmLoading={busy}
        okText="上传"
        destroyOnClose
      >
        <Form form={versionForm} layout="vertical" requiredMark={false} preserve={false}>
          <Form.Item name="version" label="版本号" rules={[{ required: true, message: '请填写版本号' }]}>
            <Input placeholder="1.0.1" />
          </Form.Item>
          <Form.Item name="notes" label="更新说明">
            <Input.TextArea rows={2} />
          </Form.Item>
          <Space size={24}>
            <Form.Item name="publish" label="立即发布" valuePropName="checked">
              <Switch />
            </Form.Item>
            <Form.Item name="makeLatest" label="设为最新版本" valuePropName="checked">
              <Switch />
            </Form.Item>
          </Space>
          <Form.Item label="整合包文件（.zip）" required>
            <Upload
              accept=".zip"
              maxCount={1}
              beforeUpload={(file) => {
                setVersionFile(file);
                return false;
              }}
              onRemove={() => setVersionFile(null)}
              fileList={versionFile ? [{ uid: '-1', name: versionFile.name, status: 'done' as const }] : []}
            >
              <Button icon={<RocketOutlined />}>选择 zip 文件</Button>
            </Upload>
          </Form.Item>
          {busy ? (
            <div style={{ marginBottom: 8 }}>
              <Progress
                percent={uploadPercent()}
                status={progress?.waiting ? 'active' : 'normal'}
                size="small"
              />
              <Paragraph type="secondary" style={{ fontSize: 12, marginBottom: 0 }}>
                {progress?.waiting
                  ? '文件已发送完毕，服务器正在解压并计算文件指纹…'
                  : progress && progress.total > 0
                    ? `正在上传 ${formatBytes(progress.loaded)} / ${formatBytes(progress.total)}`
                    : '正在上传…'}
              </Paragraph>
            </div>
          ) : null}
          <Paragraph type="secondary" style={{ fontSize: 12, marginBottom: 0 }}>
            上传后启动器的「检查更新」会在下次启动时自动比对文件指纹，只下载有变化的文件。
          </Paragraph>
        </Form>
      </Modal>
    </Space>
  );
}
