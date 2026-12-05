import { afterEach, describe, expect, it, vi } from 'vitest';
import { coverResizeArgs, musicCoverSize, usableAsIs } from './cover';

function vfOf(args: string[]): string {
  const index = args.indexOf('-vf');
  expect(index).toBeGreaterThanOrEqual(0);
  return args[index + 1] ?? '';
}

// Defends Spec 138, REQ-2 REQ-3 NFR-3 NFR-5: the cover embedded into a filed
// music track. A wrong filter embeds a cover that is non-square, off-centre,
// letterboxed, enlarged or larger than the configured side, and an untrusted
// coverSize let through embeds whatever api sent; every one of these files the
// track as a success with no error anywhere. Real ffmpeg arguments and probe
// shapes, no mocks beyond silencing the warning.
describe('coverResizeArgs', () => {
  it('crops to a centred min(iw,ih) square before scaling both axes to min(side, ...)', () => {
    const vf = vfOf(coverResizeArgs('/in/cover.jpg', '/tmp/out.jpg', 500));
    const crop = vf.indexOf("crop='min(iw,ih)':'min(iw,ih)'");
    const scale = vf.indexOf("scale='min(500,iw)':'min(500,ih)'");
    expect(crop).toBe(0);
    expect(scale).toBeGreaterThan(crop);
    expect(vf).toContain('flags=lanczos');
  });

  it('never letterboxes or keeps the aspect ratio', () => {
    const vf = vfOf(coverResizeArgs('/in/cover.jpg', '/tmp/out.jpg', 500));
    expect(vf).not.toContain('force_original_aspect_ratio');
    expect(vf).not.toContain('pad');
  });

  it('uses the side it is given, reads the input and writes one JPEG frame to the output', () => {
    const args = coverResizeArgs('/in/cover.png', '/tmp/out.jpg', 1000);
    expect(vfOf(args)).toContain("scale='min(1000,iw)':'min(1000,ih)'");
    expect(args[args.indexOf('-i') + 1]).toBe('/in/cover.png');
    expect(args[args.length - 1]).toBe('/tmp/out.jpg');
    expect(args[args.indexOf('-c:v') + 1]).toBe('mjpeg');
    expect(args[args.indexOf('-frames:v') + 1]).toBe('1');
  });
});

describe('usableAsIs', () => {
  const jpeg = (width: number, height: number) => [
    { codec_type: 'video', codec_name: 'mjpeg', width, height },
  ];

  it('accepts a square JPEG exactly the side', () => {
    expect(usableAsIs(jpeg(500, 500), 500)).toBe(true);
  });

  it('accepts a square JPEG smaller than the side, never enlarging it', () => {
    expect(usableAsIs(jpeg(400, 400), 500)).toBe(true);
  });

  it('rejects a non-square JPEG within the side', () => {
    expect(usableAsIs(jpeg(400, 300), 500)).toBe(false);
  });

  it('rejects a square JPEG larger than the side', () => {
    expect(usableAsIs(jpeg(600, 600), 500)).toBe(false);
  });

  it('rejects a square PNG', () => {
    expect(usableAsIs([{ codec_type: 'video', codec_name: 'png', width: 300, height: 300 }], 500)).toBe(false);
  });

  it('rejects zero dimensions and more than one stream', () => {
    expect(usableAsIs(jpeg(0, 0), 500)).toBe(false);
    expect(usableAsIs([...jpeg(300, 300), ...jpeg(300, 300)], 500)).toBe(false);
  });
});

describe('musicCoverSize', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([1000, 100, 3000, 500])('keeps the in-range integer %s', (value) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(musicCoverSize(value)).toBe(value);
    expect(warn).not.toHaveBeenCalled();
  });

  it.each([99, 3001, '1000', null, undefined, 1.5, Number.NaN, -500])(
    'defaults %s to 500 and logs it',
    (value) => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      expect(musicCoverSize(value)).toBe(500);
      expect(warn).toHaveBeenCalledTimes(1);
    },
  );
});
