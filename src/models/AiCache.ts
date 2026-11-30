import { Schema, model, models, type Model, type Types } from 'mongoose';

/**
 * Cache of validated AI JSON responses (see `@/lib/ai`).
 * `key` = sha256(feature | tier | system | prompt | schema description). `expiresAt` carries a TTL index
 * (expireAfterSeconds: 0), so MongoDB deletes the document shortly after that moment; readers still compare
 * `expiresAt` themselves because the TTL monitor only runs about once a minute.
 */
export interface IAiCache {
  _id: Types.ObjectId;
  key: string;
  feature: string;
  model: string;
  response: unknown;
  expiresAt: Date;
  createdAt: Date;
}

const aiCacheSchema = new Schema<IAiCache>(
  {
    key: { type: String, required: true, unique: true },
    feature: { type: String, required: true },
    model: { type: String, default: '' },
    response: { type: Schema.Types.Mixed },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false }, minimize: false }
);

aiCacheSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const AiCache = (models.AiCache as Model<IAiCache>) || model<IAiCache>('AiCache', aiCacheSchema);
