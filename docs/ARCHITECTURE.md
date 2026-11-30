# SAVORA — Next.js Architecture Contract

> **Every agent MUST follow this document.** It's how ~11 agents can work in parallel without colliding.
> If something here conflicts with your instinct, follow this document and note the disagreement in your final report.

SAVORA ("Cook · Plan · Eat") is being migrated from a MERN split (`backend/` Express + `frontend/` Vite/React)
into **one Next.js 15 App Router project in TypeScript** at the repo root, deployable serverless on Vercel,
and extended with 8 AI/smart features plus a security-hardening/attack-simulation module.

---

## 1. Stack (pinned — do not change majors)

| Concern | Choice |
|---|---|
| Framework | `next@15.5.x` (App Router, `src/` dir, `src/middleware.ts`), `react@19`, `react-dom@19` |
| Language | TypeScript `strict: true`. No `any` unless unavoidable (then `// eslint-disable-next-line` + reason) |
| Styling | `tailwindcss@3.4` + `postcss` + `autoprefixer` (port the existing `savora` theme from `frontend/tailwind.config.js` exactly) |
| DB | MongoDB Atlas via `mongoose@8` (NOT 9). DB name from `MONGODB_DB_NAME` (default `savora`) |
| Validation | `zod@3` (NOT 4) — every API input is validated with zod |
| Auth | `jose` (HS256 JWT, works in Edge middleware) + `bcryptjs` (pure JS, serverless-safe) |
| Images | Cloudinary (`cloudinary` v2 SDK, `upload_stream` from a Buffer — no multer) |
| AI | Groq REST API via `fetch` (NO groq-sdk). Wrapper in `src/lib/ai/` |
| Icons / motion | `lucide-react`, `framer-motion@11+` |
| Charts | `recharts@2` |
| Tests | `vitest@3` + `mongodb-memory-server` (API/integration), `@playwright/test` (attack sim / e2e) |
| Scripts | `tsx` to run TS scripts (`npm run seed`, `npm run attack:sim`) |
| Package manager | `npm` |

Node on the dev machine is **20.11.1** — several latest majors need ≥20.19, so use EXACTLY these install commands (engine-checked 2026-11-30):

```bash
npm i next@15.5 react@19 react-dom@19 mongoose@8 zod@3 jose@6 bcryptjs@3 cloudinary@2 lucide-react@0.577 framer-motion@12 recharts@2 swr@2 clsx tailwind-merge xss
npm i -D typescript@5 @types/node@20 @types/react@19 @types/react-dom@19 tailwindcss@3.4 postcss autoprefixer eslint@9 eslint-config-next@15.5 \
        vitest@3 vite@6 vite-tsconfig-paths@5 mongodb-memory-server@10 @playwright/test tsx
```
(`vite@6` must be pinned explicitly — vitest@3 would otherwise pull vite 7, which needs Node 20.19+. `mongodb-memory-server@11` also needs 20.19+, hence @10.)

## 2. Directory layout & ownership

