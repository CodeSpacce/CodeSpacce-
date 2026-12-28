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
};

let authSessionBridge: AuthSessionBridge | null = null;

export function registerAuthSessionBridge(bridge: AuthSessionBridge | null): void {
  authSessionBridge = bridge;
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

async function performJsonRequest<T>(
  baseUrl: string,
  path: string,
  config: {
    notConfiguredMessage: string;
    defaultTimeoutMs: number;
    serverLabel: string;
    requireJson?: boolean;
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
    signal: externalSignal,
    headers,
    ...init
  } = options;

  if (externalSignal?.aborted) {
    throw new ApiClientError({
      status: 0,
      code: 'ABORTED',
      message: 'The request was cancelled.',
    });
  }

  const authRetried = Boolean(retryState.authRetried);
  const transientRetried = Boolean(retryState.transientRetried);
  const method = (init.method ?? 'GET').trim().toUpperCase();
  const isAuthEndpoint = path === '/auth/refresh' || path.startsWith('/auth/');
  const canRetryOn401 = Boolean(
    retryOnUnauthorized && !authRetried && !isAuthEndpoint && authSessionBridge
  );
  const canRetryTransientGet = Boolean(
    retryTransientGet && !transientRetried && method === 'GET' && !isAuthEndpoint
  );
  const requestEpoch = authSessionBridge?.getSessionEpoch();

  const controller = new AbortController();
  let timedOut = false;
  const onExternalAbort = () => {
    controller.abort();
  };
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });
  const timeoutId = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  let retryableTransientError: ApiClientError | null = null;

  try {
    const response = await fetch(`${baseUrl}${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...headers,
      },
      signal: controller.signal,
    });

    const isJson = response.headers.get('content-type')?.includes('application/json') ?? false;
    let payload: unknown = null;
    if (isJson) {
      try {
        payload = await response.json();
      } catch (parseError) {
        if (response.ok && config.requireJson) {
          throw new ApiClientError({
            status: response.status,
            code: 'INVALID_RESPONSE',
            message: `The ${config.serverLabel} returned malformed JSON.`,
            details: parseError,
          });
        }
      }
    } else if (response.ok && config.requireJson) {
      throw new ApiClientError({
        status: response.status,
        code: 'INVALID_RESPONSE',
        message: `The ${config.serverLabel} returned an invalid non-JSON response.`,
      });
    }

    if (!response.ok) {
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
            code: 'ABORTED',
            message: 'The request was cancelled.',
          });
        }
        const epochBefore = authSessionBridge.getSessionEpoch();
        const nextToken = await authSessionBridge.refreshAccessToken();
        if (externalSignal?.aborted) {
          throw new ApiClientError({
            status: 0,
            code: 'ABORTED',
            message: 'The request was cancelled.',
          });
        }
        if (!nextToken || authSessionBridge.getSessionEpoch() !== epochBefore) {
          throw apiError;
        }

        const retryHeaders = new Headers(headers);
        retryHeaders.set('Authorization', `Bearer ${nextToken}`);
        if (!retryHeaders.has('Content-Type')) {
          retryHeaders.set('Content-Type', 'application/json');
        }

        return await performJsonRequest<T>(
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

    return payload as T;
  } catch (error) {
    let normalizedError: ApiClientError;
    if (error instanceof ApiClientError) {
      normalizedError = error;
    } else if (error instanceof DOMException && error.name === 'AbortError') {
      if (externalSignal?.aborted && !timedOut) {
        normalizedError = new ApiClientError({
          status: 0,
          code: 'ABORTED',
          message: 'The request was cancelled.',
        });
      } else {
        normalizedError = new ApiClientError({
          status: 0,
          code: 'TIMEOUT',
          message: 'The request timed out. Please try again.',
        });
      }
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
  return performJsonRequest<T>(baseUrl, path, config, options, {
    authRetried,
    transientRetried: true,
  });
}

export function apiRequest<T>(
  path: string,
  options: ApiRequestOptions = {}
): Promise<T> {
  return performJsonRequest<T>(
    getApiBaseUrl(),
    path,
    {
      notConfiguredMessage: 'Backend API base URL (VITE_API_BASE_URL) is not configured.',
      defaultTimeoutMs: DEFAULT_TIMEOUT_MS,
      serverLabel: 'authentication server',
    },
    options
  );
}

export function compilerRequest<T>(
  path: string,
  options: RequestInit & { timeoutMs?: number } = {}
): Promise<T> {
  return performJsonRequest<T>(
    getCompilerBaseUrl(),
    path,
    {
      notConfiguredMessage:
        'Compiler API base URL (VITE_COMPILER_API_BASE_URL) is not configured.',
      defaultTimeoutMs: COMPILER_TIMEOUT_MS,
      serverLabel: 'compiler engine',
      requireJson: true,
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
