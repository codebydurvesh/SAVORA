'use client';

import { motion } from 'framer-motion';
import { Pencil, Salad, Sparkles } from 'lucide-react';
import Link from 'next/link';
import { Card, buttonClasses } from '@/components/ui';
import { useAuth } from '@/contexts/AuthContext';
import { formatCurrency } from '@/lib/utils';
import { DIET_META, ALLERGEN_META, intoleranceLabel } from '../data/allergen-meta';
import { isPristine, withProfileDefaults } from '../lib/profile';
import { Chip } from './ui';

const GOALS: Record<string, string> = { lose: 'Lose weight', maintain: 'Maintain weight', gain: 'Gain weight', muscle: 'Build muscle' };

/** Dietary profile summary on the Account page: chips for diet, allergens and goals, or a "Personalise SAVORA" prompt. Reads `useAuth()` only. */
export default function AccountProfileSummary() {
  const { user } = useAuth();
  if (!user) return null;
  const p = withProfileDefaults(user.profile);

  if (isPristine(user.profile)) {
    return (
      <Card className="flex flex-col items-start gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-savora-green-50">
            <Sparkles className="h-5 w-5 text-savora-green-600" aria-hidden />
          </span>
          <div>
            <h2 className="text-lg font-serif font-semibold text-savora-brown-800">Personalise SAVORA</h2>
            <p className="text-sm text-savora-brown-500">Tell us your diet, allergies and goals once and every recipe, plan and suggestion adapts to you.</p>
          </div>
        </div>
        <Link href="/dietary" className={buttonClasses('primary', 'sm', 'shrink-0')}>
          Set up my profile
        </Link>
      </Card>
    );
  }

  return (
    <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }}>
      <Card>
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="flex items-center gap-2 text-xl font-serif font-semibold text-savora-brown-800">
            <Salad className="h-5 w-5 text-savora-green-600" aria-hidden /> Dietary profile
          </h2>
          <Link href="/dietary" className={buttonClasses('ghost', 'sm')}>
            <Pencil className="mr-1.5 h-4 w-4" aria-hidden /> Edit
          </Link>
        </div>
        <div className="flex flex-wrap gap-2">
          {p.dietType !== 'none' && <Chip tone="green">{DIET_META[p.dietType].label}</Chip>}
          {p.allergens.map((a) => (
            <Chip key={a} tone="red">
              <span aria-hidden>{ALLERGEN_META[a].icon}</span> {ALLERGEN_META[a].label}
            </Chip>
          ))}
          {p.intolerances.map((i) => (
            <Chip key={i} tone="amber">
              {intoleranceLabel(i)}
            </Chip>
          ))}
          {p.dislikedIngredients.length > 0 && <Chip>{p.dislikedIngredients.length} dislikes</Chip>}
        </div>
        <p className="mt-4 text-sm text-savora-brown-500">
          {GOALS[p.healthGoal]} · {p.householdSize} {p.householdSize === 1 ? 'person' : 'people'}
          {p.weeklyBudget != null && ` · ${formatCurrency(p.weeklyBudget)}/week`}
          {p.dailyCalorieTarget != null && ` · ${p.dailyCalorieTarget} kcal/day`}
        </p>
      </Card>
    </motion.div>
  );
}
