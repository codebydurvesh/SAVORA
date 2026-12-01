import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const uploadStream = vi.fn();
const destroy = vi.fn();
const config = vi.fn();

vi.mock('cloudinary', () => ({
  v2: {
    config: (...a: unknown[]) => config(...a),
    uploader: {
      upload_stream: (...a: unknown[]) => uploadStream(...a),
      destroy: (...a: unknown[]) => destroy(...a),
    },
  },
}));

import { ApiError } from '@/lib/api';
import { MAX_IMAGE_BYTES, deleteImage, slugifyPublicIdHint, uploadImage, validateImageFile } from '@/lib/cloudinary';
import { makeImageFile } from '../helpers';

const JPEG_BYTES = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46]);

describe('validateImageFile', () => {
  it('accepts real PNG / JPEG / WebP content', async () => {
    expect((await validateImageFile(makeImageFile())).length).toBeGreaterThan(0);
    expect(await validateImageFile(makeImageFile({ type: 'image/jpeg', bytes: JPEG_BYTES, name: 'a.jpg' }))).toBeInstanceOf(Buffer);
    const webp = Uint8Array.from([...Buffer.from('RIFF'), 4, 0, 0, 0, ...Buffer.from('WEBP'), 0, 0]);
    expect(await validateImageFile(makeImageFile({ type: 'image/webp', bytes: webp, name: 'a.webp' }))).toBeInstanceOf(Buffer);
  });

  it.each([
    ['image/gif', 'GIF8'],
    ['image/svg+xml', '<svg/>'],
    ['text/html', '<html>'],
    ['application/pdf', '%PDF'],
  ])('rejects %s by MIME type', async (type, content) => {
    const file = new File([content], 'x', { type });
    await expect(validateImageFile(file)).rejects.toMatchObject({ status: 400 });
  });

  it('rejects files larger than 4 MB', async () => {
    const big = new File([new Uint8Array(MAX_IMAGE_BYTES + 1)], 'big.png', { type: 'image/png' });
    await expect(validateImageFile(big)).rejects.toThrow(/4 MB/);
  });

  it('rejects empty files and content that does not match the claimed type', async () => {
    await expect(validateImageFile(new File([], 'e.png', { type: 'image/png' }))).rejects.toBeInstanceOf(ApiError);
    const fake = new File(['<script>alert(1)</script>'], 'evil.png', { type: 'image/png' });
    await expect(validateImageFile(fake)).rejects.toThrow(/does not match/);
    const wrongKind = new File([JPEG_BYTES], 'photo.png', { type: 'image/png' });
    await expect(validateImageFile(wrongKind)).rejects.toThrow(/does not match/);
  });
});

