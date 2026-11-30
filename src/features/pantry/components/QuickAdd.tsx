'use client';

import { AlertCircle, Info, Trash2, Wand2, X } from 'lucide-react';
import { useState } from 'react';
import { AiBadge, Badge, Button, Card, Textarea, useToast } from '@/components/ui';
import { ApiClientError } from '@/lib/client/api';
import { cn } from '@/lib/utils';
import { pantryApi } from '../client';
import { PANTRY_LOCATIONS, PANTRY_UNITS } from '../data/constants';
import { refreshPantry } from '../hooks/usePantry';
import { istDateString } from '../lib/freshness';
import type { ParseResult, ParsedRow } from '../types';

const EXAMPLE = '2 kg rice, 6 eggs, a bunch of spinach, 500ml milk';

const REASON_NOTE: Record<string, string> = {
  ai_unavailable: 'AI is unavailable right now, so we used smart rules. Please double-check the highlighted rows.',
  ai_rate_limited: 'AI is busy for a moment, so we used smart rules. Please double-check the highlighted rows.',
};

const fieldClass = 'input !px-3 !py-2 text-sm';

/** Natural-language quick add: type what you bought, review the parsed rows (editable, with predicted expiry), confirm. */
export default function QuickAdd() {
  const toast = useToast();
  const [text, setText] = useState('');
  const [useAi, setUseAi] = useState(true);
  const [parsing, setParsing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ParseResult | null>(null);
  const [rows, setRows] = useState<ParsedRow[]>([]);

  const parse = async () => {
    setParsing(true);
    setError(null);
    try {
      const r = await pantryApi.parse(text.trim(), useAi);
      setResult(r);
      setRows(r.rows);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not read that. Please try again.');
    } finally {
      setParsing(false);
    }
  };

  const patchRow = (key: string, patch: Partial<ParsedRow>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  /** Location / opened changed: ask the server to re-predict the date (unless the user typed their own). */
  const repredict = async (row: ParsedRow, change: Partial<Pick<ParsedRow, 'location' | 'opened'>>) => {
    const next = { ...row, ...change };
    patchRow(row.key, change);
    if (row.expirySource === 'manual') return;
    try {
      const p = await pantryApi.predict({ name: next.name, location: next.location, opened: next.opened, cooked: next.cooked });
      setRows((rs) =>
        rs.map((r) =>
          r.key === row.key && r.location === next.location && r.opened === next.opened && r.expirySource === 'predicted'
            ? { ...r, expiresAt: p.expiresAt, shelfLifeDays: p.shelfLifeDays, prediction: { confidence: p.confidence, basis: p.basis, baseDays: p.baseDays } }
            : r
        )
      );
    } catch {
      /* keep the previous estimate */
    }
  };

  const confirm = async () => {
    const items = rows
      .filter((r) => r.name.trim() && r.quantity > 0)
      .map((r) => ({
        name: r.name.trim(),
        quantity: r.quantity,
        unit: r.unit,
        unitGrams: r.unitGrams,
        location: r.location,
        category: r.category,
        opened: r.opened,
        cooked: r.cooked,
        price: r.price,
        ...(r.expirySource === 'manual' ? { expiresAt: r.expiresAt } : {}),
        source: (r.via === 'ai' ? 'ai_parse' : 'quick_add') as 'ai_parse' | 'quick_add',
      }));
    if (items.length === 0) return;
    setSaving(true);
    try {
      const res = await pantryApi.create(items);
      toast.success(`Added ${res.created.length} ${res.created.length === 1 ? 'item' : 'items'} to your pantry`);
      setText('');
      setResult(null);
      setRows([]);
      await refreshPantry();
    } catch (err) {
      toast.error('Could not add the items', err instanceof ApiClientError ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card className="mb-8">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-lg font-serif font-semibold text-savora-brown-800">
          <Wand2 className="h-5 w-5 text-savora-green-500" aria-hidden /> Quick add
        </h2>
        <button type="button" className="text-sm text-savora-green-600 hover:underline" onClick={() => setText(EXAMPLE)}>
          Try an example
        </button>
      </div>
      <Textarea
        aria-label="What did you buy?"
        value={text}
        rows={2}
        maxLength={600}
        placeholder={`Type what you bought, e.g. ${EXAMPLE}`}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && text.trim() && !parsing) void parse();
        }}
      />
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <label className="flex cursor-pointer items-center gap-2 text-sm text-savora-brown-600">
          <input type="checkbox" checked={useAi} onChange={(e) => setUseAi(e.target.checked)} className="h-4 w-4 accent-savora-green-500" />
          Let AI help with messy text
        </label>
        <Button onClick={parse} loading={parsing} disabled={!text.trim()} leftIcon={<Wand2 className="h-4 w-4" />}>
          Read my list
        </Button>
      </div>
      {error && (
        <p role="alert" className="mt-3 flex items-center gap-2 text-sm text-red-600">
          <AlertCircle className="h-4 w-4" aria-hidden /> {error}
        </p>
      )}

      {result && (
        <div className="mt-6 border-t border-savora-beige-200 pt-5">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <h3 className="font-serif text-lg font-semibold text-savora-brown-800">Check and confirm</h3>
            {result.meta.engine === 'ai' ? <AiBadge /> : <Badge variant="beige">Smart rules</Badge>}
            {result.meta.engine === 'ai' && <span className="text-xs text-savora-brown-500">AI helped with {result.meta.aiRows} {result.meta.aiRows === 1 ? 'row' : 'rows'}</span>}
          </div>
          {result.meta.fallbackReason && REASON_NOTE[result.meta.fallbackReason] && (
            <p className="mb-3 flex items-start gap-2 rounded-xl bg-savora-beige-100 p-3 text-sm text-savora-brown-600">
              <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> {REASON_NOTE[result.meta.fallbackReason]}
            </p>
          )}
          {result.unparsed.length > 0 && (
            <p className="mb-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-800">
              We could not read: {result.unparsed.map((u) => `"${u}"`).join(', ')}. Add those with the + Add item button.
            </p>
          )}

          {rows.length === 0 ? (
            <p className="py-4 text-center text-savora-brown-500">We could not find any food items in that. Try something like &ldquo;{EXAMPLE}&rdquo;.</p>
          ) : (
            <>
              <div className="hidden grid-cols-[1.6fr_.8fr_.8fr_1fr_1.3fr_auto_auto] gap-2 px-1 pb-1 text-xs font-medium uppercase tracking-wide text-savora-brown-400 md:grid">
                <span>Item</span>
                <span>Amount</span>
                <span>Unit</span>
                <span>Kept in</span>
                <span>Expires (estimate)</span>
                <span>Opened</span>
                <span className="w-8" />
              </div>
              <ul className="space-y-3">
                {rows.map((row) => (
                  <li
                    key={row.key}
                    className={cn(
                      'grid grid-cols-2 items-center gap-2 rounded-xl border p-3 md:grid-cols-[1.6fr_.8fr_.8fr_1fr_1.3fr_auto_auto] md:border-0 md:p-1',
                      row.confidence === 'low' ? 'border-amber-300 bg-amber-50/70 md:rounded-xl md:border md:p-2' : 'border-savora-beige-200'
                    )}
                  >
                    <input
                      aria-label="Item name"
                      className={cn(fieldClass, 'col-span-2 md:col-span-1')}
                      value={row.name}
                      maxLength={60}
                      onChange={(e) => patchRow(row.key, { name: e.target.value })}
                    />
                    <input
                      aria-label="Amount"
                      type="number"
                      min={0}
                      step="any"
                      className={fieldClass}
                      value={row.quantity}
                      onChange={(e) => patchRow(row.key, { quantity: Number(e.target.value) })}
                    />
                    <select aria-label="Unit" className={fieldClass} value={row.unit} onChange={(e) => patchRow(row.key, { unit: e.target.value as ParsedRow['unit'] })}>
                      {PANTRY_UNITS.map((u) => (
                        <option key={u} value={u}>
                          {u}
                        </option>
                      ))}
                    </select>
                    <select aria-label="Kept in" className={fieldClass} value={row.location} onChange={(e) => void repredict(row, { location: e.target.value as ParsedRow['location'] })}>
                      {PANTRY_LOCATIONS.map((l) => (
                        <option key={l} value={l}>
                          {l[0].toUpperCase() + l.slice(1)}
                        </option>
                      ))}
                    </select>
                    <div className="col-span-2 md:col-span-1">
                      <input
                        aria-label="Expiry date"
                        type="date"
                        className={fieldClass}
                        value={istDateString(new Date(row.expiresAt))}
                        onChange={(e) => e.target.value && patchRow(row.key, { expiresAt: new Date(`${e.target.value}T12:00:00+05:30`).toISOString(), expirySource: 'manual' })}
                      />
                      <p className="mt-0.5 text-[11px] text-savora-brown-400" title="Estimated from typical shelf life. Check smell and appearance.">
                        {row.expirySource === 'manual' ? 'Your date' : `Predicted · ${row.prediction.confidence} confidence`}
                      </p>
                    </div>
                    <label className="flex items-center gap-2 text-sm text-savora-brown-600 md:justify-center">
                      <input type="checkbox" className="h-4 w-4 accent-savora-green-500" checked={row.opened} onChange={(e) => void repredict(row, { opened: e.target.checked })} />
                      <span className="md:sr-only">Opened</span>
                    </label>
                    <button type="button" aria-label={`Remove ${row.name}`} onClick={() => setRows((rs) => rs.filter((r) => r.key !== row.key))} className="justify-self-end rounded-lg p-2 text-savora-brown-400 hover:bg-red-50 hover:text-red-600">
                      <X className="h-4 w-4" />
                    </button>
                    {row.warnings.length > 0 && <p className="col-span-2 text-xs text-amber-800 md:col-span-full md:pl-1">{row.warnings.join(' ')}</p>}
                  </li>
                ))}
              </ul>
              <div className="mt-4 flex flex-wrap justify-end gap-2">
                <Button
                  variant="ghost"
                  onClick={() => {
                    setResult(null);
                    setRows([]);
                  }}
                  leftIcon={<Trash2 className="h-4 w-4" />}
                >
                  Clear
                </Button>
                <Button onClick={confirm} loading={saving} disabled={rows.length === 0}>
                  Add {rows.length} {rows.length === 1 ? 'item' : 'items'}
                </Button>
              </div>
            </>
          )}
        </div>
      )}
    </Card>
  );
}
