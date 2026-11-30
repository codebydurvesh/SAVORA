'use client';

import { Clock, ShieldAlert } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ApiClientError } from '@/lib/client/api';

export interface AuthErrorInfo {
  message: string;
  status?: number;
  /** public event reference (`EVT-XXXXXXXX`) when SAVORA Shield blocked the request */
  ref?: string;
  /** seconds until another attempt is allowed (smart lockout / rate limit) */
  retryAfterSec?: number;
}

const REF_RE = /EVT-[0-9A-HJKMNP-TV-Z]{8}/;

/** Turns whatever a login/signup call threw into the info the notice needs. Never exposes detection details. */
export function toAuthError(err: unknown, fallback: string): AuthErrorInfo {
  if (err instanceof ApiClientError) {
    const retry = Number(err.errors?._retryAfterSec?.[0]);
    return {
      message: err.message || fallback,
      status: err.status,
      ref: err.errors?._ref?.[0] ?? err.message.match(REF_RE)?.[0],
      retryAfterSec: Number.isFinite(retry) && retry > 0 ? retry : undefined,
    };
  }
  return { message: fallback };
}

/**
 * The single error surface of the login / signup forms (`data-testid="auth-error"`):
 *  - amber shield notice when SAVORA Shield blocked the request (403 + reference)
 *  - amber lock notice with a live countdown when smart lockout / rate limiting answered 429
 *  - plain red message otherwise
 */
export default function ShieldNotice({ error }: { error: AuthErrorInfo | null }) {
  const [remaining, setRemaining] = useState<number | null>(null);

  useEffect(() => {
    if (!error?.retryAfterSec) {
      setRemaining(null);
      return;
    }
    let left = error.retryAfterSec;
    setRemaining(left);
    const timer = window.setInterval(() => {
      left -= 1;
      setRemaining(Math.max(0, left));
      if (left <= 0) window.clearInterval(timer);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [error]);

  if (!error) return null;

  if (error.status === 403 && error.ref) {
    return (
      <div
        role="alert"
        data-testid="auth-error"
        data-kind="shield"
        data-ref={error.ref}
        className="mb-6 flex gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900"
      >
        <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0" aria-hidden />
        <div>
          <p className="font-semibold">{error.message}</p>
          <p className="mt-1 text-amber-800">Your request looked unsafe, so nothing was processed.</p>
        </div>
      </div>
    );
  }

  if (error.status === 429) {
    const left = remaining ?? error.retryAfterSec;
    return (
      <div
        role="alert"
        data-testid="auth-error"
        data-kind="locked"
        className="mb-6 flex gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900"
      >
        <Clock className="mt-0.5 h-5 w-5 shrink-0" aria-hidden />
        <div>
          <p className="font-semibold">Too many attempts</p>
          <p className="mt-1 text-amber-800">
            {left && left > 0 ? `For your protection, try again in ${left} second${left === 1 ? '' : 's'}.` : 'You can try again now.'}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div
      role="alert"
      data-testid="auth-error"
      data-kind="error"
      className="mb-6 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-600"
    >
      {error.message}
    </div>
  );
}
