import { createHash, randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { shell } from 'electron';
import type { AddressInfo } from 'node:net';
import { logEvent } from './log.js';

function base64Url(buffer: Buffer): string {
  return buffer.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export interface PkcePair {
  verifier: string;
  challenge: string;
}

export function createPkcePair(): PkcePair {
  const verifier = base64Url(randomBytes(32));
  const challenge = base64Url(createHash('sha256').update(verifier).digest());
  return { verifier, challenge };
}

export interface AuthorizeResult {
  code: string;
  verifier: string;
  redirectUri: string;
}

const SUCCESS_HTML = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<title>登录成功</title><style>
body{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;background:#f5f7fa;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;color:#1f2328}
.card{background:#fff;border-radius:16px;padding:40px 48px;box-shadow:0 8px 32px rgba(15,23,42,.08);text-align:center;max-width:420px}
h1{font-size:20px;margin:0 0 8px}p{color:#57606a;margin:0;line-height:1.6}
.dot{width:56px;height:56px;border-radius:50%;background:#13c2c2;color:#fff;display:flex;align-items:center;justify-content:center;font-size:28px;margin:0 auto 20px}
</style></head><body><div class="card"><div class="dot">✓</div><h1>登录成功</h1>
<p>可以关闭这个页面，回到 MCLink 启动器继续。</p></div></body></html>`;

const FAIL_HTML = (message: string) => `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<title>登录失败</title><style>
body{font-family:system-ui,sans-serif;background:#f5f7fa;display:flex;align-items:center;justify-content:center;height:100vh;margin:0}
.card{background:#fff;border-radius:16px;padding:40px 48px;box-shadow:0 8px 32px rgba(15,23,42,.08);max-width:420px;text-align:center}
h1{font-size:20px;margin:0 0 8px;color:#cf1322}p{color:#57606a;margin:0}
</style></head><body><div class="card"><h1>登录未完成</h1><p>${escapeHtml(message)}</p></div></body></html>`;

function escapeHtml(value: string): string {
  return value.replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char] ?? char);
}

/**
 * 使用授权码 + PKCE 完成 OAuth2 登录：
 * 1. 在 127.0.0.1 上开一个临时端口接收回调
 * 2. 用系统浏览器打开站点授权页（用户在网页里已登录的情况下会直接跳回）
 * 3. 拿到 code 后由调用方换 token
 */
export async function authorizeLoopback(baseUrl: string, timeoutMs = 5 * 60 * 1000): Promise<AuthorizeResult> {
  const { verifier, challenge } = createPkcePair();
  const state = base64Url(randomBytes(32));

  let server: Server | null = null;
  let timer: NodeJS.Timeout | null = null;

  const result = await new Promise<AuthorizeResult>((resolve, reject) => {
    const fail = (error: Error) => {
      logEvent('oauth', 'OAuth 授权失败', { reason: error.message });
      cleanup();
      reject(error);
    };

    server = createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (url.pathname !== '/callback') {
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('Not found');
        return;
      }
      const error = url.searchParams.get('error');
      const code = url.searchParams.get('code');
      const returnedState = url.searchParams.get('state');
      logEvent('oauth', '收到本地回调', {
        hasError: Boolean(error),
        error: error ?? undefined,
        hasCode: Boolean(code),
        stateMatch: returnedState === state,
      });
      if (error) {
        res.writeHead(400, { 'content-type': 'text/html; charset=utf-8' });
        res.end(FAIL_HTML(error));
        fail(new Error(`授权被拒绝：${error}`));
        return;
      }
      if (!code || returnedState !== state) {
        res.writeHead(400, { 'content-type': 'text/html; charset=utf-8' });
        res.end(FAIL_HTML('回调参数不完整或 state 不匹配，请重试。'));
        fail(new Error('回调参数不完整，请重试'));
        return;
      }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(SUCCESS_HTML);
      const address = server?.address() as AddressInfo | null;
      const port = address?.port ?? 0;
      cleanup();
      resolve({ code, verifier, redirectUri: `http://127.0.0.1:${port}/callback` });
    });

    function cleanup() {
      if (timer) clearTimeout(timer);
      timer = null;
      server?.close();
      server = null;
    }

    server.on('error', (error) => fail(error instanceof Error ? error : new Error(String(error))));

    server.listen(0, '127.0.0.1', () => {
      const address = server?.address() as AddressInfo | null;
      const port = address?.port;
      if (!port) {
        fail(new Error('无法启动本地回调端口'));
        return;
      }
      const redirectUri = `http://127.0.0.1:${port}/callback`;
      logEvent('oauth', '已启动本地回调监听', { port, baseUrl });
      const authorizeUrl = new URL('/api/oauth/authorize', baseUrl);
      authorizeUrl.searchParams.set('response_type', 'code');
      authorizeUrl.searchParams.set('client_id', 'mclink-launcher');
      authorizeUrl.searchParams.set('redirect_uri', redirectUri);
      authorizeUrl.searchParams.set('scope', 'openid profile mc');
      authorizeUrl.searchParams.set('code_challenge', challenge);
      authorizeUrl.searchParams.set('code_challenge_method', 'S256');
      authorizeUrl.searchParams.set('state', state);
      void shell.openExternal(authorizeUrl.toString());
      timer = setTimeout(() => fail(new Error('登录超时，请重新点击登录')), timeoutMs);
    });
  });

  return result;
}
