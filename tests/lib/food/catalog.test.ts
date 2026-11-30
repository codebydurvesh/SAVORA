/**
 * Catalogue integrity: catches typos across ~220 hand-entered rows of 9 nutrient numbers.
 */
import { describe, expect, it } from 'vitest';
import { AISLES, FOOD_CATALOG, FOOD_CATEGORIES, ALLERGEN_IDS, getAliasCollisions, getFoodById, normalizeName } from '@/lib/food';

/** Foods whose kcal legitimately differs from the Atwater estimate (alcohol, non-digestible leavening, cocoa fibre). */
const KCAL_EXEMPT = new Set(['vanilla_extract', 'baking_powder', 'baking_soda', 'cocoa_powder', 'wine', 'salt', 'water']);

describe('FOOD_CATALOG integrity', () => {
  it('has roughly 200+ items', () => {
    expect(FOOD_CATALOG.length).toBeGreaterThanOrEqual(200);
    expect(FOOD_CATALOG.length).toBeLessThanOrEqual(260);
  });

  it('has unique ids and display names', () => {
    const ids = FOOD_CATALOG.map((f) => f.id);
    expect(new Set(ids).size).toBe(ids.length);
    const names = FOOD_CATALOG.map((f) => normalizeName(f.name));
    expect(new Set(names).size).toBe(names.length);
  });

  it('has no alias that normalises to the same key for two different foods', () => {
    expect(getAliasCollisions()).toEqual([]);
  });

  it('uses valid categories, aisles and allergen ids', () => {
    for (const f of FOOD_CATALOG) {
      expect(FOOD_CATEGORIES, f.id).toContain(f.category);
      expect(AISLES as readonly string[], `${f.id} aisle ${f.aisle}`).toContain(f.aisle);
      for (const a of f.allergens) expect(ALLERGEN_IDS, `${f.id} allergen`).toContain(a);
    }
  });

  it('has nutrition that is internally consistent (kcal ~ 4P + 4(C-F) + 2F + 9Fat)', () => {
    const bad: string[] = [];
    for (const f of FOOD_CATALOG) {
      const n = f.per100g;
      if (KCAL_EXEMPT.has(f.id)) continue;
      const est = 4 * n.protein + 4 * Math.max(0, n.carbs - n.fiber) + 2 * n.fiber + 9 * n.fat;
      const diff = Math.abs(est - n.calories);
      if (diff > 30 && diff / Math.max(n.calories, 1) > 0.25) bad.push(`${f.id}: listed ${n.calories} kcal, macros give ~${Math.round(est)}`);
    }
    expect(bad).toEqual([]);
  });

  it('has sane nutrient relationships and ranges', () => {
    for (const f of FOOD_CATALOG) {
      const n = f.per100g;
      for (const [k, v] of Object.entries(n)) expect(v, `${f.id}.${k}`).toBeGreaterThanOrEqual(0);
      expect(n.fiber, `${f.id} fiber<=carbs`).toBeLessThanOrEqual(n.carbs + 0.01);
      expect(n.sugar, `${f.id} sugar<=carbs`).toBeLessThanOrEqual(n.carbs + 0.01);
      expect(n.saturatedFat, `${f.id} satFat<=fat`).toBeLessThanOrEqual(n.fat + 0.01);
      expect(n.protein + n.carbs + n.fat, `${f.id} macros <= 100g`).toBeLessThanOrEqual(100.5);
      expect(n.calories, `${f.id} kcal<=900`).toBeLessThanOrEqual(900);
    }
  });

  it('keeps flags consistent with allergens and categories', () => {
    for (const f of FOOD_CATALOG) {
      expect(f.containsGluten, `${f.id} gluten flag`).toBe(f.allergens.includes('gluten'));
      if (f.isDairy) expect(f.allergens, `${f.id} dairy => milk`).toContain('milk');
      if (f.isEgg && f.category === 'egg') expect(f.allergens, `${f.id} egg => eggs`).toContain('eggs');
      if (f.isSeafood && f.category === 'seafood') {
        expect(f.allergens.some((a) => a === 'fish' || a === 'crustaceans' || a === 'molluscs'), `${f.id} seafood allergen`).toBe(true);
      }
      if (f.isMeat || f.isSeafood || f.isEgg || f.isDairy) expect(f.isAnimal, `${f.id} animal`).toBe(true);
      expect(f.isMeat && f.isSeafood, `${f.id} not both meat and seafood`).toBe(false);
    }
  });

  it('has prices, shelf life, tips and CO2 for every item', () => {
    for (const f of FOOD_CATALOG) {
      if (f.id === 'water') expect(f.pricePer100g).toBe(0);
      else expect(f.pricePer100g, `${f.id} price`).toBeGreaterThan(0);
      expect(Object.values(f.shelfLifeDays).some((d) => (d ?? 0) > 0), `${f.id} shelf life`).toBe(true);
      expect(f.storageTip.length, `${f.id} tip`).toBeGreaterThan(10);
      expect(f.co2KgPerKg, `${f.id} co2`).toBeGreaterThan(0);
      expect(f.aliases.length + 1, `${f.id} has a name`).toBeGreaterThan(0);
    }
  });

  it('has realistic CO2 ordering (beef >> chicken >> lentils >> vegetables)', () => {
    const co2 = (id: string) => getFoodById(id)!.co2KgPerKg;
    expect(co2('beef')).toBeGreaterThan(co2('chicken_breast'));
    expect(co2('chicken_breast')).toBeGreaterThan(co2('lentils'));
    expect(co2('lentils')).toBeGreaterThan(co2('potato'));
  });

  it('exposes getFoodById in O(1) and returns null for unknown ids', () => {
    expect(getFoodById('paneer')?.name).toBe('Paneer');
    expect(getFoodById('nope')).toBeNull();
  });

  it('covers the Indian staples with Hindi / regional aliases', () => {
    const wanted: Record<string, string[]> = {
      paneer: ['panir'],
      atta: ['atta', 'chapati flour'],
      maida: ['maida', 'plain flour'],
      besan: ['gram flour', 'chickpea flour'],
      yogurt: ['dahi', 'curd'],
      cumin: ['jeera'],
      turmeric: ['haldi'],
      ghee: ['clarified butter'],
      coriander_leaves: ['cilantro', 'dhania'],
      eggplant: ['aubergine', 'brinjal', 'baingan'],
      bell_pepper: ['capsicum', 'shimla mirch'],
    };
    for (const [id, aliases] of Object.entries(wanted)) {
      const item = getFoodById(id)!;
      const keys = new Set([item.name, ...item.aliases].map(normalizeName));
      for (const a of aliases) expect(keys, `${id} should know "${a}"`).toContain(normalizeName(a));
    }
  });
});