describe('uploadImage / deleteImage', () => {
  const env = { ...process.env };
  beforeEach(() => {
    uploadStream.mockReset();
    destroy.mockReset();
    config.mockReset();
    process.env.CLOUDINARY_CLOUD_NAME = 'demo';
    process.env.CLOUDINARY_API_KEY = 'key';
    process.env.CLOUDINARY_API_SECRET = 'secret';
  });
  afterEach(() => {
    process.env = { ...env };
  });

  it('streams the validated buffer to Cloudinary and returns url + publicId', async () => {
    const end = vi.fn();
    uploadStream.mockImplementation((_opts: unknown, cb: (e: unknown, r: unknown) => void) => {
      return {
        end: (buf: Buffer) => {
          end(buf);
          cb(null, { secure_url: 'https://res.cloudinary.com/demo/image/upload/v1/savora/abc.png', public_id: 'savora/abc' });
        },
      };
    });
    const result = await uploadImage(makeImageFile());
    expect(result).toEqual({ url: 'https://res.cloudinary.com/demo/image/upload/v1/savora/abc.png', publicId: 'savora/abc' });
    expect(end).toHaveBeenCalledWith(expect.any(Buffer));
    expect(uploadStream.mock.calls[0][0]).toMatchObject({ folder: 'savora', resource_type: 'image' });
  });

  describe('publicIdHint', () => {
    function captureUpload() {
      uploadStream.mockImplementation((opts: { folder: string; public_id?: string }, cb: (e: unknown, r: unknown) => void) => ({
        end: () =>
          cb(null, { secure_url: 'https://res.cloudinary.com/demo/x.png', public_id: `${opts.folder}/${opts.public_id ?? 'generated'}` }),
      }));
    }

    it('gives the upload a readable id: <slug of the hint>-<4 random hex chars> inside the folder', async () => {
      captureUpload();
      const result = await uploadImage(makeImageFile(), { folder: 'savora/recipes', publicIdHint: 'Butter Chicken' });
      const sent = uploadStream.mock.calls[0][0];
      expect(sent).toMatchObject({ folder: 'savora/recipes', overwrite: false, resource_type: 'image' });
      expect(sent.public_id).toMatch(/^butter-chicken-[0-9a-f]{4}$/);
      expect(result.publicId).toBe(`savora/recipes/${sent.public_id}`);
    });

    it('uses a fresh random suffix each time', async () => {
      captureUpload();
      const ids = new Set<string>();
      for (let i = 0; i < 12; i++) {
        uploadStream.mockClear();
        await uploadImage(makeImageFile(), { publicIdHint: 'Dal' });
        ids.add(uploadStream.mock.calls[0][0].public_id);
      }
      expect(ids.size).toBeGreaterThan(8);
    });

    it('keeps the old behaviour without a hint (Cloudinary picks the id)', async () => {
      captureUpload();
      await uploadImage(makeImageFile());
      expect(uploadStream.mock.calls[0][0]).not.toHaveProperty('public_id');
      expect(uploadStream.mock.calls[0][0]).not.toHaveProperty('overwrite');
      uploadStream.mockClear();
      await uploadImage(makeImageFile(), { publicIdHint: '   ' });
      expect(uploadStream.mock.calls[0][0]).not.toHaveProperty('public_id');
    });

    it.each([
      ['Butter Chicken!', 'butter-chicken'],
      ['  Crème Brûlée  ', 'creme-brulee'],
      ['../../etc/passwd', 'etc-passwd'],
      ['a/b\\c.png', 'a-b-c-png'],
      ['%2e%2e/secret', '2e-2e-secret'],
      ['日本語のレシピ', 'image'],
      ['***', 'image'],
      ['x'.repeat(100), 'x'.repeat(40)],
    ])('slugifies %j to %j (no path segments, dots or odd characters survive)', (hint, slug) => {
      expect(slugifyPublicIdHint(hint)).toBe(slug);
    });

    it('a path-traversal title can never leave the folder or add an extension', async () => {
      captureUpload();
      await uploadImage(makeImageFile(), { folder: 'savora/recipes', publicIdHint: '../../admin/../x.php' });
      const id = uploadStream.mock.calls[0][0].public_id as string;
      expect(id).toMatch(/^[a-z0-9-]+$/);
    });
  });

  it('never calls Cloudinary for an invalid file', async () => {
    await expect(uploadImage(new File(['x'], 'x.exe', { type: 'application/octet-stream' }))).rejects.toMatchObject({ status: 400 });
    expect(uploadStream).not.toHaveBeenCalled();
  });

  it('maps upload failures to a generic 502', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    uploadStream.mockImplementation((_opts: unknown, cb: (e: unknown) => void) => ({ end: () => cb(new Error('cloudinary secret details')) }));
    await expect(uploadImage(makeImageFile())).rejects.toMatchObject({ status: 502, message: 'Image upload failed. Please try again.' });
    errSpy.mockRestore();
  });

  it('deleteImage never throws', async () => {
    destroy.mockRejectedValueOnce(new Error('network'));
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(deleteImage('savora/abc')).resolves.toBeUndefined();
    errSpy.mockRestore();
  });
});
