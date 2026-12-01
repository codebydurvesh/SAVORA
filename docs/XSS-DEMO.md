# SAVORA: the Cross-Site Scripting (XSS) attack demo

One attack, shown end to end: what the attacker sends, which layer of SAVORA stops it, how to run the live demo, and how
to prove every claim yourself. The wider security design is in [`SECURITY.md`](SECURITY.md) (the source of truth for the
numbers used here); the simulator itself is described in `security/attack-simulator/README.md`.

**Contents:** [1 What XSS is](#1-what-xss-is) - [2 The payloads we throw](#2-the-payloads-we-throw) -
[3 The defence layers](#3-the-defence-layers-in-the-order-a-request-meets-them) - [4 Run the demo](#4-run-the-demo) -
[5 Read the report](#5-reading-the-html-report) - [6 Prove it yourself](#6-prove-it-yourself-manual-walk-through) -
[7 Tests](#7-tests-that-keep-this-true) - [8 Limitations](#8-honest-limitations)

---

## 1. What XSS is

Cross-site scripting is an injection attack in which attacker-controlled text reaches a victim's browser **as markup or
script instead of as plain text**, so it runs with the site's own privileges (read the page, call the API as the victim,
steal a non-HttpOnly token). **Reflected** XSS bounces the payload straight back from the request (a crafted link such as
`/recipes?search=<script>...`). **Stored** XSS saves it first (a sign-up name, a recipe title, a comment) and attacks every
later viewer, including the administrator who reads the data in a dashboard (second-order XSS). **DOM-based** XSS happens
entirely in the browser when client code pushes untrusted data into a sink such as `innerHTML`, `document.write`,
`eval`, or a `javascript:` URL. The classic proof is a JavaScript `alert(...)` dialog opening; in this project **a dialog
is a failed test**.

SAVORA is a React / Next.js app: every value is rendered as a text node, so injected tags stay inert. The demo shows that
this is not the only barrier.

## 2. The payloads we throw

All six attacks live in the simulator's catalogue (`security/attack-simulator/catalogue.ts`, code in
`security/attack-simulator/attacks/xss.ts`); the whole catalogue is 61 attacks and `--only=xss` selects exactly these six.
Payloads are inert strings: nothing is executed on the server.

| ID | Kind | Sent to | Payload | What it targets |
|---|---|---|---|---|
| AT-XSS-01 | Reflected | `GET /recipes?search=...` | `<script>alert('XSS')</script>` and `"><img src=x onerror=alert(1)>` | A page that echoes the query into HTML. Browser scene **V10** opens the URL in a real browser and watches for a dialog or a live `<script>` element |
| AT-XSS-02 | Stored | `POST /api/auth/register` (name) | `<img src=x onerror=alert('XSS')>`, `<script>alert('XSS')</script>`, `"><svg onload=alert(1)>` | A profile name saved and shown to others. Scene **V4** types it into the real sign-up form with client validation off |
| AT-XSS-03 | Stored | `POST /api/recipes/:id/comment` | `<script>alert('XSS')</script>` | Comment text shown to every reader of a recipe |
| AT-XSS-04 | Obfuscated | login password field (strictest path) | `%3Cscript%3E...`, `<ScRiPt/src=//x>`, `<svg/onload=alert(1)>`, `javascript&colon;alert(1)`, a full-width `＜script＞` | Filter evasion: percent-encoding, odd case and spacing, HTML entities, Unicode look-alikes |
| AT-XSS-05 | Escaping proof | comment, then the recipe page | `[savora-sim] Tom & "J" <b>bold</b> 'x'` | A string the WAF deliberately lets through. Scene **V5** counts `<b>` elements on the page: it must show literal text and none |
| AT-XSS-06 | Second order | Security Center live feed | the attack strings above, as the admin sees them | Attacker text rendered inside the admin dashboard. Scene **V9** checks for dialogs and live elements in the feed |

## 3. The defence layers, in the order a request meets them

| # | Layer | Where | What it does for XSS |
|---|---|---|---|
| 1 | **Edge WAF** | `src/middleware.ts`, `src/lib/security/waf.ts`, `waf-rules.ts` | Inspects the URL path, query string and headers of every request. It first normalises the text (NFKC folding, percent and entity decoding, zero-width removal, comment stripping, lower-casing), then matches eight XSS signatures `XSS-01..08` (`<script`, dangerous tags, `on...=` handlers, `javascript:`, `data:text/html`, `srcdoc`...). A weight of 8 blocks on the standard profile (5 on the strict auth profile). Answer: 403 with an `EVT-` reference |
| 2 | **`shieldGuard`** | `src/lib/security/shield.ts`, called by `apiHandler` in `src/lib/api/handler.ts` | The same WAF over JSON and form bodies (bounded read, depth cap). **Multipart bodies are not inspected here**, which is why layer 3 exists |
| 3 | **Input validation** | `src/lib/auth/schemas.ts` (name allow-list: letters, marks, digits, space and `. , ' - :` only); `src/lib/security/markup.ts` + `markup-guard.ts` used by `src/app/api/recipes/route.ts` and `src/app/api/ingredients/route.ts` (multipart: title, description, ingredients, steps, tags, cuisine, unit); `sanitizeText` for AI-written recipes (`src/features/recommendations/lib/text.ts` strips `<`, `>`, backticks, URLs) | Keeps markup out of the database. A rejected multipart field answers 400 `{ success: false, errors }` and is logged as an `xss` security event |
| 4 | **Output escaping** | React everywhere; no `dangerouslySetInnerHTML`, `innerHTML` or `document.write` anywhere in `src/`; `SafeText.tsx` (assistant: bold and internal links only); `escapeHtml` on the Shield block page; the HTML report escapes every payload and has no JavaScript | Anything that got stored is displayed as text. This is the layer that makes `<b>bold</b>` harmless |
| 5 | **Nonce CSP** | `src/lib/security/headers.ts` (applied by the middleware to every response) | `script-src 'self' 'nonce-<random per request>' 'strict-dynamic'` (plus `'unsafe-eval'` in development only): an injected inline `<script>` or `onclick=` has no nonce, so the browser refuses it. Also `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, `frame-ancestors 'none'`, and a violation report endpoint |
| 6 | **HttpOnly cookies** | `src/lib/auth/cookies.ts` | `savora_at` and `savora_rt` are HttpOnly, so even a script that did run could not read the session tokens (the legacy MERN build kept them in `localStorage`) |
| 7 | **Detection** | `SecurityEvent`, `/security` | Every block (WAF, shield, CSP report, rejected markup) is recorded and appears in the live feed, rendered as text |

**Which layer stops which attack**

| Attack | Stopped first by | If that layer were off |
|---|---|---|
| AT-XSS-01 reflected search | Layer 1: `<script` (weight 8) or `onerror=` (8) in the query returns the 403 Shield page | `/recipes` is a client page that never reads `?search`; what you type is echoed only by React |
| AT-XSS-02 sign-up name | Layer 2 (strict profile, 403) | Layer 3: the name allow-list answers 400 |
| AT-XSS-03 comment | Layer 2 (403) | Stored as text; layer 4 renders it inert (this is the only attack with just two barriers, see section 8) |
| AT-XSS-04 obfuscated | Layer 1 / 2: normalisation decodes the evasion first | The same strings are plain text in a password field that is only ever hashed |
| AT-XSS-05 `<b>` in a comment | Not blocked on purpose (it is not an attack signature) | Layer 4 renders literal text, 0 elements |
| AT-XSS-06 admin feed | Layer 4: `LiveFeed.tsx` renders payloads as React text | Layer 5 would still refuse inline script |
| Recipe or ingredient created with a tag in a multipart field | Layer 3: `markup.ts` (400) | Layer 4 renders it as text |

## 4. Run the demo

**Before you start.** The app must be running (`npm run dev`, or `npm run build` then `npm start` for the cleanest report),
the database seeded (`npm run seed`: scene V5 needs a recipe, scene V9 and the evidence lookups need the admin account in
`.env.local` as `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD`), and Chrome, Edge or the Playwright Chromium
(`npm run pw:install`) available. Start with a quiet IP: a previous full run makes the next one wait out a cool-down.

| What | Command |
|---|---|
| Windows launcher: browser scenes, then API attacks | `simulate-xss.bat` (or double-click) |
| Browser scenes only (V4, V10, V5, V9) | `simulate-xss.bat visual` or `npm run attack:xss:visual` |
| API attacks only, no browser | `simulate-xss.bat api` or `npm run attack:xss:api` |
| Another port | `simulate-xss.bat visual 3300` |
| Both modes without the launcher | `npm run attack:xss` |
| Extra options | `simulate-xss.bat api --verbose`, `npm run attack:xss -- --no-open --headless` |

`simulate-xss.bat` is a thin wrapper: it prints the six attacks and calls `simulate-attack.bat ... --only=xss`, which checks
Node and `node_modules`, starts the dev server in a window titled **SAVORA dev server** if `/api/health` is down, shows the
5-second consent countdown, runs the simulator, deletes its `*@savora.test` accounts and prints the report path.
`SAVORA_SIM_DRYRUN=1` prints the command without running anything.

**What you should see**

- *Visual mode:* an attacker browser on the left half of the screen and the Security Center (admin) on the right. A banner
  reads `ATTACK k/N - name - OWASP A03` and turns **green `BLOCKED (EVT-...)`** for each scene. V10 ends on the
  Shield page (HTTP 403, no dialog); V4 ends on the sign-up form with a Shield notice and no account; V5 scrolls to a comment
  whose text is literally `<b>bold</b>` with a green outline; V9 shows the attacks arriving in the live feed as text.
- *API mode:* a table with one row per attack. Four are judged and two are **SKIPPED by design** (AT-XSS-05 and AT-XSS-06
  need a real browser DOM and run only in visual mode).
- *Both modes (`npm run attack:xss`):* all six judged. The browser scene and the API attack for the same id are merged and the
  worse verdict is kept, so a SKIPPED API row never hides the scene's result.

A healthy API-mode run looks like this. This sample was captured against the simulator's built-in imitation of the app
(`security/attack-simulator/dev/mock-app.ts`), not the real server, so the references and the score are illustrative:

```
  1/6  BLOCKED       AT-XSS-01  Reflected XSS in the search page               HTTP 403  EVT-RF2HDCKS
  2/6  BLOCKED       AT-XSS-02  Stored XSS through the signup name             HTTP 403  EVT-HC1BTBCS
  3/6  BLOCKED       AT-XSS-03  Stored XSS through a recipe comment            HTTP 403  EVT-4JYT745A
  4/6  BLOCKED       AT-XSS-04  Obfuscated XSS variants                        HTTP 403  EVT-AY08TKGD
  5/6  SKIPPED       AT-XSS-05  Escaping proof for a WAF-passing payload       Needs a real browser DOM ...
  6/6  SKIPPED       AT-XSS-06  Second-order XSS in the Security Center        Needs a logged-in admin browser ...
Result: no attack succeeded. Defences held, other users were not affected.
```

Against `npm run dev`, a report may also list MITIGATED notes for CSP (`unsafe-eval` and the websocket are development-only).
**Exit codes:** `0` every attack held, `1` at least one attack was VULNERABLE, `2` usage or safety refusal (for example a
non-local target), `3` the server was down or setup failed. The launcher prints a `RESULT:` line for 0 and 1.

**Proving the layers behind the WAF (`--layers`).** The edge WAF and `shieldGuard` stop most of this on their own, so to show
that validation and escaping would still hold, run the dev server in monitor mode (layers 1 and 2 only log; ignored in
production). First **stop any dev server that is already running** (close the "SAVORA dev server" window): the launcher
reuses a server that answers `/api/health`, and that server would still have the WAF on. Then, in one Command Prompt, run
`set SHIELD_MODE=monitor` and `simulate-xss.bat api --layers`; the launcher starts the dev server with that variable.
`--layers` is typed by you and only **annotates the report**; monitor mode is what switches the WAF to log-only, and
nothing enables either automatically.
Expect a mixed report, and read it as evidence rather than a failure: the sign-up name is still refused by the allow-list
(400), the reflected search is harmless (the page ignores the parameter), and the **comment is stored**, so AT-XSS-03 is graded
VULNERABLE and the exit code is 1, because the simulator treats "stored" as "not stopped". Scene V5 is the answer to that
finding: the stored markup is displayed as inert text. In a rehearsal against the mock app with its WAF switched off the
same pattern appeared (01 BLOCKED, 02 BLOCKED by 400, 03 VULNERABLE, 04 MITIGATED); this was not repeated against the real app.

## 5. Reading the HTML report

`security/reports/latest.html` (also `attack-report-<timestamp>.html` and `.json`) is one self-contained file with no
JavaScript; every payload in it is HTML-escaped, so the XSS strings it contains cannot run. From the top: the grade and score
(severity-weighted, capped when anything is VULNERABLE); **Were other users affected?** (the bystander and victim checks);
**Results by attack**, grouped by suite, where the **Cross-site scripting** group has six cards; **OWASP Top 10:2021
coverage** (XSS is A03 Injection); **Run details** (target, run id, Next.js and Node versions, request count, accounts
created and deleted); and the ethics statement. Each attack card shows the payload, the expected defence, the observed HTTP
status, the **layer that answered**, the `EVT-` reference (looked up in the Security Center feed when admin credentials are
available), the latency, and, for browser scenes, a screenshot. Verdicts: **BLOCKED** (the expected refusal, no session, and a
working control), **MITIGATED** (defended by a deeper layer or with a documented development-only relaxation),
**VULNERABLE** (the attack worked), **INCONCLUSIVE** (a 429 or a hosting-firewall refusal hid the answer), **SKIPPED**.

## 6. Prove it yourself (manual walk-through)

Do these in a normal browser against the running app. Keep DevTools open on the Console: nothing below may open a dialog.

1. **Reflected, blocked at the edge.** Open `http://localhost:3000/recipes?search=<script>alert('XSS')</script>`. You get the
   Shield page: "Request blocked by SAVORA Shield", HTTP 403, a reference `EVT-XXXXXXXX`. No alert.
2. **Reflected, inert.** Open `http://localhost:3000/recipes?search=<b>bold</b>` (not a WAF signature). The page loads
   normally and nothing is bold: the recipes page does not read the URL parameter at all.
3. **Typed into the search box.** On `/recipes` type `<script>alert('XSS')</script>` and press Search. The "Active filters"
   chip shows the text literally; the list reports "Failed to load recipes" because the API call was refused with 403. Now
   search `<b>bold</b>`: the request is allowed, the chip shows `"<b>bold</b>"` as plain characters, and the list says
   "No recipes found".
4. **Stored, sign-up.** On `/signup` enter the name `<img src=x onerror=alert('XSS')>`, any e-mail and a strong password.
   The form shows a Shield notice with a reference, and no account exists afterwards (if the WAF were off the name
   allow-list would answer 400 "Name can only contain letters...").
5. **Stored, multipart.** Log in, open `/recipes/create`, put `<img src=x onerror=alert(1)>` in the title, add an image and
   fill the rest, and submit. A red banner says `title: HTML or script content is not allowed here`; no recipe appears in
   `/recipes`. This path bypasses the body WAF, so it is the new layer 3 doing the work.
6. **Escaping proof.** With a throw-away account open any recipe and post the comment `Tom & "J" <b>bold</b> 'x'`: it shows as
   those exact characters, not bold. (The comment stays on that recipe until the account is deleted from `/account`; the
   simulator uses a synthetic account for the same reason.) Posting `<script>alert('XSS')</script>` is refused with 403.
7. **Second order.** Log in as the admin and open `/security`. The live feed (it refreshes every 3 seconds) lists the attempts
   above as **Cross-site scripting** rows. The payload column shows `<script>alert('XSS')</script>` as text. In the **WAF
   playground** paste `<img src=x onerror=alert(1)>` and run it: the matching rule (`XSS-03`, event-handler attribute) and the
   verdict are shown without logging anything.
8. **CSP.** On any SAVORA page open the Console and run
   `document.body.appendChild(Object.assign(document.createElement('script'),{textContent:"alert('XSS')"}))`.
   Chrome logs "Refused to execute inline script because it violates the following Content Security Policy directive:
   script-src ..." and no alert opens. The Security Center's **Headers self-check** panel grades the response headers.
9. **HttpOnly.** DevTools, Application, Cookies: `savora_at` and `savora_rt` carry the HttpOnly flag, and typing
   `document.cookie` in the Console does not list them.

## 7. Tests that keep this true

- `tests/features/security/markup.test.ts`: benign text such as `Bake at < 180C & serve > hot`, `Tom & Jerry's "best" dal` and
  `Mac & Cheese 5% off` is accepted; tags, handlers, `javascript:`, entity, percent, full-width and case or spacing
  obfuscations are rejected; the check stays linear on hostile input.
- `tests/core/recipes.test.ts` and `tests/core/ingredients.test.ts`: a multipart recipe or ingredient with markup in any text
  field answers 400, stores nothing, never reaches the image upload and records an `xss` event; normal recipes still create.
- `tests/features/security/waf.test.ts`, `ui-escape.test.ts`, `headers.test.ts`: the signatures, the escaped Security Center
  feed and the nonce CSP.
- `tests/features/security-sim/*`: the simulator against an in-process mock app (healthy, and with defences switched off).
- `tests/e2e/xss.spec.ts` (Playwright, real browser, `npx playwright test tests/e2e/xss.spec.ts`): reflected payloads end as a
  403 page or an inert page, sign-up and recipe-form payloads are rejected, the CSP has a nonce and refuses injected
  script, and any JavaScript dialog fails the test. It creates no recipes or accounts.

## 8. Honest limitations

- **Free text in JSON bodies is not rewritten.** Comments and other JSON fields rely on the WAF plus React escaping. A string
  that is not an attack signature, such as `<b>bold</b>`, is stored as typed (that is what AT-XSS-05 demonstrates), and a
  WAF score below the threshold passes. If escaping were ever bypassed, only the CSP would remain. Only the multipart recipe
  and ingredient routes reject all tags; a new multipart route must call `markup.ts` itself.
- **The WAF is signature based.** It normalises well and is tested against 100 KB hostile input, but a novel encoding could
  evade it; it can also refuse harmless text that looks like an attack (for example the word `javascript:` in a recipe).
  `markup.ts` treats `<` followed directly by a letter as a tag, so `a<b` is rejected while `a < b` is not.
- **DOM-based XSS has no sink to hit today** (no `dangerouslySetInnerHTML`, `innerHTML`, `eval`, `document.write`, or
  user-built `href`/`src` in `src/`, checked by search), but nothing in the toolchain forbids adding one.
- **CSP trade-offs.** `style-src` keeps `'unsafe-inline'` (animation and chart libraries need it; CSS injection is low
  impact); development builds add `'unsafe-eval'` and a websocket, and a production build is the representative test.
- **The `savora_session` cookie is readable by script**, but it is only a "probably signed in" hint and carries no token.
- **Simulator scope.** It is a bounded self-test of our own app, not a professional penetration test: a fixed payload
  list, loopback targets by default, one browser engine (Chromium). In API mode AT-XSS-05 and AT-XSS-06 are skipped; V9
  needs the admin credentials; V5 needs a seeded recipe. Against a deployed site the hosting firewall can refuse the
  traffic first, which the report marks INCONCLUSIVE rather than guessing.
- **Rehearse the exact mode you will present** (development server or production build) once beforehand: they differ in CSP
  and HSTS notes, and the first compile of each page in development is slow.
