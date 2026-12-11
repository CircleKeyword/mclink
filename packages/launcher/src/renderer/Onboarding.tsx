import { App as AntApp, Button, Card, Form, Input, Result, Space, Tag, Typography } from 'antd';
import { CloudServerOutlined, LoginOutlined, ReloadOutlined } from '@ant-design/icons';
import { useState } from 'react';
import type { AppState } from '../shared/ipc';
import mclinkLogo from './assets/logo-mclink.svg';

const { Paragraph, Text, Title } = Typography;

export function Onboarding(props: { state: AppState; onState: (state: AppState) => void }): JSX.Element {
  const { message } = AntApp.useApp();
  const [form] = Form.useForm<{ serverUrl: string }>();
  const [busy, setBusy] = useState(false);

  const connect = async (values: { serverUrl: string }) => {
    setBusy(true);
    try {
      const next = await window.mclink.setServer(values.serverUrl);
      props.onState(next);
      if (!next.serverReachable) message.error(next.serverError ?? '无法连接到服务器');
      else message.success(`已连接 ${next.config?.branding.siteName ?? values.serverUrl}`);
    } catch (error) {
      message.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mclink-onboarding">
      <div className="card">
        <Space direction="vertical" size={4} style={{ marginBottom: 24 }}>
          <Tag color="cyan" style={{ width: 'fit-content' }}>
            MCLink 启动器
          </Tag>
          <Title level={3} style={{ margin: '8px 0 0' }}>
            连接你的服务器
          </Title>
          <Paragraph type="secondary" style={{ margin: 0 }}>
            填写服主给你的站点地址（例如 <Text code>https://mc.example.com</Text>）。启动器会自动读取该服务器的名称、整合包与论坛。
          </Paragraph>
        </Space>

        <Form form={form} layout="vertical" onFinish={connect} initialValues={{ serverUrl: props.state.settings.serverUrl ?? '' }}>
          <Form.Item
            name="serverUrl"
            label="服务器地址"
            rules={[{ required: true, message: '请填写服务器地址' }]}
            extra="支持域名或 IP:端口，没有写协议时默认使用 http://"
          >
            <Input size="large" prefix={<CloudServerOutlined />} placeholder="https://mc.example.com" allowClear />
          </Form.Item>
          <Button type="primary" size="large" block loading={busy} htmlType="submit">
            连接服务器
          </Button>
        </Form>

        {props.state.serverError ? (
          <div style={{ marginTop: 20 }}>
            <Result
              status="warning"
              title="连接失败"
              subTitle={props.state.serverError}
              extra={
                <Button icon={<ReloadOutlined />} onClick={() => void connect({ serverUrl: form.getFieldValue('serverUrl') })}>
                  重试
                </Button>
              }
            />
          </div>
        ) : (
          <Paragraph type="secondary" style={{ marginTop: 20, marginBottom: 0, fontSize: 12 }}>
            连不上？确认服务器已启动、地址端口正确，并且部署向导已经完成。
          </Paragraph>
        )}
      </div>
    </div>
  );
}

export function LoginCard(props: {
  state: AppState;
  onState: (state: AppState) => void;
  onBack: () => void;
}): JSX.Element {
  const { message } = AntApp.useApp();
  const [busy, setBusy] = useState(false);
  const brand = props.state.config?.branding;

  const login = async () => {
    setBusy(true);
    try {
      const account = await window.mclink.login();
      const next = await window.mclink.refresh();
      props.onState({ ...next, account });
      message.success(`欢迎回来，${account.user.mcName ?? account.user.username}`);
    } catch (error) {
      message.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mclink-onboarding">
      <Card className="card" style={{ maxWidth: 520 }}>
        <Space direction="vertical" size={8} style={{ width: '100%' }}>
          <div className="mclink-brand" style={{ fontSize: 18 }}>
            <img src={mclinkLogo} alt="MCLink" className="mclink-onboarding-logo" />
            {brand?.launcherName ?? 'MCLink 启动器'}
          </div>
          <Paragraph type="secondary" style={{ marginBottom: 8 }}>
            使用你在 {props.state.config?.branding.siteName ?? '服务器'} 注册的账号登录。登录会在系统浏览器里完成，注册也在同一个页面。
          </Paragraph>
          <Button type="primary" size="large" block icon={<LoginOutlined />} loading={busy} onClick={() => void login()}>
            打开浏览器登录
          </Button>
          <Button type="link" onClick={props.onBack} style={{ paddingInline: 0 }}>
            更换服务器地址
          </Button>
          <Text className="mclink-quiet">
            当前服务器：{props.state.config?.server.publicUrl ?? props.state.settings.serverUrl}
          </Text>
        </Space>
      </Card>
    </div>
  );
}
