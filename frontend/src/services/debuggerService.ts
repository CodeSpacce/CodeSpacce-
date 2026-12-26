import {
  ApiClientError,
  compilerRequest,
  getCompilerBaseUrl,
  isCompilerApiConfigured,
} from '../api/client';
import { API_ENDPOINTS } from '../api/endpoints';
import type {
  DebugExecutionStatus,
  DebugSessionResult,
  DebugTraceEvent,
  WorkspaceFile,
} from '../types/workspace';
import {
  DEFAULT_DEBUG_MAX_EVENTS,
  isDebugSupportedLanguage,
  validateDebugSessionInput,
} from '../utils/debugger';

export interface DebugExecutePayload {
  language: 'python';
  source_code: string;
  breakpoints: number[];
  stdin: string;
  max_events: number;
}

export interface BackendDebugTraceEvent {
  step: unknown;
  event: unknown;
  line: unknown;
  function: unknown;
  locals?: unknown;
}

export interface BackendDebugResponse {
  status: string;
  stdout?: unknown;
  stderr?: unknown;
  events?: unknown;
  time?: unknown;
  memory?: unknown;
}

export interface DebugSessionOptions {
  signal?: AbortSignal;
  maxEvents?: number;
}

function makeDebugErrorResult(
  file: Pick<WorkspaceFile, 'compilerVersion'>,
  executionStatus: DebugExecutionStatus,
  message: string
): DebugSessionResult {
  return {
    executionSource: 'error',
    status: 'error',
    executionStatus,
    stdout: '',
    stderr: message,
    events: [],
    durationMs: null,
    compilerVersion: file.compilerVersion,
  };
}

function mapDebugBackendStatus(rawStatus: string): DebugExecutionStatus {
  switch (rawStatus.trim().toLowerCase()) {
    case 'accepted':
      return 'accepted';
    case 'runtime_error':
      return 'runtime_error';
    case 'time_limit_exceeded':
      return 'time_limit_exceeded';
    case 'docker_unavailable':
      return 'docker_unavailable';
    case 'internal_error':
      return 'internal_error';
    default:
      return 'internal_error';
  }
}

function normalizeTraceEvent(raw: unknown): DebugTraceEvent | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  if (
    typeof obj.step !== 'number' ||
    !Number.isFinite(obj.step) ||
    typeof obj.line !== 'number' ||
    !Number.isFinite(obj.line)
  ) {
    return null;
  }

  const locals: Record<string, string> = {};
  if (obj.locals && typeof obj.locals === 'object' && !Array.isArray(obj.locals)) {
    for (const [k, v] of Object.entries(obj.locals as Record<string, unknown>)) {
      locals[String(k)] = typeof v === 'string' ? v : String(v);
    }
  }

  return {
    step: obj.step,
    event: typeof obj.event === 'string' && obj.event.trim() ? obj.event : 'line',
    line: obj.line,
    function: typeof obj.function === 'string' && obj.function.trim() ? obj.function : '<module>',
    locals,
  };
}

export function normalizeDebugResponse(
  response: unknown,
  file: Pick<WorkspaceFile, 'compilerVersion'>
): DebugSessionResult {
  if (!response || typeof response !== 'object' || Array.isArray(response)) {
    return makeDebugErrorResult(
      file,
      'invalid_response',
      'Debugger service returned an invalid non-object response.'
    );
  }

  const record = response as Record<string, unknown>;
  if (typeof record.status !== 'string' || !record.status.trim()) {
    return makeDebugErrorResult(
      file,
      'invalid_response',
      'Debugger response omitted required execution status.'
    );
  }

  if (record.events !== undefined && !Array.isArray(record.events)) {
    return makeDebugErrorResult(
      file,
      'invalid_response',
      'Debugger response returned malformed trace events.'
    );
  }

  const events: DebugTraceEvent[] = [];
  if (Array.isArray(record.events)) {
    for (const item of record.events) {
      const normalized = normalizeTraceEvent(item);
      if (!normalized) {
        return makeDebugErrorResult(
          file,
          'invalid_response',
          'Debugger response contained malformed trace event entries.'
        );
      }
      events.push(normalized);
    }
  }

  const executionStatus = mapDebugBackendStatus(record.status);
  const stdout = typeof record.stdout === 'string' ? record.stdout : '';
  const stderr = typeof record.stderr === 'string' ? record.stderr : '';
  const durationMs =
    typeof record.time === 'number' && Number.isFinite(record.time)
      ? Math.max(0, Math.round(record.time * 1000))
      : null;

  return {
    executionSource: 'compiler-debug-api',
    status: executionStatus === 'accepted' ? 'success' : 'error',
    executionStatus,
    stdout,
    stderr,
    events,
    durationMs,
    compilerVersion: file.compilerVersion,
  };
}