```
/                              (repo root — the Next.js app)
├─ src/
│  ├─ middleware.ts            [SEC]  (baseline by CONV: protect pages + security headers)
│  ├─ app/
│  │  ├─ layout.tsx, globals.css, not-found.tsx            [CONV]
│  │  ├─ (auth)/layout.tsx, login/page.tsx, signup/page.tsx [CONV → SEC may harden login/signup]
│  │  ├─ (main)/layout.tsx  (Navbar + Footer + GlobalAssistant slot)  [CONV]
│  │  ├─ (main)/page.tsx (home), recipes/**, shopping, cart, favorites, account   [CONV]
│  │  ├─ (main)/discover/page.tsx           [F1]
│  │  ├─ (main)/substitutions/page.tsx      [F2]
│  │  ├─ (main)/pantry/page.tsx             [F3]
│  │  ├─ (main)/nutrition/page.tsx          [F4]
│  │  ├─ (main)/meal-planner/page.tsx       [F5]  (CONV ports the old page first; F5 replaces it)
│  │  ├─ (main)/dietary/page.tsx            [F6]
│  │  ├─ (main)/shopping-list/page.tsx      [F7]
│  │  ├─ (main)/cook/[id]/page.tsx, (main)/assistant/page.tsx   [F8]
│  │  ├─ (main)/security/page.tsx           [SEC] (admin only)
│  │  └─ api/
│  │     ├─ health, auth/**, recipes/**, ingredients/**, seed       [CONV]  (auth/** hardened later by SEC)
│  │     ├─ recommendations/**   [F1]     ├─ substitutions/**  [F2]
│  │     ├─ pantry/**            [F3]     ├─ nutrition/**      [F4]
│  │     ├─ meal-plans/**        [F5]     ├─ dietary/**        [F6]
│  │     ├─ shopping-lists/**    [F7]     ├─ assistant/**      [F8]
│  │     └─ security/**          [SEC]
│  ├─ components/ui/**        [CONV] shared primitives (Button, Card, Badge, Input, Select, Modal, Tabs, Spinner, EmptyState, PageHeader, StatCard, Toast)
│  ├─ components/layout/**    [CONV] Navbar, Footer
│  ├─ contexts/               [CONV] AuthContext.tsx, CartContext.tsx
│  ├─ features/<slug>/        [owner feature] components/, lib/ (pure logic), hooks/, client.ts (browser fetchers), types.ts, data/
│  ├─ lib/
│  │  ├─ db/connect.ts        [CONV]
│  │  ├─ api/**               [CONV] handler wrapper, errors, responses, validation
│  │  ├─ auth/**              [CONV → SEC] tokens, cookies, password, session
│  │  ├─ client/api.ts        [CONV] browser fetch wrapper
│  │  ├─ cloudinary.ts        [CONV]
│  │  ├─ seed/**              [CONV] seed runner + core seed data (ported from old controllers)
│  │  ├─ security/**          [SEC]  (CONV creates the two stubs listed in §6)
│  │  ├─ ai/**                [FOUND]
│  │  └─ food/**              [FOUND] (some files handed to F4/F5/F6 in Phase C — see §7)
│  ├─ models/
│  │  ├─ User.ts, Recipe.ts, Ingredient.ts                   [CONV]
│  │  ├─ PantryItem.ts, MealPlan.ts, ShoppingList.ts         [FOUND creates per §5 → owned by F3/F5/F7 in Phase C (may ADD fields, never rename/remove)]
│  │  ├─ AiCache.ts, AiUsageLog.ts                           [FOUND]
│  │  └─ <Feature>*.ts                                        [owner feature] e.g. NutritionLog.ts (F4), ChatSession.ts (F8), SecurityEvent.ts (SEC)
│  └─ types/                  [CONV] shared DTO types (recipe.ts, user.ts, api.ts)
├─ tests/
│  ├─ setup/**, helpers/**    [CONV]  test DB + request helpers
│  ├─ core/**                 [CONV]
│  ├─ lib/food/**, lib/ai/**  [FOUND]
│  └─ features/<slug>/**      [owner feature]
├─ security/attack-simulator/** [SEC]   + root `simulate-attack.bat`  [SEC]
├─ scripts/seed.ts            [CONV]
└─ docs/                      ARCHITECTURE.md (orchestrator), plans/<nn>-<slug>.md (planners), features/SECURITY docs (owners)
```

Owner codes: **CONV** = conversion agent · **FOUND** = foundation agent (AI client + food knowledge base) ·
**F1..F8** = feature agents · **SEC** = security agent.

Feature slugs (use exactly): `recommendations` (F1), `substitutions` (F2), `pantry` (F3 — food-waste reduction),
`nutrition` (F4), `meal-planner` (F5), `dietary` (F6), `shopping-list` (F7), `cooking-assistant` (F8), `security` (SEC).

**Rule: only edit files you own.** If you need a change in someone else's file, do NOT make it; list it under
"Requests for shared files" in your final report (exact file, exact change). The orchestrator applies them.

## 3. Conventions

- Path alias `@/*` → `src/*`.
- Mongoose models: `export const X = (models.X as Model<IX>) || model<IX>('X', schema)` (hot-reload safe). Export the TS interface `IX`.
- Every route handler that touches the DB calls `await connectDB()` (the wrapper does it for you).
- Route handlers that call AI: `export const maxDuration = 60;` and `export const runtime = 'nodejs'`.
- API response envelope (keep — the old frontend used it): success `{ success: true, data, message? }`,
  failure `{ success: false, message, errors? }` (errors = zod field errors `{ field: string[] }`).
