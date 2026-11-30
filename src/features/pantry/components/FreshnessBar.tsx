'use client';

import {
  AlertOctagon,
  Apple,
  Bean,
  Beef,
  Carrot,
  Clock,
  CookingPot,
  Croissant,
  CupSoda,
  Droplet,
  Egg,
  Eye,
  Fish,
  Flame,
  Leaf,
  Milk,
  Nut,
  Package,
  Sprout,
  Wheat,
  Candy,
  Drumstick,
  type LucideIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { TIERS, type Tier } from '../data/constants';

const TIER_ICONS: Record<Tier, LucideIcon> = { expired: AlertOctagon, critical: Flame, soon: Clock, watch: Eye, fresh: Leaf };

const CATEGORY_ICONS: Record<string, LucideIcon> = {
  vegetable: Carrot,
  fruit: Apple,
  dairy: Milk,
  meat: Beef,
  poultry: Drumstick,
  seafood: Fish,
  egg: Egg,
  grain: Wheat,
  legume: Bean,
  nut_seed: Nut,
  spice_herb: Sprout,
  oil_fat: Droplet,
  sweetener: Candy,
  condiment: CookingPot,
  beverage: CupSoda,
  bakery: Croissant,
};

export function CategoryIcon({ category, className }: { category: string; className?: string }) {
  const Icon = CATEGORY_ICONS[category] ?? Package;
  return <Icon className={className} aria-hidden />;
}

/** Colour is never the only signal: every tier has an icon and a text label. */
export function TierBadge({ tier, label, className }: { tier: Tier; label?: string; className?: string }) {
  const meta = TIERS[tier];
  const Icon = TIER_ICONS[tier];
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium', meta.chip, className)}>
      <Icon className="h-3.5 w-3.5" aria-hidden />
      {label ?? meta.label}
    </span>
  );
}

/** 0..100 freshness with a tier-coloured fill. */
export function FreshnessBar({ score, tier, className }: { score: number; tier: Tier; className?: string }) {
  const pct = Math.max(0, Math.min(100, score));
  return (
    <div className={cn('flex items-center gap-2', className)} title={`Freshness ${pct}/100`}>
      <div className="h-2 w-full overflow-hidden rounded-full bg-savora-beige-200" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Freshness">
        <div className="h-full rounded-full transition-all" style={{ width: `${Math.max(pct, tier === 'expired' ? 0 : 4)}%`, backgroundColor: TIERS[tier].color }} />
      </div>
      <span className="w-7 shrink-0 text-right text-xs tabular-nums text-savora-brown-500">{pct}</span>
    </div>
  );
}
