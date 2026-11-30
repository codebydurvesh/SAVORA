import { NextResponse, type NextRequest } from 'next/server';
import { connectDB } from '@/lib/db/connect';
import { recordSecurityEvent } from '@/lib/security/audit';
import { SHIELD_DATA_HEADER, SHIELD_SIG_HEADER, verifyBlock } from '@/lib/security/edge-sign';
import { escapeHtml } from '@/lib/security/sanitize';
import { shieldMessage } from '@/lib/security/shield';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Sink for requests the EDGE middleware blocked (it cannot reach MongoDB). The middleware rewrites the offending
 * request here with an HMAC-signed description in `x-shield-data` / `x-shield-sig`. This route:
 *   - NEVER reads the request body (the rewrite forwards the original one: a 2 MB payload or an attack string must
 *     not be re-inspected or logged twice; the snippet travels in the signed header)
 *   - verifies the signature + freshness before logging anything, so clients cannot forge security events
 *     (a direct hit without a valid signature gets a plain 404)
 *   - stores the event synchronously under the reference the middleware generated, so the event exists before the
 *     403 reaches the client, then answers with an HTML page (browser navigation) or the JSON envelope
 */
function wantsHtml(req: NextRequest): boolean {
  const accept = req.headers.get('accept') ?? '';
  const dest = req.headers.get('sec-fetch-dest');
  return dest === 'document' || (accept.includes('text/html') && !accept.includes('application/json'));
}

function page(ref: string, status: number, message: string): string {
  const safeRef = escapeHtml(ref);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Blocked by SAVORA Shield</title>
<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#faf8f5;font-family:Inter,system-ui,sans-serif;color:#5f4c3b}
main{max-width:30rem;margin:1rem;padding:2.5rem 2rem;background:#fff;border-radius:1.5rem;box-shadow:0 10px 40px -10px rgba(0,0,0,.1);text-align:center}
h1{font-family:'Playfair Display',Georgia,serif;font-size:1.6rem;margin:1rem 0 .5rem}p{line-height:1.55;margin:.4rem 0}
code{background:#f3efe8;padding:.2rem .5rem;border-radius:.5rem;font-size:.9rem}a{display:inline-block;margin-top:1.25rem;padding:.7rem 1.5rem;border-radius:.9rem;background:#5c7f5c;color:#fff;text-decoration:none}</style></head>
<body><main role="alert" data-shield-status="${status}"><svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="#b39869" stroke-width="1.8" aria-hidden="true"><path d="M12 3l8 3v6c0 4.5-3.2 8.3-8 9-4.8-.7-8-4.5-8-9V6l8-3z"/><path d="M9 12l2 2 4-4"/></svg>
<h1>${escapeHtml(message)}</h1><p>This request looks unsafe, so SAVORA Shield stopped it. Nothing was changed.</p>
<p>Reference <code data-ref="${safeRef}">${safeRef}</code></p><a href="/">Back to SAVORA</a></main></body></html>`;
}

async function handle(req: NextRequest): Promise<Response> {
  const data = await verifyBlock(req.headers.get(SHIELD_DATA_HEADER), req.headers.get(SHIELD_SIG_HEADER)).catch(() => null);
  if (!data) return NextResponse.json({ success: false, message: 'Not found' }, { status: 404 });

  try {
    await connectDB();
  } catch {
    /* still answer; recordSecurityEvent handles the failure */
  }
  await recordSecurityEvent({
    eventId: data.ref,
    type: data.type,
    severity: data.severity,
    ip: data.ip,
    path: data.path,
    method: data.method,
    userAgent: data.ua,
    payload: data.payload,
    ruleIds: data.ruleIds,
    score: data.score,
    blocked: true,
    details: { layer: 'middleware', ...(data.details ?? {}) },
  });

  const status = data.status === 413 ? 413 : 403;
  const message = status === 413 ? `Request body is too large (ref ${data.ref})` : shieldMessage(data.ref);
  const headers = { 'X-Shield-Ref': data.ref, 'Cache-Control': 'no-store' };

  if (wantsHtml(req)) {
    return new Response(page(data.ref, status, status === 413 ? 'Request too large' : 'Request blocked by SAVORA Shield'), {
      status,
      headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' },
    });
  }
  return NextResponse.json({ success: false, message, errors: { _ref: [data.ref] } }, { status, headers });
}

export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const PATCH = handle;
export const DELETE = handle;
export const OPTIONS = handle;
export const HEAD = handle;
