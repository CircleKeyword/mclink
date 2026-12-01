import type { McSession, OAuthTokenResponse, PackManifest, PublicConfig, PublicUser } from '@mclink/shared';

export class ServerApi {
  readonly baseUrl: string;

  constructor(baseUrl: string) {
    this.baseUrl = ServerApi.normalizeBase(baseUrl);
  }

  /** 接受 `mc.example.com`、`http://127.0.0.1:8787` 或带尾斜杠的写法 */
  static normalizeBase(input: string): string {
    const trimmed = input.trim().replace(/\/+$/, '');
    if (!/^https?:\/\//i.test(trimmed)) return `http://${trimmed}`;
    return trimmed;
  }

  private async request<T>(pathname: string, init: RequestInit = {}, token?: string | null): Promise<T> {
    const headers = new Headers(init.headers);
    if (!headers.has('accept')) headers.set('accept', 'application/json');
    if (init.body && !headers.has('content-type')) headers.set('content-type', 'application/json');
    if (token) headers.set('authorization', `Bearer ${token}`);
    const response = await fetch(`${this.baseUrl}${pathname}`, {
      ...init,
      headers,
      signal: AbortSignal.timeout(20_000),
    });
    const text = await response.text();
    const data = text.length > 0 ? (JSON.parse(text) as unknown) : null;
    if (!response.ok) {
      const record = (data ?? {}) as { message?: string; error?: string };
      throw new Error(record.message ?? record.error ?? `请求失败（HTTP ${response.status}）`);
    }
    return data as T;
  }

  getPublicConfig(): Promise<PublicConfig> {
    return this.request<PublicConfig>('/api/public/config');
  }

  async me(token: string): Promise<PublicUser | null> {
    const body = await this.request<{ user: PublicUser | null }>('/api/auth/me', {}, token);
    return body.user;
  }

  exchangeCode(input: { code: string; codeVerifier: string; redirectUri: string }): Promise<OAuthTokenResponse> {
    const params = new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: 'mclink-launcher',
      code: input.code,
      redirect_uri: input.redirectUri,
      code_verifier: input.codeVerifier,
    });
    return this.request<OAuthTokenResponse>('/api/oauth/token', {
      method: 'POST',
      body: params.toString(),
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
    });
  }

  getPackManifest(slug: string, version?: string): Promise<PackManifest> {
    const query = version ? `?version=${encodeURIComponent(version)}` : '';
    return this.request<PackManifest>(`/api/packs/${encodeURIComponent(slug)}/manifest${query}`);
  }

  getMcSession(token: string): Promise<McSession> {
    return this.request<McSession>('/api/mc/token', { method: 'POST', body: '{}' }, token);
  }

  absolute(relativePath: string): string {
    if (/^https?:\/\//i.test(relativePath)) return relativePath;
    return `${this.baseUrl}${relativePath.startsWith('/') ? '' : '/'}${relativePath}`;
  }
}
