// A wrong loudness reading raises no error anywhere: the file is filed, tagged and plays at the
// wrong level. The defects defended against are the Opus header's output gain being ignored, an
// album read as the average of its tracks, a mono track's peak lowered by the mix to stereo,
// silence read as a level, and a missing or broken file producing a value instead of failing. It
// runs the real FFmpeg and compares against an independent ebur128 reading; without ffmpeg,
// python3 and mutagen it is skipped with the reason logged.

// Spec 178, REQ-3 REQ-6 REQ-8 NFR-1 NFR-2 NFR-9 AC-8

import { spawnSync } from 'node:child_process';
import { copyFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { EncodeCancelledError } from '../encode/cancellation';
import { measureLoudness, type Loudness } from './loudness';
import { writeMusicTags, type MusicFileTags } from './write-tags';

function toolMissing(): string | null {
  const python = spawnSync('python3', ['-I', '-c', 'import mutagen']);
  if (python.error || python.status !== 0) return 'python3 with mutagen is not available';
  const ffmpeg = spawnSync('ffmpeg', ['-version']);
  if (ffmpeg.error || ffmpeg.status !== 0) return 'ffmpeg is not available';
  return null;
}

const missing = toolMissing();
if (missing) {
  console.warn(`[loudness.spec] skipped: ${missing}`);
}

const TAGS: MusicFileTags = {
  title: 'Tone', artist: 'A', artists: [], albumArtist: 'A', album: 'B',
  trackNumber: 1, trackTotal: 1, discNumber: 1, discTotal: 1, year: null, genres: [],
  compilation: false, recordingMbid: null, releaseMbid: null, releaseGroupMbid: null,
  artistMbids: [], albumArtistMbid: null, provenanceProvider: null, provenanceSource: null,
  provenanceEncodedAt: null, provenanceSourceQuality: null,
};

const HEADER_GAIN = `
import struct, sys
from mutagen.ogg import OggPage
path, decibels = sys.argv[1], float(sys.argv[2])
pages = []
with open(path, "rb") as handle:
    while True:
        try:
            pages.append(OggPage(handle))
        except EOFError:
            break
head = pages[0].packets[0]
assert head.startswith(b"OpusHead")
pages[0].packets[0] = head[:16] + struct.pack("<h", int(decibels * 256)) + head[18:]
with open(path, "wb") as handle:
    handle.write(b"".join(page.write() for page in pages))
`;

const READ_R128 = `
import sys, mutagen
print(mutagen.File(sys.argv[1])["R128_TRACK_GAIN"][0])
`;

function run(binary: string, args: string[]): { stdout: string; stderr: string } {
  const result = spawnSync(binary, args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${binary} exited ${result.status}: ${result.stderr}`);
  return { stdout: result.stdout, stderr: result.stderr };
}

function referenceLufs(inputs: string[], filter?: string): number {
  const args = ['-hide_banner', '-nostats', ...inputs.flatMap((path) => ['-i', path])];
  if (filter) args.push('-filter_complex', filter, '-map', '[out]');
  else args.push('-af', 'ebur128=framelog=quiet');
  const { stderr } = run('ffmpeg', [...args, '-f', 'null', '-']);
  return Number([...stderr.matchAll(/I:\s+(-?[\d.]+) LUFS/g)].at(-1)![1]);
}

function measured(loudness: Loudness): { lufs: number; peak: number } {
  if (loudness.silent) throw new Error('read as silent');
  return loudness;
}

const decibels = (peak: number) => 20 * Math.log10(peak);
const signal = () => new AbortController().signal;

describe.skipIf(missing !== null)('measureLoudness against the real FFmpeg', { timeout: 60_000 }, () => {
  let dir: string;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'loudness-'));
  });

  afterAll(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  function tone(name: string, options: { volume?: string; seconds?: number; rate?: number; channels?: number } = {}) {
    const path = join(dir, name);
    const { volume = '0dB', seconds = 4, rate = 48000, channels = 1 } = options;
    run('ffmpeg', [
      '-v', 'error', '-y', '-f', 'lavfi', '-i', `sine=frequency=997:sample_rate=${rate}:duration=${seconds}`,
      '-af', `volume=${volume}`, '-ac', String(channels), path,
    ]);
    return path;
  }

  it('reads the integrated loudness and the sample peak of one file', async () => {
    const path = tone('one.flac');
    const result = measured(await measureLoudness([path], signal()));
    expect(Math.abs(result.lufs - referenceLufs([path]))).toBeLessThanOrEqual(0.1);
    expect(Math.abs(decibels(result.peak) - decibels(1 / 8))).toBeLessThanOrEqual(0.1);
  });

  // Spec 178, AC-8
  it('accounts for the Opus header output gain in the gain written to the file', async () => {
    const plain = tone('plain.opus');
    const gained = join(dir, 'gained.opus');
    await copyFile(plain, gained);
    run('python3', ['-I', '-c', HEADER_GAIN, gained, '-6']);
    const unshifted = referenceLufs([plain]);

    const result = measured(await measureLoudness([gained], signal()));
    expect(Math.abs(result.lufs - (unshifted - 6))).toBeLessThanOrEqual(0.2);

    await writeMusicTags({ path: gained, tags: TAGS, coverPath: null, loudness: result }, signal());
    const written = Number(run('python3', ['-I', '-c', READ_R128, gained]).stdout);
    expect(Math.abs(written / 256 - (-23 - (unshifted - 6)))).toBeLessThanOrEqual(0.2);
  });

  it('measures an album as one programme, not as the average of its tracks', async () => {
    const loud = tone('loud.flac', { volume: '12dB' });
    const quiet = tone('quiet.flac', { volume: '-18dB' });
    const joined = referenceLufs([loud, quiet], '[0:a][1:a]concat=n=2:v=0:a=1,ebur128=framelog=quiet[out]');
    const average = (referenceLufs([loud]) + referenceLufs([quiet])) / 2;
    expect(Math.abs(joined - average)).toBeGreaterThan(5);

    const result = measured(await measureLoudness([loud, quiet], signal()));
    expect(Math.abs(result.lufs - joined)).toBeLessThanOrEqual(0.2);
  });

  it('takes files of different sample rates and channel counts, with a mono peak not lowered by the mix', async () => {
    const mono = tone('mono.flac', { volume: '12dB', rate: 44100, channels: 1 });
    const stereo = tone('stereo.opus', { volume: '-12dB', channels: 2 });
    const reference = referenceLufs(
      [mono, stereo],
      '[0:a]aformat=sample_rates=48000:channel_layouts=stereo[a];[1:a]aformat=sample_rates=48000:channel_layouts=stereo[b];[a][b]concat=n=2:v=0:a=1,ebur128=framelog=quiet[out]',
    );

    const result = measured(await measureLoudness([mono, stereo], signal()));

    expect(Math.abs(result.lufs - reference)).toBeLessThanOrEqual(0.2);
    expect(Math.abs(decibels(result.peak) - (decibels(1 / 8) + 12))).toBeLessThanOrEqual(0.2);
  });

  it('reads digital silence and a file shorter than one gating block as silent', async () => {
    const silence = tone('silence.flac', { volume: '0' });
    const short = tone('short.flac', { seconds: 0.1 });
    expect(await measureLoudness([silence], signal())).toEqual({ silent: true });
    expect(await measureLoudness([short], signal())).toEqual({ silent: true });
  });

  it('still measures an album that holds a silent track', async () => {
    const loud = tone('with-silence-loud.flac');
    const silence = tone('with-silence.flac', { volume: '0' });
    const result = measured(await measureLoudness([loud, silence], signal()));
    expect(Math.abs(result.lufs - referenceLufs([loud]))).toBeLessThanOrEqual(0.2);
  });

  it('fails on a missing or unreadable file, alone or inside an album', async () => {
    const good = tone('good.flac');
    const broken = join(dir, 'broken.flac');
    await writeFile(broken, 'not audio at all');
    await expect(measureLoudness([join(dir, 'gone.flac')], signal())).rejects.toThrow(/loudness/);
    await expect(measureLoudness([broken], signal())).rejects.toThrow(/loudness/);
    await expect(measureLoudness([good, join(dir, 'gone.flac')], signal())).rejects.toThrow(/loudness/);
  });

  it('rejects with EncodeCancelledError when aborted', async () => {
    const path = tone('abort.flac');
    const controller = new AbortController();
    const promise = measureLoudness([path], controller.signal);
    controller.abort();
    await expect(promise).rejects.toBeInstanceOf(EncodeCancelledError);
  });
});
