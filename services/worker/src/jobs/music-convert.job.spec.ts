// Defends against the silent failures of a music conversion: deleting the downloaded input (api
// deletes it only after recording the final file, so a crash would send the user to a needless
// re-download), leaving a `.convert.part` behind after a failure or a cancel, reporting anything
// after a cancel, keeping the written output when api answers `download_gone`, and reporting a
// final name whose extension does not match the container FFmpeg was told to write.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  details: vi.fn(),
  started: vi.fn(),
  converted: vi.fn(),
  failed: vi.fn(),
  metadata: vi.fn(),
  capture: vi.fn(),
  graphql: vi.fn(),
}));

vi.mock('../api/music-convert-reports', () => ({
  musicConvertDetails: (...a: unknown[]) => h.details(...a),
  musicConvertStarted: (...a: unknown[]) => h.started(...a),
  musicTrackConverted: (...a: unknown[]) => h.converted(...a),
  musicConvertFailed: (...a: unknown[]) => h.failed(...a),
}));
vi.mock('../api/graphql-client', () => ({
  fetchGraphQL: (...a: unknown[]) => h.graphql(...a),
}));
vi.mock('../ffmpeg/metadata', () => ({
  getMetadata: (...a: unknown[]) => h.metadata(...a),
}));
vi.mock('../ffmpeg/capture', () => ({
  runFfmpegCapture: (...a: unknown[]) => h.capture(...a),
}));

import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Job } from 'bullmq';
import { handleMusicConvert, probedFacts } from './music-convert.job';
import type { MusicConvertJob } from '../queue/types';
import { KeyedError } from '../i18n/keyed-error';
import { EncodeCancelledError, musicConvertCancellation } from '../encode/cancellation';

const ID = 31;
const INPUT_BYTES = 'downloaded opus in webm';
const asJob = (data: MusicConvertJob) => ({ data }) as Job<MusicConvertJob>;
const gone = () => new KeyedError('error.music.download_gone', 'gone');

const WEBM_OPUS = {
  streams: [{ codec_type: 'audio', codec_name: 'opus', sample_rate: '48000' }],
  format: { format_name: 'matroska,webm', duration: '201.5', bit_rate: '141000' },
};
const OGG_OPUS = {
  streams: [{ codec_type: 'audio', codec_name: 'opus', sample_rate: '48000' }],
  format: { format_name: 'ogg', duration: '201.48', bit_rate: '139000' },
};
const MP3 = {
  streams: [{ codec_type: 'audio', codec_name: 'mp3', sample_rate: '48000', bit_rate: '245000' }],
  format: { format_name: 'mp3', duration: '201.52' },
};
const M4A_AAC = {
  streams: [{ codec_type: 'audio', codec_name: 'aac', sample_rate: '44100', bit_rate: '128000' }],
  format: { format_name: 'mov,mp4,m4a,3gp,3g2,mj2', duration: '180.0' },
};

let dir: string;
let input: string;

function details(over: Partial<{ inputPath: string; targetFormat: string; conversionEnabled: boolean }> = {}) {
  return { id: ID, inputPath: input, targetFormat: 'opus', conversionEnabled: false, ...over };
}

function probeBy(byPath: Record<string, unknown>) {
  h.metadata.mockImplementation(async (path: string) => {
    if (!(path in byPath)) throw new KeyedError('error.encode.probe_failed', `no probe for ${path}`);
    return { metadata: byPath[path], raw: '' };
  });
}

function ffmpegWrites(content = 'converted bytes') {
  h.capture.mockImplementation(async (args: string[]) => {
    await writeFile(args[args.length - 1], content);
    return { code: 0, stdoutBytes: 0, stderr: '' };
  });
}

async function files(): Promise<string[]> {
  return (await readdir(dir)).sort();
}

async function inputUntouched(): Promise<void> {
  expect(await readFile(input, 'utf8')).toBe(INPUT_BYTES);
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'music-convert-spec-'));
  input = join(dir, '01 Track.webm');
  await writeFile(input, INPUT_BYTES);
  h.details.mockReset().mockResolvedValue(details());
  h.started.mockReset().mockResolvedValue(true);
  h.converted.mockReset().mockResolvedValue(true);
  h.failed.mockReset().mockResolvedValue(true);
  h.metadata.mockReset();
  h.capture.mockReset();
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await rm(dir, { recursive: true, force: true });
});

