import { CopyOutlined, CloudServerOutlined, ReloadOutlined } from '@ant-design/icons';
import { App as AntApp, Alert, Button, Card, Descriptions, Space, Tabs, Tag, Typography } from 'antd';
import { api } from '../../api';
import { useAsync } from '../../hooks';
import { useSession } from '../../session';

const { Text, Paragraph } = Typography;

const systemdUnit = `[Unit]
Description=MCLink server
After=network.target

[Service]
Type=simple
WorkingDirectory=/opt/mclink
Environment=NODE_ENV=production
Environment=MCLINK_DATA_DIR=/opt/mclink/data
ExecStart=/usr/bin/node packages/server/dist/index.js
Restart=always
RestartSec=5
User=mclink
Group=mclink

[Install]
WantedBy=multi-user.target`;

const composeSnippet = `services:
  mclink:
    image: ghcr.io/your-name/mclink:latest
    restart: unless-stopped
    ports:
      - "8787:8787"
    environment:
      MCLINK_DATA_DIR: /data
      MCLINK_PUBLIC_URL: https://mc.example.com
    volumes:
      - ./data:/data`;

const nginxSnippet = `server {
  listen 80;
  server_name mc.example.com;

  client_max_body_size 2g;   # 整合包上传

  location / {
    proxy_pass http://127.0.0.1:8787;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
  }
}`;

const serverSnippet = `# server.properties（Paper / Spigot）
online-mode=false
# 保持关闭：玩家身份由 MCLink 的 Yggdrasil 认证服务器负责

# 启动脚本里挂上 authlib-injector，让服务端也认这套认证
java -javaagent:authlib-injector.jar=https://mc.example.com/api/yggdrasil \\
     -jar paper-1.20.1.jar nogui`;

const pluginSnippet = `# plugins/MCLink/config.yml
api-url: "https://mc.example.com"
server-key: "在「部署与接入」页面复制服务器密钥"
kick-message: |
  &c你还不是本服的注册玩家
  &7请打开 &bhttps://mc.example.com &7注册账号
  &7注册后使用 MCLink 启动器进入游戏`;