- Money is **INR** (₹). Weights in grams, volumes in ml internally.
- Client components start with `'use client'`. Pages that need auth use the `useAuth()` hook + redirect, AND middleware protects them.
- UI: keep the existing calm/premium look (brown/beige/muted-green `savora` palette, Playfair Display headings, Inter body,
  soft shadows, rounded-2xl cards, framer-motion subtle entrances). Every page: loading state, empty state, error state, mobile responsive.
- No secrets in client code. Only `NEXT_PUBLIC_*` vars may be read in the browser.
- Never `dangerouslySetInnerHTML` with user/AI content. Render AI markdown with a tiny safe renderer (text + lists + bold) or plain text.

## 4. Core APIs (built by CONV — signatures are fixed)

### `src/lib/db/connect.ts`
```ts
export async function connectDB(): Promise<typeof mongoose>; // cached on globalThis, dbName = process.env.MONGODB_DB_NAME || 'savora'
```

### `src/lib/api/` (import from `@/lib/api`)
```ts
export class ApiError extends Error { constructor(public status: number, message: string, public errors?: Record<string, string[]>) }
export interface SessionUser { id: string; name: string; email: string; role: 'user' | 'admin' }
export interface ApiContext<P = Record<string, string>> { params: P; user: SessionUser | null; ip: string; requestId: string }
export interface ApiHandlerOptions {
  auth?: 'none' | 'optional' | 'required' | 'admin';                    // default 'none'
  rateLimit?: { key: string; limit: number; windowSec: number };       // delegates to @/lib/security/rate-limit
}
export function apiHandler<P = Record<string, string>>(
  fn: (req: NextRequest, ctx: ApiContext<P>) => Promise<Response | unknown>,
  opts?: ApiHandlerOptions
): (req: NextRequest, routeCtx: { params: Promise<P> }) => Promise<Response>;
// - connects DB, resolves session (if auth != 'none'), enforces auth/role, runs rate limit,
// - non-Response return values are wrapped as { success: true, data }, thrown ApiError/ZodError/Mongoose errors are mapped to the envelope.
export function ok<T>(data: T, init?: { status?: number; message?: string; headers?: HeadersInit }): NextResponse;
export function fail(status: number, message: string, errors?: Record<string, string[]>): NextResponse;
export async function parseBody<T>(req: NextRequest, schema: ZodSchema<T>): Promise<T>;   // throws ApiError(400) with field errors
export function parseQuery<T>(req: NextRequest, schema: ZodSchema<T>): T;
export function isValidObjectId(id: string): boolean;
```
Usage:
```ts
export const GET = apiHandler<{ id: string }>(async (req, { params, user }) => { ... return doc; }, { auth: 'required' });
```

### `src/lib/auth/`
- Access token: JWT HS256 (`JWT_ACCESS_SECRET`, 15m) in httpOnly cookie **`savora_at`** (SameSite=Lax, Secure in prod, path `/`).
- Refresh token: JWT (`JWT_REFRESH_SECRET`, 7d) in httpOnly cookie **`savora_rt`** (SameSite=Strict, path `/` — middleware must be able to see it on page requests); its SHA-256 hash stored in `User.refreshTokenHash`; rotated on every refresh.
- Middleware page protection: allow if `savora_at` verifies OR `savora_rt` verifies (jose, edge-safe; the client refreshes on its first 401). Otherwise redirect to `/login?next=<path>`.
  Protected pages: `/account`, `/favorites`, `/recipes/create`, `/pantry`, `/shopping-list`, `/dietary`, `/security` (+ role check in page/API).
- **Do NOT enable `mongoose.set('sanitizeFilter', true)` globally** (it breaks legitimate `$in`/`$gte` filters). Auth queries use zod `z.string()` inputs and `.setOptions({ sanitizeFilter: true })` per query.
- `Authorization: Bearer <access>` is also accepted (tests / API clients).
- `export async function getSessionUser(req: NextRequest): Promise<SessionUser | null>`
- `export async function verifyAccessToken(token: string): Promise<{ sub: string; role: string; tv: number } | null>` (edge-safe)

