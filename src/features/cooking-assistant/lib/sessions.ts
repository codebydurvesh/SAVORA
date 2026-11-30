/** Server-side helpers around the ChatSession model (never import from client components). */
import type { Types } from 'mongoose';
import {
  CHAT_MAX_MESSAGES,
  CHAT_MAX_SESSIONS_PER_USER,
  CHAT_TTL_DAYS,
  ChatSession,
  type IChatMessage,
  type IChatSession,
} from '@/models/ChatSession';
import type { ChatMessageDTO, SessionDTO, SessionSummary, Surface } from '../types';

const expiry = () => new Date(Date.now() + CHAT_TTL_DAYS * 86_400_000);

export function titleFrom(message: string): string {
  const t = message.replace(/\s+/g, ' ').trim();
  return (t.length > 60 ? `${t.slice(0, 57).trimEnd()}...` : t) || 'New chat';
}

type SessionLike = Pick<IChatSession, 'title' | 'surface' | 'recipe' | 'recipeTitle' | 'lastMessageAt' | 'messageCount'> & { _id: Types.ObjectId; messages?: IChatMessage[] };

export function toMessageDTO(m: IChatMessage): ChatMessageDTO {
  return {
    _id: m._id ? String(m._id) : undefined,
    role: m.role,
    content: m.content,
    createdAt: m.createdAt ? new Date(m.createdAt).toISOString() : undefined,
    stepIndex: m.stepIndex,
    meta: m.meta ? { engine: m.meta.engine, interrupted: m.meta.interrupted || undefined } : undefined,
  };
}

export function toSummary(s: SessionLike): SessionSummary {
  const last = s.messages?.[s.messages.length - 1];
  return {
    _id: String(s._id),
    title: s.title,
    surface: s.surface,
    recipe: s.recipe ? String(s.recipe) : undefined,
    recipeTitle: s.recipeTitle || undefined,
    lastMessageAt: new Date(s.lastMessageAt).toISOString(),
    messageCount: s.messageCount,
    preview: last ? last.content.replace(/\s+/g, ' ').slice(0, 90) : '',
  };
}

export function toSessionDTO(s: SessionLike): SessionDTO {
  return { ...toSummary(s), messages: (s.messages ?? []).map(toMessageDTO) };
}

/** Create a session; when the user is at the cap the oldest sessions are deleted first. */
export async function createSession(input: {
  userId: string;
  title: string;
  surface: Surface;
  recipe?: { id: string; title: string } | null;
}) {
  const count = await ChatSession.countDocuments({ user: input.userId });
  if (count >= CHAT_MAX_SESSIONS_PER_USER) {
    const excess = count - CHAT_MAX_SESSIONS_PER_USER + 1;
    const oldest = await ChatSession.find({ user: input.userId }).sort({ lastMessageAt: 1 }).limit(excess).select('_id').lean();
    if (oldest.length) await ChatSession.deleteMany({ user: input.userId, _id: { $in: oldest.map((o) => o._id) } });
  }
  return ChatSession.create({
    user: input.userId,
    title: input.title,
    surface: input.surface,
    recipe: input.recipe?.id,
    recipeTitle: input.recipe?.title,
    messages: [],
    messageCount: 0,
    lastMessageAt: new Date(),
    expiresAt: expiry(),
  });
}

export interface NewMessage {
  role: 'user' | 'assistant';
  content: string;
  stepIndex?: number;
  meta?: { engine: 'ai' | 'rules'; interrupted?: boolean };
}

/** Append turns, keep only the newest CHAT_MAX_MESSAGES, refresh the TTL. Filtered by owner so ids cannot be abused across users. */
export async function appendMessages(sessionId: string | Types.ObjectId, userId: string, msgs: NewMessage[]): Promise<void> {
  const now = new Date();
  const docs = msgs.map((m) => ({ ...m, content: m.content.slice(0, 4000), createdAt: now }));
  await ChatSession.updateOne(
    { _id: sessionId, user: userId },
    {
      $push: { messages: { $each: docs, $slice: -CHAT_MAX_MESSAGES } },
      $inc: { messageCount: docs.length },
      $set: { lastMessageAt: now, expiresAt: expiry() },
    }
  );
}
