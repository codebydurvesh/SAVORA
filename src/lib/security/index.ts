/**
 * SAVORA Shield - server-side barrel. NEVER import this from `middleware.ts` or client components:
 * it pulls in mongoose and node:crypto. The edge-safe modules (ip, waf, waf-rules, headers, csrf, edge-sign, ids,
 * limits, owasp, password-policy) are imported directly by the middleware.
 */
export { getClientIp, trustedProxyHops } from './ip';
export { inspectItems, inspectJson, inspectText, normalize, WAF_RULES, WAF_THRESHOLDS } from './waf';
export { shieldGuard, shieldError, shieldMessage, shieldMode } from './shield';
export { checkRateLimit, consume } from './rate-limit';
export { logSecurityEvent, recordSecurityEvent } from './audit';
export { newEventId, EVENT_ID_RE } from './ids';
export { evaluatePassword } from './password-policy';
export { guardPrompt, heuristicInjection } from './prompt-guard';
export { assertSafeImage } from './upload';
export { escapeRegex, escapeHtml, safeNext, maskEmail } from './sanitize';
