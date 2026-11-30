import type { NextRequest } from 'next/server';

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  role: 'user' | 'admin';
}

export interface ApiContext<P = Record<string, string>> {
  params: P;
  user: SessionUser | null;
  ip: string;
  requestId: string;
}

export interface ApiHandlerOptions {
  /** default 'none' */
  auth?: 'none' | 'optional' | 'required' | 'admin';
  /** delegates to @/lib/security/rate-limit */
  rateLimit?: { key: string; limit: number; windowSec: number };
  /** SAVORA Shield body/query inspection profile: 'standard' (default), 'strict' (auth endpoints) or 'off'. Feature routes keep the default. */
  shield?: 'strict' | 'standard' | 'off';
  /** override the body size cap (default comes from security/limits.ts) */
  maxBodyBytes?: number;
}

export type ApiRouteFn<P> = (req: NextRequest, ctx: ApiContext<P>) => Promise<Response | unknown>;
