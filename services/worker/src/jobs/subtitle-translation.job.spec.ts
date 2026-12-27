// Defends against a silent failure: the wrong track staged and translated as if it were the
// requested one, an empty or partial extraction reported as staged, or a failure reported to
// nobody, which leaves the translation EXTRACTING forever.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  details: vi.fn(),
  staged: vi.fn(),
  failed: vi.fn(),
  metadata: vi.fn(),
  capture: vi.fn(),
}));

vi.mock('../api/subtitle-translation-reports', () => ({
  subtitleTranslationDetails: (...a: unknown[]) => h.details(...a),
  subtitleTranslationSourceStaged: (...a: unknown[]) => h.staged(...a),
  subtitleTranslationWorkerFailed: (...a: unknown[]) => h.failed(...a),
}));
vi.mock('../ffmpeg/metadata', () => ({
  getMetadata: (...a: unknown[]) => h.metadata(...a),
}));
vi.mock('../ffmpeg/capture', () => ({
  runFfmpegCapture: (...a: unknown[]) => h.capture(...a),
}));

import { mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Job } from 'bullmq';
import { handleStageSource } from './subtitle-translation.job';
import type { SubtitleTranslationJob } from '../queue/types';
import { KeyedError } from '../i18n/keyed-error';

const asJob = () => ({ data: { subtitleTranslationId: 7 } }) as Job<SubtitleTranslationJob>;
const SRT = '1\n00:00:01,000 --> 00:00:02,000\nHello\n';
let dir: string;
let filePath: string;
let stagedSourcePath: string;

const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false,
  );

const ffmpegWrites = (content: string, code = 0, stderr = '') =>
  h.capture.mockImplementation(async (args: string[]) => {
    await writeFile(args[args.length - 1], content);
    return { code, stdoutBytes: 0, stderr };
  });

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'subtitle-translation-spec-'));
  filePath = join(dir, 'Film (2020).mkv');
  stagedSourcePath = join(dir, 'staging', '7', 'source.srt');
  await writeFile(filePath, 'x');
  h.details.mockReset().mockResolvedValue({
    id: 7,
    filePath,
    sourceOrdinal: 1,
    sourceLanguageIso3: 'eng',
    stagedSourcePath,
  });
  h.staged.mockReset().mockResolvedValue(true);
  h.failed.mockReset().mockResolvedValue(true);
  h.metadata.mockReset().mockResolvedValue({
    metadata: {
      streams: [
        { codec_type: 'video' },
        { codec_type: 'subtitle', codec_name: 'subrip', tags: { language: 'spa' } },
        { codec_type: 'subtitle', codec_name: 'subrip', tags: { language: 'eng' } },
      ],
    },
    raw: '',
  });
  h.capture.mockReset();
  ffmpegWrites(SRT);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await rm(dir, { recursive: true, force: true });
});

describe('handleStageSource', () => {
  it('extracts the requested ordinal into the staged path, creating its directory', async () => {
    await handleStageSource(asJob());

    const [args, , options] = h.capture.mock.calls[0];
    expect(args.slice(args.indexOf('-i'))).toEqual([
      '-i', filePath, '-map', '0:s:1', '-c:s', 'srt', '-f', 'srt', stagedSourcePath,
    ]);
    expect(options).toEqual({ binary: 'ffmpeg' });
    expect(await exists(stagedSourcePath)).toBe(true);
    expect(h.staged).toHaveBeenCalledWith(7);
    expect(h.failed).not.toHaveBeenCalled();
  });

  it('reports source_mismatch, extracts nothing and leaves no staged file', async () => {
    h.details.mockResolvedValue({
      id: 7,
      filePath,
      sourceOrdinal: 0,
      sourceLanguageIso3: 'eng',
      stagedSourcePath,
    });

    await handleStageSource(asJob());

    expect(h.failed).toHaveBeenCalledWith(7, 'error.subtitleTranslation.source_mismatch');
    expect(h.capture).not.toHaveBeenCalled();
    expect(h.staged).not.toHaveBeenCalled();
    expect(await readdir(dir)).toEqual(['Film (2020).mkv']);
  });

  it('reports source_unreadable, never an encode key, when the file cannot be probed', async () => {
    h.metadata.mockRejectedValue(new KeyedError('error.encode.probe_failed', 'x'));

    await handleStageSource(asJob());

    expect(h.failed).toHaveBeenCalledWith(7, 'error.subtitleTranslation.source_unreadable');
    expect(h.capture).not.toHaveBeenCalled();
    expect(h.staged).not.toHaveBeenCalled();
  });

  it.each([
    ['a non-zero exit', SRT, 1],
    ['an empty output', '', 0],
  ])('reports source_unreadable on %s', async (_name, content, code) => {
    ffmpegWrites(content as string, code as number, 'Invalid data');

    await handleStageSource(asJob());

    expect(h.failed).toHaveBeenCalledWith(7, 'error.subtitleTranslation.source_unreadable');
    expect(h.staged).not.toHaveBeenCalled();
  });

  it('reports source_unreadable when ffmpeg writes nothing at all', async () => {
    h.capture.mockResolvedValue({ code: 0, stdoutBytes: 0, stderr: '' });

    await handleStageSource(asJob());

    expect(h.failed).toHaveBeenCalledWith(7, 'error.subtitleTranslation.source_unreadable');
    expect(h.staged).not.toHaveBeenCalled();
  });

  it('swallows a false acknowledgement without reporting a failure', async () => {
    h.staged.mockResolvedValue(false);

    await expect(handleStageSource(asJob())).resolves.toBeUndefined();

    expect(h.failed).not.toHaveBeenCalled();
  });

  it('reports nothing when the translation no longer exists', async () => {
    h.details.mockRejectedValue(new KeyedError('error.subtitleTranslation.not_found', 'x'));

    await handleStageSource(asJob());

    expect(h.metadata).not.toHaveBeenCalled();
    expect(h.failed).not.toHaveBeenCalled();
    expect(h.staged).not.toHaveBeenCalled();
  });

  it('reports source_unreadable when the details request fails without a key', async () => {
    h.details.mockRejectedValue(new Error('GraphQL request failed with HTTP 500'));

    await handleStageSource(asJob());

    expect(h.failed).toHaveBeenCalledWith(7, 'error.subtitleTranslation.source_unreadable');
  });

  it('lets the job fail when the failure report itself is refused', async () => {
    h.metadata.mockRejectedValue(new Error('ffprobe died'));
    h.failed.mockRejectedValue(new Error('refused'));

    await expect(handleStageSource(asJob())).rejects.toThrow('refused');
  });
});
