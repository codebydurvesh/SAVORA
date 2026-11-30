import { ApiError, apiHandler, getClientIp, parseBody } from '@/lib/api';
import { scorePromptInjection } from '@/lib/ai';
import { logSecurityEvent } from '@/lib/security/audit';
import { aiSubstitutes } from '@/features/substitutions/lib/aiSuggest';
import { aiBodySchema } from '@/features/substitutions/lib/schemas';
import { constraintsFor, loadCaller, loadCommunity } from '@/features/substitutions/lib/service';
import { getGraph, resolveNode } from '@/features/substitutions/lib/graph';
import type { SubstituteMeta } from '@/features/substitutions/types';

export const runtime = 'nodejs';
export const maxDuration = 60;

/**
 * POST /api/substitutions/ai - substitutes for an ingredient the graph does not cover (login required).
 * Free text is validated (<= 60 chars, restricted charset) and screened for prompt injection; the AI output is
 * re-verified by the deterministic safety layer. Falls back to same-food-family graph nodes when AI is unavailable.
 */
export const POST = apiHandler(
  async (req, { user }) => {
    const started = Date.now();
    const body = await parseBody(req, aiBodySchema);

    if (body.ingredient.length > 30) {
      const guard = await scorePromptInjection(body.ingredient);
      if (guard.flagged) {
        await logSecurityEvent({
          type: 'prompt_injection',
          severity: 'medium',
          ip: getClientIp(req),
          path: '/api/substitutions/ai',
          payload: body.ingredient.slice(0, 120),
          blocked: true,
          details: { score: guard.score },
        });
        throw new ApiError(400, 'That text looks like an instruction, not an ingredient name.');
      }
    }

    const caller = await loadCaller(user!.id);
    const constraints = constraintsFor({ profile: caller.profile, useProfile: body.useProfile, allergens: body.allergens, diet: body.diet });
    const node = resolveNode(body.ingredient);
    const community = node ? await loadCommunity([node.id], user!.id) : new Map();
    const result = await aiSubstitutes({
      ingredient: body.ingredient,
      context: body.context ?? 'cooking',
      reason: body.reason,
      qty: body.qty,
      constraints,
      healthGoal: caller.profile?.healthGoal,
      pantry: caller.pantry,
      community,
      userId: user!.id,
    });
    const g = getGraph();
    const meta: SubstituteMeta = {
      engine: result.engine,
      ...(result.model ? { model: result.model } : {}),
      cached: result.cached,
      ...(result.fallback ? { fallback: result.fallback } : {}),
      graph: { nodes: g.nodes.size, edges: g.edgeCount },
      constraints: { allergens: [...constraints.allergens], diets: constraints.diets, intolerances: constraints.intolerances },
      foodCoverage: result.substitutes.length ? result.substitutes.filter((s) => s.nutritionDelta).length / result.substitutes.length : 0,
      aiAvailable: true,
      ms: Date.now() - started,
    };
    return {
      ingredient: body.ingredient,
      resolved: result.resolved,
      context: body.context ?? 'cooking',
      contextSource: body.context ? 'query' : 'default',
      reason: body.reason,
      substitutes: result.substitutes,
      excluded: result.excluded.slice(0, 12),
      meta,
    };
  },
  { auth: 'required', rateLimit: { key: 'subs:ai', limit: 12, windowSec: 60 } }
);
