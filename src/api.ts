// Minimal client of the KemyPay API (fetch, no dependency).
// Envelope: { success: true, data, meta } or { success: false, error: { code, message, details }, meta }.
import { USER_AGENT } from './version.js';

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface ApiClientOptions {
  apiKey: string;
  apiBase: string;
  fetch?: FetchLike;
  timeoutMs?: number;
}

export interface ApiSuccess<T> {
  status: number;
  data: T;
  meta: Record<string, unknown> | null;
  requestId: string | null;
}

export class ApiError extends Error {
  override name = 'ApiError';
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
    readonly details: unknown,
    readonly requestId: string | null,
  ) {
    super(message);
  }
}

export class NetworkError extends Error {
  override name = 'NetworkError';
}

/** https only, except for a local address (a mock server during tests). */
export function checkApiBase(base: string): string | null {
  let url: URL;
  try {
    url = new URL(base);
  } catch {
    return `Invalid API base URL: ${base}`;
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) {
    return 'The API base URL must use https:// (http:// is allowed for localhost only).';
  }
  return null;
}

export class ApiClient {
  private readonly fetchFn: FetchLike;
  private readonly base: string;

  constructor(private readonly options: ApiClientOptions) {
    this.fetchFn = options.fetch ?? ((input, init) => fetch(input, init));
    this.base = options.apiBase.replace(/\/+$/, '');
  }

  get<T>(path: string, query?: Record<string, string | number | undefined>): Promise<ApiSuccess<T>> {
    const qs = query
      ? Object.entries(query)
          .filter(([, v]) => v !== undefined)
          .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
          .join('&')
      : '';
    return this.request<T>('GET', qs ? `${path}?${qs}` : path);
  }

  post<T>(path: string, body?: unknown): Promise<ApiSuccess<T>> {
    return this.request<T>('POST', path, body);
  }

  async request<T>(method: string, path: string, body?: unknown): Promise<ApiSuccess<T>> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.options.apiKey}`,
      Accept: 'application/json',
      'User-Agent': USER_AGENT,
    };
    if (body !== undefined) headers['Content-Type'] = 'application/json';

    let res: Response;
    try {
      res = await this.fetchFn(`${this.base}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(this.options.timeoutMs ?? 30_000),
      });
    } catch (err) {
      const e = err as Error;
      const reason = e.name === 'TimeoutError' ? 'the API did not answer in time' : (e.cause as Error | undefined)?.message ?? e.message;
      throw new NetworkError(`Could not reach ${new URL(this.base).host}: ${this.scrub(reason)}`);
    }

    const text = await res.text();
    let json: Record<string, unknown> | null = null;
    try {
      json = text ? (JSON.parse(text) as Record<string, unknown>) : null;
    } catch {
      json = null;
    }
    const meta = json && typeof json.meta === 'object' && json.meta !== null ? (json.meta as Record<string, unknown>) : null;
    const requestId = (typeof meta?.request_id === 'string' ? meta.request_id : null) ?? res.headers.get('x-request-id');

    if (!res.ok || !json || json.success === false) {
      const error = (json?.error ?? {}) as Record<string, unknown>;
      const code = typeof error.code === 'string' ? error.code : `HTTP_${res.status}`;
      const message = typeof error.message === 'string' ? error.message : json ? 'The API refused the request.' : `Unexpected answer from the API (HTTP ${res.status}).`;
      throw new ApiError(this.scrub(message), res.status, code, error.details ?? null, requestId);
    }
    return { status: res.status, data: json.data as T, meta, requestId };
  }

  /** Never let the key leak through an error message. */
  private scrub(text: string): string {
    return this.options.apiKey ? text.split(this.options.apiKey).join('sk_…') : text;
  }
}
