import { Schema, model, models, type Model, type Types } from 'mongoose';

/** Seconds a usage row lives (30 days). */
export const AI_USAGE_TTL_SECONDS = 60 * 60 * 24 * 30;

/**
 * One row per AI call (or per failed model attempt). Never stores prompts or responses - only metadata - so
 * it cannot leak personal data. Drives the admin usage dashboard (`getAiUsageStats`).
 */
export interface IAiUsageLog {
  _id: Types.ObjectId;
  feature: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
  latencyMs: number;
  cached: boolean;
  ok: boolean;
  error?: string;
  userId?: string;
  createdAt: Date;
}

const aiUsageLogSchema = new Schema<IAiUsageLog>(
  {
    feature: { type: String, required: true },
    model: { type: String, default: '' },
    promptTokens: { type: Number, default: 0, min: 0 },
    completionTokens: { type: Number, default: 0, min: 0 },
    latencyMs: { type: Number, default: 0, min: 0 },
    cached: { type: Boolean, default: false },
    ok: { type: Boolean, default: true },
    error: { type: String, maxlength: 300 },
    userId: { type: String },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

// TTL: automatic clean-up after 30 days.
aiUsageLogSchema.index({ createdAt: 1 }, { expireAfterSeconds: AI_USAGE_TTL_SECONDS });
aiUsageLogSchema.index({ feature: 1, createdAt: -1 });

export const AiUsageLog =
  (models.AiUsageLog as Model<IAiUsageLog>) || model<IAiUsageLog>('AiUsageLog', aiUsageLogSchema);
