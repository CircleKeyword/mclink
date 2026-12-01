import {
  App as AntApp,
  Button,
  Card,
  Collapse,
  Empty,
  Progress,
  Space,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import {
  CloudDownloadOutlined,
  FolderOpenOutlined,
  PlayCircleFilled,
  ReloadOutlined,
  SettingOutlined,
  SyncOutlined,
} from '@ant-design/icons';
import { useEffect, useRef, useState } from 'react';
import type { AppState, LaunchProgress, LocalPackState, SyncProgress } from '../shared/ipc';
import { cleanError } from './errors';

const { Paragraph, Text, Title } = Typography;

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let index = 0;
  let value = bytes;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  return `${value.toFixed(value >= 10 || index === 0 ? 0 : 1)} ${units[index]}`;
}

export function PackPanel(props: {
  state: AppState;
  localPacks: LocalPackState[];
  onLocalPacks: (packs: LocalPackState[]) => void;
  onSettings: () => void;
  onReload: () => void;
}): JSX.Element {
  const { message } = AntApp.useApp();
  const [syncing, setSyncing] = useState<string | null>(null);
  const [progress, setProgress] = useState<SyncProgress | null>(null);
  const [launching, setLaunching] = useState<string | null>(null);
  const [launchProgress, setLaunchProgress] = useState<LaunchProgress | null>(null);
  const [logs, setLogs] = useState<string[]>([]);
  const logRef = useRef<HTMLDivElement | null>(null);
  const [selected, setSelected] = useState<string | null>(null);

  useEffect(() => {
    const offSync = window.mclink.onSyncProgress((next) => {
      setProgress(next);
      if (next.phase === 'done') setSyncing(null);
      if (next.phase === 'error') setSyncing(null);
    });
    const offLaunch = window.mclink.onLaunchProgress((next) => {
      setLaunchProgress(next);
      if (next.phase === 'running' || next.phase === 'exit' || next.phase === 'error') setLaunching(null);
    });
    const offLog = window.mclink.onGameLog((line) => {
      setLogs((current) => [...current.slice(-600), line]);
    });
    return () => {
      offSync();
      offLaunch();
      offLog();
    };
  }, []);

  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [logs]);

  const packs = props.state.config?.packs ?? [];
  const localBySlug = new Map(props.localPacks.map((item) => [item.slug, item]));

  const sync = async (slug: string) => {
    setSyncing(slug);
    setSelected(slug);
    setProgress(null);
    try {
      const result = await window.mclink.syncPack(slug);
      message.success(`整合包 ${slug} 已同步到 ${result.version}（下载 ${result.downloaded} / 删除 ${result.removed}）`);
      props.onLocalPacks(await window.mclink.listLocalPacks());
    } catch (error) {
      message.error(cleanError(error));
      setProgress((current) => (current ? { ...current, phase: 'error' } : null));
    } finally {
      setSyncing(null);
    }
  };

  const launch = async (slug: string) => {
    setLaunching(slug);
    setSelected(slug);
    setLogs([]);
    try {
      const { pid } = await window.mclink.launch(slug);
      message.success(`游戏进程已启动（PID ${pid}）`);
    } catch (error) {
      message.error(cleanError(error));
      setLaunching(null);
      setLaunchProgress({ phase: 'error', percent: 0, message: cleanError(error) });
    }
  };

  const percent = progress
    ? Math.min(
        100,
        Math.round(
          (progress.bytesTotal > 0
            ? progress.bytesDone / progress.bytesTotal
            : progress.current / Math.max(progress.total, 1)) * 100,
        ),
      )
    : 0;

  return (
    <div className="mclink-side">
      <Card
        size="small"
        title={<span>整合包</span>}
        extra={
          <Space>
            <Tooltip title="刷新服务器信息">
              <Button size="small" type="text" icon={<ReloadOutlined />} onClick={props.onReload} />
            </Tooltip>
            <Tooltip title="启动器设置">
              <Button size="small" type="text" icon={<SettingOutlined />} onClick={props.onSettings} />
            </Tooltip>
          </Space>
        }
      >
        {packs.length === 0 ? (
          <Empty description="服务器还没有发布整合包" />
        ) : (
          <div className="mclink-pack-list">
            {packs.map((pack) => {
              const local = localBySlug.get(pack.slug);
              const upToDate = local?.version === pack.latestVersion;
              const busy = syncing === pack.slug;
              const active = selected === pack.slug;
              return (
                <div key={pack.slug} className={`mclink-pack-row${active ? ' is-active' : ''}`}>
                  <div className="meta">
                    <div className="title">
                      {pack.name}
                      <Tag color="cyan" style={{ marginInlineEnd: 0 }}>
                        {pack.loader.type}
                      </Tag>
                      {local ? (
                        <Tag color={upToDate ? 'green' : 'orange'}>
                          {local.version}
                          {upToDate ? '' : ' → ' + pack.latestVersion}
                        </Tag>
                      ) : (
                        <Tag>未安装</Tag>
                      )}
                    </div>
                    <div className="desc">{pack.description || '服主没有填写简介'}</div>
                    <Text className="mclink-quiet">
                      MC {pack.minecraft} · Java {pack.javaMajor} · {pack.fileCount} 个文件 · {formatBytes(pack.totalSize)}
                    </Text>
                  </div>
                  <Space direction="vertical" size={6} align="end">
                    <Button
                      size="small"
                      type={upToDate ? 'default' : 'primary'}
                      icon={busy ? <SyncOutlined spin /> : <CloudDownloadOutlined />}
                      loading={busy}
                      disabled={!!syncing && !busy}
                      onClick={() => void sync(pack.slug)}
                    >
                      {local ? (upToDate ? '重新校验' : '更新') : '下载'}
                    </Button>
                    <Button
                      size="small"
                      icon={<PlayCircleFilled />}
                      type="primary"
                      ghost
                      loading={launching === pack.slug}
                      disabled={!upToDate || !!launching}
                      onClick={() => void launch(pack.slug)}
                    >
                      启动游戏
                    </Button>
                  </Space>
                </div>
              );
            })}
          </div>
        )}

        {syncing && progress ? (
          <div style={{ marginTop: 14 }}>
            <Progress percent={percent} size="small" status={progress.phase === 'error' ? 'exception' : 'active'} />
            <Text className="mclink-quiet">
              {progress.message}
              {progress.fileName ? ` · ${progress.fileName}` : ''}
              {progress.bytesTotal > 0 ? ` · ${formatBytes(progress.bytesDone)} / ${formatBytes(progress.bytesTotal)}` : ''}
            </Text>
          </div>
        ) : null}
      </Card>

      {launchProgress ? (
        <Card size="small" title="启动状态">
          <Space direction="vertical" style={{ width: '100%' }} size={8}>
            <Progress
              percent={launchProgress.percent}
              size="small"
              status={launchProgress.phase === 'error' ? 'exception' : launchProgress.phase === 'running' ? 'success' : 'active'}
            />
            <Text type={launchProgress.phase === 'error' ? 'danger' : 'secondary'}>{launchProgress.message}</Text>
            <Space>
              <Button size="small" icon={<FolderOpenOutlined />} onClick={() => void window.mclink.openPath(props.state.settings.installDir)}>
                打开安装目录
              </Button>
              {launchProgress.phase === 'running' ? (
                <Text className="mclink-quiet">游戏运行中，可以最小化启动器继续玩</Text>
              ) : null}
            </Space>
          </Space>
        </Card>
      ) : null}

      <Collapse
        size="small"
        items={[
          {
            key: 'log',
            label: `游戏日志${logs.length > 0 ? `（${logs.length} 行）` : ''}`,
            children: (
              <div className="mclink-log" ref={logRef}>
                {logs.length === 0 ? '启动游戏后这里会显示控制台输出。' : logs.join('')}
              </div>
            ),
          },
        ]}
      />

      <Card size="small" title="账号">
        <Space direction="vertical" size={2}>
          <Text strong>{props.state.account?.user.mcName ?? props.state.account?.user.username}</Text>
          <Text className="mclink-quiet">
            游戏 UUID：{props.state.account?.user.mcUuid}
          </Text>
          <Text className="mclink-quiet">整合包目录：{props.state.settings.installDir}</Text>
        </Space>
      </Card>
    </div>
  );
}
