import { App as AntApp, Button, Drawer, Form, Input, InputNumber, Select, Space, Switch, Tag, Typography } from 'antd';
import { FolderOpenOutlined, ReloadOutlined, ThunderboltOutlined } from '@ant-design/icons';
import { useEffect, useState } from 'react';
import type { AppState, JavaInfo, LauncherSettings } from '../shared/ipc';

const { Text } = Typography;

export function SettingsDrawer(props: {
  open: boolean;
  state: AppState;
  onClose: () => void;
  onState: (state: AppState) => void;
}): JSX.Element {
  const { message } = AntApp.useApp();
  const [form] = Form.useForm<LauncherSettings & { serverUrl: string }>();
  const [java, setJava] = useState<JavaInfo | null>(null);
  const [javaList, setJavaList] = useState<JavaInfo[]>([]);
  const currentJavaPath = Form.useWatch('javaPath', form);
  const [detecting, setDetecting] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!props.open) return;
    form.setFieldsValue({ ...props.state.settings, serverUrl: props.state.settings.serverUrl ?? '' });
    void window.mclink.detectJava(props.state.settings.javaPath ?? undefined).then(setJava);
    void window.mclink.listJava().then(setJavaList);
  }, [props.open, props.state.settings, form]);

  const detect = async () => {
    setDetecting(true);
    try {
      const explicit = form.getFieldValue('javaPath') as string | null;
      const [info, list] = await Promise.all([
        window.mclink.detectJava(explicit || undefined),
        window.mclink.listJava(),
      ]);
      setJava(info);
      setJavaList(list);
      if (info) {
        message.success(
          explicit
            ? `找到 Java ${info.major}（${info.version}）`
            : `共检测到 ${list.length} 个 Java，默认使用 Java ${info.major}（${info.version}）`,
        );
      }
      else message.warning('没有找到可用的 Java，请手动指定 java 可执行文件');
    } finally {
      setDetecting(false);
    }
  };

  const save = async () => {
    const values = await form.validateFields();
    setSaving(true);
    try {
      let state = props.state;
      const serverChanged = (values.serverUrl ?? '') !== (props.state.settings.serverUrl ?? '');
      if (serverChanged && values.serverUrl) {
        state = await window.mclink.setServer(values.serverUrl);
      }
      const patch: Partial<LauncherSettings> = {
        installDir: values.installDir,
        maxMemoryMb: values.maxMemoryMb,
        minMemoryMb: values.minMemoryMb,
        javaPath: values.javaPath || null,
        minimizeOnLaunch: values.minimizeOnLaunch,
      };
      state = await window.mclink.saveSettings(patch);
      props.onState(state);
      message.success('设置已保存');
      props.onClose();
    } catch (error) {
      message.error(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Drawer
      title="启动器设置"
      width={460}
      open={props.open}
      onClose={props.onClose}
      extra={
        <Space>
          <Button onClick={props.onClose}>取消</Button>
          <Button type="primary" loading={saving} onClick={() => void save()}>
            保存
          </Button>
        </Space>
      }
    >
      <Form form={form} layout="vertical" initialValues={props.state.settings}>
        <Form.Item
          name="serverUrl"
          label="服务器地址"
          rules={[{ required: true, message: '请填写服务器地址' }]}
          extra="修改后启动器会重新读取该服务器的整合包与论坛"
        >
          <Input placeholder="https://mc.example.com" />
        </Form.Item>

        <Form.Item label="安装目录" required extra="整合包、游戏文件与 Java 运行环境都会放在这里">
          <Space.Compact style={{ width: '100%' }}>
            <Form.Item name="installDir" noStyle rules={[{ required: true, message: '请选择安装目录' }]}>
              <Input readOnly />
            </Form.Item>
            <Button
              icon={<FolderOpenOutlined />}
              onClick={async () => {
                const picked = await window.mclink.pickDirectory();
                if (picked) form.setFieldValue('installDir', picked);
              }}
            >
              选择
            </Button>
          </Space.Compact>
        </Form.Item>

        <Space align="start" size={12} style={{ width: '100%' }}>
          <Form.Item name="minMemoryMb" label="最小内存 (MB)" style={{ flex: 1 }}>
            <InputNumber min={512} max={32768} step={512} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="maxMemoryMb" label="最大内存 (MB)" style={{ flex: 1 }}>
            <InputNumber min={1024} max={65536} step={512} style={{ width: '100%' }} />
          </Form.Item>
        </Space>

        <Form.Item label="Java 路径" extra="留空则自动查找；整合包会按需要的 Java 大版本自动挑一个">
          <Space.Compact style={{ width: '100%' }}>
            <Form.Item name="javaPath" noStyle>
              <Input placeholder="自动检测" allowClear />
            </Form.Item>
            <Button icon={<ThunderboltOutlined />} loading={detecting} onClick={() => void detect()}>
              检测
            </Button>
            <Button
              icon={<FolderOpenOutlined />}
              onClick={async () => {
                const picked = await window.mclink.pickFile();
                if (picked) {
                  form.setFieldValue('javaPath', picked);
                  const info = await window.mclink.detectJava(picked);
                  setJava(info);
                }
              }}
            />
          </Space.Compact>
          {javaList.length > 0 && (
            <Select
              style={{ width: '100%', marginTop: 8 }}
              placeholder="从已检测到的 Java 中选择"
              value={
                currentJavaPath
                  ? javaList.some((item) => item.path === currentJavaPath)
                    ? currentJavaPath
                    : undefined
                  : ''
              }
              onChange={async (value: string) => {
                if (!value) {
                  form.setFieldValue('javaPath', null);
                  const info = await window.mclink.detectJava();
                  setJava(info);
                  return;
                }
                form.setFieldValue('javaPath', value);
                const picked = javaList.find((item) => item.path === value) ?? null;
                setJava(picked ?? (await window.mclink.detectJava(value)));
              }}
              options={[
                { value: '', label: '自动检测（按整合包要求自动挑选）' },
                ...javaList.map((item) => ({
                  value: item.path,
                  label: `Java ${item.major} · ${item.version}（${item.path}）`,
                })),
              ]}
            />
          )}
          <div style={{ marginTop: 8 }}>
            {java ? (
              <Tag color="green" title={java.path}>
                {currentJavaPath ? '已选择' : '默认'} Java {java.major} · {java.version}
              </Tag>
            ) : (
              <Text className="mclink-quiet">尚未检测到 Java</Text>
            )}
          </div>
        </Form.Item>

        <Form.Item name="minimizeOnLaunch" label="启动游戏后最小化启动器" valuePropName="checked">
          <Switch />
        </Form.Item>

        <Form.Item label="账号">
          <Space direction="vertical" size={4}>
            <Text>
              {props.state.account?.user.mcName}（{props.state.account?.user.username}）
            </Text>
            <Button
              size="small"
              danger
              onClick={async () => {
                const next = await window.mclink.logout();
                props.onState(next);
                message.success('已退出登录');
              }}
            >
              退出登录
            </Button>
          </Space>
        </Form.Item>

        <Form.Item label="客户端信息">
          <Text className="mclink-quiet">
            {props.state.launcherVersion} · {props.state.platform}
            <br />
            {props.state.config?.branding.siteName}
          </Text>
        </Form.Item>
      </Form>
    </Drawer>
  );
}
