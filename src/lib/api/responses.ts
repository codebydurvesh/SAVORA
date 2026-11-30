import { NextResponse } from 'next/server';

/** Success envelope: `{ success: true, data, message? }`. */
export function ok<T>(
  data: T,
  init?: { status?: number; message?: string; headers?: HeadersInit }
): NextResponse {
  const body: { success: true; data: T; message?: string } = { success: true, data };
  if (init?.message) body.message = init.message;
  return NextResponse.json(body, { status: init?.status ?? 200, headers: init?.headers });
}

/** Failure envelope: `{ success: false, message, errors? }`. */
export function fail(status: number, message: string, errors?: Record<string, string[]>): NextResponse {
  const body: { success: false; message: string; errors?: Record<string, string[]> } = {
    success: false,
    message,
  };
  if (errors && Object.keys(errors).length > 0) body.errors = errors;
  return NextResponse.json(body, { status });
}
