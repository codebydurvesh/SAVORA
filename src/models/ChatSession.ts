import { Schema, model, models, type Model, type Types } from 'mongoose';

/** One assistant turn (or user turn) inside a conversation. */
export interface IChatMessage {
  _id?: Types.ObjectId;
  role: 'user' | 'assistant';
  content: string;
  createdAt: Date;
  /** cook-mode step the user was on when the message was sent */
  stepIndex?: number;
  meta?: { engine: 'ai' | 'rules'; interrupted?: boolean };
}

/** A persisted conversation with the cooking assistant (owned by the cooking-assistant feature). */
export interface IChatSession {
  _id: Types.ObjectId;
  user: Types.ObjectId;
  title: string;
  surface: 'cook' | 'page' | 'global';
  recipe?: Types.ObjectId;
  recipeTitle?: string;
  messages: IChatMessage[];
  /** total turns ever written (the stored array is capped at MAX_MESSAGES) */
  messageCount: number;
  lastMessageAt: Date;
  /** TTL: sessions disappear 90 days after their last activity */
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

export const CHAT_MAX_MESSAGES = 60;
export const CHAT_MAX_SESSIONS_PER_USER = 40;
export const CHAT_TTL_DAYS = 90;

const messageSchema = new Schema<IChatMessage>(
  {
    role: { type: String, enum: ['user', 'assistant'], required: true },
    content: { type: String, required: true, maxlength: 4000 },
    createdAt: { type: Date, default: Date.now },
    stepIndex: { type: Number, min: 0, max: 199 },
    meta: {
      type: new Schema({ engine: { type: String, enum: ['ai', 'rules'], required: true }, interrupted: { type: Boolean } }, { _id: false }),
    },
  },
  { _id: true }
);

const chatSessionSchema = new Schema<IChatSession>(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    title: { type: String, required: true, trim: true, maxlength: 80 },
    surface: { type: String, enum: ['cook', 'page', 'global'], default: 'global' },
    recipe: { type: Schema.Types.ObjectId, ref: 'Recipe' },
    recipeTitle: { type: String, trim: true, maxlength: 120 },
    messages: { type: [messageSchema], default: [] },
    messageCount: { type: Number, default: 0 },
    lastMessageAt: { type: Date, default: Date.now },
    expiresAt: { type: Date, default: () => new Date(Date.now() + CHAT_TTL_DAYS * 86_400_000) },
  },
  { timestamps: true }
);

chatSessionSchema.index({ user: 1, lastMessageAt: -1 });
chatSessionSchema.index({ user: 1, recipe: 1, lastMessageAt: -1 });
chatSessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const ChatSession = (models.ChatSession as Model<IChatSession>) || model<IChatSession>('ChatSession', chatSessionSchema);
