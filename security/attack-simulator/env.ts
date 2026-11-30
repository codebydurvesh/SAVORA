import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * A tiny `.env` parser (the simulator may not use dotenv). It only READS values into memory:
 * nothing from `.env.local` is ever printed, logged, written to the report or sent anywhere except the app's own login form.
 */

export function parseEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const rawLine of text.replace(/^\ufeff/, '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_.-]*)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    let value = m[2].trim();
    if ((value.startsWith('"') && value.endsWith('"') && value.length >= 2) || (value.startsWith("'") && value.endsWith("'") && value.length >= 2)) {
      const quote = value[0];
      value = value.slice(1, -1);
      if (quote === '"') value = value.replace(/\\n/g, '\n').replace(/\\"/g, '"');
    } else {
      const hash = value.search(/\s#/);
      if (hash >= 0) value = value.slice(0, hash).trim();
    }
    out[m[1]] = value;
  }
  return out;
}

/** Reads `.env.local` then `.env` from `dir` (first definition wins). Missing files are fine. */
export function loadProjectEnv(dir: string): Record<string, string> {
  const merged: Record<string, string> = {};
  for (const name of ['.env.local', '.env']) {
    const file = join(dir, name);
    if (!existsSync(file)) continue;
    try {
      const parsed = parseEnv(readFileSync(file, 'utf8'));
      for (const [k, v] of Object.entries(parsed)) if (!(k in merged)) merged[k] = v;
    } catch {
      /* unreadable env file: treat as absent */
    }
  }
  return merged;
}

export interface AdminCreds {
  email: string;
  password: string;
}

/** Seeded admin credentials, used ONLY for read-only evidence queries and the Security Center scene. Optional. */
export function adminCredsFrom(env: Record<string, string | undefined>): AdminCreds | null {
  const email = env.SEED_ADMIN_EMAIL?.trim();
  const password = env.SEED_ADMIN_PASSWORD;
  if (!email || !password) return null;
  return { email, password };
}

/** Simulator settings: the process environment wins over the project env files. */
export function simSettings(project: Record<string, string>): {
  ATTACK_SIM_ALLOWED_HOSTS?: string;
  ATTACK_SIM_CONFIRM_REMOTE?: string;
  ATTACK_SIM_TARGET?: string;
} {
  const pick = (k: string) => process.env[k] ?? project[k];
  return {
    ATTACK_SIM_ALLOWED_HOSTS: pick('ATTACK_SIM_ALLOWED_HOSTS') || undefined,
    ATTACK_SIM_CONFIRM_REMOTE: pick('ATTACK_SIM_CONFIRM_REMOTE') || undefined,
    ATTACK_SIM_TARGET: pick('ATTACK_SIM_TARGET') || undefined,
  };
}

/** Installed Next.js version from the local node_modules (recorded in the report for the CVE-2025-29927 attack). */
export function readNextVersion(cwd: string): string | null {
  try {
    const pkg = JSON.parse(readFileSync(join(cwd, 'node_modules', 'next', 'package.json'), 'utf8')) as { version?: string };
    return typeof pkg.version === 'string' ? pkg.version : null;
  } catch {
    return null;
  }
}
