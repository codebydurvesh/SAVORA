'use client';

import { Sparkles } from 'lucide-react';
import { useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { postExplain } from '../client';
import type { Context, ExplainItem } from '../types';
import { Button, EngineBadge } from './ui';

/**
 * "Why it works": the rule-based sentence is always shown; a logged-in user can ask for a deeper food-science
 * explanation (one batched AI call, cached per pair on the server).
 */
export default function WhyPanel({ from, to, why, context }: { from: string; to: string; why: string; context?: Context }) {
  const { user } = useAuth();
  const [item, setItem] = useState<ExplainItem | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function explain() {
    setLoading(true);
    setError(null);
    try {
      const res = await postExplain([{ from, to, context }]);
      setItem(res.items[0] ?? null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load the explanation');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="rounded-xl bg-savora-beige-100 p-3 text-sm text-savora-brown-600">
      <p>{item?.why ?? why}</p>
      {item && item.science.length > 0 && (
        <ul className="mt-2 list-disc space-y-1 pl-5 text-savora-brown-500">
          {item.science.map((s, i) => (
            <li key={i}>{s}</li>
          ))}
        </ul>
      )}
      {item && item.tips.length > 0 && (
        <p className="mt-2 text-savora-green-700">
          <strong className="font-medium">Tip:</strong> {item.tips.join(' ')}
        </p>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {item && <EngineBadge engine={item.engine === 'ai' ? 'ai' : 'rules'} />}
        {!item && user && (
          <Button size="sm" variant="ghost" onClick={explain} loading={loading} leftIcon={<Sparkles className="h-4 w-4" aria-hidden />}>
            Explain the science
          </Button>
        )}
        {!item && !user && <span className="text-xs text-savora-brown-400">Log in for a deeper AI explanation</span>}
        {error && (
          <span role="alert" className="text-xs text-red-600">
            {error}
          </span>
        )}
      </div>
    </div>
  );
}
