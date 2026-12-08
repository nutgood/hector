import type {
  InviteOptionsRequest,
  InviteVerifyRequest,
  LoginOptionsRequest,
  LoginVerifyRequest,
  NativeCodeRequest,
  NativeTokenRequest,
  NativeWebSessionRequest,
  RecoveryOptionsRequest,
  RecoveryVerifyRequest,
  RefreshRequest,
  SessionInfo,
} from '@hector/protocol';
import {
  ErrorBody,
  InviteOptionsResponse,
  InviteVerifyResponse,
  LoginOptionsResponse,
  LoginVerifyResponse,
  MeResponse,
  NativeCodeResponse,
  NativeTokenResponse,
  NativeWebSessionResponse,
  RecoveryOptionsResponse,
  RecoveryVerifyResponse,
  RefreshResponse,
} from '@hector/protocol';

export type TokenPair = { accessToken: string; refreshToken: string };

export type TokenStore = {
  load(): Promise<TokenPair | null>;
  save(tokens: TokenPair | null): Promise<void>;
};

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function describeError(error: unknown): string {
  return error instanceof ApiError ? `${error.code}: ${error.message}` : 'Something went wrong.';
}

export function sameOriginBaseUrl(): string {
  const location: unknown = (globalThis as { location?: unknown }).location;
  if (typeof location !== 'object' || location === null) {
    return '';
  }
  const origin: unknown = (location as { origin?: unknown }).origin;
  return typeof origin === 'string' ? origin : '';
}

type Parser<T> = { safeParse(value: unknown): { success: boolean; data?: T } };

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export type ApiOptions = {
  baseUrl: string | (() => string);
  mode: 'web' | 'native';
  tokenStore: TokenStore;
  fetchImpl?: FetchLike;
  onSignedOut?: () => void;
};

const SIGNED_OUT_CODES = new Set(['unauthorized', 'session_expired', 'refresh_reused']);

export function isSignedOutError(error: unknown): boolean {
  return error instanceof ApiError && error.status === 401 && SIGNED_OUT_CODES.has(error.code);
}

const REFRESH_LOCK = 'hector-refresh';

type LockManagerLike = { request(name: string, callback: () => Promise<Response>): Promise<Response> };

function lockManagerFor(mode: 'web' | 'native'): LockManagerLike | null {
  if (mode !== 'web') {
    return null;
  }
  const nav: unknown = (globalThis as { navigator?: unknown }).navigator;
  if (typeof nav !== 'object' || nav === null) {
    return null;
  }
  const locks: unknown = (nav as { locks?: unknown }).locks;
  if (typeof locks !== 'object' || locks === null) {
    return null;
  }
  const request: unknown = (locks as { request?: unknown }).request;
  if (typeof request !== 'function') {
    return null;
  }
  return locks as LockManagerLike;
}

const DOT_SEGMENT = /^(?:\.|%2e){1,2}$/i;

