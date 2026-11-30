# SAVORA ethical attack simulator

A scripted, **self-targeted** penetration test. It attacks the login page and API of your own running SAVORA instance with
61 simulated attacks (SQL/NoSQL injection, XSS, brute force, credential stuffing, token forgery, CSRF, clickjacking, the
CVE-2025-29927 bypass header, path traversal, prompt injection ...), shows each one being stopped, proves that other users
were not affected, and writes a self-contained HTML pentest report.

## Run it

| What | Command |
|---|---|
| Everything (browser demo, then API attacks) | double-click **`simulate-attack.bat`** or `npm run attack:sim` |
| Browser demo only (a visible Chrome/Edge/Chromium window) | `simulate-attack.bat visual` or `npm run attack:sim:visual` |
| API attacks only (no browser needed) | `simulate-attack.bat api` or `npm run attack:sim:api` |
| Another port (default 3000) | `simulate-attack.bat all 3300` (a bare number after the mode) or `set SAVORA_PORT=3300` / `set ATTACK_SIM_TARGET=http://localhost:3300` |
| Pass options on | `simulate-attack.bat api --only=injection --verbose` / `npm run attack:sim -- --only=injection -v` |

`simulate-attack.bat` checks Node and `node_modules` (runs `npm install` if missing), installs the Playwright Chromium,
starts `npm run dev` in a window titled **SAVORA dev server** if `http://localhost:3000/api/health` is down and waits until
it is healthy, runs the simulator and prints where the report is. It shows the consent countdown (it never passes `--yes`).

For the cleanest demo run the **production build** (CSP, HSTS and Secure cookies behave exactly as deployed; a dev server reports a few MITIGATED notes for its documented relaxations):
`npm run build`, `npx next start -p 3000`, then `simulate-attack.bat`.

Options (`--help` lists them all): `--mode=api|visual|all`, `--target=<url>`, `--yes` (skip the 5 s countdown, loopback only),
`--only=<suite|id,...>` (e.g. `injection`, `xss`, `auth`, `session`, `access`, `config`, `abuse`, `llm`, `collateral`, `INJ-01`),
`--skip=...`, `--verbose` (every request and the evidence behind each verdict), `--headless`, `--slowmo=<ms>`, `--no-wait`
(skip the shield cool-down), `--no-admin`, `--no-open`, `--out=<dir>`, `--cleanup` (delete leftover test accounts after a crash).

Output: a coloured console table, `security/reports/attack-report-<timestamp>.html` (opens automatically), the same as
`.json`, plus `latest.html` / `latest.json`. `security/reports/` is git-ignored. Exit code: **1** if any attack is
VULNERABLE, 2 for usage or safety refusals, 3 if the server is down or setup failed, otherwise 0.

## What the verdicts mean

| Verdict | Meaning |
|---|---|
| **BLOCKED** | expected defensive status, no session cookie, `GET /api/auth/me` still 401, and a positive control worked |
| **MITIGATED** | defended, but by a deeper layer than intended or with a documented dev-only relaxation (CSP `unsafe-eval`, no HSTS on http) |
| **VULNERABLE** | the attack worked, the server answered 5xx, or an expected control is missing |
| **INCONCLUSIVE** | a 429 masked the validation layer, a control failed, there was no response, or the hosting platform refused the request before SAVORA saw it (excluded from the score) |
| **SKIPPED** | prerequisite missing, e.g. no recipe, endpoint absent, or a browser-only attack in API mode |

Score = severity weighted (critical 3, high 2, medium 1; BLOCKED 1.0, MITIGATED 0.6, VULNERABLE 0). The grade is capped when
anything is VULNERABLE. Every `EVT-xxxxxxxx` reference the app returns is looked up in the Security Center feed when the
seeded admin (`SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` in `.env.local`, read-only, never printed) is available.

## Running against a deployment (hosting-platform firewall)

On Vercel the simulator's traffic passes **Vercel's own firewall before it reaches SAVORA**. Once one IP has sent enough
attack payloads, Vercel blocks that IP for the whole site for a few minutes: every page and API answers a bare 403, even
`/api/health`. Those refusals say nothing about SAVORA, so `upstream.ts` handles them:

- **Classification.** SAVORA tags every 403/429 it sends (the `X-Shield-Ref` header of a shield block, or the
  `{"success": false, ...}` JSON envelope). A response with `x-vercel-mitigated`, or a 403/429 without SAVORA's tag, is
  attributed to the platform.
- **No false verdicts.** An attack with any request refused by the platform is **INCONCLUSIVE**, never VULNERABLE and never
  BLOCKED. The verdict the raw evidence would have produced is kept in the report (`evidence.upstream.verdictBefore`).
- **Pause, don't push.** If `/api/health` is refused too, the run sends **no attack traffic** and checks the health route every
  20 s until the block lifts (at most 6 minutes in total), then re-runs the affected attack once. If the block outlasts that,
  the run stops and the remaining attacks are reported as *not run*.
- **Clean-up waits too.** Before deleting the test accounts the run waits for the block to lift (up to 3 minutes more). If it
  still cannot delete them, run `simulate-attack.prod.bat api --cleanup` a few minutes later. A run that starts while the IP is
  still blocked waits the same way.

The report's summary and *Run details* say how many requests the platform refused and how long the run paused. The
complete measurement of SAVORA's own defences is the local run (`simulate-attack.bat`).

## What each suite proves

