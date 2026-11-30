import { Schema, model, models, type Model, type Types } from 'mongoose';

/** A browser that has signed in as `user` before (cookie `savora_did`; only its SHA-256 is stored). Capped at 5 per user. */
export interface ITrustedDevice {
  _id: Types.ObjectId;
  user: Types.ObjectId;
  tokenHash: string;
  firstSeenAt: Date;
  lastSeenAt: Date;
  ip?: string;
  userAgent?: string;
  expireAt: Date;
}

const trustedDeviceSchema = new Schema<ITrustedDevice>(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    tokenHash: { type: String, required: true },
    firstSeenAt: { type: Date, required: true },
    lastSeenAt: { type: Date, required: true },
    ip: { type: String },
    userAgent: { type: String, maxlength: 220 },
    expireAt: { type: Date, required: true },
  },
  { versionKey: false }
);

trustedDeviceSchema.index({ tokenHash: 1 }, { unique: true });
trustedDeviceSchema.index({ expireAt: 1 }, { expireAfterSeconds: 0 });

export const TrustedDevice =
  (models.TrustedDevice as Model<ITrustedDevice>) || model<ITrustedDevice>('TrustedDevice', trustedDeviceSchema);
