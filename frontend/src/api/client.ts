import type { ApiConflictMetadata, ApiError, ApiErrorCode } from '../types/api';

const DEFAULT_TIMEOUT_MS = 15_000;
const COMPILER_TIMEOUT_MS = 95_000;
const TRANSIENT_GET_RETRY_DELAY_MS = 250;

export interface AuthSessionBridge {
  refreshAccessToken: () => Promise<string | null>;
  getSessionEpoch: () => number;
}

export type ApiRequestOptions = RequestInit & {
  timeoutMs?: number;
  retryOnUnauthorized?: boolean;
  retryTransientGet?: boolean;
  fallbackFilename?: string;
  onResponseHeaders?: (headers: Headers) => void;
};

let authSessionBridge: AuthSessionBridge | null = null;
let accessTokenProvider: (() => string | null) | null = null;
let unauthorizedRefreshHandler: (() => Promise<string | null>) | null = null;

export function registerAuthSessionBridge(bridge: AuthSessionBridge | null): void {
  authSessionBridge = bridge;
}

export function setAccessTokenProvider(provider: (() => string | null) | null): void {
  accessTokenProvider = provider;
}

export function setUnauthorizedRefreshHandler(
  handler: (() => Promise<string | null>) | null
): void {
  unauthorizedRefreshHandler = handler;
}

export class ApiClientError extends Error implements ApiError {
  readonly status: number;
  readonly code: ApiErrorCode;
  readonly details?: unknown;
  readonly conflict?: ApiConflictMetadata;
  readonly retryAfterSeconds?: number;

  constructor(error: ApiError) {
    super(error.message);
    this.name = 'ApiClientError';
    this.status = error.status;
    this.code = error.code;
    this.details = error.details;
    this.conflict = error.conflict;
    this.retryAfterSeconds = error.retryAfterSeconds;
  }
}

export function getApiBaseUrl(): string {
  return (import.meta.env.VITE_API_BASE_URL ?? '').trim().replace(/\/+$/, '');
}

export function isApiConfigured(): boolean {
  return getApiBaseUrl().length > 0;
}

export function getCompilerBaseUrl(): string {
  return (import.meta.env.VITE_COMPILER_API_BASE_URL ?? '').trim().replace(/\/+$/, '');
}

export function isCompilerApiConfigured(): boolean {
  return getCompilerBaseUrl().length > 0;
}

export function isAbortApiError(error: unknown): boolean {
  return error instanceof ApiClientError && error.code === 'ABORTED';
}

function mapStatusToCode(status: number): ApiErrorCode {
  if (status === 400) return 'BAD_REQUEST';
  if (status === 401) return 'UNAUTHORIZED';
  if (status === 403) return 'FORBIDDEN';
  if (status === 404) return 'NOT_FOUND';
  if (status === 409) return 'CONFLICT';
  if (status === 413) return 'PAYLOAD_TOO_LARGE';
  if (status === 422) return 'VALIDATION_ERROR';
  if (status === 429) return 'RATE_LIMITED';
  if (status >= 500) return 'SERVER_ERROR';
  return 'UNKNOWN';
}

function extractConflictMetadata(payload: unknown): ApiConflictMetadata | undefined {
  if (payload && typeof payload === 'object' && 'conflict' in payload) {
    const raw = (payload as { conflict: unknown }).conflict;
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      return raw as ApiConflictMetadata;
    }
  }
  return undefined;
}

function parseRetryAfterSeconds(headerValue: string | null): number | undefined {
  if (!headerValue) return undefined;
  const trimmed = headerValue.trim();
  if (!trimmed) return undefined;
  if (/^\d+$/.test(trimmed)) {
    const parsed = Number.parseInt(trimmed, 10);
    if (!Number.isFinite(parsed) || parsed < 1) return undefined;
    return parsed;
  }
  const targetMs = Date.parse(trimmed);
  if (!Number.isFinite(targetMs)) return undefined;
  return Math.max(0, Math.ceil((targetMs - Date.now()) / 1000));
}

