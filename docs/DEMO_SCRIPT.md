# SAVORA faculty demo script (about 11 to 12 minutes)

A click-by-click script for the faculty demo. Lines starting with **Say:** are suggested talking points. The security
segment is deliberately **last** (see "Why security goes last").

**Timeline**

| Time | Segment | Account |
|---|---|---|
| 0:00 | Introduction and login | demo |
| 0:45 | F1 Home and Discover (recommendations, mood search) | demo |
| 2:00 | Recipe page: F6 dietary safety, F4 nutrition, F2 substitutions | demo |
| 4:00 | F3 Pantry (expiry prediction, Use It Up, insights) | demo |
| 5:00 | F5 Meal planner and F7 Shopping list | demo |
| 7:00 | F8 Cook mode and assistant | demo |
| 8:15 | **Security**: Security Center plus the attack simulator and report | admin (second window) |
| 11:30 | Wrap-up and questions | - |

Per-feature depth for questions is in [`FEATURES.md`](FEATURES.md); security depth is in [`SECURITY.md`](SECURITY.md).

---

## 0. Preparation (do this before the faculty arrive)

1. **Network.** Atlas needs internet, so use stable Wi-Fi or **a phone hotspot as a backup**. Recipe photos load from
   external hosts too.
2. **Database.** `npm run seed` has been run against the database you will demo (it creates the two accounts and all demo data).
3. **Start the app** and **warm it up**. `npm run dev` always works. `npm run build` then `npm start` gives faster pages and a
   cleaner security report (no development-mode MITIGATED notes), but production mode needs JWT secrets of 32 or more
   characters. Whichever you choose, **rehearse exactly that mode**, and visit every page once so nothing compiles live.
4. **Two separate browsers or profiles**, so the two accounts do not share cookies:
   - **Window A**, logged in as the **demo user** (email and password from `SEED_DEMO_EMAIL` / `SEED_DEMO_PASSWORD` in `.env.local`).
   - **Window B**, logged in as the **admin** (`SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD`) and already open on `/security`.
   - **Log both in *before* the simulator runs** (see below). Never type the passwords on screen.
5. **Warm the AI.** Run the mood-search query below once so it is cached (it then answers instantly). Check that
   the AI badge shows. If Groq is slow or limited, the app shows "Smart rules"; that is fine (section 12).
6. **Simulator prerequisites.** Chrome, Edge or the Playwright Chromium (`npm run pw:install`). Rehearse the security
   segment **once** and time it. Keep that run's `security/reports/latest.html` open in a spare tab as a backup.
7. **Rehearsal limits.** A second simulator run within 5 minutes waits through a cool-down (`--no-wait` skips it), and
   sign-ups are capped at 30 per IP per hour (about 4 full runs).

**The demo user's profile** (good talking points): vegetarian, **peanut allergy**, lactose intolerance, dislikes mushroom and
bitter gourd, household of 2, 1,900 kcal a day, 2,500 INR a week. Its pantry, meal plans, food log, shopping lists and
chats are seeded, so every page has data on first click.

---

## 1. Introduction (0:00 to 0:45)

In **Window A** show the Home page.

> **Say:** "SAVORA started as a MERN recipe app. I converted it to one Next.js 15 TypeScript project, deployable on Vercel, and
> added eight smart features and a security layer. Every AI feature has a rules-based fallback, so the app never depends on
> one API being up. Each feature uses a named algorithm, which I'll point out as we go."

Point at the navigation groups: **Recipes**, **Plan**, **Smart Tools**, **Shop**, and **Security** (visible only to admins).

## 2. F1 Recommendations (0:45 to 2:00)

1. **Home**: the "Picked for you" strip. Point at a **reason chip** ("Because you liked ...", "Uses N of your pantry items").
2. Open **Recipes, Discover (AI)** (`/discover`). Show the tabs: *For you*, *Cook from my pantry*, *Trending*, *Explore*, *AI Chef*.
3. On one card, point at the **stacked score bar** (content, collaborative, popularity, pantry, explore) and the reason chips.
4. Type in the mood-search box: **"Something spicy and quick for a rainy evening"**. Show the removable filter chips
   (time, flavour, vibe) and the results. Note the **AI** or **Smart rules** badge.

> **Say:** "A hybrid recommender, all in TypeScript: TF-IDF content similarity with a Rocchio taste vector, item-item
> collaborative filtering, gravity-decayed popularity and a pantry match, fused with weights that adapt to how much history
> the user has, then re-ranked with MMR for diversity. Allergens and diet are hard filters in every path. The recommender
> needs no AI; AI only reads the craving and powers AI Chef."

