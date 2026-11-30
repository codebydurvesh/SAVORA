import { Schema, model, models, type Model, type Types } from 'mongoose';

export const FEEDBACK_CONTEXTS = ['baking', 'cooking', 'raw', 'frying', 'any'] as const;

/** One user's thumbs up / down on a substitution edge (graph node ids). Powers the community ranking. */
export interface ISubstitutionFeedback {
  _id: Types.ObjectId;
  user: Types.ObjectId;
  from: string;
  to: string;
  context: (typeof FEEDBACK_CONTEXTS)[number];
  vote: 1 | -1;
  createdAt: Date;
  updatedAt: Date;
}

const feedbackSchema = new Schema<ISubstitutionFeedback>(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    from: { type: String, required: true, trim: true, maxlength: 60 },
    to: { type: String, required: true, trim: true, maxlength: 60 },
    context: { type: String, enum: FEEDBACK_CONTEXTS, default: 'any' },
    vote: { type: Number, enum: [1, -1], required: true },
  },
  { timestamps: true }
);

// one vote per user per edge; aggregations group by (from, to)
feedbackSchema.index({ user: 1, from: 1, to: 1 }, { unique: true });
feedbackSchema.index({ from: 1, to: 1 });

export const SubstitutionFeedback =
  (models.SubstitutionFeedback as Model<ISubstitutionFeedback>) ||
  model<ISubstitutionFeedback>('SubstitutionFeedback', feedbackSchema);
