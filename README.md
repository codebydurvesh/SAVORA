<div align="center">

# SAVORA

**Cook · Plan · Eat**

An AI-assisted recipe, meal-planning and kitchen platform: Next.js 15, TypeScript, MongoDB Atlas, Groq, Cloudinary.
Eight smart features, a hardened security layer and an ethical attack simulator you can run live.

![Next.js](https://img.shields.io/badge/Next.js-15.5-black?logo=nextdotjs)
![React](https://img.shields.io/badge/React-19-149eca?logo=react&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6?logo=typescript&logoColor=white)
![MongoDB Atlas](https://img.shields.io/badge/MongoDB-Atlas-47a248?logo=mongodb&logoColor=white)
![Groq](https://img.shields.io/badge/AI-Groq-f55036)
![Tests](https://img.shields.io/badge/vitest-~2,500%20tests-6e9f18?logo=vitest&logoColor=white)
![E2E](https://img.shields.io/badge/e2e-Playwright-2ead33?logo=playwright&logoColor=white)
![Security](https://img.shields.io/badge/security-61%20simulated%20attacks-b45309)
![Deploy](https://img.shields.io/badge/deploy-Vercel-black?logo=vercel)
![License](https://img.shields.io/badge/license-MIT-blue)

</div>

---

## Overview

SAVORA started as a MERN recipe manager (Express backend plus Vite frontend). It was converted into **one Next.js 15
App Router project in TypeScript** that deploys serverless on Vercel, then extended with eight smart features and a
security-hardening module.

- **Recipes, favourites, comments, store and cart** from the original app, now cookie-authenticated.
- **Eight smart features** (table below). Every AI call goes through one wrapper, `@/lib/ai`, and every AI feature has a
  deterministic fallback. When Groq is down or rate limited the app keeps working and shows a **"Smart rules"** badge
  instead of **"AI"**.
- **SAVORA Shield**: an edge middleware plus Node-side guards, MongoDB-backed rate limiting and smart account lockout, an
  admin **Security Center** with a live attack feed, and an **ethical attack simulator** (`simulate-attack.bat`) that
  attacks the login page of your own instance in a visible browser and produces an HTML pentest report.
- **About 2,500 unit/integration tests** (vitest, in-memory MongoDB, no network) and a Playwright end-to-end suite.

Documentation for examiners and viva preparation:

| Document | What it covers |
|---|---|
| [`docs/FEATURES.md`](docs/FEATURES.md) | The eight features and security: algorithms, Big-O, AI vs fallback, endpoints, files, likely examiner questions |
| [`docs/SECURITY.md`](docs/SECURITY.md) | Threat model summary, OWASP Top 10 mapping, rate-limit and lockout design, Security Center, simulator ethics |
| [`docs/DEMO_SCRIPT.md`](docs/DEMO_SCRIPT.md) | A 10-12 minute faculty demo, click by click, with fallback tips |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | The architecture contract the work was built against |
| [`docs/plans/`](docs/plans/) | One design plan per feature (several end with an "as built" section) |

---

## The eight smart features

| # | Feature | Where | Key algorithm or technique | AI usage and fallback |
|---|---|---|---|---|
| F1 | **Recipe recommendations** | `/discover`, Home, recipe pages | Hybrid recommender: TF-IDF content similarity with a Rocchio taste vector, item-item collaborative filtering (inverse user frequency, shrinkage), gravity-decayed popularity, pantry match; weighted fusion, MMR diversity, hard allergen/diet filters | AI turns a craving into filters (mood search) and generates a new recipe (AI Chef). Fallback: rule parser, and existing recipes ranked by ingredient coverage. The recommender itself never needs AI |
| F2 | **Ingredient substitution** | `/substitutions`, swap icon on every ingredient | 233-node, 692-edge substitution graph; bounded best-first search (2 hops); fail-closed safety layer; context-aware ranking; recipe transformer (exhaustive search plus knapsack DP) | AI looks up ingredients missing from the graph and explains why a swap works. Fallback: same-food-family neighbours and curated rule text |
| F3 | **Pantry and food-waste reduction** | `/pantry` | Shelf-life prediction, concave exponential freshness decay, urgency-weighted "Use It Up" matcher (bounded min-heap), FIFO cook deduction, Laplace-shrunk waste score | AI parses messy quick-add text rows the rules cannot resolve and writes a Leftover Chef recipe. Fallback: rule rows and the best matching existing recipes |
| F4 | **Nutrition calculator** | `/nutrition`, recipe pages and cards | Nutri-Score (2017 formula), FDA-style label rounding, water-balance cooked weight, Mifflin-St Jeor / Harris-Benedict / Katch-McArdle, trend statistics | AI estimates unknown ingredients (Atwater plausibility gate) and phrases a coach tip. Fallback: item stays "unknown", deterministic coach rules |
| F5 | **Budget meal planner** | `/meal-planner` | Seeded greedy construction, multi-start simulated annealing, 1-opt polish, budget repair; 7-term objective; FEFO pantry ledger | AI proposes a themed week from a closed vocabulary of real recipes and the optimiser repairs it. Fallback: the optimiser alone |
| F6 | **Dietary and allergy detection** | `/dietary`, badges on every recipe | Five-layer allergen engine (phrase trie, BK-tree typo layer, E-numbers, cross-contact clauses, noisy-OR fusion), 11 diet rules, Recipe Safety Score | AI gives a second opinion on a pasted label, add-only and evidence-grounded. Fallback: the rule engine |
| F7 | **Smart shopping list** | `/shopping-list` | Unit-dimension graph, aggregation, pantry subtraction, min-cost pack cover (covering-knapsack DP), Dice-bigram store matching, aisle order | AI only for "Did you forget?" suggestions. Generation is fully deterministic. Fallback: about 20 forward-chaining rules |
| F8 | **Cooking assistant** | `/cook/[id]`, `/assistant`, floating chat | Timer extraction, Aho-Corasick glossary highlighter, voice intent parser, BM25 retrieval, token-budget context packing, prompt-leak canary | Streamed Groq chat grounded in the recipe, step and user profile, plus Whisper speech-to-text. Fallback: a local rules engine (BM25 plus regex intents) |
| S | **Security** | `/security` (admin), `simulate-attack.bat` | Edge WAF, nonce CSP, smart lockout, refresh-token rotation with reuse detection, attack simulator | An optional AI incident digest (rule-based fallback); prompt-injection guard in front of every AI feature |
| A | **Admin panel** | `/admin` (admin only) | Overview totals (users, recipes, categories, community posts), user management (view, block, delete), recipe management (add, edit, delete with images), shopping-cart analytics (popular items, add / purchase / remove trends, cart value). Blocking is enforced on login, token refresh and every request; every `/api/admin/**` route re-checks the admin role | No AI. See [`docs/ADMIN.md`](docs/ADMIN.md) |

---

## Tech stack

| Layer | Choice |
|---|---|
| Framework | Next.js 15.5 (App Router, `src/` layout, Edge middleware), React 19 |
| Language | TypeScript with `strict: true`, path alias `@/*` to `src/*` |
| UI | Tailwind CSS 3.4, framer-motion, lucide-react, recharts, SWR |
| Database | MongoDB Atlas through Mongoose 8 (TTL indexes for events, rate limits, caches) |
| Validation | zod 3 on every API input (string-only, `.strict()` on auth and security routes) |
| Auth | `jose` HS256 JWT in httpOnly cookies, `bcryptjs` (pure JS, serverless safe) |
| Images | Cloudinary (`upload_stream` from a buffer, magic-byte checked) |
| AI | Groq REST API via plain `fetch` (no SDK): `openai/gpt-oss-120b`, `openai/gpt-oss-20b`, `qwen/qwen3.8-27b`, Whisper, Prompt Guard 2 |
| Tests | vitest 3 with mongodb-memory-server, Playwright |
| Hosting | Vercel (serverless), MongoDB Atlas |

---

## Architecture

```mermaid
flowchart LR
    B["Browser<br/>React 19 · SWR<br/>httpOnly cookies"] -->|HTTPS| MW

    subgraph EDGE["Edge · src/middleware.ts · SAVORA Shield (edge half)"]
        MW["Nonce CSP + security headers<br/>CSRF Origin check · WAF on URL, query, headers<br/>body size cap · protected-page gate"]
    end

    MW --> PG["App Router pages<br/>src/app/(auth) · (main)"]
    MW --> RH["Route handlers<br/>src/app/api/**/route.ts"]
    PG -.->|"SWR / fetch"| RH

    subgraph NODEJS["Node runtime"]
        RH --> API["@/lib/api · apiHandler<br/>shieldGuard · zod · auth · rate limit"]
        API --> FEAT["Feature logic · src/features/**<br/>pure algorithms + server services"]
        FEAT --> FOOD["@/lib/food<br/>221-food knowledge base,<br/>parsers, allergens, diets"]
        FEAT --> AIW["@/lib/ai<br/>cache · model fallback chain · zod"]
    end

    API --> SEC[("SecurityEvent · RateLimit<br/>AuthThrottle · RefreshSession")]
    FEAT --> DB[("MongoDB Atlas")]
    SEC --- DB
    AIW --> GROQ["Groq API<br/>gpt-oss · qwen · Whisper · Prompt Guard"]
    FEAT --> CLD["Cloudinary<br/>image uploads"]
    AIW -.->|"AiUnavailableError → rules fallback"| FEAT

    ADM["Admin browser<br/>/security"] --> RH
    SIM["Attack simulator<br/>simulate-attack.bat"] -.->|"attacks localhost only"| MW
```

**Request lifecycle.** The edge middleware strips forged internal headers, blocks the `x-middleware-subrequest` bypass
header, enforces body-size and CSRF rules, runs the WAF over the URL, query and headers, gates protected pages, and adds a
per-request nonce CSP. Blocks are logged through a signed rewrite to `/api/security/blocked` (the Edge runtime cannot reach
MongoDB). In the Node runtime `apiHandler` runs `shieldGuard` (bounded body read, prototype-pollution walk, body WAF),
zod validation, authentication, then a MongoDB-backed rate limit. Features never call Groq directly, only `@/lib/ai`.

---

## Project structure

```text
.
├─ src/
│  ├─ middleware.ts              Edge half of SAVORA Shield
│  ├─ app/
│  │  ├─ (auth)/                 login, signup
│  │  ├─ (main)/                 home, recipes, discover, substitutions, pantry, nutrition, meal-planner,
│  │  │                          dietary, shopping-list, cook/[id], assistant, security, account, cart, ...
│  │  └─ api/                    route handlers: auth, recipes, recommendations, substitutions, pantry,
│  │                             nutrition, meal-plans, dietary, shopping-lists, assistant, security, seed, health
│  ├─ features/<slug>/           one folder per smart feature (components, lib = pure logic, server, data, hooks)
│  │                             recommendations, substitutions, pantry, nutrition, meal-planner, dietary,
│  │                             shopping-list, cooking-assistant, security
│  ├─ lib/
│  │  ├─ api/                    apiHandler wrapper, errors, response envelope, validation
│  │  ├─ auth/                   tokens, cookies, password, session
│  │  ├─ ai/                     Groq client: aiJSON, aiText, aiStream, transcribe, prompt guard, cache, usage log
│  │  ├─ food/                   food knowledge base, parsers, allergens, diets, nutrition, pricing, enrichment
│  │  ├─ security/               WAF, CSP/headers, CSRF, rate limit, lockout, audit, upload checks, ...
│  │  ├─ seed/                   seed runner and one module per feature
│  │  └─ db/                     cached Mongoose connection
│  ├─ models/                    Mongoose models (User, Recipe, PantryItem, MealPlan, SecurityEvent, ...)
│  └─ components/ contexts/ hooks/ types/
├─ security/
│  ├─ attack-simulator/          ethical attack simulator (CLI, API suites, visual Playwright scenes, HTML report)
│  └─ reports/                   generated pentest reports (git-ignored)
├─ scripts/seed.ts               `npm run seed`
├─ tests/                        core, features/<slug>, lib, helpers, setup, e2e (Playwright)
├─ docs/                         FEATURES, SECURITY, DEMO_SCRIPT, ARCHITECTURE, plans/
├─ simulate-attack.bat           one-click simulator launcher (Windows)
├─ playwright.config.ts · vitest.config.ts · next.config.ts · .env.example
```

---

## Getting started

### Prerequisites

- **Node.js 20 or newer** (developed on 20.11) and npm.
- A free **MongoDB Atlas** cluster, or any MongoDB you can reach (a local `mongod` URI also works).
- *Optional:* a **Groq** API key (without it every AI feature falls back to Smart rules) and a **Cloudinary** account
  (needed only for recipe image uploads).

### Install and run

```bash
npm install
cp .env.example .env.local        # Windows PowerShell: Copy-Item .env.example .env.local
# edit .env.local (table below), then
npm run seed                      # creates the demo and admin users plus demo data
npm run dev                       # http://localhost:3000
```

### Environment variables (`.env.local`)

`.env.local` is git-ignored. Never commit it. `.env.example` is the complete template.

| Variable | Required | Meaning |
|---|---|---|
| `MONGODB_URI` | yes | MongoDB connection string (Atlas `mongodb+srv://...`) |
| `MONGODB_DB_NAME` | no | Database name, default `savora` |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` | yes | HS256 secrets. In production each must be at least 32 characters and they must differ, otherwise token code throws. Generate with `openssl rand -base64 48` |
| `JWT_ACCESS_EXPIRES_IN`, `JWT_REFRESH_EXPIRES_IN` | no | Token lifetimes, defaults `15m` and `7d` |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | for uploads | Recipe and ingredient image uploads |
| `GROQ_API_KEY` | for AI | Absent or placeholder means AI is "not configured" and every feature uses its rules fallback |
| `GROQ_MODEL_SMART`, `GROQ_MODEL_FAST`, `GROQ_MODEL_FALLBACK` | no | Model chain: smart is `gpt-oss-120b` then `qwen` then fast; fast is `gpt-oss-20b` then smart |
| `GROQ_REASONING_EFFORT` | no | `low` (default), `medium` or `high`, sent to gpt-oss models |
| `NEXT_PUBLIC_APP_URL` | yes | The app's public URL (`http://localhost:3000` locally). Added to the origins the CSRF check accepts (the request's own origin is always accepted too). Inlined at build time |
| `TRUSTED_PROXY_HOPS` | no | Proxies in front of the app, used to read the client IP from `X-Forwarded-For`. Leave blank: 1 on Vercel, 0 elsewhere |
| `CSP_MODE` | no | `enforce` (default), `report-only` or `off` (debugging kill switch) |
| `SHIELD_MODE` | no | `block` (default) or `monitor` (log only, dev only, ignored in production) |
| `SHIELD_DEBUG` | no | `1` logs the proxy headers the platform really sends; remove afterwards |
| `SECURITY_EVENT_TTL_DAYS` | no | Days a security event is kept, 1-365, default 30 |
| `AUTH_REGISTER_LIMIT_PER_HOUR` | no | Sign-ups per IP per hour, default 30 |
| `REFRESH_GRACE_SEC` | no | Seconds the previous refresh token is still accepted (parallel requests), default 10 |
| `BCRYPT_COST` | no | bcrypt cost 4-15. Default 12 in production, 4 under test |
| `ALLOWED_ORIGINS` | no | Extra origins allowed to make state-changing requests (comma separated). The request's own origin is always allowed |
| `ALLOW_SEED_ROUTE` | no | Must be exactly `true` for `POST /api/seed` to exist in production. Default `false` |
| `ATTACK_SIM_ALLOWED_HOSTS`, `ATTACK_SIM_CONFIRM_REMOTE`, `ATTACK_SIM_TARGET` | no | Attack simulator targets; loopback only unless you set these (see `docs/SECURITY.md`) |
| `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD`, `SEED_DEMO_EMAIL`, `SEED_DEMO_PASSWORD` | for seeding | Credentials of the two seeded accounts |

### Demo accounts

`npm run seed` creates two accounts from the `SEED_*` variables. **Their passwords are whatever you put in `.env.local`**;
they are never written in this repository.

| Account | Email from | Password from | Purpose |
|---|---|---|---|
| Demo user | `SEED_DEMO_EMAIL` | `SEED_DEMO_PASSWORD` | A filled-in profile (vegetarian, peanut allergy, lactose intolerance, dislikes mushroom and bitter gourd, household of 2, 1,900 kcal and 2,500 INR per week) with seeded pantry, plans, food log, shopping lists, chats and recommendation history |
| Admin | `SEED_ADMIN_EMAIL` | `SEED_ADMIN_PASSWORD` | The same app plus the **Security Center** (`/security`) |

The seed is idempotent. `npm run seed -- --force` rewrites seeded content and resets the two seed users' passwords.

---

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Next.js dev server on port 3000 |
| `npm run build` / `npm start` | Production build and server |
| `npm run lint` | ESLint |
| `npm run typecheck` | `tsc --noEmit` |
| `npm test` | vitest, whole suite (about 2,900 tests) |
| `npm run test:watch` | vitest in watch mode |
| `npm run test:e2e` | Playwright end-to-end suite in `tests/e2e/` (needs `npm run build` and a seeded database) |
| `npm run seed` | Seed the database (`-- --force` to overwrite seeded content) |
| `npm run attack:sim` | Attack simulator: browser demo, then API attacks |
| `npm run attack:sim:visual` / `attack:sim:api` | Browser demo only / API attacks only |
| `npm run attack:xss` | Only the six cross-site-scripting attacks (`:visual` / `:api` for one mode). Walk-through: [`docs/XSS-DEMO.md`](docs/XSS-DEMO.md) |
| `npm run seed:images` | Dry run: shows which seeded recipes / ingredients still point at old image URLs. `-- --apply` rewrites only `image.url` (prices, stock, likes and users are untouched) |
| `npm run pw:install` | Install the Playwright Chromium browser |
| `simulate-attack.bat` | Windows launcher: starts the dev server if needed, runs the simulator, opens the report |
| `simulate-xss.bat` | Same launcher, limited to the XSS attack (`simulate-xss.bat visual` or `api`) |

---

## Testing

**Unit and integration: `npm test`.** About 2,500 tests across `tests/core`, `tests/lib` and `tests/features/<slug>`.
They use `mongodb-memory-server`, mock `@/lib/ai`, and never touch Atlas or Groq (the DB layer refuses `mongodb+srv`
URIs under test). The first run may download a `mongod` binary. Run a slice with `npx vitest run tests/features/pantry`.

**End to end: `npm run test:e2e`.** Playwright drives a real browser against a real Next server and a real database.
Notes:

- Run `npm run build` first. The config starts `npm run start`, or reuses a server already listening on port 3000.
- The Playwright config expects the app on port 3000 (`NEXT_PUBLIC_APP_URL=http://localhost:3000`); override with `E2E_PORT` or `E2E_BASE_URL`.
- The database must be seeded. Global setup logs in once per role with the `SEED_*` credentials and reuses the saved
  session (`tests/e2e/.auth/`, git-ignored), so specs never hit the login rate limiter.
- Specs cover a logged-out guest, the demo user (recipes, account, planning, smart tools), the admin and a 375 px mobile
  layout. Specs tagged `@ai` call Groq and run only with `E2E_AI=1`.
- Open the HTML report with `npx playwright show-report`.

**Attack simulator.** `simulate-attack.bat` (or `npm run attack:sim`) runs **61 simulated attacks** against your own
instance: NoSQL/SQL injection, XSS, brute force, credential stuffing, enumeration, JWT forgery, CSRF, clickjacking,
path traversal, the CVE-2025-29927 bypass header, prompt injection and more. Visual mode types attacks into the real login
page in a visible browser. It proves that other users were not affected, deletes its test accounts and writes
`security/reports/latest.html`. It only targets localhost unless you explicitly allow-list a host. Details:
[`security/attack-simulator/README.md`](security/attack-simulator/README.md) and [`docs/SECURITY.md`](docs/SECURITY.md).

**Cross-site scripting (the single-attack demo).** `simulate-xss.bat visual` (or `npm run attack:xss`) runs just the six
XSS attacks: reflected, stored through sign-up and comments, obfuscated payloads, an escaping proof and second-order XSS in
the Security Center. The defence layers (edge WAF, request inspection, input validation, React escaping, nonce CSP) and how to
demo them are in [`docs/XSS-DEMO.md`](docs/XSS-DEMO.md).

**Images.** Every seeded recipe and store ingredient has its own photo stored in `public/images/recipes/` and
`public/images/ingredients/`, named after the item (`chicken-tikka-masala.jpg`, `tomatoes.jpg`) and shown with its name as
`alt` text. If a database was seeded before this change, run `npm run seed:images` (dry run) and then
`npm run seed:images -- --apply` once to point it at the local files.

---

## Deploying to Vercel

1. **Import the repository.** Vercel, Add New, Project, pick the GitHub repo. The Next.js preset is detected. No
   `vercel.json` is needed; keep the default build command (`next build`).
2. **Set the environment variables** in Project Settings, Environment Variables (Production, and Preview if you use it):
   `MONGODB_URI`, `MONGODB_DB_NAME`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` (32+ characters each, different from
   each other), `JWT_ACCESS_EXPIRES_IN`, `JWT_REFRESH_EXPIRES_IN`, `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`,
   `CLOUDINARY_API_SECRET`, `GROQ_API_KEY`, `GROQ_MODEL_SMART`, `GROQ_MODEL_FAST`, `GROQ_MODEL_FALLBACK`,
   `GROQ_REASONING_EFFORT`, `NEXT_PUBLIC_APP_URL`, `ALLOWED_ORIGINS`. Leave `TRUSTED_PROXY_HOPS` blank (it becomes 1 on
   Vercel) and keep `CSP_MODE=enforce`. Do **not** set `ALLOW_SEED_ROUTE` yet. The `SEED_*` variables are needed only on
   the machine or deployment that runs the seed. Also add **`MONGOMS_DISABLE_POSTINSTALL=1`**: the test-only
   `mongodb-memory-server` dev dependency otherwise downloads a ~100 MB MongoDB binary on every Vercel install.
3. **Allow Vercel to reach Atlas.** In MongoDB Atlas, Network Access, add `0.0.0.0/0`. Serverless functions have no fixed
   IP address, so an IP allow-list cannot be used. Compensate with a strong database password and a database user limited
   to `readWrite` on the `savora` database.
4. **Seed the database.** On an empty database there is no admin yet, so the first seed must run from your machine:
   set `MONGODB_URI` in `.env.local` to the Atlas URI (plus the `SEED_*` values) and run `npm run seed`. This is the
   recommended path because it runs **every** feature seed (demo pantry, meal plans, food log, chats, Security Center events).
   Optional: `POST /api/seed` (admin session, `?force=true` to overwrite) works only when `ALLOW_SEED_ROUTE=true`, and
   it runs only the `core` and `recipes-pack` modules. Use it to re-seed a database that already has an admin, then
   **remove `ALLOW_SEED_ROUTE` and redeploy**. (`POST /api/recipes/seed` and `POST /api/ingredients/seed` are also
   admin-only.)
5. **Set the public URL.** Set `NEXT_PUBLIC_APP_URL` to your Vercel domain (for example `https://your-app.vercel.app`) and
   add that domain, and any custom domain, to `ALLOWED_ORIGINS`. `NEXT_PUBLIC_*` values are inlined at build time, so
   **redeploy after changing it**. (The request's own origin is always accepted by the CSRF check; the variables matter
   for extra domains and for consistency.)
6. **Mind the AI route durations.** 19 route handlers export `maxDuration = 60` (the AI routes, plus `/api/seed` and the
   dietary reindex). Inside them the AI client uses a 25 s per-call timeout, a 50 s total budget and model fallback;
   AI Chef races a 48 s deadline and returns suggestions instead of failing. Check that your Vercel plan allows
   60-second functions. If the platform kills a function the client sees an error, not the Smart rules fallback.
7. **Know the Groq free-tier limits.** At the time of writing (ARCHITECTURE section 7) the free tier gives about 8,000
   tokens per minute and 1,000 requests per day per model. SAVORA protects it with caching (Mongo `AiCache`), per-feature
   rate limits (for example AI Chef 3 per minute and 10 recipes per user per day), a three-model fallback chain and
   rules fallbacks. The Security Center's AI usage panel shows requests, cache hit rate and errors.
8. **Verify.** Open `/api/health`, log in as the admin, open `/security` and check the header grade. To test a deployment
   you own with the simulator use `npm run attack:sim -- --target=https://your-app.vercel.app` with
   `ATTACK_SIM_ALLOWED_HOSTS=your-app.vercel.app` and `ATTACK_SIM_CONFIRM_REMOTE=YES-I-OWN-THIS` (the `.bat` launcher
   refuses non-local targets).

---

## Security highlights

- **Defence in depth**: Edge WAF and CSRF checks, `shieldGuard`, zod string-only `.strict()` schemas, `$eq` plus
  `sanitizeFilter` queries, handler-level role checks, output escaping and a nonce-based CSP.
- **Sessions**: httpOnly cookies only (nothing readable by JavaScript), HS256 pinned with issuer, audience and token
  version, refresh tokens hashed at rest, rotated on every use, with reuse detection and family revocation.
- **Brute force and stuffing**: MongoDB-backed sliding-window rate limits (serverless safe) and *smart lockout* keyed per
  (account, IP) so an attacker cannot lock the real owner out; constant-time login with a dummy bcrypt hash.
- **Mass assignment and pollution**: `.strict()` schemas reject `role: "admin"`, prototype-pollution keys are blocked.
- **AI safety**: a heuristic plus Prompt Guard 2 in front of every free-text AI input, delimiters and "data, not
  instructions" prompts, server-side profile, a canary token that stops system-prompt leaks, plain-text rendering.
- **Detection**: every block is a `SecurityEvent` with a public `EVT-XXXXXXXX` reference, shown live in the Security Center.
- **Ethical simulator**: exact-hostname allow-list, DNS and redirect pinning, synthetic `@savora.test` accounts only,
  request budget, consent countdown, clean-up and a collateral-damage check.
- **Honest limits**: no MFA or email verification (college scope); see [`docs/SECURITY.md`](docs/SECURITY.md) for the list.

---

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| `429` on login right after running the simulator | The simulator ran from your own IP and tripped the stuffing budget. Wait about 2 minutes, or log in from a browser that already has a session |
| App shows "Smart rules" instead of "AI" | No usable `GROQ_API_KEY`, or Groq rate-limited the request. Expected behaviour, not a bug |
| `MongooseServerSelectionError` | The IP is not allowed in Atlas Network Access, or the URI is wrong |
| `JWT_ACCESS_SECRET must be at least 32 characters` | Production requires two different secrets of 32 or more characters |
| Mutating requests (POST, PUT, PATCH, DELETE) return `403` behind a proxy or tunnel | The browser's `Origin` does not match the `Host` the app sees (for example a tunnel that rewrites it). Add that origin to `ALLOWED_ORIGINS` |
| `POST /api/seed` returns 404 in production | `ALLOW_SEED_ROUTE` is not exactly `true` (this is the intended default) |

---

## License

MIT. The licence text is not yet included as a `LICENSE` file in the repository.

## Author

**Durvesh** &middot; final-year project.

<p align="center"><strong>SAVORA</strong> · Cook · Plan · Eat</p>
