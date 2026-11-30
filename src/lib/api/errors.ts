/** Error that is safe to show to the client: it maps 1:1 to the `{ success: false, message, errors? }` envelope. */
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public errors?: Record<string, string[]>,
    /** extra response headers (e.g. `Retry-After`, `X-Shield-Ref`) */
    public headers?: Record<string, string>
  ) {
    super(message);
    this.name = 'ApiError';
  }
}
