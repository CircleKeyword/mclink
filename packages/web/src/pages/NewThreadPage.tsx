import { Alert, App as AntApp, Button, Card, Form, Input, Select, Space, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api, ApiError } from '../api';
import { useAsync } from '../hooks';
import { useSession } from '../session';

const { Title, Text } = Typography;

interface NewThreadForm {
  categoryId: number;
  title: string;
  content: string;
}

export default function NewThreadPage() {
  const { message } = AntApp.useApp();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { isStaff } = useSession();
  const categories = useAsync(() => api.categories(), []);
  const [form] = Form.useForm<NewThreadForm>();
  const [loading, setLoading] = useState(false);

  const requestedSlug = searchParams.get('category');

  useEffect(() => {
    const items = categories.data?.items;
    if (!items || form.getFieldValue('categoryId')) return;
    if (requestedSlug) {
      const matched = items.find((item) => item.slug === requestedSlug && (!item.staffOnly || isStaff));
      if (matched) {
        form.setFieldValue('categoryId', matched.id);
        return;
      }
    }
    const firstWritable = items.find((item) => !item.staffOnly || isStaff);
    if (firstWritable && !requestedSlug) {
      form.setFieldValue('categoryId', firstWritable.id);
    }
  }, [categories.data, requestedSlug, isStaff, form]);

  const onFinish = async (values: NewThreadForm) => {
    setLoading(true);
    try {
      const detail = await api.createThread({
        categoryId: values.categoryId,
        title: values.title.trim(),
        content: values.content.trim(),
      });
      message.success('发布成功');
      navigate(`/forum/t/${detail.thread.id}`, { replace: true });
    } catch (error) {
      message.error(error instanceof ApiError ? error.message : '发布失败');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Card style={{ maxWidth: 880, margin: '0 auto' }}>
      <Space direction="vertical" size={2} style={{ marginBottom: 20 }}>
        <Title level={4} style={{ margin: 0 }}>
          发表新主题
        </Title>
        <Text type="secondary">正文支持 Markdown。发帖前请先看版块规则，避免重复提问。</Text>
      </Space>
      {categories.error ? (
        <Alert
          type="error"
          showIcon
          style={{ marginBottom: 16 }}
          message="加载版块列表失败"
          description={(categories.error as Error).message}
        />
      ) : null}
      <Form form={form} layout="vertical" onFinish={onFinish} requiredMark={false}>
        <Form.Item name="categoryId" label="版块" rules={[{ required: true, message: '请选择版块' }]}>
          <Select
            placeholder="选择要发布到的版块"
            loading={categories.loading}
            options={(categories.data?.items ?? []).map((item) => {
              const lockedForUser = item.staffOnly && !isStaff;
              return {
                value: item.id,
                disabled: lockedForUser,
                label: `${item.name}${lockedForUser ? '（仅管理组可发帖）' : ''}${item.description ? ` · ${item.description}` : ''}`,
              };
            })}
          />
        </Form.Item>
        <Form.Item
          name="title"
          label="标题"
          rules={[
            { required: true, message: '请填写标题' },
            { min: 2, message: '标题太短' },
            { max: 120, message: '标题最多 120 个字符' },
          ]}
        >
          <Input placeholder="一句话说清问题或主题" showCount maxLength={120} />
        </Form.Item>
        <Form.Item
          name="content"
          label="正文"
          rules={[
            { required: true, message: '正文不能为空' },
            { min: 2, message: '多写一点吧' },
            { max: 20000, message: '正文太长了' },
          ]}
        >
          <Input.TextArea rows={12} showCount maxLength={20000} placeholder="支持 Markdown 语法" />
        </Form.Item>
        <Space>
          <Button type="primary" htmlType="submit" loading={loading}>
            发布
          </Button>
          <Button onClick={() => navigate(-1)}>取消</Button>
        </Space>
      </Form>
    </Card>
  );
}
