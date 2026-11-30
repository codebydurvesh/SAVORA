/**
 * STUB (CONV) - SEC replaces the body with a persistent audit log. The export signature is fixed.
 * Called by auth routes for suspicious / notable events.
 */
export async function logSecurityEvent(evt: {
  type: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  ip: string;
  path: string;
  userAgent?: string;
  email?: string;
  payload?: string;
  blocked: boolean;
  details?: Record<string, unknown>;
}): Promise<string | null> {
  void evt;
  return null;
}
