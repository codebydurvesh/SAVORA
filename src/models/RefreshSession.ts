import { Schema, model, models, type Model, type Types } from 'mongoose';

export type RevokeReason = 'logout' | 'reuse' | 'logout_all' | 'password_change';

/**
 * One refresh-token FAMILY (one login on one device). Only SHA-256 hashes of refresh tokens are stored.
 * `prevHash` + `rotatedAt` allow a short grace window so two tabs refreshing in parallel do not look like token theft.
 */
export interface IRefreshSession {
  _id: Types.ObjectId;
  user: Types.ObjectId;
  familyId: string;
  currentHash: string;
  prevHash?: string;
  rotatedAt: Date;
  ip?: string;
  userAgent?: string;
  lastUsedAt: Date;
  revokedAt?: Date;
  revokedReason?: RevokeReason;
  expireAt: Date;
  createdAt: Date;
}

const refreshSessionSchema = new Schema<IRefreshSession>(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    familyId: { type: String, required: true },
    currentHash: { type: String, required: true },
    prevHash: { type: String },
    rotatedAt: { type: Date, required: true },
    ip: { type: String },
    userAgent: { type: String, maxlength: 220 },
    lastUsedAt: { type: Date, required: true },
    revokedAt: { type: Date },
    revokedReason: { type: String, enum: ['logout', 'reuse', 'logout_all', 'password_change'] },
    expireAt: { type: Date, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

refreshSessionSchema.index({ familyId: 1 }, { unique: true });
refreshSessionSchema.index({ expireAt: 1 }, { expireAfterSeconds: 0 });

export const RefreshSession =
  (models.RefreshSession as Model<IRefreshSession>) || model<IRefreshSession>('RefreshSession', refreshSessionSchema);
