/**
 * Rule-based "describe yourself" extractor: free text -> a `ProfilePatch` suggestion. Pure; also the fallback of the AI call.
 * "I'm lactose intolerant, allergic to cashews, vegetarian, hate bitter gourd, cooking for a family of 4 on Rs 3000 a week"
 *   -> intolerances [lactose], allergens [tree_nuts], dietType vegetarian, dislikes [bitter gourd], household 4, budget 3000
 * Allergen words are resolved by the SAME dictionary as the label scanner (so "ghee" or "kaju" work), never by a second list.
 */
import { analyzeIngredients } from '@/lib/food/allergens';
import type { AllergenId, DietId } from '@/lib/food/types';
import { CUISINES, INTOLERANCES } from '../data/allergen-meta';
import { normalize } from './matching';
import { ProfilePatchSchema } from './profile';
import type { ProfilePatch } from './profile';

const DIETS: [RegExp, DietId][] = [
  [/\b(jain)\b/, 'jain'],
  [/\b(vegan)\b/, 'vegan'],
  [/\b(eggetarian|egg(?:s)? ok|eat eggs?)\b.*\bveg|\beggetarian\b/, 'eggetarian'],
  [/\b(pescatarian|pescetarian)\b/, 'pescatarian'],
  [/\b(pure veg|vegetarian|veggie|lacto vegetarian|veg only)\b/, 'vegetarian'],
  [/\b(keto|ketogenic)\b/, 'keto'],
  [/\b(paleo)\b/, 'paleo'],
  [/\b(low carb)\b/, 'low_carb'],
  [/\b(high protein)\b/, 'high_protein'],
  [/\b(gluten free|celiac|coeliac)\b/, 'gluten_free'],
  [/\b(dairy free)\b/, 'dairy_free'],
];

const ALLERGY_TRIGGER = /\b(?:allergic to|allergy to|allergies (?:to|are|include)|allergies:|can'?t eat|cannot eat|can not eat|avoid|intolerant to|no)\s+([^.;\n]+)/g;
const DISLIKE_TRIGGER = /\b(?:hate|dislike|don'?t like|do not like|can'?t stand|not a fan of|sick of)\s+([^.;\n]+)/g;
const STOP = /\b(?:and i|but|because|since|so|i |my |we |our )/;

function pieces(clause: string): string[] {
  const cut = clause.split(STOP)[0];
  return cut
    .split(/,|\band\b|\bor\b|&/)
    .map((p) => p.replace(/\b(?:any|all|the|a|an|some|very|much|really|too)\b/g, ' ').replace(/\s+/g, ' ').trim())
    .filter((p) => p.length >= 3 && p.length <= 40);
}

export interface TextSuggestion {
  patch: ProfilePatch;
  /** human notes on what was recognised ("allergen: tree_nuts <- cashews") */
  matched: string[];
}

export function extractProfileFromText(raw: string): TextSuggestion {
  const text = ` ${normalize(raw.replace(/₹/g, ' rs '))} `;
  const original = raw.toLowerCase();
  const patch: Record<string, unknown> = {};
  const matched: string[] = [];

  for (const [re, id] of DIETS) {
    if (re.test(text)) {
      patch.dietType = id;
      matched.push(`diet: ${id}`);
      break;
    }
  }

  const intolerances = new Set<string>();
  for (const i of INTOLERANCES) {
    if (i.aliases.some((a) => new RegExp(`\\b${normalize(a)}\\b`).test(text)) && /intoleran|sensitiv|can t (?:have|digest|handle)|upset|bloat|allerg/.test(text) && i.id !== 'gluten_sensitivity') {
      intolerances.add(i.id);
      matched.push(`intolerance: ${i.id}`);
    }
  }
  if (/\b(?:gluten)\b/.test(text) && /\b(?:sensitiv|intoleran)/.test(text)) {
    intolerances.add('gluten_sensitivity');
    matched.push('intolerance: gluten_sensitivity');
  }

  const allergens = new Set<AllergenId>();
  for (const m of original.matchAll(ALLERGY_TRIGGER)) {
    for (const piece of pieces(m[1])) {
      if (/\b(lactose|msg|caffeine|fructose|histamine|nightshade)\b/.test(piece)) continue;
      const found = analyzeIngredients([piece]).findings.filter((f) => f.level !== 'trace' && f.confidence >= 0.6);
      for (const f of found) {
        allergens.add(f.allergen);
        matched.push(`allergen: ${f.allergen} <- ${piece}`);
      }
    }
  }
  if (allergens.size) patch.allergens = Array.from(allergens);
  if (intolerances.size) patch.intolerances = Array.from(intolerances);

  const dislikes: string[] = [];
  for (const m of original.matchAll(DISLIKE_TRIGGER)) for (const piece of pieces(m[1])) dislikes.push(piece);
  if (dislikes.length) {
    patch.dislikedIngredients = dislikes;
    matched.push(`dislikes: ${dislikes.join(', ')}`);
  }

  const cuisines = CUISINES.filter((c) => text.includes(` ${normalize(c)} `));
  if (cuisines.length) patch.cuisinePreferences = cuisines;

  const fam = text.match(/\b(?:family of|household of|party of)\s+(\d{1,2})\b/) ?? text.match(/\b(\d{1,2})\s+(?:people|persons|members|of us)\b/) ?? text.match(/\bfor\s+(\d{1,2})\b(?!\s*(?:rs|rupee|inr))/);
  if (fam) patch.householdSize = Math.min(30, Math.max(1, Number(fam[1])));
  else if (/\b(just me|only me|living alone|single)\b/.test(text)) patch.householdSize = 1;
  else if (/\b(couple|me and my (?:wife|husband|partner))\b/.test(text)) patch.householdSize = 2;
  if (patch.householdSize) matched.push(`household: ${patch.householdSize}`);

  const budget = text.match(/\b(?:rs|inr|rupees?)\s*(\d[\d ]{1,6})\s*(?:per|a|\/)?\s*(week|month)?\b/) ?? text.match(/\b(\d[\d ]{1,6})\s*(?:rs|inr|rupees?)\s*(?:per|a|\/)?\s*(week|month)?\b/);
  if (budget) {
    const amount = Number(budget[1].replace(/ /g, ''));
    if (Number.isFinite(amount) && amount > 0) {
      patch.weeklyBudget = budget[2] === 'month' ? Math.round(amount / 4.3) : amount;
      matched.push(`weekly budget: ${patch.weeklyBudget}`);
    }
  }

  if (/\b(lose weight|weight loss|fat loss|slim down|cut)\b/.test(text)) patch.healthGoal = 'lose';
  else if (/\b(build muscle|muscle|bulk|bodybuild)/.test(text)) patch.healthGoal = 'muscle';
  else if (/\b(gain weight|put on weight)\b/.test(text)) patch.healthGoal = 'gain';
  if (patch.healthGoal) matched.push(`goal: ${patch.healthGoal}`);

  if (/\b(beginner|novice|learning to cook)\b/.test(text)) patch.cookingSkill = 'beginner';
  else if (/\b(expert|advanced|pro cook|experienced)\b/.test(text)) patch.cookingSkill = 'advanced';

  // keep only the keys that survive validation (never trust extracted text)
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(patch)) {
    const one = ProfilePatchSchema.safeParse({ [k]: v });
    if (one.success) Object.assign(clean, one.data);
  }
  return { patch: clean as ProfilePatch, matched };
}