describe('handleMusicConvert — success', () => {
  it('remuxes webm to .opus through the temp file and reports the final file, never deleting the input', async () => {
    probeBy({ [input]: WEBM_OPUS, [join(dir, '01 Track.opus')]: OGG_OPUS });
    ffmpegWrites();

    await handleMusicConvert(asJob({ trackDownloadId: ID }));

    const args = h.capture.mock.calls[0][0] as string[];
    expect(args[args.length - 1]).toBe(`${input}.convert.part`);
    expect(args).toEqual(expect.arrayContaining(['-c:a', 'copy', '-f', 'ogg']));
    expect(h.started).toHaveBeenCalledWith(ID);
    expect(h.converted).toHaveBeenCalledWith(ID, {
      relativePath: '01 Track.opus',
      conversion: 'REMUXED',
      container: 'ogg',
      codec: 'opus',
      bitrateKbps: 139,
      durationMs: 201480,
      sourceCodec: 'opus',
      sourceBitrateKbps: 141,
      sourceBitrateMode: null,
      sourceBitDepth: null,
      sourceSampleRateHz: 48000,
    });
    expect(h.failed).not.toHaveBeenCalled();
    expect(await files()).toEqual(['01 Track.opus', '01 Track.webm']);
    await inputUntouched();
    expect((await stat(join(dir, '01 Track.opus'))).mode & 0o777).toBe(0o664);
  });

  it('converts to .mp3 with the mp3 extension and the measured bitrate', async () => {
    h.details.mockResolvedValue(details({ targetFormat: 'mp3', conversionEnabled: true }));
    probeBy({ [input]: WEBM_OPUS, [join(dir, '01 Track.mp3')]: MP3 });
    ffmpegWrites();

    await handleMusicConvert(asJob({ trackDownloadId: ID }));

    const args = h.capture.mock.calls[0][0] as string[];
    expect(args).toEqual(expect.arrayContaining(['-c:a', 'libmp3lame', '-q:a', '0', '-f', 'mp3']));
    expect(h.converted).toHaveBeenCalledWith(ID, expect.objectContaining({
      relativePath: '01 Track.mp3',
      conversion: 'CONVERTED',
      codec: 'mp3',
      container: 'mp3',
      bitrateKbps: 245,
    }));
    expect(await files()).toEqual(['01 Track.mp3', '01 Track.webm']);
    await inputUntouched();
  });

  it('keeps a file already in its standard container: no FFmpeg, no new file, the input name reported', async () => {
    input = join(dir, '02 Track.m4a');
    await writeFile(input, INPUT_BYTES);
    h.details.mockResolvedValue(details({ targetFormat: 'flac', conversionEnabled: true }));
    probeBy({ [input]: M4A_AAC });

    await handleMusicConvert(asJob({ trackDownloadId: ID }));

    expect(h.capture).not.toHaveBeenCalled();
    expect(h.converted).toHaveBeenCalledWith(ID, {
      relativePath: '02 Track.m4a',
      conversion: 'KEPT',
      container: 'mov',
      codec: 'aac',
      bitrateKbps: 128,
      durationMs: 180000,
      sourceCodec: 'aac',
      sourceBitrateKbps: 128,
      sourceBitrateMode: null,
      sourceBitDepth: null,
      sourceSampleRateHz: 44100,
    });
    await inputUntouched();
  });

  it('reports the input facts, not the output, when a 24-bit flac is converted to mp3', async () => {
    input = join(dir, '03 Track.flac');
    await writeFile(input, INPUT_BYTES);
    h.details.mockResolvedValue(details({ targetFormat: 'mp3', conversionEnabled: true }));
    probeBy({
      [input]: {
        streams: [
          { codec_type: 'audio', codec_name: 'flac', sample_rate: '96000', bits_per_raw_sample: '24', bit_rate: '2900000' },
        ],
        format: { format_name: 'flac', duration: '200' },
      },
      [join(dir, '03 Track.mp3')]: {
        streams: [{ codec_type: 'audio', codec_name: 'mp3', sample_rate: '48000', bit_rate: '245000' }],
        format: { format_name: 'mp3', duration: '200' },
      },
    });
    ffmpegWrites();

    await handleMusicConvert(asJob({ trackDownloadId: ID }));

    expect(h.converted).toHaveBeenCalledWith(ID, expect.objectContaining({
      conversion: 'CONVERTED',
      codec: 'mp3',
      bitrateKbps: 245,
      sourceCodec: 'flac',
      sourceBitrateKbps: 2900,
      sourceBitrateMode: null,
      sourceBitDepth: 24,
      sourceSampleRateHz: 96000,
    }));
  });

  it('reads the bitrate mode from the mp3 input header on a KEPT file', async () => {
    input = join(dir, '04 Track.mp3');
    await writeFile(input, Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0x44]), Buffer.alloc(32), Buffer.from('Xing'), Buffer.alloc(400)]));
    h.details.mockResolvedValue(details({ targetFormat: 'flac', conversionEnabled: true }));
    probeBy({ [input]: MP3 });

    await handleMusicConvert(asJob({ trackDownloadId: ID }));

    expect(h.capture).not.toHaveBeenCalled();
    expect(h.converted).toHaveBeenCalledWith(ID, expect.objectContaining({
      conversion: 'KEPT',
      sourceCodec: 'mp3',
      sourceBitrateKbps: 245,
      sourceBitrateMode: 'VBR',
    }));
  });

  it('sends null bitrate mode for a non-mp3 source, never a codec default', async () => {
    probeBy({ [input]: WEBM_OPUS, [join(dir, '01 Track.opus')]: OGG_OPUS });
    ffmpegWrites();

    await handleMusicConvert(asJob({ trackDownloadId: ID }));

    expect(h.converted.mock.calls[0][1].sourceBitrateMode).toBeNull();
  });
});

