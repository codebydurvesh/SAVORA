import mongoose from 'mongoose';
import type { NextRequest } from 'next/server';
import { z, type ZodError, type ZodType, type ZodTypeDef } from 'zod';
import { ApiError } from './errors';

/** Group zod issues by dotted field path: `{ 'ingredients.0.name': ['Required'] }` (root issues use `_`). */
export function flattenZodError(error: ZodError): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const key = issue.path.length ? issue.path.join('.') : '_';
    (out[key] ??= []).push(issue.message);
  }
  return out;
}

function firstMessage(errors: Record<string, string[]>): string {
  const first = Object.entries(errors)[0];
  if (!first) return 'Validation failed';
  const [field, msgs] = first;
  return field === '_' ? msgs[0] : `${field}: ${msgs[0]}`;
}

/** A zod schema with any input type (coercions / defaults / preprocess) producing T. */
export type Schema<T> = ZodType<T, ZodTypeDef, unknown>;

function validate<T>(schema: Schema<T>, raw: unknown): T {
  const result = schema.safeParse(raw);
  if (!result.success) {
    const errors = flattenZodError(result.error);
    throw new ApiError(400, firstMessage(errors), errors);
  }
  return result.data;
}

/** Parse + validate a JSON body. Throws ApiError(400) with field errors. */
export async function parseBody<T>(req: NextRequest, schema: Schema<T>): Promise<T> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    throw new ApiError(400, 'Request body must be valid JSON');
  }
  return validate(schema, raw);
}

/** Validate URL search params (`?a=1&b=2`). Empty values (`?a=`) are treated as absent. Throws ApiError(400). */
export function parseQuery<T>(req: NextRequest, schema: Schema<T>): T {
  const raw: Record<string, string> = {};
  for (const [key, value] of req.nextUrl.searchParams.entries()) {
    if (value !== '' && !(key in raw)) raw[key] = value;
  }
  return validate(schema, raw);
}

/** Validate an already-extracted plain object (e.g. the text fields of a multipart form). */
export function parseObject<T>(raw: unknown, schema: Schema<T>): T {
  return validate(schema, raw);
}

/** Read a multipart/form-data body. Throws ApiError(400) when the body is not a valid form. */
export async function readFormData(req: NextRequest): Promise<FormData> {
  try {
    return await req.formData();
  } catch {
    throw new ApiError(400, 'Request body must be multipart/form-data');
  }
}

export function isValidObjectId(id: string): boolean {
  return typeof id === 'string' && /^[a-fA-F0-9]{24}$/.test(id) && mongoose.Types.ObjectId.isValid(id);
}

/** zod: 24-char hex ObjectId string. */
export const objectIdSchema = z.string().refine(isValidObjectId, { message: 'Invalid id' });

/** zod: JSON string (multipart field) -> parsed value, passed through to `schema`. */
export function jsonField<T extends z.ZodTypeAny>(schema: T) {
  return z.preprocess((v) => {
    if (typeof v !== 'string') return v;
    try {
      return JSON.parse(v);
    } catch {
      return v;
    }
  }, schema);
}

/** Escape user input before using it inside a RegExp (prevents regex injection / ReDoS patterns). */
export function escapeRegex(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
