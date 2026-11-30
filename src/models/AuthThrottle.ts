import { Schema, model, models, type Model, type Types } from 'mongoose';

export type ThrottleKind = 'pair' | 'ip' | 'device' | 'account';

/**
 * Smart-lockout state.
 *  - pair:    one (IP, account) combination - failures lock only that pair, never the account for everyone
 *  - ip:      distinct failing accounts seen from one IP (credential stuffing budget)
 *  - device:  failures from one trusted device cookie
 *  - account: distinct IPs failing on one account (distributed attack DETECTION only, never enforced)
 */
export interface IAuthThrottle {
  _id: Types.ObjectId;
  key: string;
  kind: ThrottleKind;
  fails: number;
  strikes: number;
  lockUntil?: Date;
  /** hashed account ids (kind ip) or hashed IPs (kind account), capped at 50 */
  distinct: string[];
  emailMasked?: string;
  ip?: string;
  windowStart: Date;
  lastFailAt: Date;
  expireAt: Date;
}

const authThrottleSchema = new Schema<IAuthThrottle>(
  {
    key: { type: String, required: true },
    kind: { type: String, enum: ['pair', 'ip', 'device', 'account'], required: true },
    fails: { type: Number, default: 0 },
    strikes: { type: Number, default: 0 },
    lockUntil: { type: Date },
    distinct: { type: [String], default: [] },
    emailMasked: { type: String },
    ip: { type: String },
    windowStart: { type: Date, required: true },
    lastFailAt: { type: Date, required: true },
    expireAt: { type: Date, required: true },
  },
  { versionKey: false }
);

authThrottleSchema.index({ key: 1 }, { unique: true });
authThrottleSchema.index({ expireAt: 1 }, { expireAfterSeconds: 0 });
authThrottleSchema.index({ kind: 1, lockUntil: 1 });

export const AuthThrottle =
  (models.AuthThrottle as Model<IAuthThrottle>) || model<IAuthThrottle>('AuthThrottle', authThrottleSchema);
