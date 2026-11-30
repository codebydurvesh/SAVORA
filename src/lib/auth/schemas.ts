import { z } from 'zod';
import { PASSWORD_MAX_BYTES, PASSWORD_MIN_BYTES, evaluatePassword } from '@/lib/security/password-policy';

/**
 * Auth input schemas: STRING-ONLY fields and `.strict()` objects. An object where a string is expected
 * (`{"email":{"$ne":null}}`) is rejected by zod, unknown keys (`role: "admin"`) are rejected instead of being
 * silently carried into a query or a create(). `website` is the honeypot: real users never fill it in.
 */
export const emailSchema = z
  .string({ required_error: 'Email is required', invalid_type_error: 'Email must be a string' })
  .trim()
  .toLowerCase()
  .max(254, 'Email is too long')
  .email('Please provide a valid email');

/** Letters (any script), marks, digits, space and . , ' ’ - : a name can never carry markup. */
export const NAME_RE = /^[\p{L}\p{M}][\p{L}\p{M}\p{N} .,'’-]*$/u;

export const nameSchema = z
  .string({ required_error: 'Name is required', invalid_type_error: 'Name must be a string' })
  .trim()
  .min(2, 'Name must be at least 2 characters')
  .max(50, 'Name cannot exceed 50 characters')
  .regex(NAME_RE, "Name can only contain letters, numbers, spaces and . , ' -");

/** bcrypt only uses the first 72 BYTES, so cap there; the full policy runs in `registerSchema`. */
export const newPasswordSchema = z
  .string({ required_error: 'Password is required', invalid_type_error: 'Password must be a string' })
  .min(PASSWORD_MIN_BYTES, `Password must be at least ${PASSWORD_MIN_BYTES} characters`)
  .refine((v) => new TextEncoder().encode(v).length <= PASSWORD_MAX_BYTES, `Password cannot exceed ${PASSWORD_MAX_BYTES} bytes`);

const honeypot = z.string().max(200).optional();

export const registerSchema = z
  .object({ name: nameSchema, email: emailSchema, password: newPasswordSchema, website: honeypot })
  .strict()
  .superRefine((value, ctx) => {
    const evaluation = evaluatePassword(value.password, { name: value.name, email: value.email });
    if (!evaluation.ok) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['password'],
        message: evaluation.issues[0] ?? 'Choose a stronger password',
      });
    }
  });

/** Login does not enforce the new-password policy, so accounts created under older rules still work. */
export const loginSchema = z
  .object({
    email: emailSchema,
    password: z
      .string({ required_error: 'Password is required', invalid_type_error: 'Password must be a string' })
      .min(1, 'Password is required')
      .max(128, 'Password is too long'),
    website: honeypot,
  })
  .strict();

/** Account deletion re-confirms the password. */
export const deleteAccountSchema = z
  .object({ password: z.string({ required_error: 'Password is required' }).min(1, 'Password is required').max(128) })
  .strict();

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
