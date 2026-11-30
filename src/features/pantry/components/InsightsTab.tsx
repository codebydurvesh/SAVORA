'use client';

import { AlertTriangle, Flame, Leaf, Lightbulb, PiggyBank, Recycle, TrendingDown, Trophy } from 'lucide-react';
import dynamic from 'next/dynamic';
import { useState } from 'react';
import { Button, Card, EmptyState, Select, Spinner, StatCard } from '@/components/ui';
import { formatCurrency } from '@/lib/utils';
import { useAnalytics } from '../hooks/usePantry';

const WasteCharts = dynamic(() => import('./WasteCharts'), { ssr: false, loading: () => <Spinner className="py-16" /> });

const GRADE_COLOR: Record<string, string> = { A: '#3a523a', B: '#5c7f5c', C: '#b39869', D: '#d98b5f', E: '#c2603a' };

export default function InsightsTab({ onGoInventory }: { onGoInventory: () => void }) {
  const [weeks, setWeeks] = useState(8);
  const { data, error, isLoading, mutate } = useAnalytics(weeks);

  if (isLoading && !data) return <Spinner className="py-16" />;
  if (error && !data) {
    return <EmptyState icon={AlertTriangle} title="We could not load your insights" description="Please try again in a moment." action={<Button onClick={() => mutate()}>Try again</Button>} />;
  }
  if (!data) return null;

  const total = data.totals.consumed.count + data.totals.wasted.count + data.totals.donated.count;
  if (total === 0 && !data.firstActivityAt) {
    return (
      <EmptyState
        icon={Leaf}
        title="Your insights will appear here"
        description='Mark items as "Used it", "Wasted" or "Donated" as you go and we will show what you saved, what you wasted and how to do better.'
        action={<Button onClick={onGoInventory}>Go to my pantry</Button>}
      />
    );
  }

  const { score, streak } = data;
  const color = score.grade ? GRADE_COLOR[score.grade] : '#c9b18a';
  const nextBadge = data.badges.filter((b) => !b.earned).sort((a, b) => b.progress - a.progress)[0];

  return (
    <div className="space-y-8">
      <div className="flex justify-end">
        <div className="w-44">
          <Select aria-label="Period" value={String(weeks)} onChange={(e) => setWeeks(Number(e.target.value))} options={[{ value: '4', label: 'Last 4 weeks' }, { value: '8', label: 'Last 8 weeks' }, { value: '12', label: 'Last 12 weeks' }, { value: '26', label: 'Last 6 months' }]} />
        </div>
      </div>

      <div className="grid gap-6 md:grid-cols-[18rem_1fr]">
        <Card className="flex flex-col items-center text-center">
          <h2 className="mb-4 font-serif text-lg font-semibold text-savora-brown-800">Waste score</h2>
          {score.value != null ? (
            <>
              <div
                className="relative flex h-36 w-36 items-center justify-center rounded-full"
                style={{ background: `conic-gradient(${color} ${score.value * 3.6}deg, #e8dcc8 0deg)` }}
                role="img"
                aria-label={`Waste score ${score.value} out of 100, grade ${score.grade}`}
              >
                <div className="flex h-28 w-28 flex-col items-center justify-center rounded-full bg-white">
                  <span className="text-4xl font-bold text-savora-brown-800">{score.value}</span>
                  <span className="text-sm font-semibold" style={{ color }}>
                    Grade {score.grade}
                  </span>
                </div>
              </div>
              <p className="mt-4 text-sm text-savora-brown-500">{data.wasteRatePct}% of your food&apos;s value was wasted</p>
            </>
          ) : (
            <p className="py-6 text-sm text-savora-brown-500">Building your score… Log about ₹100 of food as used, wasted or donated and it will appear.</p>
          )}
        </Card>

        <div className="grid gap-4 sm:grid-cols-2">
          <StatCard label="Rescued before expiry" value={formatCurrency(data.moneyRescued)} icon={PiggyBank} hint={`${data.rescuedCount} ${data.rescuedCount === 1 ? 'item' : 'items'} eaten just in time`} />
          <StatCard label="Wasted" value={formatCurrency(data.moneyWasted)} icon={TrendingDown} iconClassName="bg-red-50 text-red-600" hint={`${data.totals.wasted.count} ${data.totals.wasted.count === 1 ? 'item' : 'items'}`} />
          <StatCard label="CO2e kept out of the bin" value={`${data.co2Avoided} kg`} icon={Recycle} iconClassName="bg-sky-50 text-sky-700" hint={`${data.co2Wasted} kg CO2e wasted`} />
          <StatCard
            label="Waste-free streak"
            value={`${streak.current} ${streak.current === 1 ? 'day' : 'days'}`}
            icon={Flame}
            iconClassName="bg-amber-50 text-amber-600"
            hint={`Best: ${streak.best} ${streak.best === 1 ? 'day' : 'days'}`}
          />
        </div>
      </div>

      <section aria-label="Badges">
        <h2 className="mb-3 flex items-center gap-2 font-serif text-xl font-semibold text-savora-brown-800">
          <Trophy className="h-5 w-5 text-savora-brown-500" aria-hidden /> Badges
        </h2>
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {data.badges.map((b) => (
            <li key={b.id} className={`rounded-2xl border p-4 text-center ${b.earned ? 'border-savora-green-200 bg-savora-green-50' : 'border-savora-beige-200 bg-white opacity-70'}`}>
              <Trophy className={`mx-auto mb-2 h-6 w-6 ${b.earned ? 'text-savora-green-600' : 'text-savora-brown-300'}`} aria-hidden />
              <p className="text-sm font-semibold text-savora-brown-800">{b.label}</p>
              <p className="mt-0.5 text-xs text-savora-brown-500">{b.description}</p>
              {b.earned ? (
                <p className="mt-2 text-xs font-medium text-savora-green-700">Earned</p>
              ) : (
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-savora-beige-200" role="progressbar" aria-valuenow={Math.round(b.progress * 100)} aria-valuemin={0} aria-valuemax={100} aria-label={`${b.label} progress`}>
                  <div className="h-full rounded-full bg-savora-green-400" style={{ width: `${Math.round(b.progress * 100)}%` }} />
                </div>
              )}
            </li>
          ))}
        </ul>
        {nextBadge && <p className="mt-3 text-sm text-savora-brown-500">Next up: {nextBadge.label} ({Math.round(nextBadge.progress * 100)}% there).</p>}
      </section>

      <WasteCharts data={data} />

      <section aria-label="Tips">
        <h2 className="mb-3 flex items-center gap-2 font-serif text-xl font-semibold text-savora-brown-800">
          <Lightbulb className="h-5 w-5 text-savora-brown-500" aria-hidden /> How to waste less
        </h2>
        {data.tips.length === 0 ? (
          <Card className="text-savora-brown-500">No repeat offenders in this period. Keep it up!</Card>
        ) : (
          <ul className="grid gap-4 md:grid-cols-3">
            {data.tips.map((t) => (
              <li key={t.name}>
                <Card className="h-full">
                  <p className="font-medium text-savora-brown-800">{t.name}</p>
                  <p className="mb-2 text-xs text-red-600">₹{t.wastedValue} wasted</p>
                  <p className="text-sm text-savora-brown-600">{t.text}</p>
                </Card>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
