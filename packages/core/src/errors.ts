export type ErrorCode =
  | 'bad_request'
  | 'validation_failed'
  | 'unauthorized'
  | 'session_expired'
  | 'refresh_reused'
  | 'forbidden'
  | 'csrf_failed'
  | 'not_found'
  | 'conflict'
  | 'provider_managed'
  | 'payload_too_large'
  | 'rate_limited'
  | 'invite_invalid'
  | 'challenge_invalid'
  | 'passkey_invalid'
  | 'recovery_invalid'
  | 'invalid_grant'
  | 'last_passkey'
  | 'unavailable'
  | 'internal';

export class HttpError extends Error {
  readonly status: number;
  readonly code: ErrorCode;
  readonly details?: unknown;
  readonly headers: Record<string, string>;

  constructor(
    status: number,
    code: ErrorCode,
    message: string,
    options?: { details?: unknown; headers?: Record<string, string> },
  ) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
    this.details = options?.details;
    this.headers = options?.headers ?? {};
  }
}
