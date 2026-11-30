/**
 * Error types for `@/lib/ai`. SERVER-ONLY module tree (reads process.env, talks to Mongo): never import
 * `@/lib/ai` from a client component.
 */

/**
 * Thrown when AI cannot be used: no API key configured, every model in the fallback chain failed, or the
 * provider rejected our credentials. Callers MUST catch it and fall back to their rule-based path.
 */
export class AiUnavailableError extends Error {
  /** Why: 'not_configured' | 'all_models_failed' | 'auth' | 'budget'. Extra detail only - never contains prompts. */
  readonly reason: string;
  constructor(message = 'AI is unavailable', options?: { reason?: string; cause?: unknown }) {
    super(message);
    this.name = 'AiUnavailableError';
    this.reason = options?.reason ?? 'all_models_failed';
    if (options?.cause !== undefined) (this as { cause?: unknown }).cause = options.cause;
    Object.setPrototypeOf(this, AiUnavailableError.prototype);
  }
}

/** Bad caller input (e.g. an oversized or empty audio file). Not an outage: do not fall back silently. */
export class AiInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AiInputError';
    Object.setPrototypeOf(this, AiInputError.prototype);
  }
}

/** Low-level provider failure (HTTP status, timeout, network, empty completion). Internal to the AI layer. */
export class GroqError extends Error {
  readonly status?: number;
  readonly retryAfterMs?: number;
  /** Worth retrying the SAME model (429, 5xx, timeout, network). */
  readonly retryable: boolean;
  /** Retrying anything is pointless (401/403: bad key). */
  readonly fatal: boolean;
  readonly kind: 'http' | 'timeout' | 'network' | 'empty' | 'stream' | 'budget' | 'bad_response';
  /** Provider echo of an invalid generation (json_validate_failed) - used to salvage output, never logged. */
  readonly failedGeneration?: string;

  constructor(
    message: string,
    info: {
      status?: number;
      retryAfterMs?: number;
      retryable?: boolean;
      fatal?: boolean;
      kind?: GroqError['kind'];
      failedGeneration?: string;
    } = {}
  ) {
    super(message);
    this.name = 'GroqError';
    this.status = info.status;
    this.retryAfterMs = info.retryAfterMs;
    this.retryable = info.retryable ?? false;
    this.fatal = info.fatal ?? false;
    this.kind = info.kind ?? 'http';
    this.failedGeneration = info.failedGeneration;
    Object.setPrototypeOf(this, GroqError.prototype);
  }
}

/** Remove anything that looks like an API key / bearer token and bound the length (log-safe). */
export function sanitizeError(input: unknown, max = 200): string {
  const raw = input instanceof Error ? input.message : typeof input === 'string' ? input : String(input ?? '');
  return raw
    .replace(/gsk_[A-Za-z0-9_-]+/g, '[redacted-key]')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [redacted]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}
