import { ALLERGEN_LABELS, type DietId } from '@/lib/food';
import type { TransformResultDTO } from '../types';
import { Badge, cx, formatCurrency } from './ui';

const KEY_DIETS: { id: DietId; label: string }[] = [
  { id: 'vegan', label: 'vegan' },
  { id: 'vegetarian', label: 'vegetarian' },
  { id: 'gluten_free', label: 'gluten-free' },
  { id: 'dairy_free', label: 'dairy-free' },
];

function Delta({ value, unit, goodWhen }: { value: number; unit: string; goodWhen: 'down' | 'up' | 'none' }) {
  if (Math.abs(value) < 0.05) return <span className="text-xs text-savora-brown-400">no change</span>;
  const good = goodWhen === 'none' ? null : goodWhen === 'down' ? value < 0 : value > 0;
  return (
    <span className={cx('text-xs font-medium', good === null ? 'text-savora-brown-500' : good ? 'text-savora-green-600' : 'text-amber-700')}>
      {value > 0 ? '+' : ''}
      {Math.round(value * 10) / 10}
      {unit}
    </span>
  );
}

/** Before -> after cards for calories, protein, cost, plus allergen and diet-tag changes. */
export default function DeltaCards({ result }: { result: TransformResultDTO }) {
  const { before, after, delta } = result;
  const gained = KEY_DIETS.filter((d) => after.dietTags.includes(d.id) && !before.dietTags.includes(d.id));
  const lost = KEY_DIETS.filter((d) => !after.dietTags.includes(d.id) && before.dietTags.includes(d.id));
  const removed = before.allergens.filter((a) => !after.allergens.includes(a));
  const added = after.allergens.filter((a) => !before.allergens.includes(a));
  const approx = after.coverage < 0.6;

  const cards = [
    { label: 'Calories / serving', from: Math.round(before.perServing.calories), to: Math.round(after.perServing.calories), unit: ' kcal', d: <Delta value={delta.calories} unit=" kcal" goodWhen="none" /> },
    { label: 'Protein / serving', from: round1(before.perServing.protein), to: round1(after.perServing.protein), unit: ' g', d: <Delta value={delta.protein} unit=" g" goodWhen="up" /> },
    { label: 'Cost / serving', from: formatCurrency(before.cost.perServing), to: formatCurrency(after.cost.perServing), unit: '', d: <Delta value={delta.costPct} unit="%" goodWhen="down" /> },
  ];

  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-3">
        {cards.map((c) => (
          <div key={c.label} className="rounded-xl bg-savora-beige-100 p-3">
            <p className="text-xs uppercase tracking-wide text-savora-brown-400">{c.label}</p>
            <p className="mt-1 text-sm text-savora-brown-500">
              <span className="line-through decoration-savora-brown-300">
                {c.from}
                {c.unit}
              </span>{' '}
              <span aria-hidden>→</span>{' '}
              <strong className="text-lg font-semibold text-savora-brown-800">
                {c.to}
                {c.unit}
              </strong>
            </p>
            {c.d}
          </div>
        ))}
      </div>
      {(gained.length > 0 || lost.length > 0 || removed.length > 0 || added.length > 0) && (
        <div className="flex flex-wrap items-center gap-1.5 text-sm">
          {gained.map((d) => (
            <Badge key={d.id} variant="green">
              now {d.label}
            </Badge>
          ))}
          {lost.map((d) => (
            <Badge key={d.id} variant="amber">
              no longer {d.label}
            </Badge>
          ))}
          {removed.map((a) => (
            <Badge key={a} variant="green">
              no {ALLERGEN_LABELS[a].split(' (')[0].split(' /')[0].toLowerCase()}
            </Badge>
          ))}
          {added.map((a) => (
            <Badge key={a} variant="amber">
              adds {ALLERGEN_LABELS[a].split(' (')[0].split(' /')[0].toLowerCase()}
            </Badge>
          ))}
        </div>
      )}
      {approx && <p className="text-xs text-savora-brown-400">Nutrition is approximate: some ingredients are not in the food database.</p>}
    </div>
  );
}

const round1 = (x: number) => Math.round(x * 10) / 10;
