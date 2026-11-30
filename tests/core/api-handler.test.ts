import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { ApiError, apiHandler, fail, isValidObjectId, ok, parseBody, parseQuery } from '@/lib/api';
import { callRoute, createTestUser, setupTestDB } from '../helpers';

setupTestDB();

describe('apiHandler', () => {
  it('wraps plain return values in the success envelope', async () => {
    const handler = apiHandler(async () => ({ hello: 'world' }));
    const res = await callRoute(handler);
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ success: true, data: { hello: 'world' } });
    expect(res.headers.get('x-request-id')).toBeTruthy();
  });

  it('returns a Response as-is without reading its body (streaming safe)', async () => {
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('hello '));
        controller.enqueue(encoder.encode('stream'));
        controller.close();
      },
    });
    const original = new Response(stream, { headers: { 'content-type': 'text/plain; charset=utf-8' } });
    const handler = apiHandler(async () => original);

    const res = await callRoute(handler, { readBody: false });
    expect(res.response).toBe(original); // same object, untouched
    expect(res.headers.get('content-type')).toContain('text/plain');
    expect(original.bodyUsed).toBe(false);
    expect(await original.text()).toBe('hello stream');
  });

  it('passes through ok() / fail() responses with their own status', async () => {
    expect((await callRoute(apiHandler(async () => ok({ a: 1 }, { status: 201, message: 'made' })))).status).toBe(201);
    const failed = await callRoute(apiHandler(async () => fail(418, 'teapot', { x: ['bad'] })));
    expect(failed.status).toBe(418);
    expect(failed.json).toEqual({ success: false, message: 'teapot', errors: { x: ['bad'] } });
  });

  it('maps ApiError, ZodError and unknown errors to the failure envelope', async () => {
    const apiErr = await callRoute(
      apiHandler(async () => {
        throw new ApiError(409, 'Conflict', { field: ['dup'] });
      })
    );
    expect(apiErr.status).toBe(409);
    expect(apiErr.json).toEqual({ success: false, message: 'Conflict', errors: { field: ['dup'] } });

    const zodErr = await callRoute(
      apiHandler(async () => {
        z.object({ n: z.number() }).parse({ n: 'x' });
      })
    );
    expect(zodErr.status).toBe(400);
    expect(zodErr.json.errors.n).toBeTruthy();

    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const boom = await callRoute(
      apiHandler(async () => {
        throw new Error('secret internals');
      })
    );
    spy.mockRestore();
    expect(boom.status).toBe(500);
    expect(boom.json).toEqual({ success: false, message: 'Internal server error' });
  });

  it('passes route params through and resolves auth levels', async () => {
    const handler = apiHandler<{ id: string }>(async (_req, { params, user }) => ({ id: params.id, user: user?.email ?? null }), {
      auth: 'optional',
    });
    const anon = await callRoute(handler, { params: { id: '7' } });
    expect(anon.json.data).toEqual({ id: '7', user: null });

    const { user, cookie } = await createTestUser();
    const authed = await callRoute(handler, { params: { id: '7' }, cookie });
    expect(authed.json.data).toEqual({ id: '7', user: user.email });
  });

  it('enforces required and admin auth', async () => {
    const required = apiHandler(async () => 'ok', { auth: 'required' });
    const admin = apiHandler(async () => 'ok', { auth: 'admin' });
    const normal = await createTestUser();
    const boss = await createTestUser({ role: 'admin' });

    expect((await callRoute(required)).status).toBe(401);
    expect((await callRoute(required, { cookie: normal.cookie })).status).toBe(200);
    expect((await callRoute(admin)).status).toBe(401);
    expect((await callRoute(admin, { cookie: normal.cookie })).status).toBe(403);
    expect((await callRoute(admin, { cookie: boss.cookie })).status).toBe(200);
  });

  it('exposes request context (ip, requestId) and never trusts a client-supplied X-Forwarded-For', async () => {
    const handler = apiHandler(async (_req, ctx) => ({ ip: ctx.ip, hasId: ctx.requestId.length > 10 }));
    const headers = { 'x-forwarded-for': '203.0.113.9, 10.0.0.1' };
    const previous = process.env.TRUSTED_PROXY_HOPS;
    try {
      // no trusted proxy (local dev / tests): the header is ignored, so nobody can pick their own rate-limit bucket
      process.env.TRUSTED_PROXY_HOPS = '0';
      expect((await callRoute(handler, { headers })).json.data).toEqual({ ip: '127.0.0.1', hasId: true });
      // one trusted proxy (Vercel): the entry that proxy appended (rightmost)
      process.env.TRUSTED_PROXY_HOPS = '1';
      expect((await callRoute(handler, { headers })).json.data).toEqual({ ip: '10.0.0.1', hasId: true });
      // two trusted hops
      process.env.TRUSTED_PROXY_HOPS = '2';
      expect((await callRoute(handler, { headers })).json.data).toEqual({ ip: '203.0.113.9', hasId: true });
    } finally {
      if (previous === undefined) delete process.env.TRUSTED_PROXY_HOPS;
      else process.env.TRUSTED_PROXY_HOPS = previous;
    }
  });
});

describe('validation helpers', () => {
  it('parseBody validates JSON and reports field errors', async () => {
    const schema = z.object({ email: z.string().email(), age: z.coerce.number().int().min(1).default(5) });
    const handler = apiHandler(async (req) => parseBody(req, schema));
    const good = await callRoute(handler, { method: 'POST', body: { email: 'a@b.co' } });
    expect(good.json.data).toEqual({ email: 'a@b.co', age: 5 });
    const bad = await callRoute(handler, { method: 'POST', body: { email: 'nope' } });
    expect(bad.status).toBe(400);
    expect(bad.json.errors.email).toBeTruthy();
  });

  it('parseQuery coerces query params and ignores empty values', async () => {
    const handler = apiHandler(async (req) => parseQuery(req, z.object({ n: z.coerce.number().default(1), q: z.string().optional() })));
    const res = await callRoute(handler, { url: '/api/x?n=3&q=' });
    expect(res.json.data).toEqual({ n: 3 });
  });

  it('isValidObjectId only accepts 24-char hex ids', () => {
    expect(isValidObjectId('507f1f77bcf86cd799439011')).toBe(true);
    expect(isValidObjectId('507f1f77bcf86cd79943901')).toBe(false);
    expect(isValidObjectId('zzzzzzzzzzzzzzzzzzzzzzzz')).toBe(false);
    expect(isValidObjectId('abcdefghijkl')).toBe(false); // 12-char strings are NOT valid here
  });
});
