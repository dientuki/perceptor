// The cover is the one part of a filed track nobody reads back: a source that
// slips through unencoded, a quality that never reaches the encoder, an
// off-centre or enlarged square, or a back cover picked up as the front one all
// file the track as a success with no error anywhere. A picture copied between
// two tracks of an album that changes by one byte leaves the album mixed, just
// as silently. So this runs the real
// python/music_cover.py with the real Pillow and mutagen over real pictures and
// real Opus, MP3, FLAC and M4A files. It needs python3, Pillow, mutagen and
// ffmpeg, which the worker image has; elsewhere it is skipped with the reason
// logged. A fingerprint that depends on the container, or that reads a broken
// file as "no picture", leaves albums reported mixed or retagged for nothing.

// Spec 153, REQ-2 REQ-3 REQ-4 REQ-7 REQ-14 NFR-6 NFR-7; Spec 138, NFR-3; Spec 182, REQ-3 NFR-3 NFR-7

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { EncodeCancelledError } from '../encode/cancellation';
import {
  extractEmbeddedCover,
  musicCoverQuality,
  musicCoverSize,
  prepareMusicCover,
  readCoverFingerprint,
  releaseMusicCover,
  type PreparedCover,
} from './cover';
import { writeMusicTags, type MusicFileTags } from './write-tags';

function toolMissing(): string | null {
  const python = spawnSync('python3', ['-I', '-c', 'import mutagen, PIL']);
  if (python.error || python.status !== 0) return 'python3 with mutagen and Pillow is not available';
  const ffmpeg = spawnSync('ffmpeg', ['-version']);
  if (ffmpeg.error || ffmpeg.status !== 0) return 'ffmpeg is not available';
  return null;
}

const missing = toolMissing();
if (missing) {
  console.warn(`[cover.spec] skipped: ${missing}`);
}

