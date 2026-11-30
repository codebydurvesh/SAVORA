import { z } from 'zod';
import type { Overview } from './stats';

export const digestSchema = z.object({
  headline: z.string().min(5).max(160),
  bullets: z.array(z.string().min(3).max(220)).min(2).max(6),
  recommendations: z.array(z.string().min(3).max(220)).min(1).max(5),
});
export type Digest = z.infer<typeof digestSchema>;

/** Last IPv4 octet / IPv6 tail masked: neither the model nor the digest needs a full address. */
export function maskIp(ip: string): string {
  return ip.includes(':') ? `${ip.split(':').slice(0, 3).join(':')}::x` : ip.replace(/\.\d+$/, '.x');
}

/** Rule-based digest from the same numbers (also the AI-unavailable fallback). */
export function rulesDigest(o: Overview): Digest {
  const { totals } = o;
  const top = o.byType[0];
  const headline = totals.events
    ? `${totals.events} security events in the last ${o.window.hours}h, ${Math.round(totals.blockRate * 100)}% blocked`
    : `No security events in the last ${o.window.hours}h`;
  const bullets: string[] = [];
  if (top) bullets.push(`Most frequent: ${top.label} (${top.count} events, ${top.blocked} blocked).`);
  if (totals.critical) {
    bullets.push(`${totals.critical} critical event${totals.critical === 1 ? '' : 's'} (token reuse or middleware-bypass attempts) need a look.`);
  }
  if (o.topIps[0]) {
    bullets.push(`Busiest source ${maskIp(o.topIps[0].ip)} produced ${o.topIps[0].count} events across ${o.topIps[0].types.length} attack types.`);
  }
  bullets.push(`${o.activeLockouts} active lockout${o.activeLockouts === 1 ? '' : 's'}; ${totals.uniqueIps} distinct source address${totals.uniqueIps === 1 ? '' : 'es'}.`);
  if (bullets.length < 2) bullets.push('Shield is active; nothing unusual to report.');

  const recommendations: string[] = [];
  if (o.byType.some((t) => t.type === 'credential_stuffing' || t.type === 'brute_force')) {
    recommendations.push('Review the lockouts panel; unlock any legitimate user and consider enforcing MFA.');
  }
  if (o.byType.some((t) => t.type === 'token_reuse')) {
    recommendations.push('Ask affected users to sign in again and change their password (their sessions were revoked).');
  }
  if (o.byType.some((t) => t.type === 'middleware_bypass_attempt')) {
    recommendations.push('Confirm the installed Next.js version is patched against CVE-2025-29927.');
  }
  if (!recommendations.length) recommendations.push('Keep CSP_MODE=enforce and review this digest after the next release.');
  return { headline, bullets: bullets.slice(0, 6), recommendations: recommendations.slice(0, 5) };
}
