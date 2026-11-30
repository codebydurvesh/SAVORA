import type { NextRequest } from 'next/server';
import type { ZodType, ZodTypeDef } from 'zod';
import { ApiError, parseObject } from '@/lib/api';

/** Rate-limit rules shared by the shopping-list routes (ARCHITECTURE section 8: AI routes are rate limited). */
export const RL_READ = { key: 'shopping-list:read', limit: 120, windowSec: 60 } as const;
export const RL_WRITE = { key: 'shopping-list:write', limit: 90, windowSec: 60 } as const;
export const RL_GENERATE = { key: 'shopping-list:generate', limit: 12, windowSec: 60 } as const;
export const RL_AI = { key: 'shopping-list:ai', limit: 10, windowSec: 60 } as const;

/** Body that may be empty (all fields optional): an empty body is validated as `{}`. */
export async function parseOptionalBody<T>(req: NextRequest, schema: ZodType<T, ZodTypeDef, unknown>): Promise<T> {
  const raw = await req.text();
  if (!raw.trim()) return parseObject({}, schema);
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new ApiError(400, 'Request body must be valid JSON');
  }
  return parseObject(json, schema);
}