### Auth endpoints (paths unchanged from old backend, now cookie based)
`POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/logout`, `POST /api/auth/refresh`, `GET /api/auth/me`,
`POST /api/auth/favorites/[recipeId]`. Login/register respond `{ success, data: { user } }` and set cookies (no token in body needed).

### `src/lib/client/api.ts` (browser)
```ts
export class ApiClientError extends Error { status: number; errors?: Record<string, string[]> }
export async function apiFetch<T>(path: string, opts?: { method?: string; body?: unknown; query?: Record<string, string | number | boolean | undefined>; formData?: FormData; signal?: AbortSignal }): Promise<T>;
// prefixes '/api', sends credentials, unwraps envelope -> returns `data`, on 401 calls POST /api/auth/refresh once then retries.
export async function apiStream(path: string, body: unknown, onChunk: (text: string) => void, signal?: AbortSignal): Promise<void>; // reads a text/plain streaming response
```

### `src/contexts/AuthContext.tsx`
`useAuth()` → `{ user: AuthUser | null; loading: boolean; login(email, password); register(name, email, password); logout(); refreshUser(); }`
where `AuthUser = { _id, name, email, role, favorites: string[], profile: UserProfile }`.

## 5. Shared data models (fields are a contract)

### User (CONV) — keep old fields (`name, email, password(select:false), favorites`) and ADD:
```ts
role: 'user' | 'admin'                       // default 'user'
refreshTokenHash?: string (select:false); tokenVersion: number (default 0)
security: { failedLoginAttempts: number; lockUntil?: Date; lastLoginAt?: Date; lastLoginIp?: string; passwordChangedAt?: Date }
profile: {                                    // edited by F6 (dietary), read by everyone
  dietType: DietId | 'none'                   // default 'none'
  allergens: AllergenId[]                     // default []
  intolerances: string[]; dislikedIngredients: string[]; cuisinePreferences: string[]
  healthGoal: 'lose' | 'maintain' | 'gain' | 'muscle'          // default 'maintain'
  activityLevel: 'sedentary' | 'light' | 'moderate' | 'active' | 'very_active'  // default 'moderate'
  sex?: 'male' | 'female' | 'other'; age?: number; heightCm?: number; weightKg?: number
  dailyCalorieTarget?: number; macroTargets?: { proteinG: number; carbsG: number; fatG: number }
  weeklyBudget?: number                       // INR
  householdSize: number                       // default 1
  cookingSkill: 'beginner' | 'intermediate' | 'advanced'      // default 'intermediate'
}
```

### Recipe (CONV) — keep ALL old fields/enums (title, description, image{url,publicId}, ingredients[{name,quantity}], steps[{stepNumber,instruction}],
prepTime, cookTime, servings, difficulty, category, dietType enum ['Balanced','Keto','Vegan','Intermittent','Fasting'], likes, comments, author, virtuals) and ADD:
```ts
cuisine?: string; tags: string[]
source: 'seed' | 'user' | 'ai'               // default 'user'
ingredients[i] additionally: { amount?: number; unit?: string; grams?: number; foodId?: string }   // filled by enrichRecipe
nutrition?: { perServing: Nutrients; total: Nutrients; coverage: number; computedAt: Date }
allergens: AllergenId[]; dietTags: DietId[]
estimatedCost?: { total: number; perServing: number; currency: 'INR' }
```
`image.publicId` must become optional (AI-generated recipes have no upload). Recipe create/update + seeding call `enrichRecipe()` from `@/lib/food`.

### PantryItem (FOUND creates → F3 owns)
```ts
user: ObjectId(ref User, index); name: string; foodId?: string; quantity: number; unit: string; category: string
location: 'pantry' | 'fridge' | 'freezer'; purchasedAt: Date; expiresAt: Date (index); opened: boolean
status: 'active' | 'consumed' | 'wasted' | 'donated' (default 'active'); price?: number; notes?: string
consumedAt?: Date; wastedAt?: Date; wasteReason?: string; timestamps
```

