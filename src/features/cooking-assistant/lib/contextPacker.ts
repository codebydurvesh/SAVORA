/**
 * Priority-based context packing under a token budget (greedy knapsack by priority).
 *
 * Groq's free tier allows ~8k tokens/minute, so every chat request is packed to a fixed input budget. Blocks are admitted in
 * priority order (lowest number first): rules, profile, recipe header, current step, ingredients, neighbouring steps, retrieved
 * facts; a block that does not fit is shrunk (if it may be) or dropped. Conversation history is the lowest priority and is added
 * newest-first with whatever budget is left. The new user message is always included.
 *
 * Token estimate: ceil(chars / 4). Complexity: O(B log B + H) for B blocks and H history messages.
 */

export interface PackBlock {
  id: string;
  /** lower = more important */
  priority: number;
  text: string;
  /** always kept (even over budget) */
  mandatory?: boolean;
  /** may be truncated down to this many characters instead of being dropped */
  minChars?: number;
}

export interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

export const estimateTokens = (s: string): number => Math.ceil(s.length / 4);

function truncate(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const cut = text.slice(0, maxChars);
  const nl = cut.lastIndexOf('\n');
  return `${cut.slice(0, nl > maxChars * 0.5 ? nl : maxChars).trimEnd()}\n...`;
}

export interface PackResult {
  /** kept blocks in their ORIGINAL order (so the prompt reads naturally) */
  blocks: PackBlock[];
  messages: ChatTurn[];
  usedTokens: number;
  dropped: string[];
}

export function packContext(input: { blocks: PackBlock[]; history: ChatTurn[]; message: string; budgetTokens: number }): PackResult {
  const { blocks, history, message, budgetTokens } = input;
  const userTurn: ChatTurn = { role: 'user', content: message };
  let remaining = budgetTokens - estimateTokens(message);
  const dropped: string[] = [];
  const keep = new Map<string, PackBlock>();

  const byPriority = blocks.map((b, order) => ({ b, order })).sort((x, y) => x.b.priority - y.b.priority || x.order - y.order);
  for (const { b } of byPriority) {
    const cost = estimateTokens(b.text);
    if (b.mandatory || cost <= remaining) {
      keep.set(b.id, b);
      remaining -= cost;
    } else if (b.minChars !== undefined && remaining * 4 >= b.minChars) {
      const text = truncate(b.text, remaining * 4);
      keep.set(b.id, { ...b, text });
      remaining -= estimateTokens(text);
    } else {
      dropped.push(b.id);
    }
  }

  // history, newest first; stop at the first message that does not fit (never leave gaps in the middle)
  const kept: ChatTurn[] = [];
  for (let i = history.length - 1; i >= 0; i--) {
    const cost = estimateTokens(history[i].content);
    if (cost > remaining) {
      dropped.push(`history:${i}`);
      break;
    }
    kept.unshift(history[i]);
    remaining -= cost;
  }

  const ordered = blocks.filter((b) => keep.has(b.id)).map((b) => keep.get(b.id)!);
  return { blocks: ordered, messages: [...kept, userTurn], usedTokens: budgetTokens - remaining, dropped };
}
