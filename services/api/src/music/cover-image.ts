import sharp from 'sharp';

export const COVER_MAX_BYTES = 15 * 1024 * 1024;
export const COVER_MAX_SKEW = 5;
export const COVER_MIN_SIDE = 150;

const FORMATS = ['jpeg', 'png', 'webp'] as const;
export type CoverFormat = (typeof FORMATS)[number];

export interface CoverMeasure {
  format: CoverFormat;
  width: number;
  height: number;
}

export type CoverRejection =
  | { reason: 'not_image' }
  | { reason: 'too_large' }
  | { reason: 'not_square'; width: number; height: number }
  | { reason: 'too_small'; side: number };

export type CoverValidation =
  | { ok: true; bytes: Buffer; format: CoverFormat; side: number }
  | ({ ok: false } & CoverRejection);

// Spec 174, REQ-8
export async function measure(bytes: Buffer): Promise<CoverMeasure | null> {
  try {
    const meta = await sharp(bytes).metadata();
    const format = FORMATS.find((f) => f === meta.format);
    if (!format || !meta.width || !meta.height) return null;
    return { format, width: meta.width, height: meta.height };
  } catch {
    return null;
  }
}

// Spec 174, REQ-8
export async function validateUpload(bytes: Buffer): Promise<CoverValidation> {
  if (bytes.length > COVER_MAX_BYTES) return { ok: false, reason: 'too_large' };
  const m = await measure(bytes);
  if (!m) return { ok: false, reason: 'not_image' };
  const { width, height, format } = m;
  if (Math.abs(width - height) > COVER_MAX_SKEW) {
    return { ok: false, reason: 'not_square', width, height };
  }
  const side = Math.min(width, height);
  if (side < COVER_MIN_SIDE) return { ok: false, reason: 'too_small', side };
  if (width === height) return { ok: true, bytes, format, side };
  try {
    const cropped = sharp(bytes).extract({
      left: Math.floor((width - side) / 2),
      top: Math.floor((height - side) / 2),
      width: side,
      height: side,
    });
    const out =
      format === 'png'
        ? await cropped.png().toBuffer()
        : format === 'webp'
          ? await cropped.webp({ quality: 95 }).toBuffer()
          : await cropped.jpeg({ quality: 95 }).toBuffer();
    return { ok: true, bytes: out, format, side };
  } catch {
    return { ok: false, reason: 'not_image' };
  }
}

// Spec 174, REQ-12
export async function thumbnail(bytes: Buffer, size: number): Promise<Buffer> {
  const m = await measure(bytes);
  const side = Math.min(size, m ? Math.min(m.width, m.height) : size);
  return sharp(bytes)
    .resize(side, side, { fit: 'cover' })
    .jpeg({ quality: 85 })
    .toBuffer();
}