### MealPlan (FOUND creates → F5 owns)
```ts
user: ObjectId; name: string; weekStart: Date; dietType: string
budget: { weekly: number; currency: 'INR' }; targets: { calories: number; protein: number; carbs: number; fat: number }
days: [{ date: Date; dayIndex: number /*0-6*/; meals: [{ slot: 'breakfast'|'lunch'|'dinner'|'snack'; recipe?: ObjectId(ref Recipe);
         customTitle?: string; servings: number; estimatedCost: number; nutrition: Nutrients }] }]
totals: { cost: number; nutrition: Nutrients }
generatedBy: 'manual' | 'optimizer' | 'ai'; status: 'draft' | 'active' | 'archived'; timestamps
```

### ShoppingList (FOUND creates → F7 owns)
```ts
user: ObjectId; name: string
source: { type: 'manual' | 'meal_plan' | 'recipes'; mealPlan?: ObjectId; recipes?: ObjectId[] }
items: [{ name: string; foodId?: string; quantity: number; unit: string; aisle: string; estimatedCost: number; checked: boolean;
          inPantry: boolean; storeIngredient?: ObjectId(ref Ingredient); notes?: string; addedBy: 'auto' | 'user' | 'ai' }]
totals: { estimatedCost: number; itemCount: number }; status: 'active' | 'completed' | 'archived'; timestamps
```

### Ingredient (CONV) — the existing **store** catalogue (Shopping page + Cart). Keep as is.

## 6. Stubs CONV creates so features can plug in without editing shared files

Each stub is a real component/function returning a no-op; the owner replaces the file content (same export signature).

| File | Export | Rendered where |
|---|---|---|
| `src/features/<slug>/components/RecipeDetailSlot.tsx` for all 8 feature slugs | `default function RecipeDetailSlot({ recipe }: { recipe: RecipeDTO })` → `null` | Recipe detail page, in a "Smart tools" section, order: dietary, nutrition, substitutions, cooking-assistant, meal-planner, shopping-list, pantry, recommendations |
| `src/features/substitutions/components/IngredientRowSlot.tsx` | `default ({ recipe, ingredient, index })` | next to each ingredient on recipe detail |
| `src/features/dietary/components/RecipeCardBadges.tsx`, `src/features/nutrition/components/RecipeCardBadges.tsx` | `default ({ recipe }: { recipe: RecipeDTO })` | on each recipe card (Recipes list, Favorites) |
| `src/features/recommendations/components/HomeRecommendations.tsx` | `default ()` | Home page below hero |
| `src/features/dietary/components/AccountProfileSummary.tsx` | `default ()` | Account page |
| `src/features/cooking-assistant/components/GlobalAssistant.tsx` | `default ()` | `(main)/layout.tsx` (floating chat button) |
| Feature pages listed in §2 | placeholder page | — |
| `src/lib/security/rate-limit.ts` | `export async function checkRateLimit(rule: {key:string;limit:number;windowSec:number}, ctx: {ip:string; userId?: string}): Promise<{ allowed: boolean; remaining: number; retryAfterSec?: number }>` → always allowed | called by `apiHandler` |
| `src/lib/security/audit.ts` | `export async function logSecurityEvent(evt: { type: string; severity: 'low'|'medium'|'high'|'critical'; ip: string; path: string; userAgent?: string; email?: string; payload?: string; blocked: boolean; details?: Record<string, unknown> }): Promise<string \| null>` → no-op returning null | called by auth routes |

The **Navbar** (CONV) already links every feature route (grouped menus: *Recipes* → Browse, Discover (AI), Create; *Plan* → Meal Planner,
Shopping List, Pantry; *Smart Tools* → Nutrition, Substitutions, Dietary Profile, Cooking Assistant; *Shop* → Store, Cart; *Security* (admins only)).
Feature agents never edit Navbar.

## 7. Foundation libraries (built by FOUND — signatures are fixed)