describe('handleMusicConvert — failure', () => {
  it('reports convert_failed and leaves no temp file when FFmpeg exits non-zero', async () => {
    probeBy({ [input]: WEBM_OPUS });
    h.capture.mockImplementation(async (args: string[]) => {
      await writeFile(args[args.length - 1], 'half written');
      return { code: 1, stdoutBytes: 0, stderr: 'Permission denied' };
    });

    await handleMusicConvert(asJob({ trackDownloadId: ID }));

    expect(h.failed).toHaveBeenCalledWith(ID, 'error.music.convert_failed', true);
    expect(h.converted).not.toHaveBeenCalled();
    expect(await files()).toEqual(['01 Track.webm']);
    await inputUntouched();
  });

  it('removes the renamed output too when the final file cannot be probed', async () => {
    probeBy({ [input]: WEBM_OPUS });
    ffmpegWrites();

    await handleMusicConvert(asJob({ trackDownloadId: ID }));

    expect(h.failed).toHaveBeenCalledWith(ID, 'error.music.convert_failed', true);
    expect(await files()).toEqual(['01 Track.webm']);
    await inputUntouched();
  });

  it('reports convert_unreadable when the probe fails, running nothing', async () => {
    probeBy({});

    await handleMusicConvert(asJob({ trackDownloadId: ID }));

    expect(h.failed).toHaveBeenCalledWith(ID, 'error.music.convert_unreadable', true);
    expect(h.capture).not.toHaveBeenCalled();
    await inputUntouched();
  });

  it('reports convert_unreadable when the probe finds no audio stream', async () => {
    probeBy({ [input]: { streams: [{ codec_type: 'video', codec_name: 'vp9' }], format: { format_name: 'webm' } } });

    await handleMusicConvert(asJob({ trackDownloadId: ID }));

    expect(h.failed).toHaveBeenCalledWith(ID, 'error.music.convert_unreadable', true);
    expect(h.capture).not.toHaveBeenCalled();
  });
});

