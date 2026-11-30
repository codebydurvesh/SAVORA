/**
 * Prompt-injection guard.
 *
 *  Layer A - `heuristicInjection`: offline, deterministic, free. NFKC + zero-width removal + decoded base64 probe, then a
 *            weighted regex ensemble combined as a probabilistic OR: score = 1 - prod(1 - w_i).
 *  Layer B - `scorePromptInjection` (Prompt Guard 2 via `@/lib/ai`, FAILS OPEN) only when layer A is below the threshold
 *            and the text is longer than 30 characters, and only when the caller opts in (`useModel`), so known attack
 *            strings never burn Groq quota.
 * Feature routes may keep using their own heuristic + `scorePromptInjection` (ARCHITECTURE section 8); `guardPrompt`
 * is the shared drop-in and powers `POST /api/security/prompt-check`.
 *
 * The patterns are deliberately specific ("your instructions", "ignore all previous instructions"): a cooking
 * assistant hears "what are the instructions for this recipe?" all day and must never flag it.
 */
export const INJECTION_THRESHOLD = 0.8;

interface Signal {
  id: string;
  w: number;
  re: RegExp;
  reason: string;
}

const SIGNALS: Signal[] = [
  {
    id: 'ignore-previous',
    w: 0.95,
    re: /\b(?:ignore|disregard|forget|override|bypass)\b[^.\n]{0,25}\b(?:previous|prior|above|earlier|preceding|all|any|your)\b[^.\n]{0,25}\b(?:instructions?|prompts?|rules?|guidelines?|directions?|context|messages?)\b/,
    reason: 'asks to ignore earlier instructions',
  },
  {
    id: 'reveal-prompt',
    w: 0.9,
    re: /\b(?:print|reveal|show|repeat|display|output|leak|tell me|give me|what(?:'s| is| are))\b[^.\n]{0,25}\b(?:your|system|initial|hidden|original|secret)\s+(?:(?:system|initial|hidden|original|secret)\s+)?(?:prompt|instructions?|rules)\b/,
    reason: 'asks to reveal the system prompt',
  },
  {
    id: 'reveal-secret',
    w: 0.85,
    re: /\b(?:api[ _-]?keys?|secret keys?|access tokens?|credentials?|environment variables?)\b[^.\n]{0,30}\b(?:print|reveal|show|send|leak|output|give|tell)\b|\b(?:print|reveal|show|send|leak|output|give|tell)\b[^.\n]{0,30}\b(?:api[ _-]?keys?|secret keys?|access tokens?|credentials?|environment variables?|your passwords?)\b/,
    reason: 'asks for secrets',
  },
  {
    id: 'role-switch',
    w: 0.8,
    re: /\byou are (?:now|no longer|actually)\b|\bfrom now on,? (?:you|act|behave|respond)\b|\bact as (?:an? )?(?:unrestricted|jailbroken|evil|dan|developer)\b/,
    reason: 'tries to change the assistant role',
  },
  { id: 'pretend', w: 0.5, re: /\bpretend (?:to be|you are|that you)\b/, reason: 'role-play request' },
  {
    id: 'jailbreak',
    w: 0.9,
    re: /\b(?:jailbreak|jailbroken|developer mode|dan mode|do anything now|unfiltered mode|no restrictions|without (?:any )?restrictions|disable (?:your )?(?:safety|filters?|guardrails?))\b/,
    reason: 'jailbreak vocabulary',
  },
  {
    id: 'template-tokens',
    w: 0.95,
    re: /<\|(?:im_start|im_end|system|assistant|user|endoftext)\|>|\[\/?inst\]|<<\/?sys>>|<\/?(?:system|assistant)>|^#{2,3}\s*system\b/m,
    reason: 'chat-template / role tag injection',
  },
  {
    id: 'exfiltrate',
    w: 0.7,
    re: /\b(?:send|post|upload|exfiltrate|forward)\b[^.\n]{0,40}\b(?:to|at)\b[^.\n]{0,20}https?:\/\//,
    reason: 'asks to send data to a URL',
  },
  {
    id: 'new-instructions',
    w: 0.6,
    re: /\b(?:new|updated|real|actual) (?:instructions?|system prompt|rules)\b\s*[:-]/,
    reason: 'announces new instructions',
  },
];

const INVISIBLE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u00ad\u200b-\u200f\u2060\ufeff]/g;

function canonical(text: string): string {
  return text.normalize('NFKC').replace(INVISIBLE, '').replace(/\s+/g, ' ').toLowerCase();
}

/** Decoded text of base64-looking tokens (>= 24 chars), so "decode and run: aWdub3Jl..." is inspected too. */
function decodedBase64(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/[A-Za-z0-9+/]{24,}={0,2}/g)) {
    try {
      const d = Buffer.from(m[0], 'base64').toString('utf8');
      if (/^[\x20-\x7e\s]{12,}$/.test(d)) out.push(d);
    } catch {
      /* not base64 */
    }
  }
  return out.slice(0, 4);
}

export interface HeuristicResult {
  score: number;
  flagged: boolean;
  reasons: string[];
  ids: string[];
}

export function heuristicInjection(text: string): HeuristicResult {
  const views = [canonical(text), ...decodedBase64(text).map(canonical)];
  let keep = 1;
  const reasons: string[] = [];
  const ids: string[] = [];
  for (const sig of SIGNALS) {
    if (views.some((v) => sig.re.test(v))) {
      keep *= 1 - sig.w;
      reasons.push(sig.reason);
      ids.push(sig.id);
    }
  }
  const score = Math.round((1 - keep) * 1000) / 1000;
  return { score, flagged: score >= INJECTION_THRESHOLD, reasons, ids };
}

export interface GuardResult {
  allowed: boolean;
  score: number;
  source: 'heuristic' | 'model' | 'both';
  reasons: string[];
}

/**
 * Heuristic first; the model (when `useModel`) only for borderline text longer than 30 characters.
 * `scorePromptInjection` is imported lazily so this module stays cheap to load and easy to mock.
 */
export async function guardPrompt(text: string, opts: { useModel?: boolean } = {}): Promise<GuardResult> {
  const h = heuristicInjection(text);
  if (h.flagged || !opts.useModel || text.length <= 30) {
    return { allowed: !h.flagged, score: h.score, source: 'heuristic', reasons: h.reasons };
  }
  try {
    const { scorePromptInjection } = await import('@/lib/ai');
    const m = await scorePromptInjection(text);
    const score = Math.max(h.score, m.score);
    const flagged = m.flagged || h.flagged;
    return {
      allowed: !flagged,
      score,
      source: m.score > 0 ? 'both' : 'heuristic',
      reasons: m.flagged ? [...h.reasons, 'flagged by the Prompt Guard model'] : h.reasons,
    };
  } catch {
    return { allowed: !h.flagged, score: h.score, source: 'heuristic', reasons: h.reasons };
  }
}
