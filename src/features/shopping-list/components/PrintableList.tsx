import { formatCurrency } from '@/lib/utils';
import { groupByAisle } from '../lib/aisles';
import { describeBuy } from '../lib/exporters';
import type { ShoppingListDTO } from '../types';

/** Static print stylesheet: only `#sl-print` is visible when printing (no shared CSS file needs to change). */
const PRINT_CSS = '@media print { body * { visibility: hidden !important; } #sl-print, #sl-print * { visibility: visible !important; } #sl-print { position: absolute; left: 0; top: 0; width: 100%; padding: 24px; } }';

/** Print-friendly view of a list: hidden on screen, the only thing shown by `window.print()`. */
export default function PrintableList({ list }: { list: ShoppingListDTO }) {
  const groups = groupByAisle(list.items).filter((g) => g.kind !== 'pantry');
  return (
    <>
      <style>{PRINT_CSS}</style>
      <div id="sl-print" className="hidden print:block" aria-hidden>
        <h1 style={{ fontSize: 22, marginBottom: 4 }}>{list.name}</h1>
        <p style={{ marginBottom: 16, fontSize: 12 }}>
          SAVORA shopping list · estimated {formatCurrency(list.totals.estimatedCost)} · {list.totals.itemCount} items
        </p>
        {groups.map((g) => (
          <section key={g.label} style={{ marginBottom: 14, breakInside: 'avoid' }}>
            <h2 style={{ fontSize: 14, fontWeight: 700, borderBottom: '1px solid #999', marginBottom: 4 }}>{g.label}</h2>
            <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
              {g.items.map((i) => (
                <li key={i._id} style={{ fontSize: 13, padding: '2px 0' }}>
                  {i.checked ? '☑' : '☐'} {i.name} <span style={{ color: '#555' }}>- {describeBuy(i)}</span>
                  {i.notes ? <em> ({i.notes})</em> : null}
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </>
  );
}
