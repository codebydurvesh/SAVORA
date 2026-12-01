# SAVORA admin panel

The admin panel is the back-office of SAVORA: one place where an administrator sees how the platform is doing, manages
accounts and recipes, and watches what shoppers put in their carts. It lives under `/admin` in the app and is backed by
the `/api/admin/**` routes described below. The admin's other tool, the **Security Center** (`/security`), is documented
in [SECURITY.md](SECURITY.md); the two share the same admin gate.

**Contents:** [1 Features](#1-features) · [2 Signing in as admin](#2-signing-in-as-admin) · [3 API reference](#3-api-reference) ·
[4 Security model](#4-security-model) · [5 How the cart analytics are collected](#5-how-the-cart-analytics-are-collected) ·
[6 Code map and tests](#6-code-map-and-tests)

---

## 1. Features

| Area | What the admin can do |
| --- | --- |
| **Overview** | Totals (users, recipes, recipe categories in use, community posts = recipe comments), recipes per category (every category, zero-filled), admins / blocked users / last-7-day growth / total likes, the 5 newest users and recipes. |
| **User management** | Search by name or e-mail, filter all / active / blocked, page through users (newest first), see role, last login and recipe count, **block / unblock** an account, **delete** an account with everything it owns. |
| **Recipe management** | Search by title or description, filter by category, page through recipes, **create** a recipe (image upload or an image URL), **edit** any recipe (including swapping its picture), **delete** any recipe. |
| **Cart analytics** | Most popular cart items, add / purchase / remove trends per day, and the value of the carts that are open right now. |

---

## 2. Signing in as admin

There is no sign-up path to the admin role: the role is set only by the seed script. `npm run seed` creates (or updates) the
admin account from two variables in `.env.local`:

- `SEED_ADMIN_EMAIL`
- `SEED_ADMIN_PASSWORD`

Sign in on the normal `/login` page with those credentials; as an admin you can then open `/admin` (and `/security`).
The seed also creates the demo user and the **system user** (`savora@recipes.com`, author of the seeded recipes); both are
protected from blocking and deletion, see section 4. Never commit `.env.local`; this document intentionally shows no values.

---

## 3. API reference

Every route below requires a signed-in **admin** (`apiHandler` with `auth: 'admin'`): `401` without a session, `403`
(`Admin access required`) for a signed-in non-admin. Responses use the usual envelope `{ success, data, message? }`; errors
are `{ success: false, message, errors? }`. The exact TypeScript shapes are frozen in `src/features/admin/types.ts`; dates are
ISO strings. Lists are paginated: `{ items, pagination: { page, limit, total, pages } }`, default `limit` 10, maximum 50
(a larger value is a `400`), newest first.

| Method and path | Purpose | Success `data` |
| --- | --- | --- |
| `GET /api/admin/overview` | Dashboard numbers | `AdminOverview` |
| `GET /api/admin/users?search&status&page&limit` | `status` = `all` (default) / `active` / `blocked`; `search` matches name or e-mail (case-insensitive, literal) | `AdminUserList` |
| `PATCH /api/admin/users/:id` body `{ "blocked": boolean }` | Block or unblock (strict body: unknown keys are a `400`) | `{ user: AdminUserRow }` |
| `DELETE /api/admin/users/:id` | Delete the user and everything they own | `{}` |
| `GET /api/admin/recipes?search&category&page&limit` | `search` matches title or description | `AdminRecipeList` |
| `POST /api/admin/recipes` (multipart) | Create a recipe, `201` | `{ recipe: AdminRecipeRow }` |
| `GET /api/admin/recipes/:id` | Full recipe for the edit form | `{ recipe: AdminRecipeDetail }` |
| `PUT /api/admin/recipes/:id` (multipart) | Update a recipe | `{ recipe: AdminRecipeRow }` |
| `DELETE /api/admin/recipes/:id` | Delete a recipe and its uploaded picture | `{}` |
| `GET /api/admin/cart-analytics?days=7\|30\|90` | Cart analytics (default 30 days) | `CartAnalytics` |
| `POST /api/cart/track` (any signed-in user) | Storefront cart events, see section 5 | `{ recorded: number }` |

Notes on the rows: `AdminUserRow` carries `recipeCount` (computed with one aggregate for the whole page), `blocked`, `blockedAt`,
`lastLoginAt`; it never contains a password, token, session or profile field. `AdminRecipeRow.imageUrl` is a flat string,
`authorName` is the populated author, and the counts come from the database without shipping comment texts.

### Recipe form (`POST` / `PUT`, multipart/form-data)

| Field | Rules |
| --- | --- |
| `image` | A JPEG / PNG / WebP file up to 4 MB (type, size and magic bytes checked, then a polyglot scan, then Cloudinary). |
| `imageUrl` | `https` only, and its origin must be one of the CSP image hosts (`IMG_HOSTS` in `src/lib/security/headers.ts`: `res.cloudinary.com`, `images.pexels.com`, `media.istockphoto.com`, `images.unsplash.com`). Anything else is a `400` that lists the allowed hosts. |
| `title` (max 100), `description` (max 500) | Required on create. |
| `ingredients` | Required on create. JSON `[{ "name", "quantity" }]`, 1 to 60 lines. |
| `steps` | Required on create. JSON `[{ "instruction" }]`, 1 to 60 steps (numbered 1..n by the server). |
| `prepTime`, `cookTime` (minutes, 0 to 1440), `servings` (1 to 100) | Defaults on create: 0, 0, 1. |
| `difficulty`, `category`, `dietType` | The shared enums; defaults `Medium`, `Lunch`, `Balanced`. |
| `cuisine` (max 60), `tags` (comma separated or a JSON array; up to 20 tags of at most 30 characters) | Optional. |

- **Image rule.** `POST` needs a file **or** an `imageUrl` (a file wins when both are sent). On `PUT` the image is optional; a new
  file or a different `imageUrl` replaces the picture.
- **`PUT` is a partial update.** Fields that are sent are validated and replaced, fields that are left out stay as they are.
  `cuisine` or `tags` sent blank are cleared; a blank required field is rejected.
- **Cloudinary.** Uploads go to `savora/recipes/<slug-of-title>-<4 random hex>` (for example
  `savora/recipes/butter-chicken-a1b2`); the slug can only contain `a-z`, `0-9` and `-`. When a picture is replaced, the old
  Cloudinary asset is deleted only after the new state is saved, and never for a recipe with `source: 'seed'` (those use
  external stock photos). A failed save removes the fresh upload again.
- **Authorship.** New recipes get `source: 'user'` and the admin as author. `PUT` never changes author or source.
- **Enrichment.** Nutrition, allergens, diet tags and estimated cost are recomputed whenever ingredients or servings change.
  If the computation fails the save still succeeds; new ingredients then clear the previous (now stale) allergen and
  nutrition data rather than keep wrong safety information.
- **Size.** `POST /api/admin/recipes` and `PUT /api/admin/recipes/:id` accept bodies up to 5.5 MB (like `POST /api/recipes`);
  every other admin route keeps the 100 KB default (`src/lib/security/limits.ts`).

---

## 4. Security model

**The admin gate is server-side.** Every `/api/admin/**` handler runs through `apiHandler({ auth: 'admin' })`: the session
is resolved from the token, the role is read from the database (never from the token), and a non-admin gets `403`
before any query runs. Hiding the UI is only cosmetic. The middleware additionally turns non-admins away from the `/admin`
page, and the page itself checks again.

**Rate limits** (per signed-in admin; the key names show up in the `rate_limited` audit events):

| Route | Limit |
| --- | --- |
| `GET` overview, users list, recipes list, recipe detail | 60 per minute (`admin:overview`, `admin:users:list`, `admin:recipes:list`, `admin:recipes:detail`) |
| `PATCH` / `DELETE` users, `POST` / `PUT` / `DELETE` recipes | 30 per minute (`admin:users:update`, `admin:users:delete`, `admin:recipes:create`, `admin:recipes:update`, `admin:recipes:delete`) |

**Blocking is enforced, not just stored.** `User.blocked` (with `blockedAt` and `blockedBy`) is separate from the temporary
brute-force lockout in `security.lockUntil`: blocking does not touch the lockout and unblocking does not unlock. Legacy users
have no `blocked` field and count as not blocked (queries use `{ blocked: { $ne: true } }`). Blocking takes effect at once:

1. The block bumps `tokenVersion`, clears the stored refresh hash and revokes every `RefreshSession` of the user (the same
   recipe as "sign out everywhere"), so an access token that is still valid dies immediately.
2. `getSessionUser` returns `null` for a blocked user, so every protected API answers `401` even for a token that somehow still verifies.
3. `POST /api/auth/refresh` refuses a blocked user with `403` and clears the cookies, before any rotation or grace-window handling.
4. `POST /api/auth/login` answers `403 "This account has been blocked. Contact an administrator."`, but only **after** the
   password was verified. A wrong password on a blocked account gets the same generic `401` as any unknown account, so the blocked state is not an enumeration oracle.
5. Unblocking clears the flag and its metadata. Tokens issued before the block stay dead; the user simply signs in again.

**Guards.** An admin cannot block or delete themselves (`400`), another administrator (`403`), or the system user (`403`).
Deleting a user uses the same cascade as "delete my account" (`deleteUserData`): recipes and their Cloudinary pictures,
comments and likes on other recipes, favorites, pantry, plans, lists, chats, sessions, trusted devices.

**Markup is rejected, not escaped.** The body WAF inspects JSON and form bodies but not multipart ones, so the recipe form validates every
free-text field itself with `plainText()` (`src/lib/security/markup.ts`): title, description, cuisine, each tag, each ingredient name and
quantity, each step. Anything that looks like a tag (`<script>`, `<img onerror=...>`) or matches a WAF cross-site-scripting
signature is a `400` and nothing is stored or uploaded. The admin UI renders all of this text as inert React text as well (defence in depth).
The recipe endpoints only read the documented form keys, so `source`, `author` or `likes` cannot be mass-assigned.

**Audit trail.** Blocking, unblocking, user deletion and recipe deletion are logged as the existing `admin_action` event type
(`details.action` = `user_blocked`, `user_unblocked`, `user_deleted`, `recipe_deleted`); a correct-password login on a blocked
account is logged as `login_failed` with `details.reason = 'account_blocked'`. No new event types were introduced.

---

## 5. How the cart analytics are collected

The storefront (Shopping page and cart) reports what shoppers do; the admin panel only reads aggregates.

1. When a signed-in shopper adds, removes or buys items, the storefront posts the events to `POST /api/cart/track`:
   `{ events: [{ ingredientId, action: 'add' | 'remove' | 'purchase', quantity }], cart: [{ ingredientId, quantity }] }`
   (up to 50 events, up to 100 cart lines, quantities 1 to 999). `events` are what happened since the last flush; `cart` is the
   whole current cart and **replaces** the user's stored cart snapshot (an empty cart deletes it).
2. **The client never sends a price.** The server ignores any price field and looks every unit price up in the `Ingredient`
   collection, then stores the event (with a name, category and image snapshot) and the priced snapshot (subtotal plus 18 % GST, INR).
   Unknown ingredient ids are dropped. The route is rate-limited to 60 requests per minute per user.
3. `GET /api/admin/cart-analytics?days=7|30|90` aggregates those collections into: the most frequently added items (units added,
   purchased, removed, distinct users), daily trend points (zero-filled for every day of the window, UTC), and the open-cart
   value (number of active carts, total, average, largest, top carts). Because the numbers come only from server-priced
   data, a tampered request cannot skew them. Events expire automatically after 180 days.
4. **Demo data.** A fresh database has no shopping activity, so the charts start empty. `npm run seed` (the `cart-analytics`
   module) adds about 300 sample events over the last 30 days, owned by the seeded demo and admin accounts and flagged
   `seeded: true` so they can be told apart from real activity; real events always count on top of them. Guests are never
   tracked: only signed-in shoppers appear.

---

## 6. Code map and tests

| Concern | Files |
| --- | --- |
| Contract (frozen) | `src/features/admin/types.ts` |
| Routes (thin: only handlers + route config) | `src/app/api/admin/overview`, `users`, `users/[id]`, `recipes`, `recipes/[id]`, `cart-analytics`; `src/app/api/cart/track` |
| Shared server logic | `src/features/admin/server/{schemas,users,recipes,overview,serialize}.ts` (+ the cart modules) |
| Blocking enforcement | `src/models/User.ts`, `src/lib/auth/session.ts`, `src/app/api/auth/login`, `src/app/api/auth/refresh` |
| Upload helper | `src/lib/cloudinary.ts` (`uploadImage` with `publicIdHint`), `src/lib/security/limits.ts` |
| Tests | `tests/features/admin/{users,recipes,overview}.test.ts`, `tests/core/cloudinary.test.ts`, `tests/features/security/{limits,middleware}.test.ts` |

Run the server-side suites with `npx vitest run tests/features/admin tests/core tests/features/security`. They use an in-memory
MongoDB and a mocked Cloudinary and create throw-away users only.
