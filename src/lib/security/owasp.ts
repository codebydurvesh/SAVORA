/**
 * Event type -> OWASP category (Top 10:2021, plus LLM01 from the OWASP Top 10 for LLM Applications).
 * Pure data (edge-safe, also imported by the dashboard). Swap `OWASP_EDITION`/the table to change edition.
 */
export const OWASP_EDITION = '2021';

export const OWASP_LABELS: Record<string, string> = {
  A01: 'Broken Access Control',
  A02: 'Cryptographic Failures',
  A03: 'Injection',
  A04: 'Insecure Design',
  A05: 'Security Misconfiguration',
  A06: 'Vulnerable and Outdated Components',
  A07: 'Identification and Authentication Failures',
  A08: 'Software and Data Integrity Failures',
  A09: 'Security Logging and Monitoring Failures',
  A10: 'Server-Side Request Forgery',
  LLM01: 'Prompt Injection',
  OTHER: 'Other',
};

export interface EventTypeInfo {
  owasp: string;
  label: string;
}

export const EVENT_TYPES: Record<string, EventTypeInfo> = {
  nosqli: { owasp: 'A03', label: 'NoSQL injection' },
  sqli: { owasp: 'A03', label: 'SQL injection' },
  xss: { owasp: 'A03', label: 'Cross-site scripting' },
  command_injection: { owasp: 'A03', label: 'Command / template injection' },
  path_traversal: { owasp: 'A01', label: 'Path traversal' },
  mass_assignment: { owasp: 'A01', label: 'Mass assignment' },
  csrf: { owasp: 'A01', label: 'Cross-site request forgery' },
  prototype_pollution: { owasp: 'A08', label: 'Prototype pollution' },
  brute_force: { owasp: 'A07', label: 'Brute force lockout' },
  credential_stuffing: { owasp: 'A07', label: 'Credential stuffing' },
  distributed_attack: { owasp: 'A07', label: 'Distributed login attack' },
  token_reuse: { owasp: 'A07', label: 'Refresh token reuse' },
  honeypot: { owasp: 'A07', label: 'Honeypot triggered' },
  login_failed: { owasp: 'A07', label: 'Failed login' },
  login_new_device: { owasp: 'A07', label: 'Login from a new device' },
  refresh_token_rejected: { owasp: 'A07', label: 'Refresh token rejected' },
  register_duplicate_email: { owasp: 'A07', label: 'Duplicate registration' },
  jwt_forged: { owasp: 'A02', label: 'Forged / tampered token' },
  middleware_bypass_attempt: { owasp: 'A06', label: 'Middleware bypass attempt' },
  rate_limited: { owasp: 'A04', label: 'Rate limited' },
  oversized_payload: { owasp: 'A04', label: 'Oversized / nested payload' },
  upload_rejected: { owasp: 'A04', label: 'Upload rejected' },
  csp_violation: { owasp: 'A05', label: 'CSP violation report' },
  admin_action: { owasp: 'A09', label: 'Admin action' },
  prompt_injection: { owasp: 'LLM01', label: 'Prompt injection' },
  prompt_leak_attempt: { owasp: 'LLM01', label: 'Prompt leak attempt' },
};

export function owaspFor(type: string): string {
  return EVENT_TYPES[type]?.owasp ?? 'OTHER';
}

export function labelFor(type: string): string {
  return EVENT_TYPES[type]?.label ?? type.replace(/_/g, ' ');
}