### `src/lib/ai/` (import from `@/lib/ai`)
Groq facts verified on 2026-11-30 with the project key: endpoint `https://api.groq.com/openai/v1/chat/completions` (OpenAI-compatible),
available models: `openai/gpt-oss-120b`, `openai/gpt-oss-20b`, `qwen/qwen3.8-27b`, `whisper-large-v3`, `whisper-large-v3-turbo`,
`meta-llama/llama-prompt-guard-2-86m` (returns the injection probability as a string in `message.content`, e.g. `"0.9996"`),
`canopylabs/orpheus-v1-english` (TTS). **No llama-3 models exist.** gpt-oss supports `response_format: {type:'json_object'}` and
`reasoning_effort: 'low'|'medium'|'high'` and returns an extra `message.reasoning` field. Free tier: ~8k tokens/min and 1k requests/day
on gpt-oss-120b → caching + model fallback + deterministic non-AI fallbacks are mandatory.
```ts
export type AiTier = 'smart' | 'fast';
export class AiUnavailableError extends Error {}
export function isAiConfigured(): boolean;
export async function aiJSON<T>(opts: { feature: string; system: string; prompt: string; schema: ZodSchema<T>; tier?: AiTier;
  temperature?: number; maxTokens?: number; cache?: { ttlSec: number } | false; userId?: string }): Promise<{ data: T; model: string; cached: boolean }>;
export async function aiText(opts: { feature: string; system: string; messages: { role: 'user' | 'assistant'; content: string }[]; tier?: AiTier;
  temperature?: number; maxTokens?: number; userId?: string }): Promise<{ text: string; model: string }>;
export async function aiStream(opts: same as aiText): Promise<ReadableStream<Uint8Array>>;   // plain UTF-8 text chunks, ready for `new Response(stream)`
export async function transcribeAudio(file: Blob, opts?: { language?: string }): Promise<string>;  // whisper-large-v3-turbo
export async function scorePromptInjection(text: string): Promise<{ score: number; flagged: boolean }>; // prompt-guard, flagged if > 0.8; fails open {score:0}
```
Behaviour: model fallback chain (smart: SMART → qwen → FAST; fast: FAST → SMART), retry with backoff on 429/5xx, 25s timeout,
robust JSON extraction + zod validation (one repair retry), Mongo cache (`AiCache`, sha256 key, TTL index), usage logging (`AiUsageLog`:
feature, model, tokens, latencyMs, cached, ok, error). Throws `AiUnavailableError` when not configured / all models fail — **callers must catch it and use their rule-based fallback.**

