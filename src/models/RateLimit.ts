import { Schema, model, models, type Model, type Types } from 'mongoose';

/** One counter bucket of the sliding-window rate limiter. `key` = `rule|subjectHash|windowId`. */
export interface IRateLimit {
  _id: Types.ObjectId;
  key: string;
  count: number;
  expireAt: Date;
}

const rateLimitSchema = new Schema<IRateLimit>(
  {
    key: { type: String, required: true },
    count: { type: Number, default: 0 },
    expireAt: { type: Date, required: true },
  },
  { versionKey: false }
);

rateLimitSchema.index({ key: 1 }, { unique: true });
// Mongo's TTL monitor runs about once a minute; keys include the window id so lag never matters.
rateLimitSchema.index({ expireAt: 1 }, { expireAfterSeconds: 0 });

export const RateLimit = (models.RateLimit as Model<IRateLimit>) || model<IRateLimit>('RateLimit', rateLimitSchema);
