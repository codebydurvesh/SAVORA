import { randomBytes } from 'node:crypto';
import { v2 as cloudinary } from 'cloudinary';
import { ApiError } from '@/lib/api/errors';

export const MAX_IMAGE_BYTES = 4 * 1024 * 1024; // 4 MB
export const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

let configured = false;
function ensureConfigured(): void {
  if (configured) return;
  const { CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET } = process.env;
  if (!CLOUDINARY_CLOUD_NAME || !CLOUDINARY_API_KEY || !CLOUDINARY_API_SECRET) {
    throw new ApiError(503, 'Image uploads are not configured');
  }
  cloudinary.config({
    cloud_name: CLOUDINARY_CLOUD_NAME,
    api_key: CLOUDINARY_API_KEY,
    api_secret: CLOUDINARY_API_SECRET,
    secure: true,
  });
  configured = true;
}

/** Magic-byte sniffing so a renamed .exe / .html cannot pass as an image. */
function sniffMime(buf: Buffer): (typeof ALLOWED_IMAGE_TYPES)[number] | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return 'image/png';
  }
  if (buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
    return 'image/webp';
  }
  return null;
}

/** Validates an uploaded File (type allowlist, size, magic bytes) and returns its bytes. Throws ApiError(400). */
export async function validateImageFile(file: File): Promise<Buffer> {
  if (!(ALLOWED_IMAGE_TYPES as readonly string[]).includes(file.type)) {
    throw new ApiError(400, 'Image must be a JPEG, PNG or WebP file');
  }
  if (file.size > MAX_IMAGE_BYTES) {
    throw new ApiError(400, 'Image must be 4 MB or smaller');
  }
  if (file.size === 0) {
    throw new ApiError(400, 'Image file is empty');
  }
  const buffer = Buffer.from(await file.arrayBuffer());
  const sniffed = sniffMime(buffer);
  if (!sniffed || sniffed !== file.type) {
    throw new ApiError(400, 'Image content does not match its file type');
  }
  return buffer;
}

/**
 * `Butter Chicken!` -> `butter-chicken`. Only `[a-z0-9-]` survives, so a hint such as `../../x` can never add a path
 * segment or a file extension to the public id. Falls back to `image` when nothing usable is left (e.g. non-Latin titles).
 */
export function slugifyPublicIdHint(hint: string): string {
  const slug = hint
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '') // strip accents: "Crème" -> "creme"
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');
  return slug || 'image';
}

/**
 * Validates then uploads an image File to Cloudinary via upload_stream (no temp files, serverless safe).
 * `publicIdHint` (e.g. a recipe title) gives the asset a readable id `<folder>/<slug>-<4 random hex>`; without it
 * Cloudinary generates one, exactly as before. With a hint `overwrite` is off so a (very unlikely) id clash can never
 * replace another recipe's picture.
 */
export async function uploadImage(
  file: File,
  opts: { folder?: string; publicIdHint?: string } = {}
): Promise<{ url: string; publicId: string }> {
  const buffer = await validateImageFile(file);
  ensureConfigured();
  const hinted = opts.publicIdHint?.trim()
    ? { public_id: `${slugifyPublicIdHint(opts.publicIdHint)}-${randomBytes(2).toString('hex')}`, overwrite: false }
    : {};

  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder: opts.folder ?? 'savora',
        ...hinted,
        resource_type: 'image',
        allowed_formats: ['jpg', 'jpeg', 'png', 'webp'],
        transformation: [{ width: 800, height: 800, crop: 'limit' }],
      },
      (error, result) => {
        if (error || !result) {
          console.error('[cloudinary] upload failed:', error?.message);
          reject(new ApiError(502, 'Image upload failed. Please try again.'));
          return;
        }
        resolve({ url: result.secure_url, publicId: result.public_id });
      }
    );
    stream.end(buffer);
  });
}

/** Best-effort delete (never throws). */
export async function deleteImage(publicId: string): Promise<void> {
  try {
    ensureConfigured();
    await cloudinary.uploader.destroy(publicId);
  } catch (err) {
    console.error('[cloudinary] delete failed:', (err as Error).message);
  }
}
