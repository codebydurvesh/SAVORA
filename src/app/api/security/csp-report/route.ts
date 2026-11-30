import { apiHandler } from '@/lib/api';
import { logSecurityEvent } from '@/lib/security/audit';
import { readBodyLimited, stripControl, truncate } from '@/lib/security/sanitize';

export const runtime = 'nodejs';

interface CspBody {
  'violated-directive'?: string;
  'effective-directive'?: string;
  effectiveDirective?: string;
  'blocked-uri'?: string;
  blockedURL?: string;
  'document-uri'?: string;
  documentURL?: string;
  'script-sample'?: string;
  sample?: string;
  'source-file'?: string;
  sourceFile?: string;
}

function pickBody(json: unknown): CspBody | null {
  if (Array.isArray(json)) {
    const first = json.find((r) => r && typeof r === 'object' && (r as { body?: unknown }).body);
    return first ? ((first as { body: CspBody }).body ?? null) : null;
  }
  if (json && typeof json === 'object') {
    const legacy = (json as { 'csp-report'?: CspBody })['csp-report'];
    if (legacy && typeof legacy === 'object') return legacy;
  }
  return null;
}

function pathOf(uri: string | undefined): string {
  if (!uri) return '/';
  try {
    return new URL(uri).pathname;
  } catch {
    return '/';
  }
}

/**
 * POST /api/security/csp-report - browsers post CSP violations here (`report-uri`). Public, 8 KB cap, 30/min per IP,
 * stored as a low-severity `csp_violation` (never blocks anything). The body is deliberately NOT run through the WAF:
 * reports legitimately contain code fragments (`script-sample`); they are stored truncated and control-stripped and
 * rendered as text only.
 */
export const POST = apiHandler(
  async (req, { ip, requestId }) => {
    let text = '';
    try {
      text = await readBodyLimited(req, 8 * 1024);
    } catch {
      return new Response(null, { status: 204 });
    }
    let body: CspBody | null = null;
    try {
      body = pickBody(JSON.parse(text));
    } catch {
      body = null;
    }
    if (!body) return new Response(null, { status: 204 });

    const directive = body['effective-directive'] ?? body.effectiveDirective ?? body['violated-directive'] ?? 'unknown';
    const blocked = body['blocked-uri'] ?? body.blockedURL ?? '';
    const sample = body['script-sample'] ?? body.sample ?? '';
    await logSecurityEvent({
      type: 'csp_violation',
      severity: 'low',
      ip,
      path: pathOf(body['document-uri'] ?? body.documentURL),
      method: 'POST',
      userAgent: req.headers.get('user-agent') ?? undefined,
      payload: stripControl(truncate(`${directive} ${blocked} ${sample}`.trim(), 280)),
      blocked: false,
      requestId,
      details: { directive: truncate(String(directive), 60), blockedUri: truncate(String(blocked), 120), source: truncate(String(body['source-file'] ?? body.sourceFile ?? ''), 120) },
    });
    return new Response(null, { status: 204 });
  },
  { shield: 'off', rateLimit: { key: 'security:csp', limit: 30, windowSec: 60 } }
);