export default function AdminDeploy() {
  const { message } = AntApp.useApp();
  const { config } = useSession();
  const deployment = useAsync(() => api.adminDeployment(), []);
  const data = deployment.data;
  const publicUrl = data?.publicUrl ?? config?.server.publicUrl ?? 'https://mc.example.com';

  const copy = (text: string) => {
    void navigator.clipboard?.writeText(text);
    message.success('已复制到剪贴板');
  };

  const block = (title: string, code: string) => (
    <Card
      size="small"
      title={title}
      extra={
        <Button size="small" icon={<CopyOutlined />} onClick={() => copy(code)}>
          复制
        </Button>
      }
    >
      <div className="mclink-code-block">{code}</div>
    </Card>
  );

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <Card
        title={
          <Space>
            <CloudServerOutlined />
            部署与接入
          </Space>
        }
        extra={
          <Button icon={<ReloadOutlined />} onClick={deployment.reload} loading={deployment.loading}>
            刷新
          </Button>
        }
      >
        <Descriptions
          bordered
          size="small"
          column={{ xs: 1, md: 2 }}
          labelStyle={{ whiteSpace: 'nowrap', width: 120 }}
          contentStyle={{ wordBreak: 'break-all' }}
        >
          <Descriptions.Item label="站点公开地址">{data?.publicUrl ?? '-'}</Descriptions.Item>
          <Descriptions.Item label="启动器名称">
            {data?.launcherName ?? '-'}
            {data?.launcherName ? <Tag color="blue" style={{ marginLeft: 8 }}>来自服务器地址</Tag> : null}
          </Descriptions.Item>
          <Descriptions.Item label="监听地址">
            {data ? `${data.host}:${data.port}` : '-'}
          </Descriptions.Item>
          <Descriptions.Item label="数据目录">
            <Text code>{data?.dataDir ?? '-'}</Text>
          </Descriptions.Item>
          <Descriptions.Item label="上传临时目录">
            <Text code>{data?.uploadsDir ?? '-'}</Text>
          </Descriptions.Item>
          <Descriptions.Item label="前端资源">
            <Text code>{data?.webDist ?? '未构建（pnpm build）'}</Text>
          </Descriptions.Item>
          <Descriptions.Item label="运行环境">
            {data ? `Node ${data.node} · ${data.platform}` : '-'}
          </Descriptions.Item>
          <Descriptions.Item label="进程">
            {data ? `PID ${data.pid} · 已运行 ${Math.floor(data.uptimeSeconds / 60)} 分钟` : '-'}
          </Descriptions.Item>
          <Descriptions.Item label="服务器密钥" span={2}>
            <Space>
              <Text code>{data?.serverKeyMasked ?? '-'}</Text>
              <Text type="secondary" style={{ fontSize: 12 }}>
                插件用它调用 <Text code>/api/mc/verify</Text>；完整密钥见数据目录下 config.json 的 secrets.serverKey
              </Text>
            </Space>
          </Descriptions.Item>
        </Descriptions>

        <Alert
          type="warning"
          showIcon
          style={{ marginTop: 16 }}
          message="备份提示"
          description="所有数据都在数据目录里：config.json（站点配置与密钥）、mclink.db（用户、论坛、整合包索引）、packs/（整合包文件）。定期打包整个目录即可完整备份。"
        />
      </Card>

      <Card title="接入配置示例">
        <Tabs
          items={[
            {
              key: 'server',
              label: 'Minecraft 服务端',
              children: (
                <Space direction="vertical" size={12} style={{ width: '100%' }}>
                  <Paragraph type="secondary" style={{ marginBottom: 0 }}>
                    服务端使用 authlib-injector 指向本服务的 Yggdrasil 接口，<Text strong>必须关闭 online-mode</Text>
                    ，否则 Mojang 会拒绝外部认证。
                  </Paragraph>
                  {block('server.properties 与启动命令', serverSnippet.replace(/https:\/\/mc\.example\.com/g, publicUrl))}
                </Space>
              ),
            },
            {
              key: 'plugin',
              label: 'MCLink 插件',
              children: (
                <Space direction="vertical" size={12} style={{ width: '100%' }}>
                  <Paragraph type="secondary" style={{ marginBottom: 0 }}>
                    插件在玩家登录阶段向本服务查询是否注册：未注册的玩家会收到注册提示并被踢出；已注册玩家则使用
                    Yggdrasil 身份正常进入。
                  </Paragraph>
                  {block('plugins/MCLink/config.yml', pluginSnippet.replace(/https:\/\/mc\.example\.com/g, publicUrl))}
                </Space>
              ),
            },
            {
              key: 'systemd',
              label: 'Linux (systemd)',
              children: block('mclink.service', systemdUnit),
            },
            {
              key: 'docker',
              label: 'Docker Compose',
              children: block('docker-compose.yml', composeSnippet.replace(/https:\/\/mc\.example\.com/g, publicUrl)),
            },
            {
              key: 'nginx',
              label: 'Nginx 反向代理',
              children: block('nginx site config', nginxSnippet.replace(/mc\.example\.com/g, safeHost(publicUrl))),
            },
          ]}
        />
      </Card>

      <Card title="自检命令">
        <div className="mclink-code-block">{`# 站点是否就绪
curl ${publicUrl}/api/health

# 公开配置（启动器用它取名字与整合包列表）
curl ${publicUrl}/api/public/config

# Yggdrasil 元信息（authlib-injector 的探测入口）
curl ${publicUrl}/api/yggdrasil

# 插件侧校验一个玩家是否注册（需要服务器密钥）
curl -X POST ${publicUrl}/api/mc/verify \\
  -H "x-server-key: <服务器密钥>" \\
  -H "content-type: application/json" \\
  -d '{"username":"Steve"}'`}</div>
      </Card>
    </Space>
  );
}

function safeHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return 'mc.example.com';
  }
}