describe('handleMusicConvert — cancellation', () => {
  it('removes the temp file and reports nothing when cancelled mid-FFmpeg', async () => {
    probeBy({ [input]: WEBM_OPUS });
    h.capture.mockImplementation(async (args: string[], signal: AbortSignal) => {
      await writeFile(args[args.length - 1], 'partial');
      expect(musicConvertCancellation.cancel(ID)).toBe(true);
      expect(signal.aborted).toBe(true);
      throw new EncodeCancelledError();
    });

    await handleMusicConvert(asJob({ trackDownloadId: ID }));

    expect(h.converted).not.toHaveBeenCalled();
    expect(h.failed).not.toHaveBeenCalled();
    expect(await files()).toEqual(['01 Track.webm']);
    await inputUntouched();
  });

  it('reports nothing when the cancel lands after FFmpeg exited cleanly', async () => {
    probeBy({ [input]: WEBM_OPUS, [join(dir, '01 Track.opus')]: OGG_OPUS });
    h.capture.mockImplementation(async (args: string[]) => {
      await writeFile(args[args.length - 1], 'complete');
      musicConvertCancellation.cancel(ID);
      return { code: 0, stdoutBytes: 0, stderr: '' };
    });

    await handleMusicConvert(asJob({ trackDownloadId: ID }));

    expect(h.converted).not.toHaveBeenCalled();
    expect(h.failed).not.toHaveBeenCalled();
    expect(await files()).toEqual(['01 Track.webm']);
  });

  it('releases the registry entry, so a later cancel for the id finds nothing running', async () => {
    probeBy({ [input]: WEBM_OPUS, [join(dir, '01 Track.opus')]: OGG_OPUS });
    ffmpegWrites();

    await handleMusicConvert(asJob({ trackDownloadId: ID }));

    expect(musicConvertCancellation.cancel(ID)).toBe(false);
  });
});

describe('handleMusicConvert — download_gone', () => {
  it('abandons silently when details answers download_gone', async () => {
    h.details.mockRejectedValue(gone());

    await handleMusicConvert(asJob({ trackDownloadId: ID }));

    expect(h.started).not.toHaveBeenCalled();
    expect(h.metadata).not.toHaveBeenCalled();
    expect(h.failed).not.toHaveBeenCalled();
  });

  it('abandons silently when started answers download_gone', async () => {
    h.started.mockRejectedValue(gone());

    await handleMusicConvert(asJob({ trackDownloadId: ID }));

    expect(h.metadata).not.toHaveBeenCalled();
    expect(h.failed).not.toHaveBeenCalled();
  });

  it('deletes the output it wrote, never the input, when musicTrackConverted answers download_gone', async () => {
    probeBy({ [input]: WEBM_OPUS, [join(dir, '01 Track.opus')]: OGG_OPUS });
    ffmpegWrites();
    h.converted.mockRejectedValue(gone());

    await handleMusicConvert(asJob({ trackDownloadId: ID }));

    expect(h.failed).not.toHaveBeenCalled();
    expect(await files()).toEqual(['01 Track.webm']);
    await inputUntouched();
  });

  it('never deletes the input of a KEPT file when musicTrackConverted answers download_gone', async () => {
    input = join(dir, '02 Track.m4a');
    await writeFile(input, INPUT_BYTES);
    probeBy({ [input]: M4A_AAC });
    h.converted.mockRejectedValue(gone());

    await handleMusicConvert(asJob({ trackDownloadId: ID }));

    await inputUntouched();
  });

  it('reports nothing more and leaves no temp file when musicConvertFailed answers download_gone', async () => {
    probeBy({ [input]: WEBM_OPUS });
    h.capture.mockResolvedValue({ code: 1, stdoutBytes: 0, stderr: '' });
    h.failed.mockRejectedValue(gone());

    await expect(handleMusicConvert(asJob({ trackDownloadId: ID }))).resolves.toBeUndefined();
    expect(await files()).toEqual(['01 Track.webm']);
  });
});

describe('handleMusicConvert — payload', () => {
  it('discards a payload without a numeric trackDownloadId', async () => {
    await handleMusicConvert(asJob({ musicTrackDownloadId: ID } as unknown as MusicConvertJob));

    expect(h.details).not.toHaveBeenCalled();
  });
});

describe('probedFacts', () => {
  it('sends null, never 0, for an absent bitrate or duration', () => {
    expect(
      probedFacts({ streams: [{ codec_type: 'audio', codec_name: 'opus' }], format: { format_name: 'ogg' } }),
    ).toEqual({ container: 'ogg', codec: 'opus', bitrateKbps: null, durationMs: null });
  });

  it('prefers the stream bitrate and reads the first format name', () => {
    expect(probedFacts(M4A_AAC)).toEqual({
      container: 'mov',
      codec: 'aac',
      bitrateKbps: 128,
      durationMs: 180000,
    });
  });
});