function extractErrorMessage(
  payload: unknown,
  status: number,
  fallbackServerLabel = 'authentication server'
): string {
  if (payload && typeof payload === 'object') {
    if ('detail' in payload) {
      const detail = (payload as { detail: unknown }).detail;
      if (typeof detail === 'string' && detail.trim()) {
        return detail;
      }
      if (Array.isArray(detail) && detail.length > 0) {
        const first = detail[0];
        if (first && typeof first === 'object' && 'msg' in first && typeof first.msg === 'string') {
          return first.msg;
        }
      }
    }
    if ('message' in payload && typeof (payload as { message: unknown }).message === 'string') {
      const msg = (payload as { message: string }).message;
      if (msg.trim()) return msg;
    }
  }

  if (status >= 500) {
    return `The ${fallbackServerLabel} encountered an unexpected error. Please try again.`;
  }
  return `Request failed with status ${status}.`;
}

export interface BlobDownloadResponse {
  blob: Blob;
  filename: string;
  contentType: string;
}

export function parseContentDispositionFilename(
  header: string | null | undefined,
  fallbackFilename: string
): string {
  if (!header) return fallbackFilename;

  const utf8Match = /filename\*\s*=\s*(?:UTF-8''|utf-8'')([^;\r\n]+)/i.exec(header);
  const quotedOrPlain = /filename\s*=\s*"([^"\r\n]+)"|filename\s*=\s*([^;\r\n]+)/i.exec(header);
  const rawMatch = utf8Match
    ? utf8Match[1]
    : quotedOrPlain?.[1] ?? quotedOrPlain?.[2];

  if (!rawMatch) return fallbackFilename;

  let decoded = rawMatch.trim().replace(/^["']|["']$/g, '');
  try {
    if (utf8Match) {
      decoded = decodeURIComponent(decoded);
    }
  } catch {
    // Keep trimmed value if percent-decoding fails
  }

  const sanitized = decoded
    .replace(/\\/g, '/')
    .split('/')
    .pop()
    ?.replace(/[\x00-\x1f\x7f]/g, '')
    .replace(/["<>:|?*]/g, '_')
    .trim();

  if (!sanitized || sanitized === '.' || sanitized === '..') {
    return fallbackFilename;
  }
  return sanitized.slice(0, 180);
}

function waitWithAbort(delayMs: number, signal?: AbortSignal | null): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(
      new ApiClientError({
        status: 0,
        code: 'ABORTED',
        message: 'The request was cancelled.',
      })
    );
  }
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      window.clearTimeout(timerId);
      reject(
        new ApiClientError({
          status: 0,
          code: 'ABORTED',
          message: 'The request was cancelled.',
        })
      );
    };
    const timerId = window.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, delayMs);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function shouldAttemptTokenRefresh(path: string): boolean {
  const normalized = path.split('?')[0];
  return (
    normalized !== '/auth/login' &&
    normalized !== '/auth/refresh' &&
    normalized !== '/auth/register' &&
    normalized !== '/auth/verify-otp' &&
    normalized !== '/auth/resend-otp' &&
    normalized !== '/auth/forgot-password' &&
    normalized !== '/auth/reset-password' &&
    !normalized.startsWith('/auth/')
  );
}

function withBearerHeader(
  options: ApiRequestOptions,
  token: string | null | undefined
): { options: ApiRequestOptions; injected: boolean } {
  const headers = new Headers(options.headers);
  if (!token || headers.has('Authorization')) {
    return { options, injected: false };
  }
  headers.set('Authorization', `Bearer ${token}`);
  return {
    options: { ...options, headers },
    injected: true,
  };
}