*Optional if time:* **AI Chef** tab, add `spinach, paneer, rice`, create. It validates the generated recipe like untrusted
input and never saves an unsafe one. It can take 10 seconds or more, so skip it if the clock is tight.

## 3. Recipe page: F6, F4, F2 (2:00 to 4:00)

Open a recipe, then scroll to **Smart tools**.

1. **Dietary safety** (F6): the verdict and named warnings for the demo profile. Also point at the badges on recipe cards.
2. **Nutrition** (F4): hero kcal, macro donut, **Nutri-Score** badge, servings scaler, expand the FDA-style label.
   Mention the **Nutrition** page (`/nutrition`) with Analyzer, Calculator and Food Log tabs.
3. **Substitutions** (F2): click the swap icon beside an ingredient. Show the ranked substitutes with ratio, the "why", and
   the "safe for you" or "hidden" notes. Then open **Smart Tools, Substitutions** (`/substitutions`), type **butter** (or
   *maida*, *hing*), then the **Transform a recipe** tab: pick a recipe and a goal (for example *vegan*) and show the before and after diff with
   nutrition and cost deltas.

> **Say (dietary):** "A five-layer allergen engine: a phrase trie, a hidden-ingredient dictionary (ghee is milk, maida is
> wheat), BK-tree typo correction, E-numbers and 'may contain' clauses, combined with noisy-OR. Every finding says which
> layer fired and why."
>
> **Say (substitutions):** "A graph of 233 ingredients and 692 swaps searched with a bounded best-first search. The safety
> layer is fail-closed: if it cannot prove a substitute is safe for the user, it hides it. The transformer uses an exhaustive
> search and a knapsack dynamic program."

## 4. F3 Pantry (4:00 to 5:00)

Open **Plan, Pantry** (`/pantry`).

1. The **expiry banner** and the colour-plus-icon urgency tiers.
2. **Quick add**: click the example chip (`2 kg rice, 6 eggs, a bunch of spinach, 500ml milk`) and parse it. Show the editable
   preview with **predicted** expiry dates. (Do not confirm it, so the seeded data stays tidy; or delete the rows afterwards.)
3. **Use It Up** tab: recipes ranked by how many *expiring* items they rescue; open "Why this score?".
4. **Insights** tab: waste score and grade, streak, money rescued, CO2e avoided.

> **Say:** "Expiry is predicted from shelf-life data, shortened when opened, and always labelled as an estimate. Use It Up
> scores recipes by urgency-weighted rescue plus coverage, using a bounded min-heap. The waste score uses shrinkage so one
> bad week does not ruin it. Expired items are never suggested; they are marked 'check or discard'."

## 5. F5 Meal planner and F7 Shopping list (5:00 to 7:00)

1. Open **Plan, Meal Planner** (`/meal-planner`). The seeded active plan shows the week grid and the **budget gauge**.
2. **Lock** one meal (padlock), then click **Re-optimise unlocked**. Open the **Optimiser** analysis tab: the convergence
   trace and greedy versus final objective.
3. Click the export-to-shopping-list button in the plan toolbar (or open **Plan, Shopping List**, **Generate**, tab **From meal plan**).
4. In the list: items grouped by **aisle**, pack-size rounding (for example "1 x 1 L"), the *in pantry* lines that were
   subtracted, the store and cart match, and **Did you forget?** suggestions.

> **Say:** "The planner is a real optimiser: seeded greedy construction, then simulated annealing, then a local polish and a
> budget repair. Diet and allergy rules filter the candidates first, so every plan is feasible by construction, and the same
> seed gives the same plan. The shopping list is fully deterministic: it merges units across recipes, subtracts the pantry,
> then solves a covering-knapsack problem to choose real pack sizes."

## 6. F8 Cook mode and assistant (7:00 to 8:15)

1. From a recipe, click **Start Cook Mode** (`/cook/[id]`), then **Start cooking**.
2. Show the step view, the **timers detected from the step text**, the scaled ingredients per step, highlighted technique terms
   (hover one), and the microphone button (push-to-talk and hands-free).
3. Open the floating assistant or **Smart Tools, Cooking Assistant**. Ask **"Can I substitute buttermilk?"** or **"How much salt?"**.
   Note the badge (AI or Smart rules).

