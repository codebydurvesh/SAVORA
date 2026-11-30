import { z } from 'zod';
import { ApiError, apiHandler, objectIdSchema, parseBody } from '@/lib/api';
import { AiUnavailableError, aiStream, scorePromptInjection } from '@/lib/ai';
import { logSecurityEvent } from '@/lib/security/audit';
import { toAssistantProfile, toCookRecipe } from '@/features/cooking-assistant/lib/adapt';
import { INJECTION_REFUSAL, heuristicInjection } from '@/features/cooking-assistant/lib/injectionGuard';
import { MAX_OUTPUT_TOKENS, buildPrompt, makeCanary } from '@/features/cooking-assistant/lib/prompts';
import { answerWithRules } from '@/features/cooking-assistant/lib/rulesEngine';
import { appendMessages, createSession, titleFrom } from '@/features/cooking-assistant/lib/sessions';
import { persistingStream, textToStream } from '@/features/cooking-assistant/lib/streamPersist';
import type { Engine } from '@/features/cooking-assistant/types';
import { ChatSession } from '@/models/ChatSession';
import { Recipe } from '@/models/Recipe';
import { User } from '@/models/User';

export const runtime = 'nodejs';
export const maxDuration = 60;

const chatBody = z.object({
  message: z.string().trim().min(1, 'Message is required').max(600, 'Message is too long (600 characters max)'),
  sessionId: objectIdSchema.optional(),
  recipeId: objectIdSchema.optional(),
  stepIndex: z.number().int().min(0).max(199).optional(),
  servings: z.number().min(0.5).max(100).optional(),
  surface: z.enum(['cook', 'page', 'global']).default('global'),
});

/**
 * POST /api/assistant/chat - streaming chat grounded in the recipe, the current step and the user's allergens/diet.
 * Response: text/plain stream. Headers: X-Session-Id, X-Assistant-Engine (ai | rules). Pre-stream failures use the JSON error envelope.
 */
export const POST = apiHandler(
  async (req, { user, ip }) => {
    const body = await parseBody(req, chatBody);
    const userId = user!.id;
    const userAgent = req.headers.get('user-agent') ?? undefined;

    // 1) prompt-injection guard: free regexes first, then the classifier for longer messages
    const heur = heuristicInjection(body.message);
    let flagged = heur.flagged;
    if (!flagged && body.message.length > 30) flagged = (await scorePromptInjection(body.message)).flagged;
    if (flagged) {
      await logSecurityEvent({
        type: 'prompt_injection',
        severity: 'medium',
        ip,
        path: '/api/assistant/chat',
        userAgent,
        payload: body.message.slice(0, 200),
        blocked: true,
        details: { feature: 'cooking-assistant', source: heur.flagged ? 'heuristic' : 'prompt-guard' },
      });
      throw new ApiError(400, INJECTION_REFUSAL);
    }

    // 2) session (owner-scoped: a foreign id looks exactly like a missing one)
    let session = body.sessionId ? await ChatSession.findOne({ _id: body.sessionId, user: userId }) : null;
    if (body.sessionId && !session) throw new ApiError(404, 'Conversation not found');

    // 3) grounding data is always read server-side; nothing about allergens/diet is taken from the client
    const recipeId = session?.recipe ? String(session.recipe) : body.recipeId;
    const [recipeDoc, userDoc] = await Promise.all([
      recipeId
        ? Recipe.findById(recipeId).select('title description servings prepTime cookTime difficulty cuisine allergens dietTags ingredients steps image').lean()
        : null,
      User.findById(userId).select('profile').lean(),
    ]);
    if (recipeId && !recipeDoc) throw new ApiError(404, 'Recipe not found');
    const recipe = recipeDoc ? toCookRecipe(recipeDoc) : null;
    const profile = toAssistantProfile(userDoc?.profile);
    const factor = recipe && body.servings ? body.servings / recipe.servings : 1;

    if (!session) {
      session = await createSession({
        userId,
        title: titleFrom(body.message),
        surface: body.surface,
        recipe: recipe ? { id: recipe.id, title: recipe.title } : null,
      });
    }
    const sessionId = String(session._id);
    const history = session.messages.map((m) => ({ role: m.role, content: m.content }));

    // 4) persist the user turn first, so it survives an AI failure
    await appendMessages(session._id, userId, [{ role: 'user', content: body.message, stepIndex: body.stepIndex }]);

    // 5) ask the model; fall back to the rules engine when AI is unavailable (decided BEFORE the first byte is sent)
    const canary = makeCanary();
    const packed = buildPrompt({ recipe, stepIndex: body.stepIndex, factor, profile, history, message: body.message, canary, surface: body.surface });
    let engine: Engine = 'ai';
    let upstream: ReadableStream<Uint8Array>;
    try {
      upstream = await aiStream({
        feature: 'assistant',
        system: packed.system,
        messages: packed.messages,
        tier: 'fast',
        temperature: 0.4,
        maxTokens: MAX_OUTPUT_TOKENS,
        userId,
      });
    } catch (err) {
      if (!(err instanceof AiUnavailableError)) console.error('[assistant] aiStream failed, using rules:', err instanceof Error ? err.message : err);
      engine = 'rules';
      const answer = answerWithRules(body.message, { recipe, stepIndex: body.stepIndex, factor, profile });
      const links = (answer.links ?? []).map((l) => `[${l.label}](${l.href})`).join('\n');
      upstream = textToStream(links ? `${answer.text}\n\n${links}` : answer.text);
    }

    const stream = persistingStream(upstream, {
      canary: engine === 'ai' ? canary : undefined,
      onFinish: async (text, status) => {
        if (!text.trim()) return;
        await appendMessages(session!._id, userId, [
          { role: 'assistant', content: text, stepIndex: body.stepIndex, meta: { engine, ...(status === 'interrupted' ? { interrupted: true } : {}) } },
        ]);
      },
      onLeak: () => {
        void logSecurityEvent({
          type: 'prompt_leak_attempt',
          severity: 'medium',
          ip,
          path: '/api/assistant/chat',
          userAgent,
          blocked: true,
          details: { feature: 'cooking-assistant' },
        });
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store, no-transform',
        'X-Accel-Buffering': 'no',
        'X-Session-Id': sessionId,
        'X-Assistant-Engine': engine,
      },
    });
  },
  { auth: 'required', rateLimit: { key: 'assistant:chat', limit: 15, windowSec: 60 } }
);
