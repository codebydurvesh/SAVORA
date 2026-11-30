'use client';

import useSWR from 'swr';
import { Badge, Card } from '@/components/ui';
import { fetchAiUsage } from '../client';

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-savora-beige-50 p-3">
      <p className="text-lg font-bold text-savora-brown-800">{value}</p>
      <p className="text-xs text-savora-brown-500">{label}</p>
    </div>
  );
}

/** AI usage (calls, tokens, cache hit rate, errors, latency) from `getAiUsageStats` over the last 24 h. */
export default function AiUsagePanel() {
  const { data, error } = useSWR('security-ai-usage', () => fetchAiUsage(24), {
    refreshInterval: 30_000,
    revalidateOnFocus: false,
    shouldRetryOnError: false,
  });
  return (
    <Card>
      <div className="mb-4 flex items-center justify-between">
        <h2 className="font-serif text-xl font-semibold text-savora-brown-800">AI usage (24 h)</h2>
        {data && <Badge variant={data.configured ? 'green' : 'beige'}>{data.configured ? 'Groq configured' : 'AI not configured'}</Badge>}
      </div>
      {error ? (
        <p className="rounded-xl bg-red-50 p-3 text-sm text-red-600">Could not load AI usage.</p>
      ) : !data ? (
        <div className="h-28 animate-pulse rounded-xl bg-savora-beige-100" aria-busy />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Metric label="Calls" value={data.totals.calls.toLocaleString()} />
            <Metric label="Tokens" value={data.totals.tokens.toLocaleString()} />
            <Metric label="Cache hit" value={`${Math.round(data.cacheHitRate * 100)}%`} />
            <Metric label="Errors / latency" value={`${Math.round(data.errorRate * 100)}% / ${data.avgLatencyMs}ms`} />
          </div>
          {data.byFeature.length > 0 ? (
            <ul className="mt-3 space-y-1 text-xs">
              {data.byFeature.slice(0, 6).map((f) => (
                <li key={f.feature} className="flex items-center justify-between rounded-lg px-2 py-1 odd:bg-savora-beige-50">
                  <span className="font-medium text-savora-brown-700">{f.feature.replace(/_/g, ' ')}</span>
                  <span className="text-savora-brown-500">
                    {f.calls} calls - {Math.round(f.cacheHitRate * 100)}% cached - {f.errorCalls} errors
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-3 text-center text-sm text-savora-brown-400">No AI calls recorded yet.</p>
          )}
        </>
      )}
    </Card>
  );
}
