'use client';

import { Sparkles } from 'lucide-react';
import { useState } from 'react';
import { AiBadge, Badge, Button, Card } from '@/components/ui';
import { fetchDigest } from '../client';
import type { DigestResponse, WindowHours } from '../types';

/** "Incident digest": the model only receives aggregate counts (never payloads or e-mails); falls back to a rule-based summary. */
export default function IncidentDigest({ hours }: { hours: WindowHours }) {
  const [digest, setDigest] = useState<DigestResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      setDigest(await fetchDigest(hours));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not generate the digest');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 font-serif text-xl font-semibold text-savora-brown-800">
          <Sparkles className="h-5 w-5 text-violet-500" aria-hidden /> Incident digest
        </h2>
        <Button size="sm" variant="secondary" onClick={run} loading={busy}>
          {digest ? 'Refresh' : 'Generate'}
        </Button>
      </div>
      {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-600">{error}</p>}
      {!digest && !error && <p className="text-sm text-savora-brown-400">A short written summary of the selected window, with recommended actions.</p>}
      {digest && (
        <div className="space-y-3 text-sm">
          <div className="flex items-start justify-between gap-2">
            <p className="font-semibold text-savora-brown-800">{digest.headline}</p>
            {digest.meta.engine === 'ai' ? <AiBadge /> : <Badge variant="beige">Smart rules</Badge>}
          </div>
          <ul className="list-disc space-y-1 pl-5 text-savora-brown-600">
            {digest.bullets.map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
          <div>
            <p className="mb-1 text-xs font-semibold uppercase text-savora-brown-400">Recommended</p>
            <ul className="list-disc space-y-1 pl-5 text-savora-brown-600">
              {digest.recommendations.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </Card>
  );
}
