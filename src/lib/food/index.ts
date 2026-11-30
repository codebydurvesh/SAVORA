/**
 * `@/lib/food` - SAVORA's food knowledge base.
 *
 * Isomorphic (safe to import from client components): no Node-only APIs, no database, no environment access.
 *
 *   catalog    FOOD_CATALOG (~220 items), getFoodById, AISLES
 *   lookup     findFood, searchFoods (fuzzy: aliases, plurals, token overlap, typos)
 *   parse      parseQuantity, parseIngredientLine, parseRecipeIngredient, scaleQuantity
 *   units      normalizeUnit, toGrams, CANONICAL_UNITS ...
 *   nutrients  ZERO_NUTRIENTS, addNutrients, scaleNutrients, DAILY_VALUES
 *   nutrition  computeNutrition          (owned by the nutrition feature in Phase C)
 *   allergens  detectAllergens           (owned by the dietary feature in Phase C)
 *   diets      checkDiet, classifyDiets  (owned by the dietary feature in Phase C)
 *   pricing    estimateCost              (owned by the meal-planner feature in Phase C)
 *   shelf-life getShelfLifeDays + storage helpers
 *   enrich     enrichRecipe              (never throws)
 */
export * from './types';
export * from './nutrients';
export * from './units';
export * from './catalog';
export * from './lookup';
export * from './parse';
export * from './nutrition';
export * from './allergens';
export * from './diets';
export * from './pricing';
export * from './shelf-life';
export * from './enrich';
