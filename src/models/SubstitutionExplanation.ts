import { Schema, model, models, type Model, type Types } from 'mongoose';

/**
 * Per-pair "why this swap works" explanation (shared across users, contains no user data).
 * key = sha1(`${from}|${to}|${context}`). TTL: 90 days.
 */
export interface ISubstitutionExplanation {
  _id: Types.ObjectId;
  key: string;
  from: string;
  to: string;
  context: string;
  why: string;
  science: string[];
  tips: string[];
  engine: 'ai';
  model: string;
  createdAt: Date;
}

const explanationSchema = new Schema<ISubstitutionExplanation>(
  {
    key: { type: String, required: true, unique: true },
    from: { type: String, required: true, maxlength: 80 },
    to: { type: String, required: true, maxlength: 80 },
    context: { type: String, default: 'any', maxlength: 20 },
    why: { type: String, required: true, maxlength: 400 },
    science: { type: [String], default: [] },
    tips: { type: [String], default: [] },
    engine: { type: String, enum: ['ai'], default: 'ai' },
    model: { type: String, default: '' },
    createdAt: { type: Date, default: Date.now, expires: 60 * 60 * 24 * 90 },
  },
  { versionKey: false }
);

export const SubstitutionExplanation =
  (models.SubstitutionExplanation as Model<ISubstitutionExplanation>) ||
  model<ISubstitutionExplanation>('SubstitutionExplanation', explanationSchema);
