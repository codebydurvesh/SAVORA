'use client';

import { AlertCircle, CheckCircle2, Info, Sparkles } from 'lucide-react';
import { Badge, Card, Spinner } from '@/components/ui';
import { cn } from '@/lib/utils';
import type { CoachResponse, InsightSeverity } from '../types';

const ICON: Record<InsightSeverity, { Icon: typeof Info; tone: string }> = {
  warn: { Icon: AlertCircle, tone: 'text-amber-600' },
  info: { Icon: Info, tone: 'text-sky-600' },
  good: { Icon: CheckCircle2, tone: 'text-savora-green-600' },
};

interface Props {
  data?: CoachResponse;
  loading: boolean;
  error: boolean;
  /** logged days in the last week, from the trend stats */
  loggedDays: number;
}

/** "Nutrition coach": rule-based insights (always) + an AI-phrased summary (when available). Plain text only. */
export default function CoachCard({ data, loading, error, loggedDays }: Props) {
  const engine = data?.meta.engine;
  return (
    <Card className="h-full">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-lg font-serif font-semibold text-savora-brown-800">
          <Sparkles className="h-5 w-5 text-savora-green-600" aria-hidden /> Nutrition coach
        </h3>
        {engine && <Badge variant={engine === 'ai' ? 'violet' : 'beige'}>{engine === 'ai' ? 'AI' : 'Smart rules'}</Badge>}
      </div>

      {loading && !data ? (
        <Spinner size="sm" className="justify-start py-4" label="Loading insights" />
      ) : error ? (
        <p className="text-sm text-savora-brown-500">The coach could not load right now. Your log and charts are unaffected.</p>
      ) : !data || (loggedDays < 3 && data.meta.reason === 'not_enough_data') ? (
        <p className="text-sm text-savora-brown-500">Log meals on at least 3 of the last 7 days and your coach will start spotting patterns for you.</p>
      ) : (
        <div className="space-y-4">
          {data.ai && (
            <div className="rounded-xl bg-savora-green-50 p-4">
              <p className="font-serif text-lg font-semibold text-savora-green-800">{data.ai.headline}</p>
              <p className="mt-1 text-sm text-savora-brown-700">{data.ai.paragraph}</p>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-savora-brown-700">
                {data.ai.tips.map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ul>
            </div>
          )}
          <ul className="space-y-3">
            {data.insights.map((i) => {
              const { Icon, tone } = ICON[i.severity];
              return (
                <li key={i.id} className="flex gap-3">
                  <Icon className={cn('mt-0.5 h-5 w-5 shrink-0', tone)} aria-hidden />
                  <div>
                    <p className="text-sm font-semibold text-savora-brown-800">{i.title}</p>
                    <p className="text-sm text-savora-brown-500">{i.detail}</p>
                  </div>
                </li>
              );
            })}
          </ul>
          {data.meta.reason === 'unavailable' && <p className="text-xs text-savora-brown-400">AI summary unavailable right now - these insights come from built-in rules.</p>}
          <p className="text-xs text-savora-brown-400">Based on your last 7 completed days. Not medical advice.</p>
        </div>
      )}
    </Card>
  );
}
