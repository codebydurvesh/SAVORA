import { bold, box, cyan, dim, gray, green, red, sleep, yellow } from './ansi';
import { COUNTDOWN_SEC, REQUEST_BUDGET, TOOL_NAME } from './config';
import type { Mode } from './types';

/** Console presentation: banner, disclaimer and the consent countdown. ASCII only (works in every Windows code page). */

export function bannerText(): string {
  const art = [
    '  ____    _  __     __ ___   ____      _   ',
    ' / ___|  / \\ \\ \\   / // _ \\ |  _ \\    / \\  ',
    ' \\___ \\ / _ \\ \\ \\ / /| | | || |_) |  / _ \\ ',
    '  ___) / ___ \\ \\ V / | |_| ||  _ <  / ___ \\',
    ' |____/_/   \\_\\ \\_/   \\___/ |_| \\_\\/_/   \\_\\',
  ];
  return [
    '',
    ...art.map((l) => cyan(l)),
    '',
    `  ${bold('ETHICAL ATTACK SIMULATOR')}   ${dim(TOOL_NAME)}`,
    `  ${dim('A controlled, self-targeted security test: it proves the defences work.')}`,
    '',
  ].join('\n');
}

export function disclaimerLines(opts: { target: string; mode: Mode; remote: boolean; adminEvidence: boolean }): string[] {
  const modeText = opts.mode === 'all' ? 'visual browser demo, then API attack suites' : opts.mode === 'visual' ? 'visual browser demo' : 'API attack suites';
  return [
    bold(yellow('ETHICAL SECURITY SIMULATION - READ BEFORE CONTINUING')),
    '',
    `Target       : ${bold(opts.target)}${opts.remote ? red('  (REMOTE: confirmed as your own system)') : ''}`,
    `Run          : ${modeText}`,
    '',
    'What this does',
    '  - Sends simulated attacks (SQL/NoSQL injection, XSS, brute force, token forgery, ...)',
    '    to the login page and API of YOUR OWN SAVORA instance, using inert test strings.',
    '  - Creates a few throw-away accounts named  something-xxxxxxxx@savora.test',
    '    (a reserved domain that can never receive e-mail) and deletes them afterwards.',
    `  - Sends at most ${REQUEST_BUDGET} requests, one at a time, with pacing. No flooding.`,
    '',
    'What this never does',
    '  - touch any host that is not localhost / 127.0.0.1 / ::1 or in ATTACK_SIM_ALLOWED_HOSTS',
    '  - attack, log in as, or modify any real user, the seeded demo user or the admin',
    opts.adminEvidence ? '  - use the admin account for anything except read-only Security Center evidence lookups' : '  - use any admin credentials (evidence lookups are disabled)',
    '  - run a shell command or exploit on the server',
    '',
    'Only run this against a system you own or have written permission to test.',
  ];
}

export function printDisclaimer(write: (s: string) => void, opts: Parameters<typeof disclaimerLines>[0]): void {
  write(`\n${box(disclaimerLines(opts), yellow, 78)}\n`);
}

/**
 * Consent countdown. `--yes` skips it for loopback targets; a remote (allow-listed) target ALWAYS gets it.
 * Ctrl+C during the countdown aborts before a single request has been sent.
 */
export async function consentCountdown(opts: { yes: boolean; remote: boolean; seconds?: number; write: (s: string) => void; isTty: boolean }): Promise<void> {
  const seconds = opts.seconds ?? COUNTDOWN_SEC;
  if (opts.yes && !opts.remote) {
    opts.write(`${gray('  --yes given: countdown skipped (loopback target).')}\n\n`);
    return;
  }
  for (let s = seconds; s > 0; s--) {
    if (opts.isTty) opts.write(`\r  ${yellow(`Starting in ${s}s`)}  ${dim('(Ctrl+C to abort)')}   `);
    else opts.write(`  Starting in ${s}s\n`);
    await sleep(1000);
  }
  opts.write(opts.isTty ? `\r${' '.repeat(60)}\r` : '');
  opts.write(`  ${green('Go.')}\n\n`);
}

export function section(title: string): string {
  return `\n${bold(cyan(`== ${title} ${'='.repeat(Math.max(2, 70 - title.length))}`))}`;
}
