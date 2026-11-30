'use client';

import { FlaskConical } from 'lucide-react';
import { useState } from 'react';
import { PolarAngleAxis, PolarGrid, PolarRadiusAxis, Radar, RadarChart, ResponsiveContainer } from 'recharts';
import { Badge, Button, Card, Spinner } from '@/components/ui';
import { getEvaluation } from '../client';
import { useTaste } from '../hooks/useRecommendations';
import type { EvaluationResponse } from '../types';

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** "Taste DNA": flavor radar, favourite cuisines / ingredients and what the recommender has learned so far. */
export default function TasteDna() {
  const { data, error, isLoading } = useTaste();

  if (isLoading) {
    return (
      <Card className="mb-6 flex justify-center py-10">
        <Spinner label="Loading your taste profile" />
      </Card>
    );
  }
  if (error || !data) {
    return (
      <Card className="mb-6 text-sm text-savora-brown-500">Your taste profile is unavailable right now. Recommendations keep working.</Card>
    );
  }

  const interactions = data.counts.like + data.counts.save + data.counts.cook;
  const radar = data.flavors.map((f) => ({ trait: cap(f.trait), value: Math.round(f.value * 100) }));
  const empty = data.tier === 'cold';

  return (
    <Card className="mb-6" aria-labelledby="taste-dna-title">
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <h2 id="taste-dna-title" className="font-serif text-xl font-semibold text-savora-brown-800">
          Your taste DNA
        </h2>
        <Badge variant={empty ? 'beige' : data.tier === 'sparse' ? 'amber' : 'green'}>
          {empty ? 'Still learning' : data.tier === 'sparse' ? 'Getting to know you' : 'Well tuned'} · {Math.round(data.confidence * 100)}% confidence
        </Badge>
      </div>

      {empty ? (
        <p className="text-sm text-savora-brown-500">
          Like, save or cook a few recipes and this panel fills in with your favourite flavours, cuisines and ingredients.
        </p>
      ) : (
        <div className="grid gap-6 md:grid-cols-2">
          <div className="h-64" role="img" aria-label={`Flavor profile: ${radar.map((r) => `${r.trait} ${r.value}%`).join(', ')}`}>
            <ResponsiveContainer width="100%" height="100%">
              <RadarChart data={radar} outerRadius="72%">
                <PolarGrid stroke="#e6ddd0" />
                <PolarAngleAxis dataKey="trait" tick={{ fill: '#735c46', fontSize: 12 }} />
                <PolarRadiusAxis domain={[0, 100]} tick={false} axisLine={false} />
                <Radar dataKey="value" stroke="#5c7f5c" fill="#5c7f5c" fillOpacity={0.35} />
              </RadarChart>
            </ResponsiveContainer>
          </div>
          <div className="space-y-5 text-sm">
            <div>
              <h3 className="mb-2 font-medium text-savora-brown-700">Favourite cuisines</h3>
              <ul className="space-y-2">
                {data.topCuisines.map((c) => (
                  <li key={c.name} className="flex items-center gap-3">
                    <span className="w-28 shrink-0 text-savora-brown-600">{c.name}</span>
                    <span className="h-2 flex-1 overflow-hidden rounded-full bg-savora-beige-100">
                      <span className="block h-full rounded-full bg-savora-green-500" style={{ width: `${Math.round(c.weight * 100)}%` }} />
                    </span>
                    <span className="w-9 text-right tabular-nums text-savora-brown-400">{Math.round(c.weight * 100)}%</span>
                  </li>
                ))}
              </ul>
            </div>
            {data.topIngredients.length > 0 && (
              <div>
                <h3 className="mb-2 font-medium text-savora-brown-700">Ingredients you keep coming back to</h3>
                <div className="flex flex-wrap gap-1.5">
                  {data.topIngredients.map((i) => (
                    <span key={i} className="rounded-full bg-savora-beige-100 px-2.5 py-1 text-xs text-savora-brown-600">
                      {i}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      <p className="mt-4 text-xs text-savora-brown-400">
        {interactions} liked, saved or cooked · {data.counts.view} views · {data.counts.dismiss} hidden
        {data.constraints.diet !== 'none' ? ` · diet: ${data.constraints.diet.replace('_', '-')}` : ''}
        {data.constraints.allergens.length ? ` · avoiding ${data.constraints.allergens.join(', ').replace('_', ' ')}` : ''}
        {data.pantry.active ? ` · ${data.pantry.active} pantry items (${data.pantry.expiringSoon} expiring soon)` : ''}
      </p>
      <AlgorithmLab />
    </Card>
  );
}

/** Offline leave-one-out comparison of the strategies (popularity / content / CF / hybrid / hybrid + MMR). */
function AlgorithmLab() {
  const [res, setRes] = useState<EvaluationResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  const run = async () => {
    setLoading(true);
    setFailed(false);
    try {
      setRes(await getEvaluation());
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  };

  return (
    <details className="mt-4 border-t border-savora-beige-100 pt-4 text-sm">
      <summary className="cursor-pointer font-medium text-savora-brown-700">How good is this recommender? (offline evaluation)</summary>
      <div className="mt-3">
        {!res && (
          <Button size="sm" variant="outline" onClick={run} loading={loading} leftIcon={<FlaskConical className="h-4 w-4" aria-hidden />}>
            Run leave-one-out evaluation
          </Button>
        )}
        {failed && <p className="mt-2 text-red-600">The evaluation could not run. Try again in a minute.</p>}
        {res && (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[32rem] text-left">
              <caption className="mb-2 text-left text-xs text-savora-brown-400">
                {res.heldOut} cooks evaluated (latest liked recipe held out, ranked among the rest).
              </caption>
              <thead>
                <tr className="text-xs text-savora-brown-400">
                  <th className="py-1 pr-3 font-medium">Strategy</th>
                  <th className="px-2 font-medium">HitRate@10</th>
                  <th className="px-2 font-medium">MRR</th>
                  <th className="px-2 font-medium">NDCG@10</th>
                  <th className="px-2 font-medium">Coverage</th>
                  <th className="px-2 font-medium">Diversity</th>
                </tr>
              </thead>
              <tbody>
                {res.strategies.map((s) => (
                  <tr key={s.name} className="border-t border-savora-beige-100">
                    <td className="py-1.5 pr-3 font-medium text-savora-brown-700">{s.name}</td>
                    <td className="px-2 tabular-nums">{s.hitRate10.toFixed(2)}</td>
                    <td className="px-2 tabular-nums">{s.mrr.toFixed(2)}</td>
                    <td className="px-2 tabular-nums">{s.ndcg10.toFixed(2)}</td>
                    <td className="px-2 tabular-nums">{s.coverage.toFixed(2)}</td>
                    <td className="px-2 tabular-nums">{s.diversity.toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-2 text-xs text-savora-brown-400">{res.note}</p>
          </div>
        )}
      </div>
    </details>
  );
}
