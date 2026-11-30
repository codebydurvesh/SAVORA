# Feature Planning Guide (for planner agents)

You are planning ONE feature of SAVORA. Later in this same session **you will be asked to implement your own plan**, so write the plan
you'd want to build from: concrete, file-by-file, no hand-waving. A conversion agent is simultaneously porting the old MERN app
(`backend/`, `frontend/`) to Next.js 15 + TypeScript at the repo root per `docs/ARCHITECTURE.md`. Read the old code to understand
the domain and UI style; design against the **contract** in `docs/ARCHITECTURE.md` (not against the old Express code).

Goal: a college project graded on complexity (target the 150-mark cap) that **still runs seamlessly**. So: real algorithms with
names (and Big-O), clean architecture, AI used where it adds value with deterministic fallbacks, polished UX, and tests that pass.
Ambitious but buildable by one agent in one session: aim for ~1,800–3,000 lines of code for your feature, including tests.

## Required plan structure — write to `docs/plans/<nn>-<slug>.md`

1. **Summary**: 3–5 sentences + bullet list of "wow factors" (what an examiner will notice).
2. **Integration contract** (be exact; the orchestrator greps this section):
   - Files to create (full paths) — only inside the areas you own per ARCHITECTURE §2.
   - Models: new models (full schema) / fields you read from shared models.
   - API endpoints table: method, path, auth level, rate limit, zod input, response shape.
   - Slots you implement (ARCHITECTURE §6) and what each renders.
   - Cross-feature dependencies (APIs from §8b, `@/lib/food` functions, `@/lib/ai`).
   - npm packages needed (must already be in ARCHITECTURE §1 install list; anything else → justify, or build in-house).
   - Seed module (if any): `src/lib/seed/modules/<slug>.ts` exporting `{ name, order, run(ctx) }` — describe what it seeds for the demo user.
   - **Requests for shared files** (changes you need in files you don't own).
3. **Algorithms**: pseudo-code + complexity for each non-trivial piece; scoring formulas with weights.
4. **AI design**: each AI call → purpose, tier, prompt sketch, zod output schema, cache TTL, the rule-based fallback, prompt-injection handling.
5. **UI/UX**: ASCII wireframe of each page/slot, component tree, states (loading/empty/error/AI-unavailable), charts, mobile layout.
6. **Tests**: list of unit + API test cases (must not hit Groq/Atlas — mock `@/lib/ai`, use `tests/helpers` with mongodb-memory-server).
7. **Implementation order** (steps) and estimated LOC per file.
8. **Risks & mitigations** (Groq rate limits 8k TPM, serverless cold starts, data gaps…).
9. **Acceptance criteria** checklist.

Keep the plan under ~600 lines. Don't write implementation code beyond short signatures/pseudo-code.
Do not edit any file except your plan document. Your final message back to the orchestrator: **≤ 8 lines** — plan path,
the 3 biggest design decisions, and any request for shared files or contract concerns.
