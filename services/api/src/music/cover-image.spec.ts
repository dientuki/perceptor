import sharp from 'sharp';
import { measure, thumbnail, validateUpload } from './cover-image';

/**
 * An album's uploaded cover is embedded in every file of the album. If a
 * non-square or tiny picture got through validation, every track would carry a
 * stretched or blurry cover with no error anywhere. These tests run real sharp
 * on generated images, so a decoder or crop regression shows here.
 */
function image(
  width: number,
  height: number,
  format: 'jpeg' | 'png' | 'webp' = 'jpeg',
): Promise<Buffer> {
  const base = sharp({
    create: { width, height, channels: 3, background: '#336699' },
  });
  return format === 'png'
    ? base.png().toBuffer()
    : format === 'webp'
      ? base.webp().toBuffer()
      : base.jpeg().toBuffer();
}

describe('validateUpload', () => {
  it('crops 500x499 to 499x499', async () => {
    const r = await validateUpload(await image(500, 499));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.side).toBe(499);
    expect(await measure(r.bytes)).toEqual({
      format: 'jpeg',
      width: 499,
      height: 499,
    });
  });

  it('refuses 600x400 with its dimensions', async () => {
    expect(await validateUpload(await image(600, 400))).toEqual({
      ok: false,
      reason: 'not_square',
      width: 600,
      height: 400,
    });
  });

  it('refuses a 149 px square with its side', async () => {
    expect(await validateUpload(await image(149, 149))).toEqual({
      ok: false,
      reason: 'too_small',
      side: 149,
    });
  });

  it('accepts exactly 150 px', async () => {
    expect((await validateUpload(await image(150, 150))).ok).toBe(true);
  });

  it('refuses a text file', async () => {
    expect(await validateUpload(Buffer.from('not a picture'))).toEqual({
      ok: false,
      reason: 'not_image',
    });
  });

  it('refuses a decodable format outside JPEG, PNG and WebP', async () => {
    const gif = await sharp({
      create: { width: 200, height: 200, channels: 3, background: '#fff' },
    })
      .gif()
      .toBuffer();
    expect(await validateUpload(gif)).toEqual({
      ok: false,
      reason: 'not_image',
    });
  });

  it('refuses over 15 MiB before decoding', async () => {
    expect(await validateUpload(Buffer.alloc(15 * 1024 * 1024 + 1))).toEqual({
      ok: false,
      reason: 'too_large',
    });
  });

  it('keeps a PNG as PNG, also after a crop', async () => {
    const square = await validateUpload(await image(300, 300, 'png'));
    const skewed = await validateUpload(await image(300, 297, 'png'));
    expect(square.ok && skewed.ok).toBe(true);
    if (!square.ok || !skewed.ok) return;
    expect((await measure(square.bytes))?.format).toBe('png');
    expect((await measure(skewed.bytes))?.format).toBe('png');
    expect((await measure(skewed.bytes))?.width).toBe(297);
  });
});

describe('thumbnail', () => {
  it('never enlarges past the picture side', async () => {
    const t = await thumbnail(await image(400, 400), 1000);
    expect(await measure(t)).toEqual({
      format: 'jpeg',
      width: 400,
      height: 400,
    });
  });

  it('shrinks to the requested size', async () => {
    const t = await thumbnail(await image(400, 400, 'png'), 200);
    expect(await measure(t)).toEqual({
      format: 'jpeg',
      width: 200,
      height: 200,
    });
  });
});
