'use client';

import { motion } from 'framer-motion';
import { AlertTriangle, History, ScanLine, ShieldCheck, ShieldX, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import useSWR from 'swr';
import { Badge, Button, Card, EmptyState, Select, Spinner, Textarea, useToast } from '@/components/ui';
import { ApiClientError } from '@/lib/client/api';
import { cn } from '@/lib/utils';
import { deleteScan, getScanText, listScans, scanLabel } from '../client';
import { ALLERGEN_META, DIET_META, DIET_ORDER } from '../data/allergen-meta';
import { SAMPLE_LABELS } from '../data/sample-labels';
import { highlightSegments } from '../lib/label-parser';
import type { ScanFinding, ScanResult, ScanSummary } from '../types';
import { AllergenIcon, Disclaimer, EngineBadge, LayerChip, LevelBadge } from './ui';

const MIN_CHARS = 20;
const GROUPS: { levels: ScanFinding['level'][]; title: string }[] = [
  { levels: ['certain', 'likely'], title: 'Contains' },
  { levels: ['possible'], title: 'Possibly contains' },
  { levels: ['trace'], title: 'May contain traces (cross-contact)' },
];

const VERDICT_UI = {
  unsafe: { label: 'Not safe for you', cls: 'border-red-200 bg-red-50 text-red-800', Icon: ShieldX },
  caution: { label: 'Check before you eat', cls: 'border-amber-200 bg-amber-50 text-amber-900', Icon: AlertTriangle },
  safe: { label: 'Nothing in your profile detected', cls: 'border-savora-green-200 bg-savora-green-50 text-savora-green-800', Icon: ShieldCheck },
  unknown: { label: 'Set your profile for a personal verdict', cls: 'border-savora-beige-300 bg-white text-savora-brown-700', Icon: ShieldCheck },
} as const;

function FindingCard({ f }: { f: ScanFinding }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="rounded-xl border border-savora-beige-200 bg-white p-3">
      <div className="flex flex-wrap items-center gap-2">
        <AllergenIcon id={f.allergen} className="text-xl" />
        <span className="font-medium text-savora-brown-800">{ALLERGEN_META[f.allergen].label}</span>
        <LevelBadge level={f.level} confidence={f.confidence} />
        {f.source !== 'rules' && <Badge variant="violet">{f.source === 'ai' ? 'AI only: verify on pack' : 'Rules + AI agree'}</Badge>}
        <LayerChip layer={f.evidence[0]?.layer ?? 'catalog'} />
      </div>
      <p className="mt-1 text-sm text-savora-brown-600">{f.reason}</p>
      {f.ingredients.length > 0 && <p className="mt-0.5 text-xs text-savora-brown-400">Seen in: {f.ingredients.join(', ')}</p>}
      {f.evidence.length > 1 && (
        <>
          <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="mt-1 text-xs font-medium text-savora-green-700 hover:underline">
            {open ? 'Hide' : 'Why?'} ({f.evidence.length} signals)
          </button>
          {open && (
            <ul className="mt-1 space-y-1">
              {f.evidence.map((e, i) => (
                <li key={i} className="flex flex-wrap items-center gap-2 text-xs text-savora-brown-600">
                  <LayerChip layer={e.layer} /> {e.reason} ({Math.round(e.confidence * 100)}%)
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </li>
  );
}

function Result({ result }: { result: ScanResult }) {
  const needles = useMemo(() => result.allergens.flatMap((f) => f.evidence.map((e) => e.matched)), [result]);
  const v = result.personal ? VERDICT_UI[result.personal.verdict] : null;
  const riskCls = { none: 'text-savora-green-700', low: 'text-savora-brown-600', medium: 'text-amber-700', high: 'text-red-700' }[result.risk];
  return (
    <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="space-y-5" role="status" aria-live="polite">
      <div className="grid gap-4 lg:grid-cols-2">
        <div className={cn('rounded-2xl border p-4', v?.cls ?? VERDICT_UI.unknown.cls)}>
          <div className="flex items-center gap-2 font-semibold">
            {v ? <v.Icon className="h-5 w-5" aria-hidden /> : <ShieldCheck className="h-5 w-5" aria-hidden />}
            {v?.label ?? 'Scan result'}
          </div>
          {result.personal?.matches.map((m) => (
            <p key={m} className="mt-1 text-sm">
              {m}
            </p>
          ))}
          <p className="mt-2 flex flex-wrap items-center gap-2 text-sm">
            Allergen risk: <strong className={riskCls}>{result.risk.toUpperCase()}</strong> <EngineBadge engine={result.meta.engine} />
          </p>
          {result.meta.engine === 'rules' && result.meta.aiSkippedBecause === 'ai_unavailable' && <p className="mt-1 text-xs">AI second opinion is unavailable right now, so this is the rule-based result.</p>}
          {result.meta.engine === 'rules' && result.meta.aiSkippedBecause === 'ai_not_configured' && <p className="mt-1 text-xs">AI is not configured on this server, so this is the rule-based result.</p>}
          {result.meta.engine === 'rules' && result.meta.aiSkippedBecause === 'rules_confident' && <p className="mt-1 text-xs">The rules understood this label, so no AI call was needed. Tick &ldquo;Deep scan&rdquo; for an AI second opinion.</p>}
        </div>
        <div className="rounded-2xl border border-savora-beige-200 bg-white p-4">
          <h4 className="mb-2 text-sm font-semibold text-savora-brown-700">Diets</h4>
          <ul className="flex flex-wrap gap-1.5">
            {DIET_ORDER.filter((d) => result.diets[d]).map((d) => {
              const x = result.diets[d]!;
              return (
                <li key={d} title={x.reasons.join('; ') || 'No conflicts found'} className={cn('inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium', x.compliant ? 'bg-savora-green-50 text-savora-green-700' : 'bg-red-50 text-red-700')}>
                  {DIET_META[d].label} <span aria-label={x.compliant ? 'compatible' : 'not compatible'}>{x.compliant ? '[ok]' : '[x]'}</span>
                </li>
              );
            })}
          </ul>
          <p className="mt-2 text-xs text-savora-brown-400">Hover a chip for the reason. Macro diets need quantities, so labels are only checked against rule-based diets.</p>
        </div>
      </div>

      {result.allergens.length === 0 ? (
        <p className="rounded-xl bg-savora-beige-50 p-3 text-sm text-savora-brown-600">No allergen detected. That is not the same as allergen-free: always read the pack.</p>
      ) : (
        GROUPS.map((g) => {
          const items = result.allergens.filter((f) => g.levels.includes(f.level));
          if (items.length === 0) return null;
          return (
            <section key={g.title}>
              <h4 className="mb-2 text-sm font-semibold text-savora-brown-700">{g.title}</h4>
              <ul className="space-y-2">
                {items.map((f) => (
                  <FindingCard key={f.allergen} f={f} />
                ))}
              </ul>
            </section>
          );
        })
      )}

      <section>
        <h4 className="mb-2 text-sm font-semibold text-savora-brown-700">Ingredient list ({result.items.length})</h4>
        <ul className="flex flex-wrap gap-1.5 text-sm">
          {result.items.map((it, i) => (
            <li key={i} className="rounded-lg bg-savora-beige-50 px-2 py-1 text-savora-brown-700">
              {highlightSegments(it.text, needles).map((s, j) => (s.hit ? <mark key={j} className="rounded bg-amber-200/70 px-0.5">{s.text}</mark> : <span key={j}>{s.text}</span>))}
              {it.parent && <span className="ml-1 text-[11px] text-savora-brown-400">in {it.parent}</span>}
            </li>
          ))}
        </ul>
      </section>

      {result.additives.length > 0 && (
        <section>
          <h4 className="mb-2 text-sm font-semibold text-savora-brown-700">Additives (E-numbers)</h4>
          <ul className="divide-y divide-savora-beige-200 rounded-xl border border-savora-beige-200 bg-white text-sm">
            {result.additives.map((a) => (
              <li key={a.code} className="flex flex-wrap gap-x-3 px-3 py-2">
                <span className="font-semibold text-savora-brown-800">{a.code}</span>
                <span className="text-savora-brown-700">{a.name}</span>
                <span className="text-savora-brown-500">{a.note}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {result.unrecognized.length > 0 && (
        <p className="text-sm text-savora-brown-500">
          <strong>Could not classify:</strong> {result.unrecognized.join(', ')}. These are not treated as safe.
        </p>
      )}
    </motion.div>
  );
}

function History_({ onLoad }: { onLoad: (id: string) => void }) {
  const { data, error, isLoading, mutate } = useSWR<ScanSummary[]>('dietary-scans', listScans, { revalidateOnFocus: false });
  const toast = useToast();
  if (isLoading) return <Spinner size="sm" />;
  if (error) return <p className="text-sm text-red-600">Could not load your scan history.</p>;
  if (!data || data.length === 0) return <p className="text-sm text-savora-brown-500">Your scans will appear here.</p>;
  const remove = async (id: string) => {
    try {
      await deleteScan(id);
      await mutate();
    } catch {
      toast.error('Could not delete that scan');
    }
  };
  return (
    <ul className="divide-y divide-savora-beige-200">
      {data.map((s) => (
        <li key={s._id} className="flex items-center gap-3 py-2">
          <button type="button" onClick={() => onLoad(s._id)} className="min-w-0 flex-1 text-left">
            <span className="block truncate text-sm text-savora-brown-700">{s.preview}</span>
            <span className="mt-0.5 flex flex-wrap items-center gap-1 text-xs text-savora-brown-400">
              {s.allergens.slice(0, 5).map((a) => (
                <AllergenIcon key={a.id} id={a.id} />
              ))}
              <span>{new Date(s.updatedAt).toLocaleDateString('en-IN')}</span>
              <EngineBadge engine={s.engine} />
            </span>
          </button>
          <button type="button" onClick={() => remove(s._id)} aria-label="Delete this scan" className="rounded-lg p-2 text-savora-brown-400 hover:bg-red-50 hover:text-red-600">
            <Trash2 className="h-4 w-4" aria-hidden />
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Paste a packaged-food label: allergens with confidence and explanations, E-numbers, diet matrix and a personal verdict. */
export default function LabelScannerTab() {
  const [text, setText] = useState('');
  const [deep, setDeep] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ScanResult | null>(null);
  const { mutate } = useSWR('dietary-scans', listScans, { revalidateOnFocus: false });

  const run = async (value = text) => {
    setBusy(true);
    setError(null);
    try {
      const r = await scanLabel(value, deep);
      setResult(r);
      void mutate();
    } catch (err) {
      setResult(null);
      setError(err instanceof ApiClientError ? err.message : 'The scan failed. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const loadHistory = async (id: string) => {
    try {
      const { text: saved } = await getScanText(id);
      setText(saved);
      await run(saved);
    } catch {
      setError('Could not open that scan.');
    }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
      <div className="space-y-5">
        <Card className="space-y-4">
          <Textarea
            label="Paste the ingredient label"
            value={text}
            onChange={(e) => setText(e.target.value.slice(0, 4000))}
            rows={6}
            placeholder="Ingredients: Wheat flour, sugar, milk solids, emulsifier (E322)... May contain traces of nuts."
            hint={`${text.length}/4000 characters. Include the allergy advice if there is one.`}
          />
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-48">
              <Select
                label="Try a sample"
                value=""
                onChange={(e) => {
                  const s = SAMPLE_LABELS.find((x) => x.id === e.target.value);
                  if (s) {
                    setText(s.text);
                    setResult(null);
                  }
                }}
                placeholder="Choose..."
                options={SAMPLE_LABELS.map((s) => ({ value: s.id, label: s.title }))}
              />
            </div>
            <label className="flex items-center gap-2 pb-3 text-sm text-savora-brown-600" title="Also ask the AI for a second opinion (rules always run)">
              <input type="checkbox" checked={deep} onChange={(e) => setDeep(e.target.checked)} className="h-4 w-4 accent-savora-green-600" />
              Deep scan (AI second opinion)
            </label>
            <Button className="ml-auto" onClick={() => run()} loading={busy} disabled={text.trim().length < MIN_CHARS} leftIcon={<ScanLine className="h-4 w-4" aria-hidden />}>
              Scan label
            </Button>
          </div>
          {text.trim().length > 0 && text.trim().length < MIN_CHARS && <p className="text-xs text-savora-brown-400">Paste at least {MIN_CHARS} characters.</p>}
        </Card>

        {error && (
          <Card className="border border-red-200 !bg-red-50" role="alert">
            <p className="text-sm text-red-700">{error}</p>
          </Card>
        )}
        {busy && !result && (
          <div className="flex justify-center py-8">
            <Spinner label="Scanning label" />
          </div>
        )}
        {result ? (
          <Card>
            <Result result={result} />
          </Card>
        ) : (
          !busy &&
          !error && (
            <Card>
              <EmptyState icon={ScanLine} title="Scan a packaged food" description="Paste an ingredient label to find hidden allergens (casein, lecithin, maida), E-numbers and cross-contact warnings, and see if it fits your diet." />
            </Card>
          )
        )}
        <Disclaimer />
      </div>

      <aside aria-label="Scan history">
        <Card>
          <h3 className="mb-3 flex items-center gap-2 font-serif text-lg font-semibold text-savora-brown-800">
            <History className="h-4 w-4 text-savora-green-600" aria-hidden /> Recent scans
          </h3>
          <History_ onLoad={loadHistory} />
        </Card>
      </aside>
    </div>
  );
}