> **Say:** "Timers are timestamp-based, so they stay correct when the screen is locked. Technique highlighting uses
> Aho-Corasick. Answers are grounded in this recipe, this step and the user's allergies, with BM25 retrieval. If the AI is
> unavailable, the same knowledge base answers through a rules engine, and an injection guard plus a leak canary protect the
> AI path."

---

## 7. Security segment (8:15 to 11:30)

### Why security goes last

The simulator runs from your own IP, so it deliberately trips the IP stuffing budget and creates account locks. For about two
minutes afterwards a **fresh** login from an unfamiliar browser may get a 429. That is the defence working, but it would
disturb the rest of the demo. Windows A and B are already logged in, so they are unaffected (a trusted-device cookie also
exempts the real owner).

### 7.1 Show the baseline (about 45 s) - Window B (admin)

Open `/security` (the **Security Center**). Show the stat cards, the live feed (seeded synthetic events from documentation IP
addresses), the lockouts panel, the headers grade, the AI usage panel and the WAF playground.

> **Say:** "Only admins reach this page. It is gated in the middleware, in the page, and again inside every API handler.
> Every request the shield blocks becomes an event with a public reference id, like EVT-4F8K2Q9M, shown here live."

### 7.2 Launch the simulator (about 2 min)

Arrange the screen: Window B (Security Center) visible on one side. Double-click **`simulate-attack.bat`** in the project folder
(if the dev server is not running, it starts one in a window titled "SAVORA dev server").

1. **Consent screen.** The console prints the disclaimer and a **5-second countdown**.

> **Say:** "It attacks only localhost, uses throw-away `@savora.test` accounts that cannot receive mail, has a 500-request
> budget, and cleans up after itself. A target allow-list stops it from ever attacking someone else's site."

2. **A browser opens by itself** and starts typing into the real login page, with a banner `ATTACK k/N - name - OWASP Axx`:
   - a **NoSQL injection** (`{"$ne":null}`): the form is typed, client validation is switched off on camera and the request
     body is rewritten like a proxy would. The page shows **"Request blocked by SAVORA Shield (ref EVT-...)"** and the banner turns
     green: **BLOCKED**.
   - **SQL injection** in the email and password fields, **stored XSS** through the sign-up form, **reflected XSS** in the URL,
     the **escaping proof** (markup in a comment stays inert text), a **brute force** (the lock notice appears on the 6th
     attempt), a **clickjacking** page that cannot frame the login.
3. **Switch to Window B.** New events appear in the live feed **within about 3 seconds**: type, severity, OWASP category and
   `EVT-` reference, with the attack payload shown as inert text.

> **Say:** "The feed polls every three seconds. Notice the payloads are shown as plain text: even a second-order XSS aimed at
> the admin dashboard cannot execute. The last browser scene opens this same dashboard from the simulator's own browser."

4. **The collateral scene (V8).** A *different* user logs in normally from a fresh browser context while the attacker is locked.

> **Say:** "This is the important one for fairness: a smart lockout counts failures per account and IP pair and exempts the
> owner's trusted device, so an attacker cannot lock a real user out. The simulator proves it rather than assuming it."

5. The visual phase is followed by the **API phase**: the console fills with a coloured table of the remaining attacks (session
   forgery, CSRF, path traversal, mass assignment, prototype pollution, prompt injection, and so on).

### 7.3 Show the report (about 45 s)

The HTML report opens automatically (or open `security/reports/latest.html`; use the rehearsal copy if the run is still going).
Walk through it:

- **Score and grade**, and the counts of BLOCKED, MITIGATED, VULNERABLE, INCONCLUSIVE, SKIPPED.
- One attack's **evidence**: status code, which layer answered, the `EVT-` reference, "found in the Security Center feed", latency,
  "no session cookie", "`/api/auth/me` still 401".
- The **collateral suite**: bystander login, victim not locked out, site availability, **all test accounts deleted**.
- The ethics statement and the target, run id and Next.js version.

> **Say (if some items say MITIGATED):** "MITIGATED means defended, with a documented relaxation. Because I'm running the development
> server, the CSP allows `unsafe-eval` and there is no HSTS on http. A production build does not need those relaxations."
>
> **Say:** "The verdicts are strict: BLOCKED needs the right status, no session cookie, `/me` still 401 and a positive control.
> A 5xx counts as a failure, and a 429 on an injection test is inconclusive, never a pass."
>
> **Say (collateral):** "At the end every test account is deleted through the app's own delete endpoint, and the report proves
> no real user was touched."

