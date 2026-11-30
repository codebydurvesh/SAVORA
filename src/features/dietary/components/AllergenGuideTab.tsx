'use client';

import { Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Button, Card, Input, Spinner } from '@/components/ui';
import { ApiClientError } from '@/lib/client/api';
import { checkIngredients } from '../client';
import { ALLERGEN_IDS, ALLERGEN_META, DIET_META, DIET_ORDER } from '../data/allergen-meta';
import type { SafetyReport } from '../types';
import { AllergenIcon, Chip, Disclaimer, LayerChip, LevelBadge } from './ui';

const LAYERS: [string, string][] = [
  ['Knowledge base', 'Curated allergen tags for ~220 foods.'],
  ['Hidden ingredient', 'A dictionary of ~700 synonyms: ghee, casein, khoya, maida, sooji, hing, tahini, Worcestershire.'],
  ['Typo-corrected', 'A BK-tree fixes misspellings such as "peenut" (capped at "possible").'],
  ['E-number', 'E220-E228 sulphites, E322 lecithin (soy), E120 carmine, E621 MSG and more.'],
  ['Cross-contact', '"May contain", "traces of" and shared-facility sentences, never counted as ingredients.'],
];

const WEIGHTS: [string, string][] = [
  ['Allergen risk', 'up to -90 (noisy-OR of the confidence of each of your allergens); a certain hit caps the score at 10, a likely hit at 25'],
  ['Cross-contact warning', '-12 each (max -24)'],
  ['Diet violation', 'strict diets -45 then -8 per extra violation (max -70); macro diets -30 / -15'],
  ['Intolerance', '-12 each (max -24), soft'],
  ['Disliked ingredient', '-6 each (max -18)'],
];

function Lookup() {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<SafetyReport | null>(null);

  const run = async () => {
    const lines = text.split(/\n|;/).map((l) => l.trim()).filter(Boolean).slice(0, 40);
    if (lines.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      setReport(await checkIngredients(lines));
    } catch (err) {
      setReport(null);
      setError(err instanceof ApiClientError ? err.message : 'The lookup failed. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <h3 className="mb-1 font-serif text-lg font-semibold text-savora-brown-800">Ingredient lookup</h3>
      <p className="mb-3 text-sm text-savora-brown-500">Type an ingredient (or one per line) to see which allergens and diets it touches. Try &ldquo;ghee&rdquo;, &ldquo;hing&rdquo; or &ldquo;Worcestershire sauce&rdquo;.</p>
      <div className="flex flex-col gap-3 sm:flex-row">
        <div className="flex-1">
          <Input value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && run()} placeholder="e.g. khoya" icon={<Search className="h-4 w-4" aria-hidden />} maxLength={200} aria-label="Ingredient" />
        </div>
        <Button onClick={run} loading={busy} disabled={!text.trim()}>
          Check
        </Button>
      </div>
      {busy && <Spinner size="sm" className="mt-3" />}
      {error && (
        <p className="mt-3 text-sm text-red-600" role="alert">
          {error}
        </p>
      )}
      {report && (
        <div className="mt-4 space-y-3" role="status">
          {report.allergens.length === 0 ? (
            <p className="text-sm text-savora-brown-600">No allergen found.</p>
          ) : (
            <ul className="space-y-1.5">
              {report.allergens.map((f) => (
                <li key={`${f.allergen}-${f.ingredientIndex}`} className="flex flex-wrap items-center gap-2 text-sm">
                  <AllergenIcon id={f.allergen} className="text-lg" /> <strong>{ALLERGEN_META[f.allergen].label}</strong>
                  <LevelBadge level={f.level} confidence={f.confidence} /> <LayerChip layer={f.evidence[0]?.layer ?? 'catalog'} />
                  <span className="text-savora-brown-500">{f.reason}</span>
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap gap-1.5">
            {DIET_ORDER.filter((d) => report.satisfiesDiets.includes(d)).map((d) => (
              <Chip key={d} tone="green">
                {DIET_META[d].label}
              </Chip>
            ))}
          </div>
        </div>
      )}
    </Card>
  );
}

/** Static reference: the 14 allergens and where they hide, how detection works, how the score is calculated, diet definitions. */
export default function AllergenGuideTab() {
  const [filter, setFilter] = useState('');
  const shown = useMemo(() => {
    const f = filter.trim().toLowerCase();
    return ALLERGEN_IDS.filter((id) => !f || `${ALLERGEN_META[id].label} ${ALLERGEN_META[id].hides}`.toLowerCase().includes(f));
  }, [filter]);

  return (
    <div className="space-y-6">
      <Lookup />

      <Card>
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h3 className="font-serif text-lg font-semibold text-savora-brown-800">The 14 major allergens and where they hide</h3>
            <p className="text-sm text-savora-brown-500">Search by allergen or by an ingredient name.</p>
          </div>
          <div className="w-full sm:w-60">
            <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter, e.g. ghee" icon={<Search className="h-4 w-4" aria-hidden />} aria-label="Filter allergens" />
          </div>
        </div>
        {shown.length === 0 ? (
          <p className="text-sm text-savora-brown-500">No allergen matches &ldquo;{filter}&rdquo;.</p>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {shown.map((id) => (
              <li key={id} className="rounded-xl border border-savora-beige-200 p-3">
                <div className="flex items-center gap-2 font-medium text-savora-brown-800">
                  <AllergenIcon id={id} className="text-2xl" /> {ALLERGEN_META[id].label}
                </div>
                <p className="mt-1 text-xs text-savora-brown-500">Hides in: {ALLERGEN_META[id].hides}</p>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <h3 className="mb-3 font-serif text-lg font-semibold text-savora-brown-800">How detection works</h3>
          <ol className="space-y-2 text-sm text-savora-brown-600">
            {LAYERS.map(([t, d], i) => (
              <li key={t}>
                <strong className="text-savora-brown-800">
                  {i + 1}. {t}.
                </strong>{' '}
                {d}
              </li>
            ))}
          </ol>
          <p className="mt-3 text-xs text-savora-brown-400">Evidence is fused with a noisy-OR into one confidence: 90%+ certain, 70%+ likely, 40%+ possible. Every finding says which layer fired and why.</p>
        </Card>
        <Card>
          <h3 className="mb-3 font-serif text-lg font-semibold text-savora-brown-800">How the safety score works</h3>
          <p className="mb-2 text-sm text-savora-brown-600">Every recipe starts at 100 and loses points:</p>
          <ul className="space-y-1.5 text-sm text-savora-brown-600">
            {WEIGHTS.map(([t, d]) => (
              <li key={t}>
                <strong className="text-savora-brown-800">{t}:</strong> {d}
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-savora-brown-400">85+ safe, 60+ caution, 30+ risky, below that unsafe. A certain or likely allergen hit is always unsafe.</p>
        </Card>
      </div>

      <Card>
        <h3 className="mb-3 font-serif text-lg font-semibold text-savora-brown-800">Diet definitions</h3>
        <dl className="grid gap-x-8 gap-y-2 sm:grid-cols-2">
          {DIET_ORDER.map((d) => (
            <div key={d}>
              <dt className="font-medium text-savora-brown-800">{DIET_META[d].label}</dt>
              <dd className="text-sm text-savora-brown-500">{DIET_META[d].description}</dd>
            </div>
          ))}
        </dl>
      </Card>
      <Disclaimer />
    </div>
  );
}
