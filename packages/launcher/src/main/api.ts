import type { McSession, OAuthTokenResponse, PackManifest, PublicConfig, PublicUser, SkinModel } from '@mclink/shared';

export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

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

  private async request<T>(
    pathname: string,
    init: RequestInit = {},
    token?: string | null,
    options: { retry?: boolean } = {},
  ): Promise<T> {
    const headers = new Headers(init.headers);
    if (!headers.has('accept')) headers.set('accept', 'application/json');
    if (init.body && !(init.body instanceof FormData) && !headers.has('content-type')) {
      headers.set('content-type', 'application/json');
    }
    if (token) headers.set('authorization', `Bearer ${token}`);

    const maxAttempts = options.retry === false ? 1 : 3;
    let lastError: unknown = null;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        // 跨境链路上 20 秒总超时太紧，抖动时会把正常请求判死；放宽到 60 秒并对网络层错误重试
        const response = await fetch(`${this.baseUrl}${pathname}`, {
          ...init,
          headers,
          signal: AbortSignal.timeout(60_000),
        });
        const text = await response.text();
        const data = text.length > 0 ? (JSON.parse(text) as unknown) : null;
        if (!response.ok) {
          const record = (data ?? {}) as { message?: string; error?: string };
          throw new ApiError(response.status, record.message ?? record.error ?? `请求失败（HTTP ${response.status}）`);
        }
        return data as T;
      } catch (error) {
        lastError = error;
        const message = error instanceof Error ? error.message : String(error);
        const name = error instanceof Error ? error.name : '';
        // 只重试网络层失败（超时、断流、DNS），服务端明确的 4xx/5xx 直接抛出
        const transportIssue =
          error instanceof TypeError ||
          /timeout|aborted|fetch failed|ECONN|ENOTFOUND|EAI_AGAIN|socket/i.test(`${message} ${name}`);
        if (!transportIssue || attempt >= maxAttempts) {
          if (name === 'TimeoutError' || /operation was aborted due to timeout/i.test(message)) {
            throw new Error(`${this.baseUrl} 在 60 秒内没有响应，请检查网络或代理设置`);
          }
          throw error;
        }
        await new Promise((resolve) => setTimeout(resolve, 800 * attempt));
      }
    }
    throw lastError instanceof Error ? lastError : new Error('网络请求失败');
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
    return this.request<OAuthTokenResponse>(
      '/api/oauth/token',
      {
        method: 'POST',
        body: params.toString(),
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
      },
      null,
      { retry: false },
    );
  }

  refreshToken(refreshToken: string): Promise<OAuthTokenResponse> {
    const params = new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: 'mclink-launcher',
      refresh_token: refreshToken,
    });
    return this.request<OAuthTokenResponse>(
      '/api/oauth/token',
      {
        method: 'POST',
        body: params.toString(),
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
      },
      null,
      { retry: false },
    );
  }

  logout(token: string): Promise<{ ok: boolean }> {
    return this.request<{ ok: boolean }>('/api/auth/logout', { method: 'POST', body: '{}' }, token, { retry: false });
  }

  getPackManifest(slug: string, version?: string): Promise<PackManifest> {
    const query = version ? `?version=${encodeURIComponent(version)}` : '';
    return this.request<PackManifest>(`/api/packs/${encodeURIComponent(slug)}/manifest${query}`);
  }

  /** 单文件的分块 sha1 清单，用于「下完一块验一块」 */
  getFileChunks(
    slug: string,
    version: string,
    filePath: string,
    chunkSize: number,
  ): Promise<{ path: string; size: number; chunkSize: number; chunks: string[] }> {
    const query = new URLSearchParams({ path: filePath, size: String(chunkSize) });
    return this.request<{ path: string; size: number; chunkSize: number; chunks: string[] }>(
      `/api/packs/${encodeURIComponent(slug)}/versions/${encodeURIComponent(version)}/chunks?${query.toString()}`,
    );
  }

  getMcSession(token: string): Promise<McSession> {
    return this.request<McSession>('/api/mc/token', { method: 'POST', body: '{}' }, token);
  }

  uploadTexture(
    token: string,
    kind: 'skin' | 'cape',
    buffer: Buffer,
    filename: string,
    model?: SkinModel,
  ): Promise<{ user: PublicUser }> {
    const form = new FormData();
    const blob = new Blob([new Uint8Array(buffer)], { type: 'image/png' });
    form.append('file', blob, filename);
    if (kind === 'skin' && model) form.append('model', model);
    return this.request<{ user: PublicUser }>(`/api/auth/textures/${kind}`, { method: 'POST', body: form }, token);
  }

  updateSkinModel(token: string, model: SkinModel): Promise<{ user: PublicUser }> {
    return this.request<{ user: PublicUser }>(
      '/api/auth/textures/skin/model',
      { method: 'PATCH', body: JSON.stringify({ model }) },
      token,
    );
  }

  deleteTexture(token: string, kind: 'skin' | 'cape'): Promise<{ user: PublicUser }> {
    return this.request<{ user: PublicUser }>(`/api/auth/textures/${kind}`, { method: 'DELETE' }, token);
  }

  absolute(relativePath: string): string {
    if (/^https?:\/\//i.test(relativePath)) return relativePath;
    return `${this.baseUrl}${relativePath.startsWith('/') ? '' : '/'}${relativePath}`;
  }
}
