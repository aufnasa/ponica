import type { ApiErrorBody, ApiErrorCode } from "@ponica/shared";

/**
 * Domain error carrying an `ApiErrorCode`. Route handlers throw this; the app's single
 * `onError` hook turns it into the documented `{ error: { code, message } }` envelope.
 */
export class ApiError extends Error {
  readonly code: ApiErrorCode;
  readonly status: number;
  readonly retryAfterSeconds: number | undefined;

  constructor(code: ApiErrorCode, message: string, status?: number, retryAfterSeconds?: number) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status ?? defaultStatus(code);
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/** HTTP status mapping from docs/api-contract.md ("Status code mapping"). */
export function defaultStatus(code: ApiErrorCode): number {
  switch (code) {
    case "AUTH_REQUIRED":
    case "INVALID_CREDENTIALS":
      return 401;
    case "SIGNUPS_LOCKED":
    case "FORBIDDEN":
      return 403;
    case "NOT_FOUND":
      return 404;
    case "EMAIL_TAKEN":
    case "SLOTS_EXCEEDED":
      return 409;
    case "INVALID_INPUT":
      return 400;
    case "UPLOAD_TOO_LARGE":
      return 413;
    case "UNSUPPORTED_IMAGE":
      return 415;
    case "RATE_LIMITED":
    case "AI_DAILY_LIMIT_REACHED":
      return 429;
    case "AI_UNAVAILABLE":
      return 503;
    case "INTERNAL":
    default:
      return 500;
  }
}

export function errorBody(error: {
  code: ApiErrorCode;
  message: string;
  retryAfterSeconds?: number | undefined;
}): ApiErrorBody {
  const body: ApiErrorBody = { error: { code: error.code, message: error.message } };
  if (error.retryAfterSeconds !== undefined) body.error.retryAfterSeconds = error.retryAfterSeconds;
  return body;
}

/** HTTPException from Hono (thrown by middleware/parsers) mapped onto our envelope. */
export function codeForStatus(status: number): ApiErrorCode {
  if (status === 401) return "AUTH_REQUIRED";
  if (status === 403) return "FORBIDDEN";
  if (status === 404) return "NOT_FOUND";
  if (status === 405) return "INVALID_INPUT";
  if (status === 409) return "INVALID_INPUT";
  if (status === 413) return "UPLOAD_TOO_LARGE";
  if (status === 415) return "UNSUPPORTED_IMAGE";
  if (status === 429) return "RATE_LIMITED";
  return "INTERNAL";
}
