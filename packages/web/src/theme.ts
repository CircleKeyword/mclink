import type { Branding } from '@mclink/shared';
import type { ThemeConfig } from 'antd';

export function antdTheme(branding: Branding | null | undefined): ThemeConfig {
  const primary = branding?.themeColor && /^#[0-9a-fA-F]{6}$/.test(branding.themeColor) ? branding.themeColor : '#1677ff';
  return {
    token: {
      colorPrimary: primary,
      borderRadius: 8,
      fontFamily:
        "'Segoe UI', 'PingFang SC', 'Microsoft YaHei', 'Noto Sans SC', system-ui, -apple-system, sans-serif",
    },
    components: {
      Layout: {
        headerBg: '#ffffff',
        bodyBg: '#f5f7fa',
        headerHeight: 64,
        headerPadding: '0 24px',
      },
      Card: { borderRadiusLG: 12 },
      Table: { headerBg: '#fafafa' },
    },
  };
}

export function brandText(branding: Branding | null | undefined, siteName?: string): string {
  return branding?.siteName || siteName || 'MCLink';
}

export function relativeTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const time = new Date(iso).getTime();
  if (Number.isNaN(time)) return '';
  const diff = Date.now() - time;
  const minute = 60_000;
  const hour = 3_600_000;
  const day = 86_400_000;
  if (diff < minute) return '刚刚';
  if (diff < hour) return `${Math.floor(diff / minute)} 分钟前`;
  if (diff < day) return `${Math.floor(diff / hour)} 小时前`;
  if (diff < day * 30) return `${Math.floor(diff / day)} 天前`;
  return new Date(iso).toLocaleDateString('zh-CN');
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** index;
  return `${value >= 100 || index === 0 ? Math.round(value) : value.toFixed(1)} ${units[index]}`;
}
