import type { CartTrackBody } from '@/features/admin/types';
import { apiFetch } from '@/lib/client/api';

/** Normal request: cookies, 401 -> refresh -> retry and the `{ success, data }` envelope are handled by `apiFetch`. */
export async function sendTrackBody(body: CartTrackBody): Promise<void> {
  await apiFetch<{ recorded: number }>('/cart/track', { method: 'POST', body });
}

/**
 * Page-hide request. A plain `fetch` with `keepalive` survives the navigation; it is same-origin, so the browser adds the
 * `Origin` header the CSRF check (`src/lib/security/csrf.ts`) wants and sends the httpOnly cookies. There is no refresh /
 * retry here: if the access token already expired the request is simply lost (the next page load re-syncs the cart).
 * The body is at most ~15 KB, far below the 64 KB keepalive cap.
 */
export function sendTrackBodyKeepalive(body: CartTrackBody): void {
  try {
    void fetch('/api/cart/track', {
      method: 'POST',
      credentials: 'same-origin',
      keepalive: true,
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
    }).catch(() => undefined);
  } catch {
    /* ignore */
  }
}
