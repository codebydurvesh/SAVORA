import { Schema, model, models, type Model, type Types } from 'mongoose';

export type SecuritySeverity = 'low' | 'medium' | 'high' | 'critical';
export const SECURITY_SEVERITIES: SecuritySeverity[] = ['low', 'medium', 'high', 'critical'];

/** Seconds a security event is kept (TTL, `SECURITY_EVENT_TTL_DAYS`, default 30). */
export function securityEventTtlSeconds(): number {
  const days = Number(process.env.SECURITY_EVENT_TTL_DAYS);
  return (Number.isFinite(days) && days > 0 ? Math.min(days, 365) : 30) * 86_400;
}

export interface ISecurityEvent {
  _id: Types.ObjectId;
  /** public reference id, e.g. `EVT-8F3K2A9Q` (shown to users when a request is blocked) */
  eventId: string;
  /** free string (not an enum): F1-F8 log their own types such as `prompt_injection`, `prompt_leak_attempt` */
  type: string;
  severity: SecuritySeverity;
  /** OWASP category derived from `type` (A03, A07, LLM01, OTHER...) */
  owasp: string;
  blocked: boolean;
  ip: string;
  path: string;
  method?: string;
  userAgent?: string;
  /** `de***@savora.test` */
  emailMasked?: string;
  /** first 16 hex chars of sha256(email) - correlation without storing the address */
  emailHash?: string;
  userId?: string;
  /** attack string, control characters stripped, max 300 chars. ALWAYS render as text. */
  payload?: string;
  ruleIds: string[];
  score?: number;
  requestId?: string;
  details?: Record<string, unknown>;
  /** synthetic demo event created by the seed module */
  seed?: boolean;
  createdAt: Date;
}

const securityEventSchema = new Schema<ISecurityEvent>(
  {
    eventId: { type: String, required: true },
    type: { type: String, required: true },
    severity: { type: String, enum: SECURITY_SEVERITIES, default: 'low' },
    owasp: { type: String, default: 'OTHER' },
    blocked: { type: Boolean, default: false },
    ip: { type: String, required: true },
    path: { type: String, required: true, maxlength: 300 },
    method: { type: String, maxlength: 10 },
    userAgent: { type: String, maxlength: 220 },
    emailMasked: { type: String, maxlength: 100 },
    emailHash: { type: String, maxlength: 32 },
    userId: { type: String, maxlength: 40 },
    payload: { type: String, maxlength: 320 },
    ruleIds: { type: [String], default: [] },
    score: { type: Number },
    requestId: { type: String, maxlength: 60 },
    details: { type: Schema.Types.Mixed },
    seed: { type: Boolean },
  },
  { timestamps: { createdAt: true, updatedAt: false }, minimize: false }
);

securityEventSchema.index({ eventId: 1 }, { unique: true });
// The TTL index doubles as the "newest first" index.
securityEventSchema.index({ createdAt: 1 }, { expireAfterSeconds: securityEventTtlSeconds() });
securityEventSchema.index({ type: 1, createdAt: -1 });
securityEventSchema.index({ ip: 1, createdAt: -1 });

export const SecurityEvent =
  (models.SecurityEvent as Model<ISecurityEvent>) || model<ISecurityEvent>('SecurityEvent', securityEventSchema);
