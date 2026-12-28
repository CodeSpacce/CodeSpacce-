export type ApiErrorCode =
  | 'ABORTED'
  | 'CANCELLED'
  | 'NETWORK_ERROR'
  | 'TIMEOUT'
  | 'BAD_REQUEST'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'PAYLOAD_TOO_LARGE'
  | 'VALIDATION_ERROR'
  | 'RATE_LIMITED'
  | 'SERVER_ERROR'
  | 'INVALID_RESPONSE'
  | 'NOT_CONFIGURED'
  | 'UNKNOWN';

export interface ApiConflictMetadata {
  file_id?: number;
  expected_version?: number;
  current_version?: number;
  current_updated_at?: string;
  conflicting_paths?: string[];
  [key: string]: unknown;
}

export interface ApiError {
  status: number;
  code: ApiErrorCode;
  message: string;
  details?: unknown;
  conflict?: ApiConflictMetadata;
  retryAfterSeconds?: number;
}

export interface ApiResponse<T> {
  data: T;
  message?: string;
}