function python(script: string, ...args: string[]): string {
  const result = spawnSync('python3', ['-I', '-c', script, ...args], { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(result.stderr);
  return result.stdout;
}

interface ImageFacts {
  format: string;
  size: [number, number];
  tables: Record<string, number[]>;
  pixels: number[][];
}

function inspect(path: string): ImageFacts {
  return JSON.parse(
    python(
      `
import json, sys
from PIL import Image
im = Image.open(sys.argv[1])
w, h = im.size
rgb = im.convert("RGB")
points = [(1, 1), (w - 2, 1), (w // 2, 1), (w // 2, h - 2)]
print(json.dumps({"format": im.format, "size": [w, h], "tables": getattr(im, "quantization", {}),
                  "pixels": [list(rgb.getpixel(p)) for p in points]}))
`,
      path,
    ),
  );
}

function tablesAt(quality: number): Record<string, number[]> {
  return JSON.parse(
    python(
      `
import io, json, sys
from PIL import Image
buf = io.BytesIO()
Image.new("RGB", (16, 16)).save(buf, "JPEG", quality=int(sys.argv[1]))
print(json.dumps(Image.open(buf).quantization))
`,
      String(quality),
    ),
  );
}

function jpeg(path: string, width: number, height: number, quality: number, colour = '0,128,0'): void {
  python(
    `
import sys
from PIL import Image
colour = tuple(int(c) for c in sys.argv[5].split(","))
Image.new("RGB", (int(sys.argv[2]), int(sys.argv[3])), colour).save(sys.argv[1], "JPEG", quality=int(sys.argv[4]))
`,
    path,
    String(width),
    String(height),
    String(quality),
    colour,
  );
}

const EMBED = `
import base64, sys
import mutagen
from mutagen.flac import FLAC, Picture
from mutagen.id3 import APIC, ID3
from mutagen.mp4 import MP4, MP4Cover
path, ext = sys.argv[1], sys.argv[2]
pictures = []
for spec in sys.argv[3:]:
    kind, source = spec.split("=", 1)
    with open(source, "rb") as handle:
        pictures.append((int(kind), handle.read()))
def block(kind, data):
    p = Picture()
    p.type, p.mime, p.data = kind, "image/jpeg", data
    return p
if ext == "mp3":
    id3 = ID3(path)
    for index, (kind, data) in enumerate(pictures):
        id3.add(APIC(encoding=3, mime="image/jpeg", type=kind, desc="p%d" % index, data=data))
    id3.save(path, v2_version=3)
elif ext == "flac":
    audio = FLAC(path)
    for kind, data in pictures:
        audio.add_picture(block(kind, data))
    audio.save()
elif ext == "m4a":
    audio = MP4(path)
    audio["covr"] = [MP4Cover(data) for _, data in pictures]
    audio.save()
else:
    audio = mutagen.File(path)
    for kind, data in pictures:
        audio.tags.append(("METADATA_BLOCK_PICTURE", base64.b64encode(block(kind, data).write()).decode("ascii")))
    audio.save()
`;

const SAMPLES = [
  { ext: 'opus', codec: ['-c:a', 'libopus'] },
  { ext: 'mp3', codec: ['-c:a', 'libmp3lame'] },
  { ext: 'flac', codec: ['-c:a', 'flac'] },
  { ext: 'm4a', codec: ['-c:a', 'aac'] },
] as const;

const sha256 = async (path: string) => createHash('sha256').update(await readFile(path)).digest('hex');
const signal = () => new AbortController().signal;

describe.skipIf(missing !== null)('music covers against the real script', () => {
  let dir: string;
  const produced: PreparedCover[] = [];

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'music-cover-'));
  });

  afterAll(async () => {
    for (const cover of produced) await releaseMusicCover(cover);
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  async function prepared(source: string, side: number, quality: number): Promise<PreparedCover> {
    const cover = await prepareMusicCover(1, source, side, quality, signal());
    expect(cover).not.toBeNull();
    produced.push(cover!);
    return cover!;
  }

  describe('prepareMusicCover', () => {
    it('re-encodes a square JPEG that already fits instead of passing it through', async () => {
      const source = join(dir, 'fits.jpg');
      jpeg(source, 400, 400, 95);
      const before = await sha256(source);

      const cover = await prepared(source, 500, 75);

      expect(cover.temporary).toBe(true);
      expect(cover.path).not.toBe(source);
      expect(await sha256(cover.path)).not.toBe(before);
      expect(await sha256(source)).toBe(before);
      const facts = inspect(cover.path);
      expect(facts.format).toBe('JPEG');
      expect(facts.size).toEqual([400, 400]);
      expect(facts.tables).toEqual(tablesAt(75));
    });

    it.each([50, 75, 95])('writes the quantization tables of quality %s', async (quality) => {
      const source = join(dir, `quality-${quality}.jpg`);
      jpeg(source, 600, 600, 90);

      const cover = await prepared(source, 500, quality);

      expect(inspect(cover.path).tables).toEqual(tablesAt(quality));
    });

    it('centre-crops a 1200x800 source and shrinks it to 500x500', async () => {
      const source = join(dir, 'wide.png');
      python(
        `
import sys
from PIL import Image
im = Image.new("RGB", (1200, 800), (0, 255, 0))
im.paste((255, 0, 0), (0, 0, 200, 800))
im.paste((0, 0, 255), (1000, 0, 1200, 800))
im.save(sys.argv[1], "PNG")
`,
        source,
      );

      const facts = inspect((await prepared(source, 500, 95)).path);

      expect(facts.format).toBe('JPEG');
      expect(facts.size).toEqual([500, 500]);
      for (const [red, green, blue] of facts.pixels) {
        expect(green).toBeGreaterThan(200);
        expect(red).toBeLessThan(60);
        expect(blue).toBeLessThan(60);
      }
    });

    it('never enlarges a 300 px source', async () => {
      const source = join(dir, 'small.jpg');
      jpeg(source, 300, 300, 90);

      expect(inspect((await prepared(source, 500, 75)).path).size).toEqual([300, 300]);
    });

    it('applies the EXIF orientation before cropping', async () => {
      const source = join(dir, 'rotated.jpg');
      python(
        `
import sys
from PIL import Image
im = Image.new("RGB", (200, 200), (255, 0, 0))
im.paste((0, 0, 255), (100, 0, 200, 200))
exif = Image.Exif()
exif[0x0112] = 6
im.save(sys.argv[1], "JPEG", quality=95, exif=exif.tobytes())
`,
        source,
      );

      const [, , top, bottom] = inspect((await prepared(source, 500, 95)).path).pixels;

      expect(top![0]).toBeGreaterThan(200);
      expect(bottom![2]).toBeGreaterThan(200);
    });

    it('answers null for no path, a missing file and a file that is not a picture', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const garbage = join(dir, 'garbage.jpg');
      await writeFile(garbage, 'not a picture');

      expect(await prepareMusicCover(1, null, 500, 75, signal())).toBeNull();
      expect(await prepareMusicCover(1, join(dir, 'absent.jpg'), 500, 75, signal())).toBeNull();
      expect(await prepareMusicCover(1, garbage, 500, 75, signal())).toBeNull();
      vi.restoreAllMocks();
    });

    it('propagates a cancellation', async () => {
      const source = join(dir, 'cancel.jpg');
      jpeg(source, 400, 400, 90);
      const controller = new AbortController();
      controller.abort();

      await expect(prepareMusicCover(1, source, 500, 75, controller.signal)).rejects.toBeInstanceOf(
        EncodeCancelledError,
      );
    });
  });

  describe.each(SAMPLES)('extractEmbeddedCover from $ext', ({ ext, codec }) => {
    let plain: string;
    let front: string;
    let back: string;

    beforeAll(async () => {
      plain = join(dir, `plain.${ext}`);
      const result = spawnSync('ffmpeg', [
        '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', ...codec, plain,
      ]);
      expect(result.status).toBe(0);
      front = join(dir, 'front.jpg');
      jpeg(front, 320, 240, 90, '255,0,0');
      back = join(dir, 'back.jpg');
      jpeg(back, 64, 64, 90, '0,0,255');
    });

    async function embedded(name: string, ...pictures: string[]): Promise<string> {
      const path = join(dir, `${name}.${ext}`);
      await copyFile(plain, path);
      python(EMBED, path, ext, ...pictures);
      return path;
    }

    it('writes out the front cover bytes and answers its size', async () => {
      // MP4 has no picture types: the first covr is the front one.
      const pictures = ext === 'm4a' ? [`3=${front}`, `4=${back}`] : [`4=${back}`, `3=${front}`];
      const path = await embedded('front-and-back', ...pictures);

      const cover = await extractEmbeddedCover(1, path, signal());
      expect(cover).not.toBeNull();
      produced.push(cover!);

      expect(cover).toMatchObject({ width: 320, height: 240, temporary: true });
      expect(await sha256(cover!.path)).toBe(await sha256(front));
    });

    it('keeps the same bytes through extract, cover-only write into another file and extract', async () => {
      const own = join(dir, 'own.jpg');
      jpeg(own, 200, 200, 80, '0,255,0');
      const source = await embedded('copy-source', `3=${front}`);
      const target = await embedded('copy-target', `3=${own}`);

      const copied = await extractEmbeddedCover(1, source, signal());
      expect(copied).not.toBeNull();
      produced.push(copied!);
      // A cover-only write ignores the tags.
      await writeMusicTags(
        { path: target, tags: { genres: [] } as unknown as MusicFileTags, coverPath: copied!.path, coverOnly: true },
        signal(),
      );
      const written = await extractEmbeddedCover(1, target, signal());
      expect(written).not.toBeNull();
      produced.push(written!);

      expect(await sha256(written!.path)).toBe(await sha256(copied!.path));
      expect(await sha256(written!.path)).toBe(await sha256(front));
    });

    it('fingerprints the front cover bytes, not the back one', async () => {
      const pictures = ext === 'm4a' ? [`3=${front}`, `4=${back}`] : [`4=${back}`, `3=${front}`];
      const path = await embedded('fingerprint', ...pictures);
      const before = await sha256(path);

      expect(await readCoverFingerprint(path, signal())).toEqual({ sha256: await sha256(front) });
      expect(await sha256(path)).toBe(before);
    });

    it('fingerprints a file with no picture as null', async () => {
      expect(await readCoverFingerprint(plain, signal())).toEqual({ sha256: null });
    });

    it.skipIf(ext === 'm4a')('fingerprints a back cover alone as null', async () => {
      const path = await embedded('fingerprint-back', `4=${back}`);

      expect(await readCoverFingerprint(path, signal())).toEqual({ sha256: null });
    });

    it('fingerprints a picture that cannot be decoded', async () => {
      const broken = join(dir, 'undecodable.jpg');
      await writeFile(broken, 'not a picture');
      const path = await embedded('fingerprint-broken', `3=${broken}`);

      expect(await readCoverFingerprint(path, signal())).toEqual({ sha256: await sha256(broken) });
    });

    it('rejects a corrupt file instead of fingerprinting it as having no picture', async () => {
      const path = join(dir, `corrupt.${ext}`);
      await writeFile(path, 'this is not audio at all');

      await expect(readCoverFingerprint(path, signal())).rejects.toThrow(/music cover: exit 1/);
    });

    it('answers null for a file with no picture', async () => {
      expect(await extractEmbeddedCover(1, plain, signal())).toBeNull();
    });

    it.skipIf(ext === 'm4a')('answers null for a back cover only', async () => {
      const path = await embedded('back-only', `4=${back}`);

      expect(await extractEmbeddedCover(1, path, signal())).toBeNull();
    });

    it('answers null for a front cover that cannot be decoded', async () => {
      const broken = join(dir, 'broken.jpg');
      await writeFile(broken, 'not a picture');
      const path = await embedded('broken', `3=${broken}`);

      expect(await extractEmbeddedCover(1, path, signal())).toBeNull();
    });
  });

  it('gives one picture the same fingerprint in MP3, Opus, FLAC and M4A', async () => {
    const picture = join(dir, 'shared.jpg');
    jpeg(picture, 500, 500, 90, '12,34,56');
    const fingerprints: Record<string, string | null> = {};

    for (const { ext, codec } of SAMPLES) {
      const path = join(dir, `shared.${ext}`);
      const result = spawnSync('ffmpeg', [
        '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', ...codec, path,
      ]);
      expect(result.status).toBe(0);
      python(EMBED, path, ext, `3=${picture}`);
      fingerprints[ext] = (await readCoverFingerprint(path, signal())).sha256;
    }

    const expected = await sha256(picture);
    expect(fingerprints).toEqual({ opus: expected, mp3: expected, flac: expected, m4a: expected });
  });

  it('rejects, rather than answering "no picture", when the audio file cannot be read', async () => {
    await expect(extractEmbeddedCover(1, join(dir, 'absent.flac'), signal())).rejects.toThrow(/music cover: exit 1/);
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

describe('musicCoverQuality', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([1, 50, 75, 100])('keeps the in-range integer %s', (value) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(musicCoverQuality(value)).toBe(value);
    expect(warn).not.toHaveBeenCalled();
  });

  it.each([0, 101, '75', null, undefined, 80.5, Number.NaN])('defaults %s to 75 and logs it', (value) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(musicCoverQuality(value)).toBe(75);
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
