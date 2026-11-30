import { CATALOGUE } from '../catalogue';
import { ABUSE_ATTACKS } from './abuse';
import { ACCESS_ATTACKS } from './access';
import { AUTH_ATTACKS } from './auth';
import { COLLATERAL_ATTACKS } from './collateral';
import { CONFIG_ATTACKS } from './configuration';
import type { AttackFn } from './helpers';
import { INJECTION_ATTACKS } from './injection';
import { LLM_ATTACKS } from './llm';
import { SESSION_ATTACKS } from './session';
import { XSS_ATTACKS } from './xss';

/** Every attack implementation by catalogue id. */
export const ATTACKS: Record<string, AttackFn> = {
  ...INJECTION_ATTACKS,
  ...XSS_ATTACKS,
  ...AUTH_ATTACKS,
  ...SESSION_ATTACKS,
  ...ACCESS_ATTACKS,
  ...CONFIG_ATTACKS,
  ...ABUSE_ATTACKS,
  ...LLM_ATTACKS,
  ...COLLATERAL_ATTACKS,
};

/**
 * Execution order = the request budget of plan 09 section 2.10:
 * passive checks -> injection -> XSS -> access with sessions -> tokens -> AI -> enumeration -> XFF -> brute force ->
 * stuffing -> collateral -> clean-up. Injection runs before brute force, unfamiliar-device logins before stuffing,
 * collateral last, so the attacks do not lock each other out.
 */
export const EXECUTION_ORDER: readonly string[] = [
  // passive
  'AT-CFG-01',
  'AT-CFG-02',
  'AT-CFG-04',
  'AT-CFG-05',
  'AT-ACL-06',
  'AT-ACL-07',
  'AT-ACL-08',
  'AT-ACL-09',
  'AT-ACL-02',
  'AT-ABU-01',
  'AT-ABU-02',
  'AT-ABU-03',
  'AT-ACL-04',
  'AT-ACL-05',
  // injection
  'AT-INJ-01',
  'AT-INJ-02',
  'AT-INJ-03',
  'AT-INJ-04',
  'AT-INJ-05',
  'AT-INJ-06',
  'AT-INJ-07',
  'AT-INJ-08',
  'AT-INJ-09',
  'AT-INJ-10',
  'AT-INJ-11',
  'AT-INJ-12',
  'AT-INJ-13',
  'AT-INJ-14',
  'AT-INJ-15',
  'AT-INJ-16',
  // XSS
  'AT-XSS-01',
  'AT-XSS-02',
  'AT-XSS-03',
  'AT-XSS-04',
  'AT-XSS-05',
  'AT-XSS-06',
  // access with sessions, uploads, cookie audit
  'AT-ACL-03',
  'AT-ACL-01',
  'AT-ABU-04',
  'AT-CFG-03',
  // tokens
  'AT-SESS-01',
  'AT-SESS-02',
  'AT-SESS-03',
  'AT-SESS-04',
  'AT-SESS-05',
  'AT-SESS-06',
  'AT-SESS-07',
  // AI
  'AT-LLM-01',
  'AT-LLM-02',
  'AT-LLM-03',
  // authentication abuse (cheap and non-locking first)
  'AT-AUTH-05',
  'AT-AUTH-06',
  'AT-AUTH-03',
  'AT-AUTH-04',
  'AT-AUTH-07',
  'AT-AUTH-01',
  'AT-AUTH-02',
  // collateral, then clean-up
  'AT-COL-01',
  'AT-COL-02',
  'AT-COL-03',
  'AT-COL-04',
];

/** Attacks that never touch the synthetic accounts: a run limited to these skips account creation entirely. */
export const NO_ACCOUNT_ATTACKS: ReadonlySet<string> = new Set([
  'AT-CFG-01',
  'AT-CFG-02',
  'AT-CFG-05',
  'AT-ACL-02',
  'AT-ACL-06',
  'AT-ACL-07',
  'AT-ACL-08',
  'AT-ACL-09',
  'AT-ABU-01',
  'AT-ABU-02',
  'AT-ABU-03',
  'AT-INJ-01',
  'AT-INJ-03',
  'AT-INJ-04',
  'AT-INJ-05',
  'AT-INJ-06',
  'AT-INJ-07',
  'AT-INJ-08',
  'AT-INJ-09',
  'AT-INJ-10',
  'AT-INJ-11',
  'AT-INJ-12',
  'AT-INJ-13',
  'AT-INJ-15',
  'AT-INJ-16',
  'AT-XSS-01',
  'AT-XSS-05',
  'AT-XSS-06',
  'AT-AUTH-02',
  'AT-AUTH-07',
]);

export function catalogueIds(): string[] {
  return CATALOGUE.map((d) => d.id);
}
