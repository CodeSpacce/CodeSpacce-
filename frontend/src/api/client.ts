import type { ApiError, ApiErrorCode } from '../types/api';

const DEFAULT_TIMEOUT_MS = 15_000;
const COMPILER_TIMEOUT_MS = 25_000;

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

async function performJsonRequest<T>(
  baseUrl: string,
  path: string,
  config: {
    notConfiguredMessage: string;
    defaultTimeoutMs: number;
    serverLabel: string;
    requireJson?: boolean;
  },
  options: RequestInit & { timeoutMs?: number } = {}
): Promise<T> {
  if (!baseUrl) {
    throw new ApiClientError({
      status: 0,
      code: 'NOT_CONFIGURED',
      message: config.notConfiguredMessage,
    });
  }

  const { timeoutMs = config.defaultTimeoutMs, headers, ...init } = options;
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);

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
      throw new ApiClientError({
        status: response.status,
        code: mapStatusToCode(response.status),
        message: extractErrorMessage(payload, response.status, config.serverLabel),
        details: payload,
      });
    }

    return payload as T;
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

export function apiRequest<T>(
  path: string,
  options: RequestInit & { timeoutMs?: number } = {}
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
