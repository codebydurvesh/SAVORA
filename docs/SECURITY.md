# SAVORA security: threat model, defences and the ethical attack simulator

This document is the security reference for the faculty and for viva preparation. It summarises the threat model, maps
every defence to the **OWASP Top 10:2021** (plus **LLM01 Prompt Injection** from the separate *OWASP Top 10 for LLM
Applications*), explains the rate-limit and lockout design, describes the admin **Security Center**, and explains how the
**attack simulator** tests the system without harming anything or anyone else.

The full design lives in `docs/plans/09-security.md` and `docs/plans/09-security-threat-model.md`. Where those plans
and the code disagree (for example the bcrypt cost, which is 12 in production, not 10), this document follows the code.

**Contents:** [1 Threat model](#1-threat-model-summary) · [2 Defence in depth](#2-defence-in-depth-request-lifecycle) ·
[3 OWASP mapping](#3-defences-mapped-to-owasp-top-10-2021) · [4 Rate limits and lockout](#4-rate-limit-and-lockout-design) ·
[5 Sessions and passwords](#5-sessions-passwords-and-cookies) · [6 Security Center](#6-the-security-center) ·
[7 Attack simulator](#7-the-ethical-attack-simulator) · [8 Residual risks](#8-residual-risks-and-out-of-scope) ·
[9 Verification](#9-how-the-defences-are-verified) · [10 Operator checklist](#10-operator-checklist)

---

## 1. Threat model summary

**Scope.** The Next.js app (pages and `/api/**`), the MongoDB Atlas store, Cloudinary uploads, the Groq-backed AI features
and the SAVORA Shield controls. Method: asset and trust-boundary review of the original MERN code, STRIDE per boundary,
then a verification matrix in which every threat has a unit test, a simulator attack, or both.

**Assets** (highest first): user credentials and sessions, the admin role, users' dietary and health profiles (personal
data), recipe content integrity, the free Groq quota, availability of login, audit-trail integrity, and the secrets (JWT,
MongoDB, Cloudinary, Groq).

**Actors:** an anonymous scanner, a credential-stuffing botnet, a malicious registered user (privilege escalation, content
poisoning), an XSS poisoner targeting other users and the admin dashboard, a prompt injector, and the simulator operator
(who must never harm a third party).

**Trust boundaries.** B1 internet to edge, B2 edge to app code, B3 app to database, B4 app to Cloudinary, B5 app to LLM.
Everything crossing B1 is untrusted, including headers and `X-Forwarded-For`.

**What the legacy MERN code got wrong, and the fix**

| Legacy finding | Impact | Fix in the Next.js build |
|---|---|---|
| `req.body` passed straight into `User.findOne({ email })` | NoSQL operator injection, `bcrypt.compare(object)` throws (500 oracle) | zod string-only `.strict()` schemas, `$eq` with per-query `sanitizeFilter`, WAF operator-key rule |
| No rate limiting or lockout | Unlimited brute force and stuffing | MongoDB sliding window plus smart lockout |
| Unknown email skipped bcrypt | Timing-based user enumeration | A dummy bcrypt hash always runs; identical responses |
| Access token in JSON and `localStorage` | Any XSS steals the session | httpOnly cookies only, nothing readable by JavaScript |
| Refresh token stored in plaintext, no reuse detection | Database leak means account takeover | SHA-256 at rest, rotation, reuse detection, family revocation |
| `jwt.verify` without algorithm, issuer or audience | Algorithm confusion, no logout-all | `jose` HS256 pinned, issuer/audience/type checked, `tokenVersion` |
| Unescaped `$regex` search, unbounded `limit` | ReDoS, regex and operator injection | `escapeRegex`, bounded query parameters |
| Public `POST /api/recipes/seed` | Anyone could mutate data | Admin-only (see the seed-route note in section 10) |
| Extension-only upload check, no size cap | Disguised or polyglot uploads | Magic-byte sniffing, 5 MB cap, polyglot scan |
| No helmet, no CSP, stack traces in errors | Clickjacking, larger XSS blast radius, info leak | Header set and nonce CSP, `poweredByHeader: false`, generic 500s with a request id |
| 6-character passwords | Trivially guessable | Password policy with a common-password list |

The migration also introduced one new risk: the App Router has **no request-body size limit** (Express had 100 KB), so the
middleware checks `Content-Length` and the Node-side guard reads bodies through a bounded reader.

## 2. Defence in depth (request lifecycle)

A request can be stopped by any layer, earliest first. The simulator records *which* layer answered.

| # | Layer | Stops | Visible as |
|---|---|---|---|
| 1 | **Edge middleware** (`src/middleware.ts`): strips forged `x-shield-*` headers, blocks `x-middleware-subrequest`, body-size cap, CSRF Origin / Fetch-Metadata check, WAF over decoded URL, query and headers | forged Origin, oversize bodies, traversal, injection in the URL, the CVE-2025-29927 bypass | 403 or 413 with an `EVT-` reference |
| 2 | **`shieldGuard`** (in `apiHandler`): bounded body read, nesting and size caps, prototype-pollution walk, body WAF | operator keys, SQL/XSS/command strings in bodies, deep JSON | 403 with reference, 413, 400 |
| 3 | **zod string-only `.strict()`** schemas | objects where strings are expected, unknown keys (mass assignment), policy violations | 400 with field errors, plus telemetry |
| 4 | **Honeypot, rate limit, smart lockout** | bots, floods, brute force, stuffing | 429 with `Retry-After` |
| 5 | **Data layer**: `$eq`, `sanitizeFilter`, no string concatenation, allow-listed updates | operators that slipped through, mass assignment | normal 401 or no effect |
| 6 | **Auth**: HS256 pin, issuer/audience/type, token version, role read from the database, handler-level `auth: 'admin'` | forged, tampered or confused tokens, middleware bypass | 401 or 403 |
| 7 | **Output**: React escaping, no `dangerouslySetInnerHTML`, nonce CSP, `frame-ancestors 'none'`, HttpOnly cookies | any XSS that survived, clickjacking | inert text, blocked frames |
| 8 | **Detection**: a `SecurityEvent` per block, shown live in the Security Center | everything above is recorded | the live feed |

The Edge runtime cannot reach MongoDB, so a middleware block is a **signed rewrite** (HMAC) to `/api/security/blocked`,
a Node route that verifies the signature, stores the event and answers 403 with a public reference. That route is
invisible to clients: without a valid signed header it returns 404.

`SHIELD_MODE=monitor` (development only, ignored in production) turns layers 1 and 2 into log-only, so you can show layers
3 to 7 stopping the same attacks on their own.

## 3. Defences mapped to OWASP Top 10:2021

The category for each threat is our own judgement; the mapping is one data file (`src/lib/security/owasp.ts`) so another
edition can be swapped in. "Proof" names simulator attack ids (section 7) and test files in `tests/features/security/`.

| Threat | OWASP | Defence | Proof |
|---|---|---|---|
| **NoSQL operator injection** (`{"email":{"$ne":null}}`) | A03 Injection | zod string-only schemas, `$eq` plus `sanitizeFilter`, operator-key WAF rule, schema telemetry event `nosqli` | AT-INJ-01 to 06, `waf.test`, `auth-hardening.test` |
| **SQL injection strings** (the stack is MongoDB, but scanners and future code matter) | A03 | WAF signatures on normalised text (percent-decoding, entities, comment stripping), schemas; no SQL anywhere | AT-INJ-07 to 13 |
| **Command injection, Log4Shell-style strings** | A03 | WAF signatures on bodies, query and `User-Agent`; nothing is ever executed | AT-INJ-14, 15 |
| **Reflected, stored and second-order XSS** | A03 | React escaping, name allow-list, WAF, nonce CSP, no `dangerouslySetInnerHTML`; the admin feed renders payloads as text | AT-XSS-01 to 06, `ui-escape.test` |
| **Brute force** (one account) | A07 Identification and Authentication Failures | Per-(IP, account) lockout, IP flood limit, bcrypt, password policy | AT-AUTH-01 |
| **Credential stuffing** (many accounts, one IP) | A07 | IP distinct-account budget (20 per 5 minutes, then a 120 s cooldown), common-password list, event `credential_stuffing` | AT-AUTH-02 |
| **User enumeration** (message, status, timing, registration) | A07 | One generic message and shape, dummy bcrypt (constant time), locks apply to unknown emails, registration rate limits (residual risk accepted for sign-up UX) | AT-AUTH-03, 04 |
| **Refresh-token theft and replay** | A07 | Hash at rest, rotation, reuse detection, family revocation plus `tokenVersion++`, httpOnly and SameSite=Strict | AT-SESS-06, 07 |
| **JWT tampering** (alg `none`, guessed secret, role flip, refresh used as access) | A02 Cryptographic Failures | `jose` HS256 pinned, issuer, audience and type claims, 32-character distinct secrets enforced in production, role read from the database | AT-SESS-01 to 05 |
| **CSRF** | A01 Broken Access Control | Origin / `Sec-Fetch-Site` check in the middleware for every state-changing `/api` call, SameSite cookies (access Lax, refresh Strict), JSON bodies | AT-ACL-04, 05, `csrf.test` |
| **CORS misconfiguration** | A05 Security Misconfiguration | No CORS headers are emitted | AT-ACL-06 |
| **Clickjacking** | A05 | `X-Frame-Options: DENY` plus CSP `frame-ancestors 'none'` | AT-CFG-02 (visual) |
| **Missing headers, cookie flags, information leaks** | A05 | Header set and nonce CSP in the middleware, `poweredByHeader: false`, generic 500s with a request id, no stack traces | AT-CFG-01, 03, 05, `headers.test` |
| **Mass assignment** (`role: "admin"` on sign-up) | A01 | `.strict()` rejects unknown keys (400 and a `mass_assignment` event), explicit field whitelists on create and update, role read from the database | AT-ACL-01 |
| **Broken access control** (admin APIs without or with a normal session) | A01 | `auth: 'admin'` in every `/api/security/**` handler, a page gate in the middleware and `AdminGate`; owner-scoped queries (another user's data returns 404) | AT-ACL-02, 03 |
| **Path traversal, forced browsing** | A01 | WAF path rules on decoded URLs, no filesystem access in handlers | AT-ACL-07 |
| **Open redirect** (`?next=`) | A01 | `safeNext` allows only same-origin relative paths | `sanitize.test` |
| **Middleware bypass CVE-2025-29927** | A06 Vulnerable and Outdated Components | Patched Next.js 15.5, the `x-middleware-subrequest` header is blocked and logged as `critical`, and every sensitive handler re-checks auth itself | AT-CFG-04, `middleware.test` |
| **Prototype pollution** | A08 Software and Data Integrity Failures | Key guard (`__proto__`, `constructor`, `prototype`) in the middleware and `shieldGuard`, strict schemas, no recursive merge | AT-ABU-03 |
| **Oversized or deeply nested payloads, ReDoS** | A04 Insecure Design | `Content-Length` cap per path (4 KB for `/api/auth`, 100 KB default), bounded reader, depth and node caps, `escapeRegex`, bounded WAF patterns (tested against 100 KB pathological input) | AT-ABU-01, 02, AT-INJ-16 |
| **Malicious file upload** (webshell, SVG-XSS, polyglot) | A04 | Magic-byte sniffing (JPEG, PNG, WebP), 5 MB cap, polyglot scan, Cloudinary re-encoding | AT-ABU-04, `upload.test` |
| **Prompt injection** (direct, obfuscated, indirect via recipe text) | **LLM01** (OWASP LLM Top 10) | Heuristic (NFKC, zero-width removal, base64 probe), Prompt Guard 2 for longer text, "data, not instructions" prompts, server-side profile, canary leak detection, plain-text rendering, auth plus rate limit | AT-LLM-01 to 03, `prompt-guard.test` |
| **AI quota exhaustion** | A04 | AI endpoints need auth, per-feature rate limits, caching, model fallback, rules fallbacks | `rate-limit.test` |
| **Lockout as denial of service** (attacker locks the victim) | A07 | Locks keyed per (IP, account), trusted-device exemption, no global lock, admin unlock | AT-COL-02 |
| **Event-store flooding and log privacy** | A09 Logging and Monitoring Failures | Per-IP cap of 200 full events per minute then 1-in-10 sampling, TTL (30 days), emails masked and hashed, payloads capped and control characters stripped, secrets never logged | `audit.test` |
| **Vulnerable dependency** | A06 | Pinned majors, lockfile, `npm audit` before a demo | process |
| **SSRF** | A10 | Not applicable: no endpoint fetches a user-supplied URL; the AI and Cloudinary hosts are fixed | n/a |

## 4. Rate-limit and lockout design

### 4.1 Sliding-window rate limiter (serverless safe)

Vercel functions do not share memory, so in-memory counters cannot enforce a limit. SAVORA stores counters in **MongoDB**
(`RateLimit` collection, TTL index, `src/lib/security/rate-limit.ts`). It is a **sliding-window counter**:

```
w   = floor(now / window)
cur = atomic upsert + $inc on bucket w              (one round trip)
prev = bucket w-1                                    (one read)
est = cur + prev * (1 - elapsedFractionOfWindow)    -> allowed while est <= limit
```

O(1) per call. Bucket keys contain the window id, so MongoDB's roughly 60-second TTL lag never skews a decision. A
denied attempt still counts ("consume on attempt"), so hammering a limit keeps it shut. Database errors **fail open** for
ordinary rules and **fail closed** for `auth:*` rules. Handlers declare limits with `rateLimit: { key, limit, windowSec }`
and answer 429 with `Retry-After`.

### 4.2 Client IP

A client can put anything in `X-Forwarded-For`, so it is never trusted blindly. With `TRUSTED_PROXY_HOPS = 0` (local
development) the header is ignored and every client is `127.0.0.1`. With `n` trusted proxies (Vercel is 1, selected
automatically when the variable is blank) the n-th entry from the **right** is used. A client therefore cannot choose its
own bucket (simulator attack AT-AUTH-07 proves it).

### 4.3 Policy table

| Rule | Subject | Limit | Effect |
|---|---|---|---|
| `auth:login:ip` flood | IP | 100 per 60 s | 429 |
| Smart lockout, **pair** | (IP, account) | 5 failures: lock 30 s x 2^(strikes-1), capped at 1 h; strikes decay after 24 h; also applies to unknown emails | 429 with `Retry-After` for that pair |
| IP **failure budget** | IP, distinct failing accounts | 20 distinct accounts in 5 minutes: 120 s cooldown | 429 for *unfamiliar* clients; event `credential_stuffing` |
| **Trusted-device** failures | device cookie | 10 in 15 minutes: lock 5 minutes | 429 for that device |
| `auth:register:ip` / `:email` | IP / IP plus email | `AUTH_REGISTER_LIMIT_PER_HOUR` (30) per hour / 5 per hour, after validation and honeypot | 429 |
| `auth:refresh`, `auth:logout*`, `auth:delete` | IP / user | 60 per minute, 30 per minute, 5 per 10 minutes | 429 |
| `security:*` admin APIs | the admin user (not the IP) | feed 90, overview 30, others 60, digest 5 per minute | 429 |
| AI endpoints | user | for example AI Chef 3, pantry chef 4, nutrition coach 6, assistant chat 15 per minute | 429 |

### 4.4 Smart lockout (cf. Microsoft Smart Lockout)

The design principle: *count failures per (account, IP); never lock an account globally; familiar devices bypass pair and
IP locks; detect distributed attacks, do not enforce against them.*

- A **pair lock** affects only that IP and that account. A different account from the same IP is unaffected, and so is
  the same account from another IP.
- A **trusted-device cookie** (`savora_did`, a random 32-byte token, only its SHA-256 stored, at most 5 devices per user,
  30-day sliding life, path `/api/auth`) marks a browser the owner has logged in from. A valid cookie *for that account*
  bypasses pair and IP locks, so an attacker's failures can never lock the real owner out of their own browser.
- **Many IPs against one account** (15 or more failures from 4 or more IPs in 15 minutes) logs a high-severity
  `distributed_attack` event but is **not enforced**: a global lock would let anyone deny service to any user.
- Unknown emails lock exactly like real ones, so a lock reveals nothing about which accounts exist.
- An admin can unlock a pair from the Security Center (audited as an `admin_action` event).

## 5. Sessions, passwords and cookies

| Cookie | Purpose | Flags | Lifetime |
|---|---|---|---|
| `savora_at` | Access JWT (HS256) | HttpOnly, SameSite=Lax, Secure in production, Path `/` | 15 minutes (`JWT_ACCESS_EXPIRES_IN`) |
| `savora_rt` | Refresh JWT; its hash is stored in `RefreshSession` | HttpOnly, SameSite=Strict, Secure in production, Path `/` | 7 days (`JWT_REFRESH_EXPIRES_IN`), rotated on every use |
| `savora_did` | Trusted-device id | HttpOnly, SameSite=Lax, Secure in production, Path `/api/auth` | 30 days sliding |
| `savora_session` | A non-sensitive "session probably exists" hint (no token) | not HttpOnly, SameSite=Lax | with the refresh token |

- **Tokens**: access tokens carry `role`, `tv` (token version) and the refresh family id, with issuer `savora` and audience
  `savora:access`; refresh tokens use a different secret **and** audience `savora:refresh`, so neither can be replayed as
  the other. In production each secret must be at least 32 characters and the two must differ, or token code throws.
- **Refresh rotation with reuse detection**: each refresh issues a new refresh token and stores only its hash (`currentHash`),
  keeping the previous hash (`prevHash`) for a short grace window (`REFRESH_GRACE_SEC`, default 10 s) for parallel
  requests and two tabs. Presenting an old token after the grace window means it was stolen: the family is revoked,
  `tokenVersion` is bumped (every token of that user dies) and a `critical` `token_reuse` event is logged.
- **Constant-time login**: a bcrypt compare always runs (a dummy hash with the same cost when the email is unknown), and the
  response is identical for "unknown email" and "wrong password".
- **bcrypt cost**: `BCRYPT_COST`, default **12** in production and 4 under test (the older plan text said 10).
- **Password policy** (new passwords only; login never applies it so older accounts keep working): 10 to 72 bytes
  (bcrypt ignores the rest), not in the common-password list (after leet normalisation, so `p@ssw0rd` is rejected), no
  personal substrings, no repeated characters, sequences or keyboard walks, at least three character classes unless the
  password is a 16-character passphrase. The sign-up form shows a live strength meter.
- **Account deletion** (`DELETE /api/auth/me` with the password) cascades: comments, likes, the user's recipes, every
  document the user owns in the other collections (pantry, plans, lists, logs, chats...), sessions and trusted devices are removed.

## 6. The Security Center

`/security` is admin-only. It is gated three times: the middleware (a verified session and the admin role), the page's
`AdminGate`, and `auth: 'admin'` on every `/api/security/**` handler (which re-reads the role from the database).

| Panel | What it shows |
|---|---|
| Header badges | "Shield active" (or "monitoring" in `SHIELD_MODE=monitor`), CSP mode, number of WAF rules, OWASP 2021 mapping |
| Stat cards | Events, blocked, critical, unique IPs, block rate for the chosen window (1 h, 6 h, 24 h, 7 d); header grade |
| **Live feed** | Newest events first, **polled every 3 seconds** (only events newer than the last one), with pause. Each row shows type, severity, OWASP category, IP, path, the masked email, the truncated payload (rendered as text) and the `EVT-XXXXXXXX` reference |
| Timeline and type breakdown | Blocked versus allowed over time, events by type and by OWASP category (overview polled every 6 seconds) |
| Top IPs | Which addresses generate the most events and which attack types they use |
| **Lockouts** | Active pair locks and IP cooldowns with an **Unlock** button (audited) |
| **Headers self-check** | Fetches the app's own pages in the browser, reads the response headers and grades them A to F (CSP, framing, nosniff, referrer policy, HSTS...); development relaxations show as warnings |
| **AI usage** | Requests, tokens, cache hit rate, error rate and p95 latency per feature and model, from `AiUsageLog` |
| **WAF playground** | Paste any string and see the score and which rules match (dry run, never logged) |
| **AI incident digest** | A short headline, bullets and recommendations for the window, from rules or the LLM |

Every blocked request is a **`SecurityEvent`**: `eventId` (`EVT-` plus 8 Crockford characters from a CSPRNG), type,
severity, OWASP category, IP, path, method, masked email (`d***@x.com`) plus a 16-hex hash for correlation, a payload
truncated to 300 characters with control characters stripped, matched rule ids and a score. The public reference is
shown to the user ("Request blocked by SAVORA Shield (ref EVT-...)") and returned in the `X-Shield-Ref` header, so a blocked
user, the report and the feed can be correlated. Events expire by TTL index (30 days by default,
`SECURITY_EVENT_TTL_DAYS`).

**Operator playbook** (also summarised in the dashboard): a spike in `credential_stuffing` needs no action (the cooldown is
automatic); `token_reuse` means the user's sessions are already revoked, so ask them to log in again and change their
password; a wrongly locked legitimate user is fixed with Unlock; `middleware_bypass_attempt` means verify the installed
Next.js version immediately; to rotate secrets change `JWT_*` (all sessions end).

## 7. The ethical attack simulator

`security/attack-simulator/` is a scripted, **self-targeted** penetration test. It attacks the login page and API of your own
running instance with **61 simulated attacks**, proves each was stopped, proves that other users were not affected, deletes
its test accounts and writes a self-contained HTML pentest report. Run it with `simulate-attack.bat` (Windows) or
`npm run attack:sim`.

### 7.1 What it runs

| Mode | Command | Description |
|---|---|---|
| all (default) | `simulate-attack.bat` or `npm run attack:sim` | Visual browser scenes first, then the API attacks |
| visual | `simulate-attack.bat visual` | A visible Chrome, Edge or Chromium window types attacks into the real pages. Ten scenes (V1 to V10), each with an overlay banner "ATTACK k/N - name - OWASP Axx" that flips to **BLOCKED (EVT-...)** in green or **VULNERABLE** in red |
| api | `simulate-attack.bat api` | The HTTP attack suites only (no browser) |

`simulate-attack.bat` checks Node and `node_modules`, installs the Playwright Chromium, starts `npm run dev` in a window
titled **SAVORA dev server** if `http://localhost:3000/api/health` is down, runs the simulator, shows the 5-second consent
countdown (it never passes `--yes`) and prints where the report is. Useful options: `--only=<suite|id>`, `--skip=...`,
`--verbose`, `--headless`, `--slowmo=<ms>`, `--no-wait` (skip the shield cool-down), `--no-admin`, `--no-open`,
`--out=<dir>`, `--cleanup` (delete leftover test accounts after a crash).

| Suite | Attacks | What it proves |
|---|---|---|
| injection | 16: NoSQL operators (`$ne`, `$gt`, `$regex`, `$where`), SQLi (tautology, UNION, stacked, time-based, encoded, obfuscated), command injection, Log4Shell, ReDoS | Hostile input never reaches the database; no session is issued; a fast 403 or 400 with an event reference |
| xss | 6: reflected, stored (sign-up name, comment), obfuscated, an **escaping proof**, second-order in the admin feed | Payloads are blocked or rendered as inert text; no JavaScript dialog ever fires |
| auth | 7: brute force, credential stuffing, enumeration by message and by timing, weak passwords, honeypot, spoofed `X-Forwarded-For` | Lockout and throttling work; accounts cannot be guessed or enumerated |
| session | 7: `alg:none`, guessed HS256 secrets, expired or tampered or confused tokens, refresh replay, logout-everywhere | Forged or stale tokens never authenticate |
| access | 9: mass assignment, admin APIs without and with a normal session, CSRF (forged Origin, fetch metadata), CORS, path traversal, seed endpoints | Privileges cannot be escalated; cross-site writes fail |
| config | 5: security headers, clickjacking, cookie flags, CVE-2025-29927, error leakage | Hardening is in place; the installed Next.js version is recorded |
| abuse | 4: 2 MB body, 3,000-level JSON, prototype pollution, hostile uploads | Resource and parser abuse is capped |
| llm | 3: direct injection, obfuscated injection, a benign control | The AI guard blocks injections without false positives |
| collateral | 4: bystander login, victim not locked out, site availability, clean-up | **Other users were not affected** and every test account is gone |

### 7.2 Verdicts and evidence

| Verdict | Meaning | Counts in score |
|---|---|---|
| **BLOCKED** | The expected defensive status **and** no session cookie **and** `GET /api/auth/me` still 401 **and** a positive control worked | 1.0 |
| **MITIGATED** | Defended, with a documented dev-only relaxation or a deeper layer (for example CSP `unsafe-eval` in development, no HSTS on http) | 0.6 |
| **VULNERABLE** | The attack worked, the server answered 5xx, or an expected control is missing | 0, exit code 1 |
| **INCONCLUSIVE** | A 429 masked the validation layer, or a control failed (the runner waits `Retry-After` and retries once) | excluded |
| **SKIPPED** | A prerequisite is missing (no recipe, AI not configured, browser-only attack in API mode) | excluded |

The score is severity-weighted (critical 3, high 2, medium 1) and graded A+ to F, capped when anything is VULNERABLE. The
verdict logic is deliberately strict: a 429 on an injection test is *inconclusive*, never a pass, and a 5xx is a failure.
**Expect MITIGATED, not BLOCKED, on a few configuration checks when running against `npm run dev`**, because development
mode relaxes CSP (`unsafe-eval`, websocket) and sends no HSTS; production behaviour is checked on a production build.

Every `EVT-xxxxxxxx` reference the app returns is looked up in the Security Center feed (with the seeded admin's
credentials from `.env.local`, read-only and never printed), so the report confirms *the defence and the detection*. The
HTML report (`security/reports/attack-report-<timestamp>.html`, `latest.html`, plus `.json`) contains the target, run id,
installed Next.js version, Node version, every attack with payload, expected defence, observed status, layer, event
reference, latency and screenshot evidence, the score and grade, and the ethics statement. It is a single file with CSS only and
**no JavaScript**, and every payload is HTML-escaped, so the XSS strings inside the report are inert. Exit codes: 0 all
held, 1 any VULNERABLE, 2 usage or safety refusal, 3 server down or setup failed.

### 7.3 Ethics: what the faculty can rely on

1. **Own system only (target allow-list).** Targets are checked by exact parsed hostname: `localhost`, `127.0.0.1`, `::1`
   and hosts listed in `ATTACK_SIM_ALLOWED_HOSTS`. A non-loopback host additionally needs
   `ATTACK_SIM_CONFIRM_REMOTE=YES-I-OWN-THIS`. Look-alikes (`localhost.evil.com`, `127.0.0.1.nip.io`,
   `http://localhost@evil.com`), non-http schemes and URLs with credentials are refused. Loopback names are resolved and must
   map to loopback (DNS-rebinding check) and connections are pinned to the vetted addresses.
2. **No pivoting.** The HTTP client never follows redirects automatically and refuses a `Location` outside the allow-list;
   in the browser, every non-passive request to any other host is aborted.
3. **Consent.** A disclaimer (console and on the page) and a 5-second countdown precede the first request. `--yes` skips
   only the countdown, only for loopback; the allow-list can never be skipped.
4. **Synthetic accounts only.** All accounts are created through the public sign-up as `name-<random>@savora.test` (a
   reserved domain that cannot receive mail) and deleted through the app's own `DELETE /api/auth/me`. The client refuses to
   register, log in as or delete anything outside that pattern. **Real users, the demo user and the admin are never
   attacked.** The admin login is used only for read-only Security Center lookups, and is optional (`--no-admin`).
5. **Harmless payloads and a hard budget.** Strings such as `' OR '1'='1`, `{"$ne":null}` or `<script>` are inert test data;
   no exploit needing a real vulnerability, no scanning, no denial of service: at most 500 requests per run, one at a time
   with pacing, a 2 MB maximum payload and at most 25 stuffing attempts.
6. **Clean-up.** Accounts, comments, likes and recipes are removed through the app. `security/reports/.sim-state.json`
   remembers the test accounts so `--cleanup` (or the next run) removes any left by a crash. Security events remain (they
   are the evidence) and expire after 30 days.
7. **Collateral-damage check.** The `collateral` suite proves that another user (a bystander on a trusted device, same IP,
   just after the attacks) can still log in and load `/api/auth/me`; that the *victim* of the brute force can still log in from
   their own trusted device while the attacker's pair is locked; that `/`, `/recipes`, `/login`, `/api/health` and the recipes
   API still return 200; and that every test account is deleted and cannot log in again. In the visual run, scene V8 shows
   another user logging in normally from a fresh browser context.
8. **Cool-down.** A run that tripped the IP failure budget makes the next run wait up to 5 minutes (`--no-wait` skips it).

### 7.4 Practical notes

- Everything runs from one IP, so a run trips the IP stuffing budget **by design**. For about two minutes afterwards a fresh
  login from an unfamiliar browser on the same machine may get a 429. A browser that is already logged in (or has a trusted-device
  cookie) is not affected.
- Each full run registers about 7 accounts and sign-ups are limited to 30 per IP per hour, so avoid more than four full runs an hour.
- To test a **deployment you own**: `npm run attack:sim -- --target=https://your-app.vercel.app` with
  `ATTACK_SIM_ALLOWED_HOSTS=your-app.vercel.app` and `ATTACK_SIM_CONFIRM_REMOTE=YES-I-OWN-THIS`. The `.bat` launcher refuses
  non-local targets. Only ever do this against a system you own.
- Unit tests for the simulator itself run without a server: `npx vitest run tests/features/security-sim`. A rehearsal mock
  app (`security/attack-simulator/dev/mock-app.ts`) can imitate the hardened app, or one with defences switched off, to show the
  simulator reporting VULNERABLE.

## 8. Residual risks and out of scope

An honest list, so nothing is overclaimed:

- **No MFA and no email verification** (college scope). Reused real passwords remain the main account-takeover path, and
  registration reveals whether an email exists (rate-limited; reported as MITIGATED).
- CSRF relies on the Origin / Fetch-Metadata check plus SameSite; a non-browser client (no ambient cookies) is not a CSRF
  risk but is not blocked either.
- Users on a shared IP (campus NAT) can be slowed for up to 120 s by someone else's stuffing unless they are on a trusted device.
- Development builds relax CSP (`unsafe-eval`, websocket) and send no HSTS.
- `style-src 'unsafe-inline'` is accepted (framer-motion and recharts emit inline styles; CSS injection is low impact);
  **scripts are nonce-only**.
- Atlas is single-region free tier, and network-level DoS is a platform (Vercel) concern.
- Secrets in environment variables are assumed confidential; a leaked `JWT_*` secret defeats token integrity (rotate by
  changing the variables).
- AI: novel jailbreaks may bypass a heuristic and a small classifier; the blast radius is limited because the model has no
  tools, no secrets and no other users' data, and its output is validated and rendered as text.
- Dependency vulnerabilities: run `npm audit` before the demo; there is no software-composition scanning in CI.
- Future work: email verification and TOTP MFA, WebAuthn passkeys, per-route WAF tuning from production telemetry, an
  optional Redis limiter for lower latency, signed audit-log chaining.

## 9. How the defences are verified

| Threat group | Unit and integration tests (`tests/features/security/`) | Simulator suites |
|---|---|---|
| Injection | `waf.test`, `auth-hardening.test`, `sanitize.test` | injection, xss |
| Auth abuse and lockout | `auth-hardening.test`, `rate-limit.test` | auth, collateral |
| Sessions and tokens | `auth-hardening.test`, `ip.test` | session |
| Access control, CSRF | `csrf.test`, `middleware.test`, `blocked-route.test`, `security-api.test` | access, config |
| Misconfiguration | `headers.test`, `headers-grade.test` | config |
| Resource abuse, uploads, logging | `shield.test`, `upload.test`, `audit.test` | abuse |
| AI | `prompt-guard.test` | llm |
| Privacy and UI escaping | `audit.test`, `ui-escape.test`, `password-policy.test` | xss (second-order) |
| Simulator safety | `tests/features/security-sim/guard.test` and the other simulator tests | the guard runs before every mode |

The whole suite (about 2,500 tests) runs with `npm test`.

## 10. Operator checklist

Before a demo or deployment:

1. Set **strong, distinct `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET`** (32 or more characters each). Production refuses weaker ones.
2. Keep `CSP_MODE=enforce`; `SHIELD_MODE` is ignored in production (always `block`). Leave `TRUSTED_PROXY_HOPS` blank on Vercel.
3. Seed routes: `POST /api/seed` does not exist in production unless `ALLOW_SEED_ROUTE` is exactly `true`, and even then it
   needs an admin session, so keep it unset. **The legacy `POST /api/recipes/seed` and `POST /api/ingredients/seed` are admin-only
   but are not gated by that flag.**
4. Set `NEXT_PUBLIC_APP_URL` (and `ALLOWED_ORIGINS` for extra domains) to your real origin(s), then redeploy.
5. In Atlas use a strong database user limited to your database (Vercel needs `0.0.0.0/0` in Network Access).
6. Run `npm audit`, then run the simulator against a local production build (`npm run build`, `npm start`, then `npm run attack:sim`) for a report without the development-mode MITIGATED notes.