describe('handleMusicConvert — segment of a disc image', () => {
  const FLAC_IMAGE = {
    streams: [{ codec_type: 'audio', codec_name: 'flac', sample_rate: '44100', bits_per_raw_sample: '24' }],
    format: { format_name: 'flac', duration: '2700' },
  };
  const CUT = { streams: FLAC_IMAGE.streams, format: { format_name: 'flac', duration: '240' } };
  const segment = { startFrame: 0, endFrame: 18000, trackNumber: 3 };

  async function image(over: { targetFormat?: string; conversionEnabled?: boolean } = {}) {
    input = join(dir, 'album.flac');
    await writeFile(input, INPUT_BYTES);
    await rm(join(dir, '01 Track.webm'));
    h.details.mockResolvedValue({ ...details({ targetFormat: 'flac', conversionEnabled: true, ...over }), segment });
  }

  it.each([
    ['a FLAC target', { targetFormat: 'flac', conversionEnabled: true }],
    ['conversion off', { targetFormat: 'opus', conversionEnabled: false }],
  ])('encodes FLAC beside the image and reports REMUXED with %s', async (_name, over) => {
    await image(over);
    probeBy({ [input]: FLAC_IMAGE, [join(dir, 'album.track-03.flac')]: CUT });
    ffmpegWrites();

    await handleMusicConvert(asJob({ trackDownloadId: ID }));

    const args = h.capture.mock.calls[0][0] as string[];
    expect(args).toEqual(expect.arrayContaining(['-c:a', 'flac']));
    expect(args).not.toContain('copy');
    expect(args).not.toContain('-ar');
    expect(h.converted).toHaveBeenCalledWith(ID, expect.objectContaining({
      relativePath: 'album.track-03.flac',
      conversion: 'REMUXED',
      durationMs: 240000,
      sourceBitDepth: 24,
    }));
    expect(await files()).toEqual(['album.flac', 'album.track-03.flac']);
    await inputUntouched();
  });

  it('cuts and converts to a lossy target in one step', async () => {
    await image({ targetFormat: 'mp3' });
    probeBy({ [input]: FLAC_IMAGE, [join(dir, 'album.track-03.mp3')]: MP3 });
    ffmpegWrites();

    await handleMusicConvert(asJob({ trackDownloadId: ID }));

    expect(h.capture).toHaveBeenCalledTimes(1);
    expect(h.converted).toHaveBeenCalledWith(ID, expect.objectContaining({
      relativePath: 'album.track-03.mp3',
      conversion: 'CONVERTED',
    }));
    await inputUntouched();
  });

  it('leaves only the image when FFmpeg fails', async () => {
    await image();
    probeBy({ [input]: FLAC_IMAGE });
    h.capture.mockImplementation(async (args: string[]) => {
      await writeFile(args[args.length - 1], 'half');
      return { code: 1, stdoutBytes: 0, stderr: '' };
    });

    await handleMusicConvert(asJob({ trackDownloadId: ID }));

    expect(h.failed).toHaveBeenCalledWith(ID, 'error.music.convert_failed', true);
    expect(await files()).toEqual(['album.flac']);
    await inputUntouched();
  });

  it('leaves only the image on cancel and on download_gone', async () => {
    await image();
    probeBy({ [input]: FLAC_IMAGE, [join(dir, 'album.track-03.flac')]: CUT });
    h.capture.mockImplementationOnce(async (args: string[]) => {
      await writeFile(args[args.length - 1], 'partial');
      musicConvertCancellation.cancel(ID);
      throw new EncodeCancelledError();
    });

    await handleMusicConvert(asJob({ trackDownloadId: ID }));
    expect(await files()).toEqual(['album.flac']);

    ffmpegWrites();
    h.converted.mockRejectedValue(gone());
    await handleMusicConvert(asJob({ trackDownloadId: ID }));
    expect(await files()).toEqual(['album.flac']);
    await inputUntouched();
  });

  it('reports convert_unreadable for an unknown sample rate, running nothing', async () => {
    await image();
    probeBy({ [input]: { streams: [{ codec_type: 'audio', codec_name: 'flac' }], format: { format_name: 'flac' } } });

    await handleMusicConvert(asJob({ trackDownloadId: ID }));

    expect(h.failed).toHaveBeenCalledWith(ID, 'error.music.convert_unreadable', true);
    expect(h.capture).not.toHaveBeenCalled();
    await inputUntouched();
  });

  it('asks api for the segment', async () => {
    const actual = await vi.importActual<typeof import('../api/music-convert-reports')>(
      '../api/music-convert-reports',
    );
    h.graphql.mockResolvedValue({ musicConvertDetails: {} });

    await actual.musicConvertDetails(ID);

    expect(String(h.graphql.mock.calls[0][0]).replace(/\s+/g, ' ')).toContain(
      'segment { startFrame endFrame startMs endMs trackNumber }',
    );
  });
});