async function performHttpRequest<T>(
  baseUrl: string,
  path: string,
  config: {
    notConfiguredMessage: string;
    defaultTimeoutMs: number;
    serverLabel: string;
    requireJson?: boolean;
    responseType?: 'json' | 'blob';
    abortCode?: 'ABORTED' | 'CANCELLED';
    abortMessage?: string;
  },
  options: ApiRequestOptions = {},
  retryState: { authRetried?: boolean; transientRetried?: boolean } = {}
): Promise<T> {
  if (!baseUrl) {
    throw new ApiClientError({
      status: 0,
      code: 'NOT_CONFIGURED',
      message: config.notConfiguredMessage,
    });
  }

  const {
    timeoutMs = config.defaultTimeoutMs,
    retryOnUnauthorized = false,
    retryTransientGet = false,
    fallbackFilename = 'download.zip',
    onResponseHeaders,
    signal: externalSignal,
    headers,
    ...init
  } = options;

  const abortCode = config.abortCode ?? 'ABORTED';
  const abortMessage = config.abortMessage ?? 'The request was cancelled.';

  if (externalSignal?.aborted) {
    throw new ApiClientError({
      status: 0,
      code: abortCode,
      message: abortMessage,
    });
  }

  const responseType = config.responseType ?? 'json';
  const authRetried = Boolean(retryState.authRetried);
  const transientRetried = Boolean(retryState.transientRetried);
  const method = (init.method ?? 'GET').trim().toUpperCase();
  const canRetryOn401 = Boolean(
    retryOnUnauthorized && !authRetried && shouldAttemptTokenRefresh(path) && authSessionBridge
  );
  const canRetryTransientGet = Boolean(
    retryTransientGet &&
      responseType === 'json' &&
      !transientRetried &&
      method === 'GET' &&
      shouldAttemptTokenRefresh(path)
  );
  const requestEpoch = authSessionBridge?.getSessionEpoch();

  const controller = new AbortController();
  let timedOut = false;
  let abortedExternally = false;
  const onExternalAbort = () => {
    abortedExternally = true;
    controller.abort();
  };
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });
  const timeoutId = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  let retryableTransientError: ApiClientError | null = null;

  try {
    const mergedHeaders = new Headers(headers);
    if (responseType === 'json' && !mergedHeaders.has('Content-Type')) {
      mergedHeaders.set('Content-Type', 'application/json');
    }

    const response = await fetch(`${baseUrl}${path}`, {
      ...init,
      headers: mergedHeaders,
      signal: controller.signal,
    });

    const contentType = response.headers.get('content-type') ?? '';
    const isJson = contentType.includes('application/json');

    if (!response.ok) {
      let payload: unknown = null;
      if (isJson) {
        try {
          payload = await response.json();
        } catch {
          if (abortedExternally || externalSignal?.aborted) {
            throw new ApiClientError({
              status: 0,
              code: abortCode,
              message: abortMessage,
            });
          }
          payload = null;
        }
      }

      const apiError = new ApiClientError({
        status: response.status,
        code: mapStatusToCode(response.status),
        message: extractErrorMessage(payload, response.status, config.serverLabel),
        details: payload,
        conflict: extractConflictMetadata(payload),
        retryAfterSeconds: parseRetryAfterSeconds(response.headers.get('retry-after')),
      });

      if (response.status === 401 && canRetryOn401 && authSessionBridge) {
        if (externalSignal?.aborted) {
          throw new ApiClientError({
            status: 0,
            code: abortCode,
            message: abortMessage,
          });
        }
        const epochBefore = authSessionBridge.getSessionEpoch();
        const nextToken = await authSessionBridge.refreshAccessToken();
        if (externalSignal?.aborted) {
          throw new ApiClientError({
            status: 0,
            code: abortCode,
            message: abortMessage,
          });
        }
        if (!nextToken || authSessionBridge.getSessionEpoch() !== epochBefore) {
          throw apiError;
        }

        const retryHeaders = new Headers(headers);
        retryHeaders.set('Authorization', `Bearer ${nextToken}`);
        if (responseType === 'json' && !retryHeaders.has('Content-Type')) {
          retryHeaders.set('Content-Type', 'application/json');
        }

        return await performHttpRequest<T>(
          baseUrl,
          path,
          config,
          {
            ...options,
            headers: Object.fromEntries(retryHeaders.entries()),
          },
          { authRetried: true, transientRetried }
        );
      }

      throw apiError;
    }

    if (responseType === 'blob') {
      if (isJson || contentType.includes('text/html')) {
        throw new ApiClientError({
          status: response.status,
          code: 'INVALID_RESPONSE',
          message: `The ${config.serverLabel} returned an invalid archive response.`,
        });
      }
      const blob = await response.blob();
      if (blob.size < 22) {
        throw new ApiClientError({
          status: response.status,
          code: 'INVALID_RESPONSE',
          message: `The ${config.serverLabel} returned a truncated or empty ZIP archive.`,
        });
      }
      const filename = parseContentDispositionFilename(
        response.headers.get('content-disposition'),
        fallbackFilename
      );
      return { blob, filename, contentType } as T;
    }

    let payload: unknown = null;
    if (isJson) {
      try {
        payload = await response.json();
      } catch (parseError) {
        if (abortedExternally || externalSignal?.aborted) {
          throw new ApiClientError({
            status: 0,
            code: abortCode,
            message: abortMessage,
          });
        }
        if (timedOut) {
          throw new ApiClientError({
            status: 0,
            code: 'TIMEOUT',
            message: 'The request timed out. Please try again.',
          });
        }
        if (config.requireJson) {
          throw new ApiClientError({
            status: response.status,
            code: 'INVALID_RESPONSE',
            message: `The ${config.serverLabel} returned malformed JSON.`,
            details: parseError,
          });
        }
      }
    } else if (config.requireJson) {
      throw new ApiClientError({
        status: response.status,
        code: 'INVALID_RESPONSE',
        message: `The ${config.serverLabel} returned an invalid non-JSON response.`,
      });
    }

    onResponseHeaders?.(response.headers);
    return payload as T;
  } catch (error) {
    let normalizedError: ApiClientError;
    const errorName =
      typeof error === 'object' && error !== null && 'name' in error
        ? String((error as { name?: unknown }).name)
        : '';

    if (error instanceof ApiClientError) {
      normalizedError = error;
    } else if (
      abortedExternally ||
      (externalSignal?.aborted && !timedOut)
    ) {
      normalizedError = new ApiClientError({
        status: 0,
        code: abortCode,
        message: abortMessage,
      });
    } else if (
      timedOut ||
      (error instanceof DOMException && error.name === 'AbortError') ||
      errorName === 'AbortError'
    ) {
      normalizedError = new ApiClientError({
        status: 0,
        code: 'TIMEOUT',
        message: 'The request timed out. Please try again.',
      });
    } else {
      normalizedError = new ApiClientError({
        status: 0,
        code: 'NETWORK_ERROR',
        message: 'Unable to reach the server. Check your network connection.',
        details: error,
      });
    }

    const isTransientFailure =
      normalizedError.code === 'NETWORK_ERROR' || normalizedError.code === 'TIMEOUT';
    if (
      canRetryTransientGet &&
      isTransientFailure &&
      !externalSignal?.aborted &&
      (!authSessionBridge || authSessionBridge.getSessionEpoch() === requestEpoch)
    ) {
      retryableTransientError = normalizedError;
    } else {
      throw normalizedError;
    }
  } finally {
    externalSignal?.removeEventListener('abort', onExternalAbort);
    window.clearTimeout(timeoutId);
  }

  await waitWithAbort(TRANSIENT_GET_RETRY_DELAY_MS, externalSignal);
  if (authSessionBridge && authSessionBridge.getSessionEpoch() !== requestEpoch) {
    throw retryableTransientError!;
  }
  return performHttpRequest<T>(baseUrl, path, config, options, {
    authRetried,
    transientRetried: true,
  });
}

