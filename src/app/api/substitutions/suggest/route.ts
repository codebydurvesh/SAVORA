import { apiHandler, parseQuery } from '@/lib/api';
import { searchFoods } from '@/lib/food';
import { hasSubstitutes, resolveNode, searchNodes } from '@/features/substitutions/lib/graph';
import { suggestAutocompleteSchema } from '@/features/substitutions/lib/schemas';
import type { SuggestItem } from '@/features/substitutions/types';

export const runtime = 'nodejs';

/** GET /api/substitutions/suggest?q=but - autocomplete: graph nodes first, then catalogue foods the graph does not cover. */
export const GET = apiHandler(
  async (req) => {
    const { q } = parseQuery(req, suggestAutocompleteSchema);
    const items: SuggestItem[] = [];
    const seen = new Set<string>();
    for (const n of searchNodes(q, 8)) {
      seen.add(n.id);
      items.push({ name: n.name, kind: 'node', id: n.id, group: n.group, hasSubstitutes: hasSubstitutes(n.id) });
    }
    for (const f of searchFoods(q, 6)) {
      if (items.length >= 8) break;
      const node = resolveNode(f.name);
      if (node && seen.has(node.id)) continue;
      if (node) seen.add(node.id);
      items.push({
        name: f.name,
        kind: node ? 'node' : 'food',
        id: node ? node.id : f.id,
        group: node?.group,
        hasSubstitutes: node ? hasSubstitutes(node.id) : false,
      });
    }
    return { items };
  },
  { auth: 'none', rateLimit: { key: 'subs:suggest', limit: 120, windowSec: 60 } }
);
