/**
 * STUB (CONV) - SEC replaces the body with a real limiter. The export signature is fixed.
 * Called by apiHandler when a route declares `rateLimit`.
 */
export async function checkRateLimit(
  rule: { key: string; limit: number; windowSec: number },
  ctx: { ip: string; userId?: string }
): Promise<{ allowed: boolean; remaining: number; retryAfterSec?: number }> {
  void ctx;
  return { allowed: true, remaining: rule.limit };
}
