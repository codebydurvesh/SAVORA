import { ApiError } from '@/lib/api/errors';
import { logSecurityEvent } from './audit';

/**
 * Upload hardening on top of `@/lib/cloudinary` (which already allow-lists JPEG/PNG/WebP, caps the size and checks magic
 * bytes). This adds a POLYGLOT scan: a file that starts like an image but also carries markup / server-side script
 * (`GIF89a<script>`, `<?php` after a valid JPEG header) is rejected and logged as `upload_rejected`.
 * Only signatures of >= 5 bytes are scanned for: shorter ones occur by chance inside real image data.
 */
export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

const POLYGLOT_SIGNATURES = ['<?php', '<script', '<iframe', '<svg ', 'onerror=', '#!/bin/'];

export function sniffImageType(buf: Uint8Array): 'jpeg' | 'png' | 'webp' | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  if (buf.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((b, i) => buf[i] === b)) return 'png';
  if (buf.length >= 12 && String.fromCharCode(...buf.subarray(0, 4)) === 'RIFF' && String.fromCharCode(...buf.subarray(8, 12)) === 'WEBP') {
    return 'webp';
  }
  return null;
}

/** Returns the first polyglot signature found in the bytes (case-insensitive) or null. O(n) per signature. */
export function findPolyglotSignature(buf: Uint8Array): string | null {
  const node = Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength);
  const lower = node.toString('latin1').toLowerCase();
  for (const sig of POLYGLOT_SIGNATURES) if (lower.includes(sig)) return sig;
  return null;
}

export interface UploadContext {
  ip: string;
  path: string;
  userId?: string;
  userAgent?: string;
}

/**
 * Throws ApiError(400/413) for an unsafe upload (and logs `upload_rejected`); otherwise returns the sniffed type.
 * Call it BEFORE handing the file to Cloudinary.
 */
export async function assertSafeImage(file: File, ctx: UploadContext): Promise<'jpeg' | 'png' | 'webp'> {
  const reject = async (status: number, message: string, reason: string): Promise<never> => {
    await logSecurityEvent({
      type: 'upload_rejected',
      severity: 'medium',
      ip: ctx.ip,
      path: ctx.path,
      method: 'POST',
      userId: ctx.userId,
      userAgent: ctx.userAgent,
      payload: `${file.name} (${file.type || 'no type'}, ${file.size} bytes)`,
      blocked: true,
      details: { reason },
    });
    throw new ApiError(status, message);
  };

  if (file.size > MAX_UPLOAD_BYTES) return reject(413, 'Image is too large', 'too_large');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const kind = sniffImageType(bytes);
  if (!kind) return reject(400, 'Image content does not match its file type', 'bad_magic_bytes');
  const sig = findPolyglotSignature(bytes);
  if (sig) return reject(400, 'Image contains embedded code and was rejected', `polyglot:${sig}`);
  return kind;
}
