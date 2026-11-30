'use client';

import { FlaskConical } from 'lucide-react';
import { useState } from 'react';
import { Badge, Button, Card, Select } from '@/components/ui';
import { inspectText } from '../client';
import type { InspectResponse } from '../types';

const EXAMPLES: { label: string; text: string }[] = [
  { label: 'NoSQL operator', text: '{"email":{"$ne":null},"password":{"$ne":null}}' },
  { label: 'SQL injection', text: "' OR '1'='1' --" },
  { label: 'XSS', text: '<img src=x onerror=alert(1)>' },
  { label: 'Path traversal', text: '../../etc/passwd' },
  { label: 'Command injection', text: '; cat /etc/passwd' },
  { label: 'Benign recipe text', text: "Select the ripest tomatoes, salt & pepper, don't drop the heat" },
];

/** WAF playground: dry-run any string through the signature engine. Nothing is logged or blocked. */
export default function WafPlayground() {
  const [text, setText] = useState(EXAMPLES[1].text);
  const [profile, setProfile] = useState<'strict' | 'standard'>('strict');
  const [result, setResult] = useState<InspectResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      setResult(await inspectText(text, profile));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Inspection failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <h2 className="mb-1 flex items-center gap-2 font-serif text-xl font-semibold text-savora-brown-800">
        <FlaskConical className="h-5 w-5 text-savora-green-500" aria-hidden /> WAF playground
      </h2>
      <p className="mb-3 text-xs text-savora-brown-500">Dry run: paste any string to see which signatures fire. Nothing is stored or blocked.</p>
      <div className="mb-2 flex flex-wrap gap-1.5">
        {EXAMPLES.map((e) => (
          <button
            key={e.label}
            type="button"
            onClick={() => setText(e.text)}
            className="rounded-full bg-savora-beige-100 px-3 py-1 text-xs text-savora-brown-700 hover:bg-savora-beige-200"
          >
            {e.label}
          </button>
        ))}
      </div>
      <textarea
        aria-label="Text to inspect"
        value={text}
        onChange={(e) => setText(e.target.value)}
        maxLength={2000}
        rows={3}
        className="input font-mono text-xs"
      />
      <div className="mt-2 flex items-center gap-3">
        <div className="w-40">
          <Select
            aria-label="Profile"
            value={profile}
            onChange={(e) => setProfile(e.target.value as 'strict' | 'standard')}
            options={[
              { value: 'strict', label: 'Strict (auth)' },
              { value: 'standard', label: 'Standard' },
            ]}
          />
        </div>
        <Button onClick={run} loading={busy} size="sm">
          Inspect
        </Button>
      </div>
      {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
      {result && (
        <div className="mt-3 rounded-xl border border-savora-beige-200 p-3 text-sm" data-testid="waf-result">
          <div className="mb-2 flex items-center gap-2">
            <Badge variant={result.blocked ? 'red' : 'green'}>{result.blocked ? 'BLOCKED' : 'ALLOWED'}</Badge>
            <span className="text-savora-brown-600">
              score {result.score} / threshold {result.threshold}
            </span>
          </div>
          {result.matches.length === 0 ? (
            <p className="text-xs text-savora-brown-400">No signature matched.</p>
          ) : (
            <ul className="space-y-1 text-xs">
              {result.matches.map((m) => (
                <li key={m.id} className="flex justify-between gap-2">
                  <span>
                    <span className="font-mono font-semibold">{m.id}</span> {m.desc}
                  </span>
                  <span className="shrink-0 text-savora-brown-400">
                    {m.owasp} - weight {m.weight}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Card>
  );
}
