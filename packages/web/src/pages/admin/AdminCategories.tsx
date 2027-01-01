import { DeleteOutlined, EditOutlined, LockOutlined, PlusOutlined } from '@ant-design/icons';
import {
  App as AntApp,
  Button,
  Card,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Space,
  Switch,
  Table,
  Tag,
  Typography,
} from 'antd';
import { useState } from 'react';
import type { ForumCategory } from '@mclink/shared';
import { api, ApiError } from '../../api';
import { useAsync } from '../../hooks';

const { Text } = Typography;

interface CategoryFormValues {
  slug: string;
  name: string;
  description: string;
  sort: number;
  staffOnly: boolean;
}

export default function AdminCategories() {
  const { message } = AntApp.useApp();
  const categories = useAsync(() => api.categories(), []);
  const [form] = Form.useForm<CategoryFormValues>();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<ForumCategory | null>(null);
  const [saving, setSaving] = useState(false);

  const openCreate = () => {
    setEditing(null);
    form.setFieldsValue({ slug: '', name: '', description: '', sort: 50, staffOnly: false });
    setOpen(true);
  };

  const openEdit = (category: ForumCategory) => {
    setEditing(category);
    form.setFieldsValue({
      slug: category.slug,
      name: category.name,
      description: category.description,
      sort: category.sort,
      staffOnly: category.staffOnly,
    });
    setOpen(true);
  };

  const save = async () => {
    const values = await form.validateFields();
    setSaving(true);
    try {
      if (editing) {
        await api.updateCategory(editing.id, {
          name: values.name.trim(),
          description: values.description.trim(),
          sort: values.sort,
          staffOnly: values.staffOnly,
        });
        message.success('已更新版块');
      } else {
        await api.createCategory({
          slug: values.slug.trim(),
          name: values.name.trim(),
          description: values.description.trim(),
          sort: values.sort,
          staffOnly: values.staffOnly,
        });
        message.success('已创建版块');
      }
      setOpen(false);
      categories.reload();
    } catch (error) {
      message.error(error instanceof ApiError ? error.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const remove = async (category: ForumCategory) => {
    try {
      await api.deleteCategory(category.id);
      message.success('已删除版块');
      categories.reload();
    } catch (error) {
      message.error(error instanceof ApiError ? error.message : '删除失败');
    }
  };

  return (
    <>
      <Card
        title="论坛版块"
        extra={
          <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>
            新建版块
          </Button>
        }
      >
        <Table<ForumCategory>
          rowKey="id"
          loading={categories.loading}
          dataSource={categories.data?.items ?? []}
          pagination={false}
          columns={[
            {
              title: '名称',
              dataIndex: 'name',
              render: (_value, row) => (
                <Space size={6}>
                  <Text strong>{row.name}</Text>
                  <Text type="secondary" code style={{ fontSize: 12 }}>
                    {row.slug}
                  </Text>
                </Space>
              ),
            },
            {
              title: '描述',
              dataIndex: 'description',
              ellipsis: true,
              render: (value: string) => value || <Text type="secondary">—</Text>,
            },
            {
              title: '发帖权限',
              dataIndex: 'staffOnly',
              width: 130,
              render: (staffOnly: boolean) =>
                staffOnly ? (
                  <Tag icon={<LockOutlined />} color="orange">
                    仅管理组发帖
                  </Tag>
                ) : (
                  <Tag color="blue">所有成员</Tag>
                ),
            },
            {
              title: '排序',
              dataIndex: 'sort',
              width: 80,
            },
            {
              title: '主题 / 回复',
              width: 110,
              render: (_value, row) => (
                <Text type="secondary">
                  {row.threadCount} / {row.postCount}
                </Text>
              ),
            },
            {
              title: '操作',
              width: 160,
              render: (_value, row) => (
                <Space size={4}>
                  <Button type="link" size="small" icon={<EditOutlined />} onClick={() => openEdit(row)}>
                    编辑
                  </Button>
                  <Popconfirm
                    title={`确定删除版块「${row.name}」？`}
                    description="该版块下的所有帖子和回复会被一并删除且无法恢复。"
                    onConfirm={() => void remove(row)}
                  >
                    <Button type="link" size="small" danger icon={<DeleteOutlined />}>
                      删除
                    </Button>
                  </Popconfirm>
                </Space>
              ),
            },
          ]}
        />
      </Card>

      <Modal
        title={editing ? `编辑版块：${editing.name}` : '新建论坛版块'}
        open={open}
        onOk={() => void save()}
        onCancel={() => setOpen(false)}
        confirmLoading={saving}
        okText="保存"
        destroyOnClose
      >
        <Form form={form} layout="vertical" requiredMark={false} style={{ marginTop: 12 }}>
          <Form.Item
            name="slug"
            label="标识（slug）"
            rules={[
              { required: true, message: '请填写版块标识' },
              { pattern: /^[a-z0-9][a-z0-9-]{0,47}$/, message: '只能包含小写字母、数字和短横线' },
            ]}
          >
            <Input placeholder="例如 announcements" disabled={Boolean(editing)} />
          </Form.Item>
          <Form.Item name="name" label="名称" rules={[{ required: true, message: '请填写版块名称' }]}>
            <Input placeholder="例如 服务器公告" maxLength={40} />
          </Form.Item>
          <Form.Item name="description" label="描述">
            <Input placeholder="简短说明版块用途" maxLength={200} />
          </Form.Item>
          <Form.Item name="sort" label="排序（越小越靠前）" rules={[{ required: true, message: '请填写排序值' }]}>
            <InputNumber min={0} max={9999} style={{ width: 160 }} />
          </Form.Item>
          <Form.Item
            name="staffOnly"
            label="仅管理员和版主可发帖"
            valuePropName="checked"
            extra="开启后普通成员仍可阅读和回复未锁定的主题，但不能发布新主题。"
          >
            <Switch />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}
