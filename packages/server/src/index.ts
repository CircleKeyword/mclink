import { buildApp } from './app.js';
import { getConfig, resolveDataDir } from './config.js';
import { logger } from './lib/logger.js';

interface ListenTarget {
  port: number;
  host: string;
}

function pickTarget(): ListenTarget {
  const config = getConfig();
  const port = Number(process.env.MCLINK_PORT ?? config.server.port ?? 8787);
  const host = process.env.MCLINK_HOST ?? config.server.host ?? '0.0.0.0';
  return { port: Number.isFinite(port) && port > 0 ? port : 8787, host };
}

async function main(): Promise<void> {
  const app = await buildApp();
  const target = pickTarget();
  const explicitPort = Boolean(process.env.MCLINK_PORT);

  let port = target.port;
  let lastError: unknown = null;
  for (let attempt = 0; attempt < (explicitPort ? 1 : 20); attempt += 1) {
    try {
      await app.listen({ port, host: target.host });
      lastError = null;
      break;
    } catch (error) {
      lastError = error;
      if ((error as { code?: string }).code !== 'EADDRINUSE') break;
      logger.warn(`端口 ${port} 已被占用，尝试 ${port + 1}`);
      port += 1;
    }
  }
  if (lastError) throw lastError;

  const config = getConfig();
  const shownHost = target.host === '0.0.0.0' ? '127.0.0.1' : target.host;
  const banner = [
    '',
    '  ███╗   ███╗ ██████╗██╗     ██╗███╗   ██╗██╗  ██╗',
    '  ████╗ ████║██╔════╝██║     ██║████╗  ██║██║ ██╔╝',
    '  ██╔████╔██║██║     ██║     ██║██╔██╗ ██║█████╔╝ ',
    '  ██║╚██╔╝██║██║     ██║     ██║██║╚██╗██║██╔═██╗ ',
    '  ██║ ╚═╝ ██║╚██████╗███████╗██║██║ ╚████║██║  ██╗',
    '  ╚═╝     ╚═╝ ╚═════╝╚══════╝╚═╝╚═╝  ╚═══╝╚═╝  ╚═╝',
    '',
    `  站点      ${config.site.name}`,
    `  启动器    ${config.branding.launcherName}`,
    `  本地地址  http://${shownHost}:${port}`,
    `  数据目录  ${resolveDataDir()}`,
    config.initialized ? '  状态      已初始化' : `  状态      未初始化 → 打开 http://${shownHost}:${port}/setup 完成部署`,
    '',
  ].join('\n');
  // eslint-disable-next-line no-console
  console.log(banner);

  const shutdown = async (signal: string): Promise<void> => {
    logger.info(`收到 ${signal}，正在关闭服务`);
    try {
      await app.close();
    } finally {
      process.exit(0);
    }
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((error) => {
  logger.error('服务启动失败', error);
  process.exit(1);
});