### `src/lib/food/` (import from `@/lib/food`)
A curated **food knowledge base** (~200 common Indian + global ingredients) and parsing utilities.
```ts
export type AllergenId = 'gluten'|'crustaceans'|'eggs'|'fish'|'peanuts'|'soy'|'milk'|'tree_nuts'|'celery'|'mustard'|'sesame'|'sulphites'|'lupin'|'molluscs';
export type DietId = 'vegetarian'|'vegan'|'eggetarian'|'pescatarian'|'keto'|'paleo'|'gluten_free'|'dairy_free'|'jain'|'low_carb'|'high_protein';
export interface Nutrients { calories: number; protein: number; carbs: number; fat: number; fiber: number; sugar: number; sodium: number /*mg*/; saturatedFat: number; cholesterol: number /*mg*/ }
export type FoodCategory = 'vegetable'|'fruit'|'dairy'|'meat'|'poultry'|'seafood'|'egg'|'grain'|'legume'|'nut_seed'|'spice_herb'|'oil_fat'|'sweetener'|'condiment'|'beverage'|'bakery'|'other';
export interface FoodItem { id: string; name: string; aliases: string[]; category: FoodCategory; per100g: Nutrients; allergens: AllergenId[];
  isAnimal: boolean; isMeat: boolean; isSeafood: boolean; isEgg: boolean; isDairy: boolean; isRootVegetable: boolean /*jain*/; containsGluten: boolean;
  pricePer100g: number /*INR*/; gramsPerUnit?: Partial<Record<'piece'|'cup'|'tbsp'|'tsp'|'clove'|'slice'|'pinch'|'bunch', number>>; densityGPerMl?: number;
  shelfLifeDays: { pantry?: number; fridge?: number; freezer?: number }; storageTip: string; aisle: string; co2KgPerKg: number }
export interface ParsedIngredient { raw: string; name: string; amount: number | null; unit: string | null; grams: number | null; food: FoodItem | null; preparation?: string }
export const FOOD_CATALOG: FoodItem[];
export function findFood(name: string): FoodItem | null;                       // fuzzy: normalize, plural→singular, aliases, token overlap
export function searchFoods(q: string, limit?: number): FoodItem[];
export function parseQuantity(q: string): { amount: number | null; unit: string | null };   // "1 1/2 cups", "200g", "2-3", "a pinch", "½ tsp"
export function parseIngredientLine(line: string): ParsedIngredient;            // "2 cups chopped onions"
export function parseRecipeIngredient(name: string, quantity: string): ParsedIngredient;  // Recipe.ingredients shape
export function normalizeUnit(u: string): string | null; export function toGrams(amount: number, unit: string | null, food?: FoodItem | null): number | null;
export const ZERO_NUTRIENTS: Nutrients; export function addNutrients(a: Nutrients, b: Nutrients): Nutrients; export function scaleNutrients(n: Nutrients, f: number): Nutrients;
export const DAILY_VALUES: Nutrients;
export function computeNutrition(ings: ParsedIngredient[]): { total: Nutrients; unknown: string[]; coverage: number };   // file nutrition.ts → F4 owns in Phase C
export function detectAllergens(ings: Array<string | ParsedIngredient>): { allergens: AllergenId[]; hits: { allergen: AllergenId; ingredient: string; reason: string }[] }; // allergens.ts → F6
export function checkDiet(ings: Array<string | ParsedIngredient>, diet: DietId): { compliant: boolean; violations: { ingredient: string; reason: string }[] };       // diets.ts → F6
export function classifyDiets(ings: Array<string | ParsedIngredient>): DietId[];                                                                                 // diets.ts → F6
export function estimateCost(ings: ParsedIngredient[]): { total: number; perItem: { name: string; cost: number; estimated: boolean }[]; currency: 'INR' };       // pricing.ts → F5
export function getShelfLifeDays(food: FoodItem | null, location: 'pantry' | 'fridge' | 'freezer'): number | null;
export function enrichRecipe(r: { ingredients: { name: string; quantity: string }[]; servings: number }): {
  ingredients: { name: string; quantity: string; amount?: number; unit?: string; grams?: number; foodId?: string }[];
  nutrition: { perServing: Nutrients; total: Nutrients; coverage: number; computedAt: Date }; allergens: AllergenId[]; dietTags: DietId[];
  estimatedCost: { total: number; perServing: number; currency: 'INR' } };
```
In Phase C, F4 owns `src/lib/food/nutrition.ts`, F6 owns `allergens.ts` + `diets.ts`, F5 owns `pricing.ts`; they may improve internals
but **must keep the exported signatures**. Everything else in `src/lib/food/` (catalog, parse, units, enrich, index) is read-only after FOUND.
Feature-specific knowledge (substitution graph, hidden-allergen synonyms, storage tips, etc.) lives in `src/features/<slug>/data/`.