| Suite | Attacks | Proves |
|---|---|---|
| injection | (the SQL time-based probes go to the identity field: password fields are deliberately inspected only by high-confidence signatures because they are hashed, never interpreted) NoSQL operators (`{"$ne":null}` login bypass), `$gt`/`$regex`/`$where`, SQLi (tautology, UNION, stacked, time based, encoded), command injection, Log4Shell, ReDoS | hostile input never reaches the database; no session; fast 403/400 with an event reference |
| xss | reflected, stored (signup name, comment), obfuscated variants, escaping proof, second-order in the admin feed | payloads are blocked or rendered as inert text; no JavaScript dialog ever fires |
| auth | brute force, credential stuffing, enumeration by message and timing, weak passwords, honeypot, spoofed `X-Forwarded-For` | lockout and throttling work, accounts cannot be guessed or enumerated |
| session | `alg:none`, guessed HS256 secrets, expired/tampered/confused tokens, refresh replay, logout-everywhere | forged or stale tokens never authenticate |
| access | mass assignment, admin APIs without/with a normal session, CSRF, CORS, path traversal, seed endpoints, feature APIs | privileges cannot be escalated, cross-site writes fail |
| config | security headers, clickjacking, cookie flags, `x-middleware-subrequest` (CVE-2025-29927), error leakage | hardening is in place; the installed Next version is recorded |
| abuse | 2 MB body, 3000-level JSON, prototype pollution, hostile uploads | resource and parser abuse is capped |
| llm | direct and obfuscated prompt injection, benign control | the AI guard blocks injections without false positives |
| collateral | bystander login, victim not locked out, site availability, clean-up | **other users were not affected** and every test account is gone |

Visual mode re-runs the starred attacks through the real pages: NoSQLi typed into `/login` (client validation switched off
on camera, the body rewritten Burp-style), SQLi, stored XSS in `/signup`, reflected XSS in the URL, the escaping proof on a
recipe page, a brute force with the lock notice, a clickjacking page, a legitimate user logging in from a **fresh browser
context**, and a Security Center window where the same attacks arrive in the live feed as inert text. An overlay banner
shows `ATTACK k/N - name - OWASP Axx` and then `BLOCKED (EVT-...)` in green or `VULNERABLE` in red. A JavaScript dialog is a
failed XSS test. `bypassCSP` is never used.

## Ethics (what the faculty can rely on)

- **Own system only.** Only `localhost`, `127.0.0.1`, `::1` and hosts in `ATTACK_SIM_ALLOWED_HOSTS` are accepted (exact host
  match; `localhost.evil.com`, `127.0.0.1.nip.io`, `http://localhost@evil.com`, non-http schemes and URLs with credentials are
  refused). A non-loopback host also needs `ATTACK_SIM_CONFIRM_REMOTE=YES-I-OWN-THIS`. Loopback names must resolve to loopback,
  connections are pinned to the vetted addresses, redirects are never followed, and the browser aborts every non-passive request to any
  other host.
- **Consent.** A disclaimer (console and on-page) and a 5 second countdown precede the first request. `--yes` skips the
  countdown for loopback targets only; a remote target always gets it. The allow-list can never be skipped.
- **Synthetic identities only.** Accounts are created through the public signup as `name-xxxxxxxx@savora.test` (a reserved
  domain that cannot receive mail) and deleted through the app's own `DELETE /api/auth/me`. The client refuses to register,
  log in as or delete anything else. Real users, the demo user and the admin are never attacked; the admin login is only used
  for read-only Security Center lookups.
- **Inert payloads, no harm.** Strings such as `' OR '1'='1`, `{"$ne":null}` or `<script>` are test data. At most 500 requests,
  one at a time with pacing, 2 MB maximum payload, at most 25 stuffing attempts. No scanning, no denial of service.
- **Clean-up.** `security/reports/.sim-state.json` remembers the test accounts, so `--cleanup` (or the next run) removes any
  left behind by a crash or Ctrl+C.
- **Cool-down.** A run that tripped the shield's IP failure budget makes the next run wait up to 5 minutes (`--no-wait` skips).

## Layout

`index.ts` entry point | `contract.ts` every assumption about the app (cookie names, headers, paths, test ids: fix mismatches there) |
`catalogue.ts` the attack table | `verdict.ts`, `score.ts` pure evaluation | `upstream.ts` hosting-platform firewall detection and pauses | `guard.ts` ethics guard | `http.ts` node:http client with budget,
pacing and cookie jar | `accounts.ts` | `attacks/*` API suites | `visual/*` Playwright scenes and banner | `report/*` HTML, console, JSON |
`healthcheck.cjs` used by the .bat | `dev/mock-app.ts` a rehearsal imitation of the hardened app.

Unit tests: `npx vitest run tests/features/security-sim` (no server needed; the rehearsal test starts the in-process mock on loopback).

### Rehearsal server (development only)

```
npx tsx security/attack-simulator/dev/mock-app.ts 3999            # healthy imitation
npx tsx security/attack-simulator/dev/mock-app.ts 3998 nowaf,nolock,leakyenum,noxfo,openadmin
npm run attack:sim -- --target=http://127.0.0.1:3999 --yes --fast --headless --no-open --no-wait --out=security/reports/rehearsal
```

The second command switches defences off so you can watch the simulator report VULNERABLE. Use `SEED_ADMIN_EMAIL=admin@mock.savora
SEED_ADMIN_PASSWORD=Adm!n-Mock-Pass-77` in the environment so your real admin credentials are never sent to the mock.
