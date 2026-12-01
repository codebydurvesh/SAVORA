import { describe, expect, it } from 'vitest';
import { DEFAULT_BODY_LIMIT, RECIPE_UPLOAD_BODY_LIMIT, bodyLimitFor } from '@/lib/security/limits';

const UPLOAD = Math.floor(5.5 * 1024 * 1024);

describe('bodyLimitFor', () => {
  it('keeps the existing caps', () => {
    expect(bodyLimitFor('/api/auth/login', 'POST')).toBe(4 * 1024);
    expect(bodyLimitFor('/api/auth', 'POST')).toBe(4 * 1024);
    expect(bodyLimitFor('/api/recipes', 'POST')).toBe(UPLOAD);
    expect(bodyLimitFor('/api/recipes/', 'post')).toBe(UPLOAD);
    expect(bodyLimitFor('/api/assistant/transcribe', 'POST')).toBe(3 * 1024 * 1024);
    expect(bodyLimitFor('/api/ingredients', 'POST')).toBe(DEFAULT_BODY_LIMIT);
    expect(RECIPE_UPLOAD_BODY_LIMIT).toBe(UPLOAD);
  });

  it('gives the admin recipe uploads (POST create, PUT edit) the same 5.5 MB as POST /api/recipes', () => {
    expect(bodyLimitFor('/api/admin/recipes', 'POST')).toBe(UPLOAD);
    expect(bodyLimitFor('/api/admin/recipes/', 'POST')).toBe(UPLOAD);
    expect(bodyLimitFor('/api/admin/recipes/507f1f77bcf86cd799439011', 'PUT')).toBe(UPLOAD);
    expect(bodyLimitFor('/api/admin/recipes/507f1f77bcf86cd799439011/', 'put')).toBe(UPLOAD);
  });

  it('leaves every other admin / recipe route on the default', () => {
    for (const [path, method] of [
      ['/api/admin/recipes', 'GET'],
      ['/api/admin/recipes', 'PUT'],
      ['/api/admin/recipes/507f1f77bcf86cd799439011', 'POST'],
      ['/api/admin/recipes/507f1f77bcf86cd799439011', 'PATCH'],
      ['/api/admin/recipes/507f1f77bcf86cd799439011', 'DELETE'],
      ['/api/admin/recipes/507f1f77bcf86cd799439011/extra', 'PUT'],
      ['/api/admin/users', 'POST'],
      ['/api/admin/users/507f1f77bcf86cd799439011', 'PATCH'],
      ['/api/admin/users/507f1f77bcf86cd799439011', 'PUT'],
      ['/api/admin/overview', 'GET'],
      ['/api/admin/cart-analytics', 'GET'],
      ['/api/recipes/507f1f77bcf86cd799439011', 'PUT'],
      ['/api/recipes/507f1f77bcf86cd799439011', 'PATCH'],
      ['/api/recipes', 'PUT'],
      ['/api/administrator/recipes', 'POST'],
    ] as const) {
      expect(bodyLimitFor(path, method), `${method} ${path}`).toBe(DEFAULT_BODY_LIMIT);
    }
  });
});