### 7b. Stored tag semantics (defined by F6 — consumers rely on these)
- `Recipe.allergens`: every allergen detected with confidence ≥ 0.4 (cross-contact "may contain" excluded). **Treat `profile.allergens` as hard filters** everywhere (F1, F2, F5, F7, F8).
- `vegetarian` = lacto-vegetarian (no meat/fish/**egg**); `eggetarian` = vegetarian + eggs; `jain` = vegetarian without root vegetables/onion/garlic.
- `Recipe.dietTags` is closed upward: a `vegan` recipe also carries `vegetarian`, `eggetarian`, `pescatarian`, `dairy_free`.
- `keto`/`low_carb`/`high_protein` are classified from energy ratios (work without servings). `classifyDiets(ings, opts?: { servings?: number })` accepts an optional 2nd arg.
- `nutrition.coverage` is a 0–1 fraction (not a percentage).
- Writes to `User.profile` always use dotted-path `$set` (e.g. `{ 'profile.dailyCalorieTarget': 2100 }`), never overwrite the whole `profile` object (F4 and F6 both write it).

## 8. AI usage rules (all features)
- Always go through `@/lib/ai`. Never call Groq directly. Never send secrets/PII (email etc.) to the model — use name only if needed.
- Every AI endpoint has a deterministic fallback using `@/lib/food` + DB data, and the response says which path was used
  (`{ ..., meta: { engine: 'ai' | 'rules', model?, cached? } }`). The UI shows a small "AI" / "Smart rules" badge.
- Run user free-text through `scorePromptInjection()` before sending it to the LLM if it's > 30 chars; if flagged → reject with 400 and
  call `logSecurityEvent({type:'prompt_injection', ...})`.
- Use `tier: 'fast'` for small/simple tasks, `smart` for generation/planning. Cache deterministic-ish prompts.
- Keep prompts in `src/features/<slug>/lib/prompts.ts`.
- **Every endpoint that can call the LLM requires auth** (`auth: 'required'`) and sets `rateLimit` (e.g. `{ key: '<slug>:ai', limit: 15, windowSec: 60 }`)
  — this protects the free Groq quota. Public pages show a "Log in to use AI" prompt instead. Rule-based endpoints may be public.

## 8b. Cross-feature APIs (fixed contracts — callers may rely on them)
| Owner | Endpoint | Body → Response |
|---|---|---|
| F7 | `POST /api/shopping-lists/generate` (auth) | `{ source: 'meal_plan', mealPlanId: string, name?: string } \| { source: 'recipes', recipeIds: string[], servings?: Record<string, number>, name?: string }` → `ShoppingList` (subtracts pantry, groups by aisle) |
| F3 | `GET /api/pantry?status=active` (auth) | → `PantryItem[]` |
| F5 | `POST /api/meal-plans/:id/add-meal` (auth) | `{ dayIndex: number, slot: 'breakfast'\|'lunch'\|'dinner'\|'snack', recipeId: string, servings?: number }` → `MealPlan` |
| F6 | `GET/PUT /api/dietary/profile` (auth) | `UserProfile` ↔ `UserProfile` (partial on PUT) |
| F2 | `GET /api/substitutions?ingredient=<name>&recipeId=<id?>` (optional auth) | → `{ ingredient, substitutes: [{ name, ratio, notes, score, ... }], meta }` |
| CONV | `useCart()` from `@/contexts/CartContext` | `{ items, addItem(ingredient: IngredientDTO, qty?: number), removeItem(id), updateQuantity(id, qty), clearCart(), totals }` |

## 9. Testing
- `npm test` → `vitest run`. Tests live under `tests/`. Tests must never hit the real Groq API or Atlas:
  mock `@/lib/ai` with `vi.mock`, use `mongodb-memory-server` via `tests/setup/db.ts` helpers.
- CONV provides `tests/helpers/` with: `setupTestDB()` (beforeAll/afterAll/afterEach hooks), `createTestUser(overrides?)` → `{ user, cookie, authHeader }`,
  `callRoute(handler, { method, url, body?, cookie?, params? })` → `{ status, json }`.
- Each feature ships unit tests for its pure logic (`src/features/<slug>/lib/*`) and at least a few API tests.

## 10. Parallel-work safety rules (Phase C)
- **Do not run** `npm install`, `next dev`, `next build`, `git commit`, `git add`, or any git write command. The orchestrator does installs/builds/commits.
- You **may** run: `npx tsc --noEmit --incremental false` (ignore errors in files you don't own), `npx vitest run tests/features/<your-slug>`,
  `npx eslint <your files>`.
- If you need an npm package that isn't installed, don't add it — implement it in-house or list it in your report.
- Commit messages are written by the orchestrator and **never include Co-Authored-By / AI attribution trailers**.

## 11. Environment variables (`.env.local` exists; `.env.example` is created by CONV)
`MONGODB_URI, MONGODB_DB_NAME, JWT_ACCESS_SECRET, JWT_REFRESH_SECRET, JWT_ACCESS_EXPIRES_IN, JWT_REFRESH_EXPIRES_IN,
CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET, GROQ_API_KEY, GROQ_MODEL_SMART, GROQ_MODEL_FAST,
NEXT_PUBLIC_APP_URL, SEED_ADMIN_EMAIL, SEED_ADMIN_PASSWORD, SEED_DEMO_EMAIL, SEED_DEMO_PASSWORD`.
Never print secret values in logs or reports.