async function executeAuthorizedRequest<T>(
  path: string,
  options: ApiRequestOptions,
  runner: (opts: ApiRequestOptions) => Promise<T>
): Promise<T> {
  const initialToken = accessTokenProvider?.() ?? null;
  const { options: requestOptions, injected } = shouldAttemptTokenRefresh(path)
    ? withBearerHeader(options, initialToken)
    : { options, injected: false };

  const effectiveOptions: ApiRequestOptions = {
    ...requestOptions,
    retryOnUnauthorized:
      requestOptions.retryOnUnauthorized ?? (injected && Boolean(authSessionBridge)),
  };

  try {
    return await runner(effectiveOptions);
  } catch (error) {
    if (
      !authSessionBridge &&
      error instanceof ApiClientError &&
      error.status === 401 &&
      unauthorizedRefreshHandler &&
      shouldAttemptTokenRefresh(path) &&
      (injected || !new Headers(options.headers).has('Authorization'))
    ) {
      const refreshedToken = await unauthorizedRefreshHandler();
      if (refreshedToken) {
        const headers = new Headers(options.headers);
        headers.set('Authorization', `Bearer ${refreshedToken}`);
        return runner({
          ...options,
          headers,
        });
      }
    }
    throw error;
  }
}

export async function apiRequest<T>(
  path: string,
  options: ApiRequestOptions = {}
): Promise<T> {
  const config = {
    notConfiguredMessage: 'Backend API base URL (VITE_API_BASE_URL) is not configured.',
    defaultTimeoutMs: DEFAULT_TIMEOUT_MS,
    serverLabel: 'authentication server',
    responseType: 'json' as const,
  };

  return executeAuthorizedRequest<T>(path, options, (opts) =>
    performHttpRequest<T>(getApiBaseUrl(), path, config, opts)
  );
}

