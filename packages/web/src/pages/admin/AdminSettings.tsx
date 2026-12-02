import { SaveOutlined, UndoOutlined } from '@ant-design/icons';
import {
  Alert,
  App as AntApp,
  Button,
  Card,
  Col,
  ColorPicker,
  Form,
  Input,
  InputNumber,
  Row,
  Select,
  Space,
  Switch,
  Typography,
} from 'antd';
import { useEffect, useState } from 'react';
import { api, ApiError, type SiteSettings } from '../../api';
import { useAsync } from '../../hooks';
import { useSession } from '../../session';

const { Text, Paragraph } = Typography;

export default function AdminSettings() {
  const { message } = AntApp.useApp();
  const { reloadConfig } = useSession();
  const settings = useAsync(() => api.adminSettings(), []);
  const [form] = Form.useForm<SiteSettings>();
  const [saving, setSaving] = useState(false);
  const passConfigured = Form.useWatch(['mail', 'passConfigured'], form);

  useEffect(() => {
    if (settings.data) form.setFieldsValue(settings.data.settings);
  }, [settings.data, form]);

  const save = async () => {
    const values = await form.validateFields();
    setSaving(true);
    try {
      const result = await api.adminSaveSettings(values);
      form.setFieldsValue(result.settings);
      await reloadConfig();
      message.success('设置已保存，站点与启动器品牌立即生效');
    } catch (error) {
      message.error(error instanceof ApiError ? error.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <Card
        title="站点设置"
        extra={
          <Space>
            <Button
              icon={<UndoOutlined />}
              onClick={() => {
                if (settings.data) form.setFieldsValue(settings.data.settings);
              }}
            >
              重置
            </Button>
            <Button type="primary" icon={<SaveOutlined />} loading={saving} onClick={() => void save()}>
              保存
            </Button>
          </Space>
        }
        loading={settings.loading && !settings.data}
      >
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 20 }}
          message="站点名称与启动器名称都在这里修改"
          description="启动器名称留空时，会根据「站点公开地址」的域名自动生成，例如 mc.example.com 启动器。修改后玩家重新打开启动器即可看到新名字。"
        />

        <Form form={form} layout="vertical" requiredMark={false}>
          <Row gutter={16}>
            <Col xs={24} md={12}>
              <Form.Item
                name="siteName"
                label="网站名称"
                rules={[{ required: true, message: '请填写网站名称' }, { max: 40 }]}
              >
                <Input />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item
                name="launcherName"
                label="启动器名称"
                tooltip="留空则自动根据服务器地址生成"
                rules={[{ max: 40 }]}
              >
                <Input placeholder="留空自动生成" />
              </Form.Item>
            </Col>
          </Row>

          <Form.Item name="description" label="站点简介">
            <Input.TextArea rows={2} maxLength={200} showCount />
          </Form.Item>

          <Row gutter={16}>
            <Col xs={24} md={12}>
              <Form.Item
                name="publicUrl"
                label="站点公开地址"
                tooltip="玩家访问的完整地址，必须是域名或公网 IP，用于 authlib-injector 认证"
                rules={[{ required: true, type: 'url', message: '需要 http(s):// 开头的完整地址' }]}
              >
                <Input />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item name="logoUrl" label="Logo 地址（可选）">
                <Input placeholder="https://example.com/logo.png" />
              </Form.Item>
            </Col>
          </Row>

          <Row gutter={16}>
            <Col xs={24} md={8}>
              <Form.Item name="mcHost" label="服务器地址" rules={[{ required: true, message: '请填写服务器地址' }]}>
                <Input />
              </Form.Item>
            </Col>
            <Col xs={24} md={8}>
              <Form.Item name="mcPort" label="端口" rules={[{ required: true }]}>
                <InputNumber min={1} max={65535} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col xs={24} md={8}>
              <Form.Item name="mcVersion" label="游戏版本">
                <Input placeholder="1.20.1" />
              </Form.Item>
            </Col>
          </Row>

          <Form.Item name="themeColor" label="主题色" getValueFromEvent={(value) => value.toHexString()}>
            <ColorPicker presets={[{ label: '推荐', colors: ['#1677ff', '#722ed1', '#13c2c2', '#52c41a', '#fa8c16', '#eb2f96'] }]} showText />
          </Form.Item>

          <Form.Item name="allowRegistration" label="开放注册" valuePropName="checked">
            <Switch checkedChildren="开放" unCheckedChildren="关闭" />
          </Form.Item>

          <Card size="small" title="邮件服务（注册邮箱验证码）" style={{ marginBottom: 16 }}>
            <Paragraph type="secondary" style={{ fontSize: 12, marginTop: 0 }}>
              注册时必须绑定邮箱并由本站发送 6 位验证码。填好 SMTP 发信信息并「启用」后，注册页的「发送验证码」才会生效。
              常见配置：QQ 邮箱 host=smtp.qq.com、SSL 端口 465、账号=你的 QQ 邮箱、授权码到邮箱设置里生成；163 邮箱 host=smtp.163.com；Gmail host=smtp.gmail.com。
            </Paragraph>
            <Row gutter={16}>
              <Col xs={24} md={6}>
                <Form.Item name={['mail', 'enabled']} label="启用邮件验证" valuePropName="checked">
                  <Switch checkedChildren="启用" unCheckedChildren="停用" />
                </Form.Item>
              </Col>
              <Col xs={24} md={9}>
                <Form.Item name={['mail', 'host']} label="SMTP 主机">
                  <Input placeholder="smtp.qq.com" />
                </Form.Item>
              </Col>
              <Col xs={24} md={4}>
                <Form.Item name={['mail', 'port']} label="端口" rules={[{ required: true, message: '端口' }]}>
                  <InputNumber min={1} max={65535} style={{ width: '100%' }} />
                </Form.Item>
              </Col>
              <Col xs={24} md={5}>
                <Form.Item name={['mail', 'secure']} label="加密方式">
                  <Select
                    options={[
                      { value: true, label: 'SSL（465）' },
                      { value: false, label: 'STARTTLS（587）' },
                    ]}
                  />
                </Form.Item>
              </Col>
            </Row>
            <Row gutter={16}>
              <Col xs={24} md={8}>
                <Form.Item name={['mail', 'user']} label="发信账号">
                  <Input placeholder="通常为完整邮箱" />
                </Form.Item>
              </Col>
              <Col xs={24} md={8}>
                <Form.Item name={['mail', 'pass']} label="授权码 / 密码">
                  <Input.Password placeholder={passConfigured ? '已配置，留空则不修改' : 'SMTP 授权码'} autoComplete="new-password" />
                </Form.Item>
              </Col>
              <Col xs={24} md={8}>
                <Form.Item name={['mail', 'from']} label="发件人地址（可选）">
                  <Input placeholder="留空则用发信账号" />
                </Form.Item>
              </Col>
            </Row>
          </Card>

          <Card size="small" title="启动器下载" style={{ marginBottom: 16 }}>
            <Row gutter={16}>
              <Col xs={24} md={8}>
                <Form.Item name="launcherLatestVersion" label="启动器版本号">
                  <Input placeholder="0.1.0" />
                </Form.Item>
              </Col>
              <Col xs={24} md={8}>
                <Form.Item name="downloadWindows" label="Windows 下载地址">
                  <Input placeholder="https://example.com/mclink-setup.exe" />
                </Form.Item>
              </Col>
              <Col xs={24} md={8}>
                <Form.Item name="downloadLinux" label="Linux 下载地址">
                  <Input placeholder="https://example.com/mclink.AppImage" />
                </Form.Item>
              </Col>
            </Row>
            <Paragraph type="secondary" style={{ fontSize: 12, marginBottom: 0 }}>
              这里填的是启动器的公开下载链接（例如 GitHub Releases 的直链），首页与整合包页面会自动展示对应平台的按钮。
            </Paragraph>
          </Card>

          <Space>
            <Button type="primary" icon={<SaveOutlined />} loading={saving} onClick={() => void save()}>
              保存设置
            </Button>
            <Text type="secondary" style={{ fontSize: 12 }}>
              设置写入数据目录下的 config.json，建议改动后备份该文件。
            </Text>
          </Space>
        </Form>
      </Card>
    </Space>
  );
}