## 8. Wrap-up (11:30)

> **Say:** "Eight features, each with a named algorithm and an AI-free fallback, about 2,500 automated tests, a Playwright
> end-to-end suite, and a security layer that I can attack live and prove is working, without harming anyone."

---

## 9. Likely questions, with pointers

| Question | Answer in one line | Detail |
|---|---|---|
| Why a hybrid recommender? | Content handles new items, CF captures similar cooks, popularity serves guests, pantry ties to waste; weights adapt to history | FEATURES F1 |
| How do you guarantee allergen safety? | Hard filters everywhere, fail-closed substitutions, AI output re-verified, AI can only add findings | FEATURES F1, F2, F6 |
| Why simulated annealing for the planner? | Smooth landscape, locks are frozen variables, tiny memory for serverless | FEATURES F5 |
| What if Groq is down? | Every feature has a deterministic fallback and the UI says "Smart rules" | FEATURES shared foundation |
| How do you stop brute force without locking out the owner? | Lockout per (account, IP) pair plus a trusted-device exemption | SECURITY sections 4 and 7 |
| Is the attack simulator safe? | Allow-list, synthetic accounts, budget, consent, clean-up, collateral check | SECURITY section 7.3 |
| Why MongoDB for rate limiting? | Serverless instances do not share memory | SECURITY section 4.1 |
| What is not covered? | MFA, email verification, network-level DoS | SECURITY section 8 |

## 10. If a step goes wrong

| Problem | What to do |
|---|---|
| A page is slow the first time | You skipped the warm-up; narrate the architecture while it loads and continue |
| 429 on login after the simulator | Defence working. Use the window that is already logged in, or wait about 2 minutes |
| Simulator says "shield cool-down" | A recent run tripped the budget; wait up to 5 minutes, or add `--no-wait` when running `npm run attack:sim` |
| Visual mode cannot find a browser | Run `npm run pw:install` beforehand; or use `simulate-attack.bat api` plus the saved report |
| The full run is taking too long | Run `simulate-attack.bat visual` live (browser scenes only) and open the earlier full `latest.html` for the API suites |
| The report shows MITIGATED | Expected on the dev server; use the explanation in 7.3 |

## 11. Reset after the demo

`npm run seed -- --force` restores seeded content (and resets the two seed passwords to the `.env.local` values). If a simulator
run was interrupted, `npm run attack:sim -- --cleanup` removes leftover `@savora.test` accounts.

## 12. Fallback tips: Wi-Fi or Groq down

**Groq down, slow or rate limited.** Nothing breaks. The badge reads **"Smart rules"** instead of **"AI"**, and every feature
still works deterministically:

| Feature | In "Smart rules" mode |
|---|---|
| F1 | The recommender is unchanged; mood search uses the rule parser; AI Chef returns ranked existing recipes |
| F2 | The graph, safety and ranking are unchanged; "ask AI" becomes same-family neighbours |
| F3 | Quick-add rows come from the rule parser; Leftover Chef shows the best Use It Up matches |
| F4 | Analyzer, Nutri-Score, label and calculator are unchanged; unknown items stay "unknown" |
| F5 | The optimiser plans the week; the AI themed week is skipped with a toast |
| F6 | The rule engine is the engine; the label scanner shows rules only |
| F7 | Generation is deterministic; "Did you forget?" uses the rule suggestions |
| F8 | The rules engine (BM25 plus intents) answers, and cook mode, timers and voice commands are unaffected |

To **show this on purpose** (and it makes a good point): blank `GROQ_API_KEY` in `.env.local`, restart the server, and
re-run the mood search. Narrate: "AI is a convenience layer, not a dependency." Restore the key afterwards.

**Wi-Fi down.** "Smart rules" covers only Groq: **MongoDB Atlas also needs the internet**, so with no network the app has no
data. Prefer a phone hotspot. If you want true offline resilience, prepare in advance a local MongoDB
(`MONGODB_URI=mongodb://127.0.0.1:27017` in `.env.local`, then `npm run seed`) and rehearse with it. Recipe photos come from
external hosts and will not load offline; the pages still work. The attack simulator itself only talks to localhost, but it
needs the app (and so the database) to be up.

**Last resort.** Open the saved `security/reports/latest.html` from a previous run and a screenshot of the Security Center, and
explain the live run from them.
