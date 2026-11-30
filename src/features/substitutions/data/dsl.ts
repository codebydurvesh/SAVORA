/**
 * Compact data DSL for the substitution graph. One line per node / edge keeps ~250 nodes and ~450 edges readable.
 *
 *   n(id, name, group, allergens, flags, roles, aliases, extra?)
 *       allergens  comma list of AllergenId ('milk,soy')            flags  letters, see FLAG_LETTERS
 *       roles      space list of Role                                aliases  '|' separated
 *       Derived automatically: M/S/E/D imply 'animal'; D adds allergen 'milk'; E adds allergen 'eggs'.
 *
 *   EdgeRow = [from, to, ratio, contexts 'BCRF', flavour 0-3, texture 0-3, confidence, note, opt?]
 *       opt: '<>' = also generate the reverse edge (ratio 1/r, confidence x 0.9)
 *            { per: '1 tbsp ground flaxseed + 3 tbsp water' } = explicit replacement for ONE unit of a counted original
 */
import type { AllergenId } from '@/lib/food';
import { ALLERGEN_IDS } from '@/lib/food';
import type { Context, EdgeSpec, Group, NodeFlag, NodeSpec, Role } from '../types';

export const FLAG_LETTERS: Record<string, NodeFlag> = {
  A: 'animal',
  M: 'meat',
  S: 'seafood',
  E: 'egg',
  D: 'dairy',
  H: 'honey',
  R: 'root',
  L: 'lowLactose',
  N: 'countable',
  X: 'composite',
};

const CONTEXT_LETTERS: Record<string, Context> = { B: 'baking', C: 'cooking', R: 'raw', F: 'frying' };

export interface NodeExtra {
  prep?: string;
  listName?: string;
  foodHint?: string;
  /** catalogue food used ONLY for nutrition / cost deltas when `foodHint` finds nothing (never for safety) */
  nutritionHint?: string;
  caution?: [AllergenId, string];
}

export function n(
  id: string,
  name: string,
  group: Group,
  allergens: string,
  flags: string,
  roles: string,
  aliases: string,
  extra: NodeExtra = {}
): NodeSpec {
  const flagSet = new Set<NodeFlag>();
  for (const ch of flags) {
    const f = FLAG_LETTERS[ch];
    if (!f) throw new Error(`substitutions data: unknown flag letter "${ch}" on node ${id}`);
    flagSet.add(f);
  }
  const allergenSet = new Set<AllergenId>();
  for (const a of allergens.split(',').map((s) => s.trim()).filter(Boolean)) {
    if (!(ALLERGEN_IDS as readonly string[]).includes(a)) throw new Error(`substitutions data: unknown allergen "${a}" on node ${id}`);
    allergenSet.add(a as AllergenId);
  }
  if (flagSet.has('meat') || flagSet.has('seafood') || flagSet.has('egg') || flagSet.has('dairy')) flagSet.add('animal');
  if (flagSet.has('dairy')) allergenSet.add('milk');
  if (flagSet.has('egg')) allergenSet.add('eggs');

  const node: NodeSpec = {
    id,
    name,
    group,
    aliases: aliases ? aliases.split('|').map((s) => s.trim()).filter(Boolean) : [],
    allergens: [...allergenSet],
    flags: [...flagSet],
    roles: roles.split(' ').filter(Boolean) as Role[],
    source: 'graph',
  };
  if (extra.prep) node.prep = extra.prep;
  if (extra.listName) node.listName = extra.listName;
  if (extra.foodHint !== undefined) node.foodHint = extra.foodHint;
  else if (flagSet.has('composite')) node.foodHint = '';
  if (extra.nutritionHint) node.nutritionHint = extra.nutritionHint;
  if (extra.caution) node.caution = { allergen: extra.caution[0], text: extra.caution[1] };
  return node;
}

export type EdgeOpt = '<>' | { per: string };
export type EdgeRow = [from: string, to: string, ratio: number, contexts: string, flavour: number, texture: number, confidence: number, note: string, opt?: EdgeOpt];

function parseContexts(letters: string, row: EdgeRow): Context[] {
  const out: Context[] = [];
  for (const ch of letters) {
    const c = CONTEXT_LETTERS[ch];
    if (!c) throw new Error(`substitutions data: unknown context letter "${ch}" in edge ${row[0]} -> ${row[1]}`);
    if (!out.includes(c)) out.push(c);
  }
  return out;
}

const round = (x: number, d = 3) => Math.round(x * 10 ** d) / 10 ** d;

/** Expand rows into directed edges (generating the reverse edge for rows marked '<>'). */
export function expandEdges(rows: EdgeRow[]): EdgeSpec[] {
  const out: EdgeSpec[] = [];
  for (const row of rows) {
    const [from, to, ratio, ctx, flavour, texture, confidence, note, opt] = row;
    const contexts = parseContexts(ctx, row);
    const edge: EdgeSpec = {
      from,
      to,
      ratio,
      contexts,
      flavour: flavour as EdgeSpec['flavour'],
      texture: texture as EdgeSpec['texture'],
      confidence,
      note,
    };
    if (opt && typeof opt === 'object') edge.per = opt.per;
    out.push(edge);
    if (opt === '<>') {
      out.push({
        ...edge,
        from: to,
        to: from,
        ratio: round(1 / ratio, 2),
        confidence: round(confidence * 0.9, 3),
      });
    }
  }
  return out;
}
