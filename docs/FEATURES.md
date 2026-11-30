# SAVORA features: how they work (viva preparation guide)

This guide explains the eight smart features and the security module in the order an examiner is likely to ask
about them. For every feature you get: the problem, how it works (named algorithms, short formulas, Big-O), where AI is
used, the deterministic fallback, the main endpoints, the UI, the key files, and a **Likely examiner questions** box.

Numbers in this document were checked against the code (for example 221 foods in the knowledge base, 233 substitution
nodes and 692 edges, 43 glossary terms, about 2,500 tests). Where a design plan in `docs/plans/` differs from the code, the
code and the plans' "as built" sections win.

**Contents:** [Shared foundation](#shared-foundation) · [F1 Recommendations](#f1-recipe-recommendations) ·
[F2 Substitutions](#f2-ingredient-substitution) · [F3 Pantry](#f3-pantry-and-food-waste-reduction) ·
[F4 Nutrition](#f4-nutrition-calculator) · [F5 Meal planner](#f5-budget-meal-planner) ·
[F6 Dietary and allergy](#f6-dietary-preference-and-allergy-detection) · [F7 Shopping list](#f7-smart-shopping-list) ·
[F8 Cooking assistant](#f8-cooking-assistant) · [Security](#security) · [How the features connect](#how-the-features-connect) ·
[Complexity cheat sheet](#complexity-cheat-sheet)

---

## Shared foundation

Every feature stands on two shared libraries and four rules.

**`@/lib/food` (food knowledge base).** 221 curated Indian and global ingredients with nutrients per 100 g, allergens,
diet flags, price per 100 g (INR), grams-per-unit, shelf life, storage tip and CO2 factor. It also holds the shared
parsers (`parseIngredientLine`: "2 cups chopped onions" to amount, unit, grams, food), the allergen and diet engines
(F6 owns them), nutrition (F4), pricing (F5) and `enrichRecipe()`, which fills nutrition, allergens, diet tags and cost
whenever a recipe is saved or seeded.

**`@/lib/ai` (Groq client, plain `fetch`).** `aiJSON` (structured output validated by zod, one repair retry),
`aiText`, `aiStream`, `transcribeAudio` (Whisper) and `scorePromptInjection` (Prompt Guard 2, flagged above 0.8, **fails
open**). It adds a MongoDB cache (`AiCache`, SHA-256 key, TTL index), a model fallback chain (smart: `gpt-oss-120b`, then
`qwen`, then `gpt-oss-20b`; fast: `gpt-oss-20b`, then `gpt-oss-120b`), retries with backoff on 429/5xx, a 25 s per-call
timeout, a 50 s whole-call budget, and a usage log (`AiUsageLog`) that feeds the Security Center. When AI is not
configured or every model fails it throws `AiUnavailableError`, and **every caller catches it and uses its rules path**.

**Four rules for every AI endpoint:**

1. Authentication is required and a per-feature rate limit applies (this protects the free Groq quota).
2. Free text longer than 30 characters is screened (heuristic, then Prompt Guard) before it reaches a model; a flagged
   input returns 400 and logs a `prompt_injection` security event.
3. The response says which path ran, `meta.engine: 'ai' | 'rules'`, and the UI shows an **AI** or **Smart rules** badge.
4. The model never receives secrets or email addresses, and its output is validated (zod, plausibility checks, safety
   re-checks) and rendered as plain text, never as HTML.

> **Likely examiner questions (foundation)**
>
> **Q. Why call Groq with `fetch` instead of an SDK?** Fewer dependencies, full control of timeouts, retries and
> fallback, and it runs unchanged on Vercel serverless.
>
> **Q. What happens if the AI is down or rate limited?** The call falls through the model chain; if all fail,
> `AiUnavailableError` is thrown and the feature answers from deterministic rules. The user sees "Smart rules", not an error.
>
> **Q. How do you stop the AI from hallucinating dangerous output?** The model is never the last word. Allergen and diet
> output is re-verified by the rule engines, AI numbers pass plausibility gates, AI ids must exist in a shortlist,
> and unsafe results are discarded.
>
> **Q. Is the AI even necessary?** No. Each feature's core is deterministic and tested; AI adds convenience (parsing
> free text, generating a recipe, explaining).

---

## F1 Recipe recommendations

**Page** `/discover` (tabs: For you, Cook from my pantry, Trending, Explore, AI Chef). **Slots** "Picked for you" on Home,
"More like this" and "I cooked this" on every recipe page. **API** `/api/recommendations/**`.

### Problem

A catalogue of recipes is only useful if the right ones surface: matching your taste, safe for your allergies and diet,
using what is in your pantry, and not the same dish ten times. New users have no history (cold start), and a
recommendation that cannot explain itself is hard to trust.

### How it works

A hybrid recommender in pure TypeScript with no ML library. Four signals are fused, then diversified.

| Step | Technique | Formula or rule | Cost |
|---|---|---|---|
| Item vectors | Field-weighted **TF-IDF** over typed terms (food id, title, cuisine, tags, category, flavour traits, time bucket) | `idf = ln((N+1)/(df+1)) + 1`, vectors L2-normalised, cosine similarity | build O(N·L), cosine O(L) |
| Affinity | Implicit feedback with exponential decay (half-life 30 days) | `a(u,i) = clamp(sum typeW · 0.5^(age/30), -5, 5)`; view 0.5 (capped), like 3, save 4, cook 5, dismiss -4; positive when a >= 1 | O(E) |
| Taste vector | **Rocchio** relevance feedback | `p = sum a_i·v_i` over positives (plus a cuisine-preference prior), `n = sum |a_i|·v_i` over dismissals; `content(c) = max(0, cos(p,v_c) - 0.5·cos(n,v_c))` | O(H·L) |
| Collaborative filtering | **Item-item CF** with Breese inverse user frequency and shrinkage | `iuf_u = 1/ln(2+k_u)`; `sim(i,j) = cosine_iuf(i,j) · n/(n+2)` (n = co-raters) | lazy per history item |
| Popularity | **Hacker-News gravity** plus a UCB-style exploration bonus | `P_i = sum typeW/(ageDays+2)^1.4`; `explore = 1/sqrt(1+n_i)` | O(E) |
| Pantry match | Coverage with an expiry boost | `pantry = min(1, coverage + 0.25·sum urgency/|ings|)` | O(N·ings·P) |
| Hard constraints | Allergens, diet and dislikes **always filter**, never relaxed. Intolerances are soft (score x 0.6 plus a caution chip) | uses `detectAllergens` and `checkDiet` from F6 | memoised per recipe |
| Fusion | Robust q90 scaling, per-mode weights, **cold-start confidence blend** | balanced weights content .32, CF .25, popularity .13, pantry .22, explore .08; `c = 1 - e^(-n_eff/4)` scales content and CF; all-zero signals are dropped and weights renormalised | O(N) |
| Diversity | **MMR** re-ranking | repeat K times: pick `argmax lambda·score - (1-lambda)·max cos(c,s)` | O(K·M·L) |
| Cold start | Three tiers: anonymous (trending), cold (preferences prior plus an 8-recipe **farthest-first** taste quiz), warm | farthest-first traversal on content vectors | O(8·N·L) |

Every card carries **score contributions** (a stacked bar) and up to three **reason chips** ("Because you liked Chicken
Tikka Masala", "Uses 5 items from your pantry (2 expiring soon)").

**Mood search** turns "something spicy and quick for a rainy evening" into removable filter chips (time, flavour, vibe,
temperature, exclusions) and ranks with a weighted blend plus a personal tie-break. **AI Chef** generates a brand-new
recipe from the ingredients you type and your pantry, then **validates it like untrusted input**: zod schema, text
sanitising, allergen and diet re-check (hard fail, never saved), at least 75% of requested ingredients used, time
limit, plausibility. It is enriched by `enrichRecipe` and saved as `source: 'ai'`. An **offline evaluation** (leave-one-
out HitRate@10, MRR, NDCG@10, coverage, diversity) compares popularity, content, CF and hybrid.

### Where AI is used, and the fallback

| Use | Fallback |
|---|---|
| Mood search: parse a craving into filters (fast tier, cached 6 h) | Table-driven rule parser (`moodParser.ts`), badge "Smart rules" |
| AI Chef: generate a recipe (smart tier, no cache) | `200 { recipe: null, suggestions }`: existing recipes ranked by ingredient coverage. Never a 5xx. 422 if no safe recipe |
| Batched pick explanations (optional) | The template reason string |

The recommender itself (`for-you`, `similar`) uses **no AI**, so Home and `/discover` work with Groq down.

### Main endpoints

| Method and path | Auth | Purpose |
|---|---|---|
| `GET /api/recommendations/for-you?mode=balanced\|pantry\|trending\|explore` | optional | Ranked feed with reasons and `meta` (tier, weights, filtered counts) |
| `GET /api/recommendations/similar/[recipeId]` | optional | "More like this" |
| `POST` / `DELETE /api/recommendations/interactions` | required | Log view, like, save, cook, dismiss (undo for dismiss) |
| `POST /api/recommendations/mood` | required | Craving to filters to results |
| `POST /api/recommendations/chef` | required | AI Chef (3 per minute, 10 recipes per user per day, 48 s deadline) |
| `POST /api/recommendations/explain`, `GET .../taste`, `GET .../evaluate` | required | Explanations, Taste DNA radar, offline evaluation |

### UI

`/discover` with five tabs, mood-search chips, taste quiz (when cold), AI Chef panel and Taste DNA chart; Home carousel;
"More like this" strip and "I cooked this" button on recipe pages.

### Key files

`src/features/recommendations/lib/` (`tfidf`, `signals`, `collaborative`, `pantryMatch`, `constraints`, `fusion`,
`recommender`, `moodParser`, `moodRank`, `chefRules`, `evaluate`), `server/` (`loader`, `mood`, `chef`, `explain`),
`components/DiscoverClient.tsx`, `src/models/RecipeInteraction.ts`, `src/app/api/recommendations/`.

> **Likely examiner questions**
>
> **Q. Why a hybrid and not one algorithm?** Content similarity works for new items and new users, collaborative
> filtering captures what similar cooks like, popularity serves anonymous visitors, and pantry match ties the feed to food
> waste. Fusion weights adapt: with little history the personal weights shrink by `c = 1 - e^(-n/4)` and the freed weight
> goes to popularity and exploration.
>
> **Q. How do you solve cold start?** Anonymous users get trending. A new user answers an 8-recipe taste quiz whose
> recipes are chosen by farthest-first traversal (maximally different dishes), and a new recipe is carried by content
> similarity plus the exploration bonus until it has ratings.
>
> **Q. How do you guarantee a recommendation will not contain my allergen?** Allergens, diet and dislikes are hard
> filters on every path (feed, similar, mood, AI Chef) and are never relaxed. AI Chef output is re-verified by the
> allergen engine and an unsafe recipe is rejected with 422 and not saved.
>
> **Q. How do you know it works, and what is MMR for?** An offline leave-one-out evaluation reports HitRate@10, MRR and
> NDCG@10 per strategy, and a test asserts hybrid beats popularity on the deterministic seed data. MMR trades relevance
> against similarity to items already chosen, so the top results are not ten near-duplicates.

---

## F2 Ingredient substitution

**Page** `/substitutions` (tabs: Find a substitute, Transform a recipe). **Slot** a swap icon next to every ingredient
on every recipe, opening a popover with a "swap basket". **API** `/api/substitutions/**`.

### Problem

"What can I use instead of X?" depends on context (baking versus frying), allergies and diet, what is in the pantry,
cost and nutrition. A flat list ignores all of that and can suggest something dangerous.

### How it works

- **Knowledge graph**: 233 ingredient nodes and 692 directed edges (Indian and global). Each edge has a ratio (or a
  per-unit rule such as "1 egg = 1 tbsp ground flax + 3 tbsp water"), contexts, flavour and texture impact, and a
  confidence. Data-integrity tests enforce the invariants.
- **Resolution**: normalise text, split alternatives ("chicken or tofu"), longest n-gram lookup in an alias map, then
  Jaccard >= 0.6, then the food library. O(T²) per ingredient with O(1) hash probes.
- **Context inference**: score baking, cooking, raw and frying from leaveners, flour and sugar, and step keywords.
- **Search**: bounded best-first search (max-product semiring, equivalent to Dijkstra on `-ln q`), 2 hops.
  Edge quality `q(e) = confidence · (1 - 0.11·flavour - 0.09·texture)`; a second hop multiplies by lambda = 0.75; paths
  below q = 0.12 are pruned; cycles are skipped. About O(b + b²) relaxations for branching factor b of 4 to 8.
- **Safety, fail-closed**: a candidate is unsafe if *any* source says so (node tags, the resolved food's flags,
  `detectAllergens`, `checkDiet`). Unknown means excluded when constraints are active. Excluded options are listed with
  the reason ("Contains milk (your allergen)").
- **Ranking**: `score = 100 · (wG·G + wC·C + wP·P + wK·K + wN·N)` with G graph and community quality, C context fit,
  P pantry stock and expiry, K cost delta (logistic), N goal-aware nutrition delta (tanh). Weights depend on the reason
  (any: .38/.14/.20/.12/.16; allergy: graph-heavy; cheaper: cost-heavy; healthier: nutrition-heavy). Community votes
  use a Bayesian estimate `B = (up + 5p)/(up + down + 5)` and a bounded multiplier `0.85 + 0.30·B`, so brigading
  cannot dominate.
- **Recipe Transformer**: make a recipe vegan, vegetarian, egg-free, dairy-free, gluten-free, nut-free or lower-calorie
  (up to three goals together). Hard goals use an exhaustive search over the K^n combinations of the first six
  offending ingredients (at most 729 evaluations) with a set objective that prefers reusing one substitute. The
  lower-calorie goal uses a **multiple-choice knapsack DP** (keep or swap each row, weight = flavour disruption, value =
  calories saved), then drops swaps until the target saving is just met. It rewrites the steps (word-boundary regex,
  case-preserving), shows a before/after diff with nutrition, cost and allergen deltas, and **Save as variant** is
  idempotent (a SHA-1 variant key stored as a tag).

### Where AI is used, and the fallback

AI is an optional, cached layer: (1) look up substitutes for an ingredient that is not in the graph (fast tier, 7-day
cache); (2) one batched "why does this work" explanation. AI substitutes get no special trust: they go through the same
safety check and ranking, their confidence is capped at 0.6, and with active constraints an unverifiable one is
excluded. Fallback: same-food-family neighbours (`meta.fallback = 'category-neighbours'`) and the rule-based `why`
sentence that every substitute already carries.

### Main endpoints

`GET /api/substitutions` (optional auth), `GET .../recipe/[id]` (batched rows for a recipe), `GET .../suggest`
(autocomplete), `GET .../popular`, `POST .../transform`, `POST .../transform/save` (auth), `POST .../ai` and
`POST .../explain` (auth, AI), `POST .../feedback` (auth, community vote).

### Key files

`src/features/substitutions/` with `data/nodes.ts`, `data/edges/*`, `lib/search.ts`, `safety.ts`, `ranking.ts`,
`context.ts`, `transform.ts`, `rewriteSteps.ts`, `variants.ts`, `components/SubstitutionsPage.tsx`,
`TransformerPanel.tsx`, `IngredientRowSlot.tsx`.

> **Likely examiner questions**
>
> **Q. Which algorithm finds substitutes, and what is its complexity?** A bounded best-first search over a weighted
> directed graph (max-product of edge qualities, i.e. Dijkstra on -ln q), capped at two hops with pruning, so it is
> a few hundred operations per query.
>
> **Q. How do you keep it safe for an allergy?** Safety is fail-closed and uses the union of tags, food flags and
> the allergen and diet engines; unknown is treated as unsafe when constraints exist, and the transformer re-verifies
> the final ingredient list.
>
> **Q. Where is the optimisation in the transformer?** Hard goals use exhaustive search over at most 729 combinations;
> lower-calorie uses a multiple-choice knapsack dynamic program, then prunes for minimum disruption.
>
> **Q. Can users game the ranking with votes?** No. Votes are Bayesian-smoothed toward the curated confidence and
> bounded to a plus or minus 15% multiplier.

---

## F3 Pantry and food-waste reduction

**Page** `/pantry` (tabs: My pantry, Use It Up, Leftover Chef, Insights). **Slot** "Pantry check" on recipes ("You have
4/7 ingredients", "Cook this to rescue 2 expiring items"). **API** `/api/pantry/**` (all authenticated).

### Problem

Households throw food away because they forget what they own and when it expires. SAVORA predicts expiry, ranks
recipes by how much expiring food they rescue, and measures the money and CO2 saved.

### How it works

- **Expiry prediction**: base days from the food library by location (pantry, fridge, freezer), then category
  defaults, then a generic default. Opening an item can only shorten life (`OPEN_FACTOR`). Moving location uses
  **life-fraction conservation**: `remaining = (1 - age) · newBase`, with a 50% thaw penalty when leaving the freezer.
  Every date carries a `confidence` and `basis` and is shown as "predicted".
- **Freshness decay** is concave in the remaining life fraction r: `score = 100 · (1 - e^(-lambda·r)) / (1 - e^(-lambda))`,
  with lambda from 3.0 for meat, seafood and leftovers down to 1.0 to 1.2 for dry goods. Five tiers (expired,
  critical, soon, watch, fresh) use colour, icon and text.
- **Quick-add parser**: "2 kg rice, 6 eggs, a bunch of spinach" is split (a conjunction splits only before a quantity, so
  "mac and cheese" stays whole), parsed by the shared food parser, and given a predicted expiry. O(L).
- **Use It Up matcher**: index the pantry, then per recipe compute quantity-aware coverage C, urgency-mass rescued R, a
  sparse-shopping bonus S and quickness K. Rescue mode: `score = 100 · (0.45·R' + 0.35·C + 0.10·S + 0.10·K)`;
  coverage mode (nothing expiring): `100 · (0.70·C + 0.20·S + 0.10·K)`. Urgency `u = 1/(1 + daysLeft/2)` boosted by
  value. Top K comes from a **bounded min-heap**, O(N log K). Expired items are never matched; they surface as
  "check or discard".
- **Cook and deduct**: "I cooked this" deducts stock first-expiring-first-out.
- **Resolve with split**: consuming or wasting part of an item splits the document using an atomic conditional update
  plus a compensating write, so it is correct without transactions and a concurrent double click has exactly one winner.
- **Impact and waste score**: each resolution stores an impact snapshot (INR, grams, kg CO2e). The score uses
  Laplace-style shrinkage `wasteRate = (wasted + 150·0.15)/(total + 150)` and
  `score = 100 · (0.70·(1 - wasteRate) + 0.20·rescueRate + 0.10·min(1, streak/14))`, with grades A to E, badges and a
  waste-free streak. An unresolved expired item breaks the streak only after a 3-day grace period.

### Where AI is used, and the fallback

Two places: parsing the rows the rules rated low confidence (fast tier, cached 6 h; each AI item is re-resolved through the
same food library, so the deterministic resolver has the last word) and the **Leftover Chef** (smart tier, never cached so
"Regenerate" differs). Server-side guards recompute what the chef "rescues" and drop pantry claims the model cannot
back. Fallback: rule rows flagged "please check" and the top Use It Up matches as recipe cards. A second limiter
(`pantry:ai`, 6 per minute) degrades quietly to rules instead of returning 429.

### Main endpoints

`GET/POST /api/pantry`, `PATCH/DELETE /api/pantry/[id]`, `POST .../[id]/resolve`, `POST .../parse`, `GET .../predict`,
`GET .../use-it-up`, `GET .../match/[recipeId]`, `POST .../leftover-chef`, `POST .../cook`, `GET .../analytics`.

### Key files

`src/features/pantry/lib/` (`shelfLife`, `freshness`, `quickAdd`, `matcher`, `analytics`, `insights`, `cook`),
`server/` (`pantryService`, `parseService`, `matchService`, `chefService`, `cookService`), `components/PantryClient.tsx`,
`src/models/PantryItem.ts`.

> **Likely examiner questions**
>
> **Q. How do you predict an expiry date for something the user just typed?** Look up the food's shelf life for the
> chosen location, fall back to category then generic defaults, shorten it if opened, and label the result as a
> prediction with a confidence.
>
> **Q. How does Use It Up decide the order?** It weighs how much expiring (urgency-weighted) food a recipe uses
> against how much of the recipe you already own, with small bonuses for few missing items and short cooking time.
>
> **Q. How can partial consumption work without transactions?** An atomic conditional decrement guards against
> double-spend, then a clone is inserted for the used part, with a compensating increment if the insert fails.
>
> **Q. Is the AI trusted?** No. Quick-add rows go back through the deterministic resolver, and the chef's "rescued"
> numbers and pantry claims are recomputed on the server.

---

## F4 Nutrition calculator

**Page** `/nutrition` (public; tabs: Analyzer, Calculator, Food Log). **Slots** a Nutrition card with an FDA-style label
on recipe pages and a kcal plus Nutri-Score pill on recipe cards. **API** `/api/nutrition/**`.

### Problem

Users want honest nutrition numbers for any recipe or pasted ingredient list, daily targets that fit their body and
goal, and a diary, without false precision.

### How it works

- **Analyzer pipeline** (one pure function shared by the API, the card badges and the log, so every surface agrees):
  split text into lines, resolve grams (explicit metric weight, unit and density conversion, per-item portion,
  category default), sum nutrients `item = per100g · grams/100`, then divide by servings. **Coverage** is
  weight-weighted (matched 1, estimated quantity 0.5, AI estimate 0.6, unknown 0) and shown honestly:
  Complete, Approximate, Incomplete.
- **Water-balance cooked weight**: rice, pasta and dal absorb water, so dividing by dry weight would inflate density.
  `cookedGrams = rawGrams + max(0, uptake - listedWater)`, with absorption yields such as 2.3 for rice.
- **Nutri-Score** (2017 algorithm): `A = energy + sugars + saturated fat + sodium points` (0 to 40); fibre, protein and
  fruit/veg/legume points subtract; the protein term is skipped when A >= 11 unless fruit/veg is at its maximum. Grades
  A (score <= -1), B (0 to 2), C (3 to 10), D (11 to 18), E (19 and above). The UI shows the points breakdown and a hint
  for reaching the next grade. It returns no letter when coverage is below 0.6.
- **FDA-style label**: 21 CFR 101.9 rounding rules, %DV from the unrounded value, titled "Nutrition Facts (estimate)";
  nutrients the library does not track are omitted with a footnote, never invented.
- **Calculator**: BMR by Mifflin-St Jeor `10w + 6.25h - 5a + s`, revised Harris-Benedict, optional Katch-McArdle;
  `TDEE = BMR · activity (1.2 to 1.9)`; goal and pace adjust calories with safety floors (deficit at most 25%, minimum
  1,200 kcal female and 1,500 male); goal and diet-aware macro split; BMI with WHO or Asian cut-offs; healthy weight
  range; water target; weight projection. Saved targets go to `User.profile`, and the server recomputes them (it
  never trusts client numbers).
- **Food Log**: per-day entries, progress rings, 7/30/90-day trends with a 7-day simple moving average (prefix sums,
  O(d)), adherence and streak. The **coach** insights come from aggregates of *completed days only*, bucketed, with no
  user-authored strings.

### Where AI is used, and the fallback

(1) "Estimate unknowns with AI" for ingredients missing from the library, a separate auth-only step. Every AI number must pass
bounds and an **Atwater consistency check** (`kcal` close to `4P + 4C + 9F`, otherwise derived from the macros and the
confidence is lowered), and is labelled "AI est." (2) The coach paragraph. Fallback: unknown items stay "unknown"
and the deterministic `coach-rules` insights are always returned.

### Main endpoints

`POST /api/nutrition/analyze` (rules only, public), `POST .../analyze/enhance` (AI, auth), `GET .../recipe/[id]`,
`GET .../search`, `POST .../calculate`, `GET/PUT .../targets`, `GET/POST .../log`, `PATCH/DELETE .../log/[id]`,
`GET .../log/range`, `GET .../coach`.

### Key files

`src/features/nutrition/lib/` (`analyzer`, `nutriscore`, `label`, `calculator`, `ai-estimates`, `log-stats`,
`coach-rules`), `src/lib/food/nutrition.ts`, `components/NutritionApp.tsx`, `src/models/NutritionLog.ts`.

> **Likely examiner questions**
>
> **Q. How is Nutri-Score computed, and why the cooked-weight model?** Points for energy, sugar, saturated fat and
> sodium minus points for fibre, protein and fruit/veg, per 100 g of the dish *as eaten*. Dry rice or dal would look
> artificially dense, so the water-balance model estimates the cooked weight first.
>
> **Q. Which formulas does the calculator use?** Mifflin-St Jeor as the default BMR (with Harris-Benedict and
> Katch-McArdle available), multiplied by an activity factor, adjusted for goal with safety floors.
>
> **Q. How do you stop the AI from inventing nutrition values?** Bounds on every nutrient, an Atwater energy
> consistency check, grams overridden when the line already has a weight, rejection of implausible items, and an
> "AI est." label with confidence.
>
> **Q. What is shown when data is incomplete?** A coverage score and a red "Incomplete" ribbon; the Nutri-Score is withheld
> below 0.6 coverage rather than guessed.

---

## F5 Budget meal planner

**Page** `/meal-planner` (login required). **Slot** "Add to meal plan" on recipe pages. **API** `/api/meal-plans/**`.

### Problem

Plan 7 days of meals for a household that fits a weekly budget in INR, a calorie and macro target, a diet, allergies and
what is already in the pantry, without eating the same dish all week.

### How it works

A real combinatorial optimiser: **seeded greedy construction (most-constrained slot first) then multi-start simulated
annealing, then 1-opt polish, then budget repair**.

- **Variables**: each free slot chooses `(recipe, portion)` with portion in {0.5, 0.75, 1, 1.25, 1.5} per person. At
  most 28 variables.
- **Hard constraints are a candidate pre-filter**, so every plan is feasible by construction: allergens, diet tags,
  dislikes, skill level, cook time, slot affinity, enrichment quality. Locked and manual meals are exempt and get a flag
  if they conflict.
- **Objective** (minimise): `J = lN·N + lB·B + lC·C + lV·V - lO·O - lP·P + lD·D (+ lA·A in AI mode)`: nutrition deviation
  (day, week, micronutrient, per slot), budget overrun `over + over²`, cost pressure, variety (repeats, near repeats,
  consecutive cuisines and proteins), ingredient **overlap** bonus (fewer distinct foods), **pantry** bonus, portion
  deviation. Weights per priority (savings, balanced, nutrition) live in `lib/config.ts`; the balanced preset is
  N 16, B 30, C 0.6, V 3, O 1, P 2, D 0.6.
- **Greedy**: slots ordered by fewest candidates, each takes the best option for the partial plan.
  O(S·K·P·E) with E the cost of one evaluation.
- **Simulated annealing**: moves are replace, swap, portion step, copy-neighbour. The start temperature is calibrated so
  about 80% of uphill moves are accepted (`T0 = -mean(dJ+)/ln 0.8`), then geometric cooling `alpha = 0.005^(1/iters)`.
  Defaults: 3 restarts of 12,000 iterations, an 8 s safety cap (`truncated` is reported). Seeded PRNG (mulberry32), so
  a seed reproduces a plan.
- **Hot loop**: typed arrays and a compiled recipe table, no allocation per evaluation. The **FEFO pantry ledger**
  (first-expiring, first-out) makes owned food free and rewards using items that expire soon.
- **Why SA, not a genetic algorithm**: single-slot moves give a smooth landscape, locks are just frozen variables,
  global terms (budget, overlap, pantry) would need repair after crossover, and there is no population to hold in memory.
- **Lock and re-optimise**, regenerate a day or a meal, and ranked **alternatives** per slot (exact change in J plus
  readable reasons). Costing uses `pricing.ts` with category fallback prices.
- **Feasibility report** on every run: LP-style lower bound, achievable minimum, recommended budget, warnings.

### Where AI is used, and the fallback

`mode: 'ai'` asks the model for a themed week ("South-Indian comfort week") using only aliases `r1..rN` from a validated
shortlist. Aliases outside the shortlist or ineligible for the slot are dropped, the valid proposal becomes the SA
starting point with an anchor penalty, and the optimiser repairs budget and nutrition ("optimiser adjusted N of 21 meals").
The model can only emit aliases, so injection cannot reference data it should not. Fallback (AI unavailable, invalid or
under 60% valid slots): the optimiser alone, `meta.engine: 'rules'`.

### Main endpoints

`GET/POST /api/meal-plans`, `POST .../generate`, `GET/PATCH/DELETE .../[id]`, `PATCH .../[id]/meals` (set, clear, lock,
unlock, portion), `POST .../[id]/add-meal`, `GET .../[id]/alternatives`, `POST .../[id]/reoptimize`. Plans are scoped to
their owner (another user's plan returns 404).

### UI

Settings panel (budget, household, diet, priority, slots), a week grid with lock, swap and regenerate buttons, a budget
gauge, and analysis tabs: Overview, Nutrition, Cost and **Optimiser** (convergence trace, acceptance rate, greedy
versus final objective). "Export to shopping list" calls F7.

### Key files

`src/features/meal-planner/lib/` (`optimizer`, `objective`, `config`, `pool`, `analysis`, `aiPlanner`, `service`),
`src/lib/food/pricing.ts`, `components/MealPlannerApp.tsx`, `src/models/MealPlan.ts`.

> **Likely examiner questions**
>
> **Q. What problem class is this, and why annealing?** A constrained combinatorial optimisation (a multi-choice
> assignment with a budget). Annealing escapes local optima on a smooth landscape, handles locked slots naturally, and
> needs almost no memory, which suits serverless.
>
> **Q. How do you guarantee diet and allergy rules?** They filter the candidate lists before optimisation, and annealing
> only indexes into those lists, so a violation is impossible by construction.
>
> **Q. Is the result reproducible?** Yes: a seeded PRNG, and the seed is returned. "Re-roll" changes the seed nonce.
>
> **Q. What does the AI add, and can it break the plan?** It proposes a themed starting point from aliases of real
> recipes; the optimiser repairs it, and if AI fails the plan comes from the optimiser alone.

---

## F6 Dietary preference and allergy detection

**Page** `/dietary` (login required; tabs: My profile, Safe for me, Label scanner, Allergen guide). **Slots** safety
section on recipe pages, allergen/diet badges on cards (no network call), profile summary on Account. **API**
`/api/dietary/**`.

### Problem

Allergen information must be *trustworthy and explainable*: hidden ingredients (ghee is milk, maida is wheat), typos,
E-numbers and "may contain" clauses all matter, and a wrong "safe" is dangerous.

### How it works

- **Profile wizard** (six steps) captures diet, the 14 EU allergens, intolerances, dislikes, cuisines, goal, household
  and budget. It writes with dotted-path `$set` built from zod-parsed keys only, so unknown keys such as `role` are rejected.
- **Five-layer allergen engine**, fused per (ingredient, allergen) by **noisy-OR**, `c = 1 - prod(1 - c_i)`, monotone
  (extra evidence never lowers confidence): (1) knowledge-base tags, (2) hidden-ingredient dictionary (ghee, casein,
  maida, khoya, hing is cut with wheat flour...), (3) **BK-tree** typo correction with bounded Damerau (OSA) distance
  (capped below "likely"), (4) E-numbers and INS codes, (5) cross-contact clauses ("may contain", "traces of"). Levels:
  certain (0.9 or more), likely, possible, trace.
- **Phrase trie, leftmost-longest**, O(n·L) independent of dictionary size. Consuming the matched span is the
  **false-friend mechanism**: "peanut butter" is peanuts and consumes "butter", so it is not flagged as milk; "coconut
  milk", "butter beans" and "cream of tartar" are empty-payload phrases.
- **Alternatives**: "chicken or tofu" keeps the finding with a discount (x 0.6) and, for diets, is a warning rather than a
  violation.
- **11 diet rules** (vegetarian, eggetarian, vegan, pescatarian, Jain, gluten-free, dairy-free, paleo, keto, low-carb,
  high-protein). Vegetarian here means no egg; stored tags are closed upward (a vegan recipe also carries vegetarian);
  keto and low-carb use energy ratios.
- **Recipe Safety Score** (0 to 100): `100 - (P_allergen + P_trace + P_diet + P_intolerance + P_dislike)` with
  `P_allergen = round(90 · (1 - prod(1 - c_A)))`, hard caps (a certain allergen hit caps the score at 10, likely at
  25), a named breakdown and verdict (safe, caution, risky, unsafe).
- **Safe-for-me browser**: constraints are pushed into MongoDB (`allergens: { $exists: true, $nin: [...] }`, diet tags,
  escaped dislike regex), then **every returned page is re-verified** by the live engine, so a stale stored tag is
  corrected and counted (`droppedByVerification`).
- **Label scanner**: a parenthesis-aware parser splits a pasted label, cross-contact clauses are handled first, and the
  result is a personal verdict with E-numbers, a diet matrix and history (kept 90 days).

### Where AI is used, and the fallback

Only the label scanner (and an optional profile-from-text suggestion). Policy: **AI may only add or reinforce findings,
never remove one; every AI finding must quote evidence that appears in the label; AI confidence is capped at 0.80.** It
runs only when AI is configured and (deep scan is requested or rule recognition is below 0.75). Fallback: the rule
engine alone, `meta.engine: 'rules'`. The check and recipe endpoints are rules-only.

### Main endpoints

`GET/PUT /api/dietary/profile`, `POST .../check` (public, rules only), `GET .../recipes?mode=safe|all`,
`POST .../scan-label` (auth, AI), `GET .../scans`, `DELETE .../scans/[id]`, `POST .../admin/reindex` (admin),
`POST .../profile/suggest`.

### Key files

`src/lib/food/allergens.ts`, `diets.ts`, `src/features/dietary/lib/` (`matching` trie and BK-tree, `safety-score`,
`label-parser`, `ai-merge`), `data/allergen-lexicon.ts`, `data/additives.ts`, `components/ProfileWizard.tsx`.

> **Likely examiner questions**
>
> **Q. How do you detect "ghee" as milk, or "peenut" as peanut?** A hidden-ingredient dictionary found by a phrase trie,
> and a BK-tree typo layer using a bounded edit distance, which only corrects unknown words and is capped below
> "likely".
>
> **Q. Why is "peanut butter" not flagged as milk?** Leftmost-longest matching: the longer phrase wins and consumes the
> word "butter".
>
> **Q. How are several pieces of evidence combined?** Noisy-OR: `1 - prod(1 - c_i)`. It is monotone, so more evidence never
> reduces confidence.
>
> **Q. Can the AI make a label look safer?** No. It can only add findings, must quote the label text, and is capped at
> 0.80 confidence. The rule engine's findings always remain.

---

## F7 Smart shopping list

**Page** `/shopping-list` (login required, `?list=<id>`). **Slot** "Add to shopping list" on recipe pages. **API**
`/api/shopping-lists/**`.

### Problem

A meal plan or a few recipes should become a store-ready list: merged quantities, scaled servings, minus what the
pantry already holds, rounded to real pack sizes, priced, and grouped in walking order.

### How it works

Generation is **fully deterministic (no AI)**, so the meal planner can call it without latency or quota.

1. **Normalise lines**: "1 cup chopped onion", "2 large", "to taste", ranges (buy for the upper bound), alternatives.
2. **Unit-dimension graph**: mass, volume and count are bridged per food by density and grams-per-unit, so "200 g
   onion", "1 cup chopped onion" and "2 medium onions" collapse into one line, "about 3 onions (480 g)".
3. **Aggregate** in a hash map O(N); the same recipe planned three times sums its servings.
4. **Pantry subtraction**: first-expiring-first-out; **expired stock is not counted** and produces a warning.
5. **Min-cost pack cover** (unbounded covering-knapsack DP): `best[t] = min over i of best[max(0, t - w_i)] + (price_i,
   size_i, 1)` with ties broken by cost, units bought, pack count; O(T·K) with K <= 5. "Need 700 ml milk" buys 1 x 1 L;
   "7 eggs" buys a 12-pack; leftover is tracked.
6. **Fuzzy store matching** to the in-app store: food-id route first, then a gate (subset, same head noun with a shared
   modifier, or Dice >= 0.88) and score `0.5·Dice(bigrams) + 0.3·max(Jaccard, containment) + 0.1·alias + 0.1·category`.
   "olive oil" never matches "sesame oil". "Add all to cart" is idempotent.
7. **Pricing**: store price, else `estimateCost`, else "price unknown". **Aisle order** follows the `AISLES` array
   (Produce, Dairy and Eggs, Meat and Seafood, Bakery, Grains and Pulses, Spices, Oils and Condiments, Snacks and
   Beverages, Frozen, Other).
8. **Robust writes**: check-offs are atomic positional updates; structural edits use versioned optimistic concurrency with
   retries; "Move purchased to pantry" is **claim-then-insert**, so a double tap cannot duplicate pantry items.
9. Budget meter, Pareto cost drivers, insights (estimate accuracy by MAPE and an EWMA calibration), export (print, copy,
   CSV with a formula-injection guard, WhatsApp).

### Where AI is used, and the fallback

Exactly one place: **"Did you forget?"** suggestions. About 20 forward-chaining rules always run first (frying with no oil,
curry with no onion or tomato, baking with no leavener...), an LLM may top up to 8 suggestions, and a deterministic
post-filter drops anything already listed, in the pantry, or violating the user's allergens or diet. Fallback: the rule
suggestions alone.

### Main endpoints

`POST /api/shopping-lists/generate` (meal plan or recipes), `GET/POST /api/shopping-lists`, `GET/PATCH/DELETE .../[id]`,
`POST .../[id]/items`, `PATCH .../[id]/items/[itemId]`, `POST .../[id]/add-recipes`, `GET .../[id]/store`,
`POST .../[id]/suggestions` (AI), `POST .../[id]/complete`, `POST .../[id]/duplicate`, `GET .../sources`,
`GET .../insights`.

### Key files

`src/features/shopping-list/lib/` (`normalize`, `units`, `aggregate`, `pantry`, `packs`, `storeMatch`, `pricing`, `aisles`,
`suggestions`, `build`), `server/service.ts`, `components/ShoppingListPage.tsx`, `src/models/ShoppingList.ts`.

> **Likely examiner questions**
>
> **Q. How do you merge "200 g onion" and "2 medium onions"?** Every line is converted to a base unit through the unit
> graph using the food's density and grams-per-unit, then aggregated by food id.
>
> **Q. How do you decide how many packs to buy?** A covering-knapsack dynamic program finds the cheapest combination of pack
> sizes that covers the need, then reports leftovers.
>
> **Q. Why is generation not AI?** Determinism, speed and cost: it must work offline and be testable; AI only suggests
> forgotten items.
>
> **Q. What if the user taps "move to pantry" twice?** The first request claims the items atomically; the second finds
> nothing to claim and moves zero, so no duplicates.

---

## F8 Cooking assistant

**Pages** `/cook/[id]` (full-screen cook mode) and `/assistant` (chat), plus a floating assistant on every page. **Slot**
"Cook mode" card on recipe pages. **API** `/api/assistant/**`.

### Problem

Cooking needs hands-free guidance: step by step, scaled quantities, timers that survive a screen lock, voice control, and
answers grounded in *this* recipe and *this* user's allergies, even when the AI is unavailable.

### How it works

- **Timer extraction**: one regex pass finds durations ("simmer 10-12 min", "1 hr 15 min", "an hour and a half", "2 min
  per side"), O(n) per step. Timers are **timestamp based** (`endAt`, never decrementing counters), so they stay accurate in a
  throttled background tab, and are persisted to `localStorage` and rehydrated after a reload.
- **Cook state machine**: a pure reducer for prep, cooking and done, with checklist, servings, up to 8 timers.
- **Quantity scaling** with fraction snapping and unit promotion; each step shows its scaled ingredients through
  **step-to-ingredient linking**.
- **Aho-Corasick glossary highlighter**: 43 technique terms plus inflections, one scan O(n + matches), rendered as React
  nodes (never `innerHTML`).
- **Voice**: Web Speech API (or MediaRecorder plus Whisper), a **fuzzy intent parser** (ordered rule table, Levenshtein <= 1
  on keywords, number words, wake word) with push-to-talk and hands-free gating; recognition pauses while the app speaks.
- **BM25 retrieval** `idf · tf(k1+1)/(tf + k1(1 - b + b·|d|/avgdl))` (k1 = 1.2, b = 0.75) over glossary, doneness and
  substitution knowledge. One knowledge base serves the AI grounding and the offline fallback.
- **Rules engine**: an ordered intent classifier answers amounts, timing, next step, allergen safety, substitutions,
  doneness, techniques and storage with no AI call.
- **Token-budget context packing** (greedy by priority): about 1,500 input tokens and a 450-token output cap per chat
  request (the free tier is about 8k tokens per minute).
- **Streaming with persistence and a leak canary**: the stream is accumulated and saved to `ChatSession`; a random canary in
  the system prompt is watched in the output, and if it appears the stream is cut and a `prompt_leak_attempt` event is logged.

### Where AI is used, and the fallback

Chat uses `aiStream` (fast tier) grounded server-side in the recipe, current step and the user's allergens and diet,
and Whisper for speech-to-text. Injection defence is layered: length cap, instant heuristic, Prompt Guard for longer
text, sanitised recipe text (indirect injection), profile read from the database, canary. Fallback: the rules engine
(also used for guests and for the voice fast path); the response header `X-Assistant-Engine: ai | rules` drives the badge.
Cook mode, timers, voice commands and local answers work for guests; only the LLM and Whisper need a login.

### Main endpoints

`POST /api/assistant/chat` (streaming `text/plain`, auth, 15 per minute), `GET /api/assistant/sessions`,
`GET/DELETE /api/assistant/sessions/[id]`, `POST /api/assistant/transcribe` (auth, audio checked by type, size and
magic bytes).

### Key files

`src/features/cooking-assistant/lib/` (`timerExtractor`, `cookReducer`, `glossaryMatcher`, `intentParser`, `knowledge`,
`rulesEngine`, `contextPacker`, `streamPersist`, `injectionGuard`), `hooks/` (wake lock, alarm, speech),
`components/CookModeClient.tsx`, `GlobalAssistant.tsx`, `src/models/ChatSession.ts`.

> **Likely examiner questions**
>
> **Q. How do timers keep working if the tab is throttled?** They store an end timestamp and compute remaining time from
> the clock; a visibility listener re-checks immediately when the tab returns.
>
> **Q. What is BM25 doing here?** It ranks local knowledge snippets for a question; the top ones ground the LLM prompt and
> also answer directly when the AI is unavailable.
>
> **Q. How do you defend against prompt injection?** A cheap heuristic first, Prompt Guard for longer text, recipe text
> sanitised and declared as data, allergens read from the database, a canary that cuts the stream on a leak, and
> plain-text rendering.
>
> **Q. How do you fit the free-tier token limit?** Priority-based context packing to about 1,500 input tokens plus a
> 450-token output cap, and a rules fallback when quota is exhausted.

---

## Security

Full detail is in [`SECURITY.md`](SECURITY.md); this is the viva summary.

**Page** `/security` (admin only, the **Security Center**). **API** `/api/security/**` (admin) and the hardened
`/api/auth/**`. **Tooling** `simulate-attack.bat`, `npm run attack:sim`.

### Problem

The legacy MERN code accepted raw JSON into database queries, had no rate limiting, stored the access token in
`localStorage` and the refresh token in plaintext, and verified JWTs without pinning the algorithm. The security module
fixes these and *proves* the fix with a repeatable ethical attack.

### How it works (SAVORA Shield)

- **Edge middleware** (nonce CSP, security headers, CSRF Origin and Fetch-Metadata check, WAF over URL, query and
  headers, body-size cap, protected-page gate, `x-middleware-subrequest` block) and **`shieldGuard`** in the Node
  handler (bounded body reader, prototype-pollution walk, body WAF), then zod string-only `.strict()` schemas.
- **MongoDB-backed sliding-window rate limit**: `est = cur + prev·(1 - elapsedFraction)` over two counter buckets, O(1),
  serverless safe. **Smart lockout** per (IP, account) pair: 5 failures lock only that pair for 30 s x 2^(strikes-1), up to
  1 h; a **trusted-device cookie** exempts the real owner; distributed attacks are detected, never enforced.
- **Sessions**: httpOnly cookies, HS256 pinned (`iss`, `aud`, token version), refresh tokens hashed, rotated with reuse
  detection and family revocation, constant-time login (dummy bcrypt).
- **Detection**: every block becomes a `SecurityEvent` with a public `EVT-XXXXXXXX` reference, shown live in the Security Center.
- **Ethical simulator**: 61 attacks, visible browser scenes, an HTML report, a collateral-damage check.

### Where AI is used, and the fallback

Prompt-injection guard for every AI feature, and an optional AI **incident digest** in the Security Center (rule-based
fallback).

### Key files

`src/middleware.ts`, `src/lib/security/` (`waf`, `headers`, `csrf`, `rate-limit`, `lockout`, `audit`, `shield`),
`src/lib/auth/`, `src/features/security/`, `security/attack-simulator/`, `simulate-attack.bat`.

> **Likely examiner questions**
>
> **Q. How do you stop brute force without letting an attacker lock the owner out?** Lockouts are per (IP, account) pair, and
> a trusted-device cookie bypasses them, so the owner on a known device is unaffected.
>
> **Q. Why MongoDB for rate limiting?** Vercel functions do not share memory, so in-memory counters would not work.
>
> **Q. How do you prove the defences work?** The simulator runs 61 attacks, requires a defensive status, no session
> cookie, `/api/auth/me` still 401 and a positive control, then checks that another user was unaffected.
>
> **Q. What is not covered?** MFA, email verification and network-level DoS. They are listed as residual risks.

---

## How the features connect

| From | To | Contract |
|---|---|---|
| F6 dietary profile | F1, F2, F5, F7, F8 | `profile.allergens`, diet and dislikes are hard filters everywhere |
| F3 pantry | F1 (pantry mode), F5 (FEFO ledger), F7 (stock subtraction), F2 (pantry-aware ranking) | `GET /api/pantry`, unit contract (grams, ml, piece) |
| F5 meal plan | F7 | `POST /api/shopping-lists/generate` with a meal plan id |
| F7 "move purchased to pantry" | F3 | creates `PantryItem`s with predicted expiry |
| F8 finish cooking | F1 | logs a `cook` interaction |
| F2 transformer | recipes | saves a variant recipe, idempotently |
| F4 targets | profile, F5 | `profile.dailyCalorieTarget` and macro targets feed the planner |
| every AI endpoint | Security | `prompt_injection` events and the rate limiter |

## Complexity cheat sheet

| Algorithm | Where | Complexity |
|---|---|---|
| TF-IDF cosine, Rocchio | F1 | build O(N·L), cosine O(L), taste vector O(H·L) |
| MMR re-ranking | F1 | O(K·M·L) |
| Bounded best-first search (2 hops) | F2 | O(b + b²) edge relaxations |
| Exhaustive set search / knapsack DP | F2 | at most 729 evaluations / O(n·(K+1)·B) |
| Bounded min-heap top-K | F3 | O(N log K) |
| Seeded greedy + simulated annealing | F5 | O(S·K·P·E) + O(restarts·iterations·E) |
| Phrase trie leftmost-longest | F6 | O(n·L), independent of dictionary size |
| BK-tree with bounded Damerau (OSA) distance | F6 | build O(D log D), query sub-linear |
| Covering-knapsack DP (pack cover) | F7 | O(T·K), K <= 5 |
| Aho-Corasick highlighter | F8 | build O(sum of patterns), scan O(n + matches) |
| BM25 retrieval | F8 | build O(tokens), query O(|q|·postings) |
| Sliding-window rate limit | Security | O(1) per call, two bucket reads |
