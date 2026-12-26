import type { ApiError, ApiErrorCode } from '../types/api';

const DEFAULT_TIMEOUT_MS = 15_000;
const COMPILER_TIMEOUT_MS = 95_000;

export class ApiClientError extends Error implements ApiError {
  readonly status: number;
  readonly code: ApiErrorCode;
  readonly details?: unknown;

  constructor(error: ApiError) {
    super(error.message);
    this.name = 'ApiClientError';
    this.status = error.status;
    this.code = error.code;
    this.details = error.details;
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

function mapStatusToCode(status: number): ApiErrorCode {
  if (status === 401) return 'UNAUTHORIZED';
  if (status === 403) return 'FORBIDDEN';
  if (status === 404) return 'NOT_FOUND';
  if (status === 400 || status === 409 || status === 410 || status === 422) {
    return 'VALIDATION_ERROR';
  }
  if (status >= 500) return 'SERVER_ERROR';
  return 'UNKNOWN';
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

async function performHttpRequest<T>(
  baseUrl: string,
  path: string,
  config: {
    notConfiguredMessage: string;
    defaultTimeoutMs: number;
    serverLabel: string;
    requireJson?: boolean;
    responseType?: 'json' | 'blob';
  },
  options: RequestInit & { timeoutMs?: number; fallbackFilename?: string } = {}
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
    fallbackFilename = 'download.zip',
    headers,
    signal: externalSignal,
    ...init
  } = options;

  if (externalSignal?.aborted) {
    throw new ApiClientError({
      status: 0,
      code: 'CANCELLED',
      message: 'Execution request was cancelled in the browser.',
    });
  }

  const responseType = config.responseType ?? 'json';
  const controller = new AbortController();
  let abortedByTimeout = false;
  let abortedExternally = false;
  const timeoutId = globalThis.setTimeout(() => {
    abortedByTimeout = true;
    controller.abort();
  }, timeoutMs);
  const handleExternalAbort = () => {
    abortedExternally = true;
    controller.abort();
  };
  externalSignal?.addEventListener('abort', handleExternalAbort, { once: true });
  const mergedHeaders = new Headers(headers);
  if (responseType === 'json' && !mergedHeaders.has('Content-Type')) {
    mergedHeaders.set('Content-Type', 'application/json');
  }

  try {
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
              code: 'CANCELLED',
              message: 'Execution request was cancelled in the browser.',
            });
          }
          payload = null;
        }
      }
      throw new ApiClientError({
        status: response.status,
        code: mapStatusToCode(response.status),
        message: extractErrorMessage(payload, response.status, config.serverLabel),
        details: payload,
      });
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
            code: 'CANCELLED',
            message: 'Execution request was cancelled in the browser.',
          });
        }
        if (abortedByTimeout) {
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

    return payload as T;
  } catch (error) {
    if (error instanceof ApiClientError) {
      throw error;
    }

    const errorName =
      typeof error === 'object' && error !== null && 'name' in error
        ? String((error as { name?: unknown }).name)
        : '';

    if (abortedExternally || externalSignal?.aborted) {
      throw new ApiClientError({
        status: 0,
        code: 'CANCELLED',
        message: 'Execution request was cancelled in the browser.',
      });
    }

    if (
      abortedByTimeout ||
      (error instanceof DOMException && error.name === 'AbortError') ||
      errorName === 'AbortError'
    ) {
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
    globalThis.clearTimeout(timeoutId);
    externalSignal?.removeEventListener('abort', handleExternalAbort);
  }
}

let accessTokenProvider: (() => string | null) | null = null;
let unauthorizedRefreshHandler: (() => Promise<string | null>) | null = null;

export function setAccessTokenProvider(provider: (() => string | null) | null): void {
  accessTokenProvider = provider;
}

export function setUnauthorizedRefreshHandler(
  handler: (() => Promise<string | null>) | null
): void {
  unauthorizedRefreshHandler = handler;
}

function withBearerHeader(
  options: RequestInit & { timeoutMs?: number },
  token: string | null | undefined
): { options: RequestInit & { timeoutMs?: number }; injected: boolean } {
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

function shouldAttemptTokenRefresh(path: string): boolean {
  const normalized = path.split('?')[0];
  return (
    normalized !== '/auth/login' &&
    normalized !== '/auth/refresh' &&
    normalized !== '/auth/register' &&
    normalized !== '/auth/verify-otp' &&
    normalized !== '/auth/resend-otp' &&
    normalized !== '/auth/forgot-password' &&
    normalized !== '/auth/reset-password'
  );
}

async function executeAuthorizedRequest<T>(
  path: string,
  options: RequestInit & { timeoutMs?: number; fallbackFilename?: string },
  runner: (opts: RequestInit & { timeoutMs?: number; fallbackFilename?: string }) => Promise<T>
): Promise<T> {
  const initialToken = accessTokenProvider?.() ?? null;
  const { options: requestOptions, injected } = withBearerHeader(options, initialToken);

  try {
    return await runner(requestOptions);
  } catch (error) {
    if (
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
  options: RequestInit & { timeoutMs?: number } = {}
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

export async function apiRequestBlob(
  path: string,
  options: RequestInit & { timeoutMs?: number; fallbackFilename?: string } = {}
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
    },
    options
  );
}