export function hasDotSegment(path: string): boolean {
  const pathname = path.split(/[?#]/, 1)[0] ?? '';
  return pathname.split('/').some((segment) => DOT_SEGMENT.test(segment));
}

export function toApiError(response: Response, payload: unknown): ApiError {
  const parsed = ErrorBody.safeParse(payload);
  if (parsed.success) {
    return new ApiError(response.status, parsed.data.error.code, parsed.data.error.message, parsed.data.error.details);
  }
  return new ApiError(response.status, 'bad_response', 'unexpected error response');
}

export function createApi({ baseUrl, mode, tokenStore, fetchImpl, onSignedOut }: ApiOptions) {
  let refreshInFlight: Promise<void> | null = null;

  function resolveRoot(): string {
    const value = typeof baseUrl === 'function' ? baseUrl() : baseUrl;
    return value.endsWith('/') ? value.slice(0, -1) : value;
  }

  async function send(path: string, method: string, body?: unknown, signal?: AbortSignal): Promise<Response> {
    if (hasDotSegment(path)) {
      throw new ApiError(400, 'bad_request', 'invalid request path');
    }
    const isForm = body instanceof FormData;
    const headers: Record<string, string> = {};
    if (body !== undefined && !isForm) {
      headers['content-type'] = 'application/json';
    }
    if (mode === 'native') {
      const tokens = await tokenStore.load();
      if (tokens) {
        headers.authorization = `Bearer ${tokens.accessToken}`;
      }
    }
    const init: RequestInit = {
      method,
      headers,
      body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
      credentials: mode === 'web' ? 'include' : 'omit',
      signal,
    };
    const url = `${resolveRoot()}/api/v1${path}`;
    return fetchImpl === undefined ? fetch(url, init) : fetchImpl(url, init);
  }

  async function readJson(response: Response): Promise<unknown | undefined> {
    if (response.status === 204) {
      return undefined;
    }
    try {
      return await response.json();
    } catch {
      return undefined;
    }
  }

  async function parseOk<T>(response: Response, schema: Parser<T>): Promise<T> {
    const payload = await readJson(response);
    if (!response.ok) {
      throw toApiError(response, payload);
    }
    const parsed = schema.safeParse(payload);
    if (!parsed.success || parsed.data === undefined) {
      throw new ApiError(response.status, 'bad_response', 'response did not match the API contract');
    }
    return parsed.data;
  }

  async function parseOkVoid(response: Response): Promise<void> {
    const payload = await readJson(response);
    if (!response.ok) {
      throw toApiError(response, payload);
    }
  }

  async function refresh(): Promise<void> {
    if (refreshInFlight === null) {
      refreshInFlight = performRefresh().finally(() => {
        refreshInFlight = null;
      });
    }
    await refreshInFlight;
  }

  async function performRefresh(): Promise<void> {
    const body: RefreshRequest = {};
    if (mode === 'native') {
      const tokens = await tokenStore.load();
      if (tokens === null) {
        throw new ApiError(401, 'session_expired', 'no stored session to refresh');
      }
      body.refreshToken = tokens.refreshToken;
    }
    try {
      const response = await send('/auth/refresh', 'POST', body);
      const data = await parseOk(response, RefreshResponse);
      await rememberSession(data.session);
    } catch (error) {
      if (mode === 'native' && isSignedOutError(error)) {
        await tokenStore.save(null);
      }
      throw error;
    }
  }

  async function rememberSession(session: SessionInfo): Promise<void> {
    if (mode !== 'native' || session.accessToken === undefined || session.refreshToken === undefined) {
      return;
    }
    await tokenStore.save({ accessToken: session.accessToken, refreshToken: session.refreshToken });
  }

  async function isSessionExpired(response: Response): Promise<boolean> {
    if (response.status !== 401) {
      return false;
    }
    return toApiError(response, await readJson(response)).code === 'session_expired';
  }

  async function retryAfterSessionExpired(
    path: string,
    method: string,
    body?: unknown,
    signal?: AbortSignal,
  ): Promise<Response> {
    const locks = lockManagerFor(mode);
    if (locks === null) {
      await refresh();
      return await send(path, method, body, signal);
    }
    return await locks.request(REFRESH_LOCK, async () => {
      const retry = await send(path, method, body, signal);
      if (!(await isSessionExpired(retry))) {
        return retry;
      }
      await refresh();
      return await send(path, method, body, signal);
    });
  }

  async function reportSignedOut<T>(work: Promise<T>): Promise<T> {
    try {
      return await work;
    } catch (error) {
      if (onSignedOut !== undefined && isSignedOutError(error)) {
        onSignedOut();
      }
      throw error;
    }
  }

  function request<T>(path: string, method: string, schema: Parser<T>, body?: unknown): Promise<T> {
    return reportSignedOut(requestOnce(path, method, schema, body));
  }

  function requestVoid(path: string, method: string, body?: unknown): Promise<void> {
    return reportSignedOut(requestVoidOnce(path, method, body));
  }

  async function requestOnce<T>(path: string, method: string, schema: Parser<T>, body?: unknown): Promise<T> {
    const response = await send(path, method, body);
    if (response.status === 401) {
      const failure = toApiError(response, await readJson(response));
      if (failure.code !== 'session_expired') {
        throw failure;
      }
      return parseOk(await retryAfterSessionExpired(path, method, body), schema);
    }
    return parseOk(response, schema);
  }

  async function requestVoidOnce(path: string, method: string, body?: unknown): Promise<void> {
    const response = await send(path, method, body);
    if (response.status === 401) {
      const failure = toApiError(response, await readJson(response));
      if (failure.code !== 'session_expired') {
        throw failure;
      }
      await parseOkVoid(await retryAfterSessionExpired(path, method, body));
      return;
    }
    await parseOkVoid(response);
  }

  async function me(): Promise<MeResponse> {
    return request('/me', 'GET', MeResponse);
  }

  async function logout(): Promise<void> {
    try {
      await requestVoid('/auth/logout', 'POST');
    } finally {
      if (mode === 'native') {
        await tokenStore.save(null);
      }
    }
  }

  async function loginOptions(): Promise<LoginOptionsResponse> {
    const body: LoginOptionsRequest = {};
    return request('/auth/login/options', 'POST', LoginOptionsResponse, body);
  }

  async function loginVerify(body: LoginVerifyRequest): Promise<LoginVerifyResponse> {
    const data = await request('/auth/login/verify', 'POST', LoginVerifyResponse, body);
    await rememberSession(data.session);
    return data;
  }

  async function inviteOptions(token: string): Promise<InviteOptionsResponse> {
    const body: InviteOptionsRequest = { token };
    return request('/auth/invite/options', 'POST', InviteOptionsResponse, body);
  }

  async function inviteVerify(body: InviteVerifyRequest): Promise<InviteVerifyResponse> {
    const data = await request('/auth/invite/verify', 'POST', InviteVerifyResponse, body);
    await rememberSession(data.session);
    return data;
  }

  async function recoveryOptions(code: string): Promise<RecoveryOptionsResponse> {
    const body: RecoveryOptionsRequest = { code };
    return request('/auth/recovery/options', 'POST', RecoveryOptionsResponse, body);
  }

  async function recoveryVerify(body: RecoveryVerifyRequest): Promise<RecoveryVerifyResponse> {
    const data = await request('/auth/recovery/verify', 'POST', RecoveryVerifyResponse, body);
    await rememberSession(data.session);
    return data;
  }

  async function nativeCode(body: NativeCodeRequest): Promise<NativeCodeResponse> {
    return request('/auth/native/code', 'POST', NativeCodeResponse, body);
  }

  async function nativeToken(body: NativeTokenRequest): Promise<NativeTokenResponse> {
    const data = await request('/auth/native/token', 'POST', NativeTokenResponse, body);
    await rememberSession(data.session);
    return data;
  }

  async function nativeWebSession(body: NativeWebSessionRequest): Promise<NativeWebSessionResponse> {
    return request('/auth/native/web-session', 'POST', NativeWebSessionResponse, body);
  }

  return {
    request,
    requestVoid,
    send,
    refresh,
    retryAfterSessionExpired,
    me,
    logout,
    loginOptions,
    loginVerify,
    inviteOptions,
    inviteVerify,
    recoveryOptions,
    recoveryVerify,
    nativeCode,
    nativeToken,
    nativeWebSession,
  };
}

export type Api = ReturnType<typeof createApi>;