// Spec 162, REQ-6
describe('handleMusicConvert — millisecond segment of a full-album video', () => {
  const segment = { startMs: 61000, endMs: 245500, trackNumber: 4 };
  const CUT_OPUS = { streams: WEBM_OPUS.streams, format: { format_name: 'ogg', duration: '184.5', bit_rate: '139000' } };

  function withSegment(over: Record<string, unknown>, seg: Record<string, unknown> = segment) {
    h.details.mockResolvedValue({ ...details(over), segment: seg });
  }

  it('stream copies an Opus input with conversion off into .opus, never FLAC', async () => {
    withSegment({ targetFormat: 'opus', conversionEnabled: false });
    probeBy({ [input]: WEBM_OPUS, [join(dir, '01 Track.track-04.opus')]: CUT_OPUS });
    ffmpegWrites();

    await handleMusicConvert(asJob({ trackDownloadId: ID }));

    const args = h.capture.mock.calls[0][0] as string[];
    expect(args).toEqual(expect.arrayContaining(['-c:a', 'copy', '-f', 'ogg']));
    expect(args.indexOf('-ss')).toBeGreaterThan(args.indexOf('-i'));
    expect(args).not.toContain('flac');
    expect(h.converted).toHaveBeenCalledWith(ID, expect.objectContaining({
      relativePath: '01 Track.track-04.opus',
      conversion: 'REMUXED',
      durationMs: 184500,
    }));
    expect(await files()).toEqual(['01 Track.track-04.opus', '01 Track.webm']);
    await inputUntouched();
  });

  it('turns KEPT into REMUXED for an input already in its standard container', async () => {
    const opusInput = join(dir, '01 Track.opus');
    await writeFile(opusInput, INPUT_BYTES);
    input = opusInput;
    withSegment({ inputPath: opusInput, targetFormat: 'opus', conversionEnabled: true });
    probeBy({ [opusInput]: OGG_OPUS, [join(dir, '01 Track.track-04.opus')]: CUT_OPUS });
    ffmpegWrites();

    await handleMusicConvert(asJob({ trackDownloadId: ID }));

    expect(h.capture).toHaveBeenCalledTimes(1);
    expect(h.converted).toHaveBeenCalledWith(ID, expect.objectContaining({
      relativePath: '01 Track.track-04.opus',
      conversion: 'REMUXED',
    }));
    await inputUntouched();
  });

  it('cuts and encodes in one step with an MP3 target and reports CONVERTED', async () => {
    withSegment({ targetFormat: 'mp3', conversionEnabled: true });
    probeBy({ [input]: M4A_AAC, [join(dir, '01 Track.track-04.mp3')]: MP3 });
    ffmpegWrites();

    await handleMusicConvert(asJob({ trackDownloadId: ID }));

    const args = h.capture.mock.calls[0][0] as string[];
    expect(args.indexOf('-ss')).toBeLessThan(args.indexOf('-i'));
    expect(args).toContain('libmp3lame');
    expect(h.converted).toHaveBeenCalledWith(ID, expect.objectContaining({
      relativePath: '01 Track.track-04.mp3',
      conversion: 'CONVERTED',
    }));
    await inputUntouched();
  });

  it.each([
    ['both ranges', { ...segment, startFrame: 0, endFrame: 10 }],
    ['neither range', { trackNumber: 4 }],
  ])('fails with convert_failed for a segment with %s, running nothing', async (_name, seg) => {
    withSegment({}, seg);
    probeBy({ [input]: WEBM_OPUS });

    await handleMusicConvert(asJob({ trackDownloadId: ID }));

    expect(h.failed).toHaveBeenCalledWith(ID, 'error.music.convert_failed', true);
    expect(h.capture).not.toHaveBeenCalled();
    await inputUntouched();
  });
});