export function mapDebugClientError(
  error: unknown,
  file: Pick<WorkspaceFile, 'compilerVersion'>
): DebugSessionResult {
  if (error instanceof ApiClientError) {
    if (error.code === 'NOT_FOUND') {
      return makeDebugErrorResult(
        file,
        'endpoint_unavailable',
        `Debugger endpoint (${API_ENDPOINTS.compiler.debug}) returned 404 Not Found. The running compiler engine does not expose sandboxed Python debugging yet.`
      );
    }
    if (error.code === 'UNAUTHORIZED' || error.code === 'FORBIDDEN') {
      return makeDebugErrorResult(
        file,
        'unauthorized',
        error.message || 'Authentication is required to access the compiler debugger service.'
      );
    }
    if (error.code === 'VALIDATION_ERROR') {
      return makeDebugErrorResult(
        file,
        'validation_error',
        error.message || 'Debugger request failed validation.'
      );
    }
    if (error.code === 'TIMEOUT') {
      return makeDebugErrorResult(
        file,
        'timeout',
        'Debugger request timed out before trace execution finished.'
      );
    }
    if (error.code === 'NETWORK_ERROR' || error.code === 'NOT_CONFIGURED') {
      const url = getCompilerBaseUrl() || 'configured compiler service';
      return makeDebugErrorResult(
        file,
        'service_unavailable',
        `Compiler debugger service (${url}) is unavailable. Ensure VITE_COMPILER_API_BASE_URL points to the Compiler Engine (:8001).`
      );
    }
    if (error.code === 'INVALID_RESPONSE') {
      return makeDebugErrorResult(
        file,
        'invalid_response',
        error.message || 'Debugger service returned an invalid response.'
      );
    }
    return makeDebugErrorResult(
      file,
      'internal_error',
      error.message || 'Debugger request failed unexpectedly.'
    );
  }

  return makeDebugErrorResult(
    file,
    'internal_error',
    error instanceof Error ? error.message : 'Debugger session failed unexpectedly.'
  );
}

export const debuggerService = {
  isLanguageSupported(languageId: WorkspaceFile['languageId'] | null | undefined): boolean {
    return isDebugSupportedLanguage(languageId);
  },

  isDebuggerConfigured(): boolean {
    return isCompilerApiConfigured();
  },

  async runDebugSession(
    file: Pick<WorkspaceFile, 'name' | 'languageId' | 'content' | 'compilerVersion'>,
    breakpoints: readonly number[],
    stdin: string,
    options?: DebugSessionOptions
  ): Promise<DebugSessionResult> {
    const validation = validateDebugSessionInput(
      file,
      breakpoints,
      stdin,
      options?.maxEvents ?? DEFAULT_DEBUG_MAX_EVENTS
    );

    if (!validation.valid) {
      return makeDebugErrorResult(file, validation.reason, validation.message);
    }

    if (!isCompilerApiConfigured()) {
      return makeDebugErrorResult(
        file,
        'service_unavailable',
        'Compiler debugger service is unavailable because VITE_COMPILER_API_BASE_URL is not configured.'
      );
    }

    const payload: DebugExecutePayload = {
      language: 'python',
      source_code: file.content,
      breakpoints: validation.normalizedBreakpoints,
      stdin,
      max_events: validation.maxEvents,
    };

    try {
      const response = await compilerRequest<BackendDebugResponse>(API_ENDPOINTS.compiler.debug, {
        method: 'POST',
        signal: options?.signal,
        body: JSON.stringify(payload),
      });

      return normalizeDebugResponse(response, file);
    } catch (error) {
      return mapDebugClientError(error, file);
    }
  },
};