export function parseTotalCountHeader(headers: Headers): number | null {
  const raw = headers.get('x-total-count');
  if (!raw) return null;
  const parsed = Number.parseInt(raw.trim(), 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

export async function apiRequestWithMeta<T>(
  path: string,
  options: ApiRequestOptions = {}
): Promise<{ data: T; totalCount: number | null }> {
  let totalCount: number | null = null;
  const data = await apiRequest<T>(path, {
    ...options,
    onResponseHeaders: (headers) => {
      totalCount = parseTotalCountHeader(headers);
      options.onResponseHeaders?.(headers);
    },
  });
  return { data, totalCount };
}

export async function apiRequestBlob(
  path: string,
  options: ApiRequestOptions = {}
): Promise<BlobDownloadResponse> {
  const config = {
    notConfiguredMessage: 'Backend API base URL (VITE_API_BASE_URL) is not configured.',
    defaultTimeoutMs: 30_000,
    serverLabel: 'backend export service',
    responseType: 'blob' as const,
  };

  return executeAuthorizedRequest<BlobDownloadResponse>(path, options, (opts) =>
    performHttpRequest<BlobDownloadResponse>(getApiBaseUrl(), path, config, opts)
  );
}

export function compilerRequest<T>(
  path: string,
  options: RequestInit & { timeoutMs?: number } = {}
): Promise<T> {
  return performHttpRequest<T>(
    getCompilerBaseUrl(),
    path,
    {
      notConfiguredMessage:
        'Compiler API base URL (VITE_COMPILER_API_BASE_URL) is not configured.',
      defaultTimeoutMs: COMPILER_TIMEOUT_MS,
      serverLabel: 'compiler engine',
      requireJson: true,
      responseType: 'json',
      abortCode: 'CANCELLED',
      abortMessage: 'Execution request was cancelled in the browser.',
    },
    options
  );
}

export interface BinaryDownloadResult {
  blob: Blob;
  filename: string | null;
}

function extractDispositionFilename(headerValue: string | null): string | null {
  if (!headerValue) return null;
  const match = /filename\*?=(?:UTF-8''|"?)([^";\r\n"]+)/i.exec(headerValue);
  if (!match?.[1]) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(match[1].trim());
  } catch {
    decoded = match[1].trim();
  }
  const base = decoded.replace(/\\/g, '/').split('/').pop()?.trim() ?? '';
  if (!base || base === '.' || base === '..') return null;
  return base;
}

export async function apiBlobRequest(
  path: string,
  options: RequestInit & { timeoutMs?: number } = {}
): Promise<BinaryDownloadResult> {
  const baseUrl = getApiBaseUrl();
  if (!baseUrl) {
    throw new ApiClientError({
      status: 0,
      code: 'NOT_CONFIGURED',
      message: 'Backend API base URL (VITE_API_BASE_URL) is not configured.',
    });
  }

  const { timeoutMs = DEFAULT_TIMEOUT_MS, headers, ...init } = options;
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(`${baseUrl}${path}`, {
      ...init,
      headers,
      signal: controller.signal,
    });

    if (!response.ok) {
      const isJson = response.headers.get('content-type')?.includes('application/json') ?? false;
      let payload: unknown = null;
      if (isJson) {
        try {
          payload = await response.json();
        } catch {
          payload = null;
        }
      }
      throw new ApiClientError({
        status: response.status,
        code: mapStatusToCode(response.status),
        message: extractErrorMessage(payload, response.status, 'backend server'),
        details: payload,
        conflict: extractConflictMetadata(payload),
        retryAfterSeconds: parseRetryAfterSeconds(response.headers.get('retry-after')),
      });
    }

    const blob = await response.blob();
    const filename = extractDispositionFilename(response.headers.get('content-disposition'));
    return { blob, filename };
  } catch (error) {
    if (error instanceof ApiClientError) {
      throw error;
    }
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new ApiClientError({
        status: 0,
        code: 'TIMEOUT',
        message: 'The request timed out. Please try again.',
      });
    }
    throw new ApiClientError({
      status: 0,
      code: 'NETWORK_ERROR',
      message: 'Unable to reach the server. Check your network connection.',
      details: error,
    });
  } finally {
    window.clearTimeout(timeoutId);
  }
}
