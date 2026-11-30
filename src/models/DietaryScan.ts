import { Schema, model, models, type Model, type Types } from 'mongoose';
import { ALLERGEN_IDS } from '@/lib/food/types';
import type { AllergenId } from '@/lib/food/types';

export type ScanVerdict = 'safe' | 'caution' | 'unsafe' | 'unknown';
export type ScanLevel = 'certain' | 'likely' | 'possible' | 'trace';

/** History of packaged-food labels a user scanned in the dietary feature. Owner path is `user` (account-deletion cascade). */
export interface IDietaryScan {
  _id: Types.ObjectId;
  user: Types.ObjectId;
  /** first 16 hex chars of sha256(normalised text): a re-scan of the same label updates the same document */
  textHash: string;
  text: string;
  itemCount: number;
  allergens: { id: AllergenId; level: ScanLevel; confidence: number }[];
  additives: string[];
  /** personal verdict at scan time */
  verdict: ScanVerdict;
  engine: 'ai' | 'rules';
  /** true for documents created by the seed module */
  seed?: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const allergenSchema = new Schema(
  {
    id: { type: String, enum: ALLERGEN_IDS, required: true },
    level: { type: String, enum: ['certain', 'likely', 'possible', 'trace'], required: true },
    confidence: { type: Number, min: 0, max: 1, required: true },
  },
  { _id: false }
);

const dietaryScanSchema = new Schema<IDietaryScan>(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    textHash: { type: String, required: true },
    text: { type: String, required: true, maxlength: 4000 },
    itemCount: { type: Number, default: 0 },
    allergens: { type: [allergenSchema], default: [] },
    additives: { type: [String], default: [] },
    verdict: { type: String, enum: ['safe', 'caution', 'unsafe', 'unknown'], default: 'unknown' },
    engine: { type: String, enum: ['ai', 'rules'], default: 'rules' },
    seed: { type: Boolean },
  },
  { timestamps: true }
);

// One document per (user, label): re-scanning upserts and bumps updatedAt.
dietaryScanSchema.index({ user: 1, textHash: 1 }, { unique: true });
dietaryScanSchema.index({ user: 1, updatedAt: -1 });
// History expires after 90 days without a re-scan.
dietaryScanSchema.index({ updatedAt: 1 }, { expireAfterSeconds: 90 * 24 * 3600 });

export const DietaryScan = (models.DietaryScan as Model<IDietaryScan>) || model<IDietaryScan>('DietaryScan', dietaryScanSchema);
