// Defends against a music torrent scan that stops reporting or reaches outside its folder: a
// file ffprobe cannot read must still be reported (dropping it hides it from `api`'s matching),
// `download_gone` must end the job with no further report, a listed path that escapes `inputDir`
// (by `..` or by a symlink) must never be probed, and the scan must never write, move or delete
// anything. Runs against a real temporary directory; only the GraphQL reports and ffprobe are
// replaced.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  details: vi.fn(),
  started: vi.fn(),
  scanned: vi.fn(),
  failed: vi.fn(),
  metadata: vi.fn(),
  graphql: vi.fn(),
  fsWrites: [] as string[],
}));

vi.mock('../api/music-torrent-scan-reports', () => ({
  musicTorrentScanDetails: (...a: unknown[]) => h.details(...a),
  musicTorrentScanStarted: (...a: unknown[]) => h.started(...a),
  musicTorrentScanned: (...a: unknown[]) => h.scanned(...a),
  musicTorrentScanFailed: (...a: unknown[]) => h.failed(...a),
}));
vi.mock('../api/graphql-client', () => ({
  fetchGraphQL: (...a: unknown[]) => h.graphql(...a),
}));
vi.mock('../ffmpeg/metadata', () => ({
  getMetadata: (...a: unknown[]) => h.metadata(...a),
}));
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  const writes = [
    'writeFile',
    'appendFile',
    'rename',
    'rm',
    'rmdir',
    'unlink',
    'mkdir',
    'copyFile',
    'cp',
    'link',
    'symlink',
    'truncate',
    'chmod',
    'chown',
    'utimes',
    'open',
  ] as const;
  const wrapped: Record<string, unknown> = { ...actual };
  for (const name of writes) {
    const original = actual[name] as (...args: unknown[]) => unknown;
    wrapped[name] = (...args: unknown[]) => {
      h.fsWrites.push(name);
      return original(...args);
    };
  }
  return { ...wrapped, default: wrapped };
});

import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Job } from 'bullmq';
import { UnrecoverableError } from 'bullmq';
import { handleMusicTorrentScan } from './music-torrent-scan.job';
import type { MusicTorrentScanJob } from '../queue/types';
import { KeyedError } from '../i18n/keyed-error';

const ID = 77;
const asJob = (data: MusicTorrentScanJob) => ({ data }) as Job<MusicTorrentScanJob>;
const gone = () => new KeyedError('error.music.download_gone', 'gone');

const FLAC = (track: string, duration: string) => ({
  streams: [{ codec_type: 'audio', codec_name: 'flac' }],
  format: { format_name: 'flac', duration, tags: { TRACKNUMBER: track, TITLE: `Song ${track}` } },
});

let root: string;
let inputDir: string;
let outside: string;

function snapshot(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const entry of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, entry.name);
      const s = statSync(p, { throwIfNoEntry: false });
      out.push(`${p}:${s?.size ?? 'dangling'}:${s?.mtimeMs ?? ''}`);
      if (entry.isDirectory()) walk(p);
    }
  };
  walk(dir);
  return out.sort();
}

function probeBy(byName: Record<string, unknown>) {
  h.metadata.mockImplementation(async (path: string) => {
    const name = Object.keys(byName).find((n) => path.endsWith(n));
    if (name === undefined) throw new KeyedError('error.encode.probe_failed', `no probe for ${path}`);
    return { metadata: byName[name], raw: '' };
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  h.fsWrites.length = 0;
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  root = mkdtempSync(join(tmpdir(), 'music-torrent-scan-'));
  inputDir = join(root, 'downloads', 'Metallica - Metallica (1991) [FLAC]');
  outside = join(root, 'secret');
  mkdirSync(join(inputDir, 'CD1'), { recursive: true });
  mkdirSync(outside, { recursive: true });
  writeFileSync(join(inputDir, 'CD1', '01 Enter Sandman.flac'), 'flac one');
  writeFileSync(join(inputDir, 'CD1', '02 Sad but True.flac'), 'flac two');
  writeFileSync(join(inputDir, 'CD1', '03 Broken.flac'), 'not really audio');
  writeFileSync(join(outside, 'leak.flac'), 'outside');
  h.started.mockResolvedValue(true);
  h.scanned.mockResolvedValue(true);
  h.failed.mockResolvedValue(true);
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true });
});

describe('handleMusicTorrentScan', () => {
  it('reports every listed audio file in order, an unreadable one included, with null facts', async () => {
    const files = ['CD1/01 Enter Sandman.flac', 'CD1/02 Sad but True.flac', 'CD1/03 Broken.flac'];
    h.details.mockResolvedValue({ mediaSourceId: ID, inputDir, files });
    probeBy({ '01 Enter Sandman.flac': FLAC('1', '331.5'), '02 Sad but True.flac': FLAC('02', '324.2') });

    const before = snapshot(root);
    await handleMusicTorrentScan(asJob({ mediaSourceId: ID }));

    expect(h.started).toHaveBeenCalledWith(ID);
    expect(h.scanned).toHaveBeenCalledTimes(1);
    expect(h.failed).not.toHaveBeenCalled();
    const [id, reported] = h.scanned.mock.calls[0] as [number, Record<string, unknown>[]];
    expect(id).toBe(ID);
    expect(reported.map((f) => f.relativePath)).toEqual(files);
    expect(reported[0]).toEqual({
      relativePath: 'CD1/01 Enter Sandman.flac',
      readable: true,
      durationMs: 331500,
      codec: 'flac',
      discTag: null,
      trackTag: 1,
      titleTag: 'Song 1',
      cueTrackCount: null,
      cueTracks: null,
    });
    expect(reported[2]).toEqual({
      relativePath: 'CD1/03 Broken.flac',
      readable: false,
      durationMs: null,
      codec: null,
      discTag: null,
      trackTag: null,
      titleTag: null,
      cueTrackCount: null,
      cueTracks: null,
    });
    for (const file of reported) {
      expect(Object.keys(file).sort()).toEqual(
        ['codec', 'cueTrackCount', 'cueTracks', 'discTag', 'durationMs', 'readable', 'relativePath', 'titleTag', 'trackTag'],
      );
    }
    expect(h.fsWrites).toEqual([]);
    expect(snapshot(root)).toEqual(before);
  });

  it('reads a .cue beside an image, reports its track count and does not report the .cue itself', async () => {
    writeFileSync(join(inputDir, 'CD1', 'image.flac'), 'image');
    writeFileSync(
      join(inputDir, 'CD1', 'image.cue'),
      Buffer.from('FILE "IMAGE.flac" WAVE\nTRACK 01 AUDIO\nTRACK 02 AUDIO\nTRACK 03 AUDIO\n', 'latin1'),
    );
    h.details.mockResolvedValue({ mediaSourceId: ID, inputDir, files: ['CD1/image.cue', 'CD1/image.flac'] });
    probeBy({ 'image.flac': FLAC('1', '2700') });

    await handleMusicTorrentScan(asJob({ mediaSourceId: ID }));

    const [, reported] = h.scanned.mock.calls[0] as [number, Record<string, unknown>[]];
    expect(reported).toHaveLength(1);
    expect(reported[0]).toMatchObject({ relativePath: 'CD1/image.flac', readable: true, cueTrackCount: 3, cueTracks: null });
    expect(h.fsWrites).toEqual([]);
  });

  it('sends the cue tracks of a FLAC image in the mutation variables', async () => {
    const actual = await vi.importActual<typeof import('../api/music-torrent-scan-reports')>(
      '../api/music-torrent-scan-reports',
    );
    h.scanned.mockImplementation(actual.musicTorrentScanned);
    h.graphql.mockResolvedValue({ musicTorrentScanned: true });
    writeFileSync(join(inputDir, 'CD1', 'album.flac'), 'image');
    writeFileSync(
      join(inputDir, 'CD1', 'album.cue'),
      'REM DISCNUMBER 1\nFILE "album.wav" WAVE\nTRACK 01 AUDIO\nTITLE "One"\nINDEX 01 00:00:00\nTRACK 02 AUDIO\nINDEX 01 04:00:00\n',
    );
    h.details.mockResolvedValue({ mediaSourceId: ID, inputDir, files: ['CD1/album.cue', 'CD1/album.flac'] });
    probeBy({ 'album.flac': FLAC('1', '600') });

    await handleMusicTorrentScan(asJob({ mediaSourceId: ID }));

    expect(h.graphql).toHaveBeenCalledTimes(1);
    const variables = h.graphql.mock.calls[0]?.[1] as { files: Record<string, unknown>[] };
    expect(variables.files[0]).toMatchObject({
      relativePath: 'CD1/album.flac',
      cueTrackCount: 2,
      cueTracks: [
        { number: 1, title: 'One', discNumber: 1, startFrame: 0, endFrame: 18000, durationMs: 240000 },
        { number: 2, title: null, discNumber: 1, startFrame: 18000, endFrame: null, durationMs: 360000 },
      ],
    });
    expect(h.fsWrites).toEqual([]);
  });

  it('refuses a path that escapes inputDir, by .. or by symlink, without probing it', async () => {
    symlinkSync(join(outside, 'leak.flac'), join(inputDir, 'CD1', 'link.flac'));
    const files = ['../../secret/leak.flac', 'CD1/link.flac', join(outside, 'leak.flac'), 'CD1/01 Enter Sandman.flac'];
    h.details.mockResolvedValue({ mediaSourceId: ID, inputDir, files });
    probeBy({ 'leak.flac': FLAC('9', '100'), '01 Enter Sandman.flac': FLAC('1', '331.5') });

    await handleMusicTorrentScan(asJob({ mediaSourceId: ID }));

    const probed = h.metadata.mock.calls.map((c) => c[0] as string);
    expect(probed).toEqual([join(inputDir, 'CD1', '01 Enter Sandman.flac')]);
    const [, reported] = h.scanned.mock.calls[0] as [number, Record<string, unknown>[]];
    expect(reported.map((f) => [f.relativePath, f.readable])).toEqual([
      ['../../secret/leak.flac', false],
      ['CD1/link.flac', false],
      [join(outside, 'leak.flac'), false],
      ['CD1/01 Enter Sandman.flac', true],
    ]);
    expect(h.fsWrites).toEqual([]);
  });

  it('ends silently when the details answer download_gone', async () => {
    h.details.mockRejectedValue(gone());

    await expect(handleMusicTorrentScan(asJob({ mediaSourceId: ID }))).resolves.toBeUndefined();

    expect(h.started).not.toHaveBeenCalled();
    expect(h.scanned).not.toHaveBeenCalled();
    expect(h.failed).not.toHaveBeenCalled();
    expect(h.metadata).not.toHaveBeenCalled();
  });

  it('ends silently when the scanned report answers download_gone', async () => {
    h.details.mockResolvedValue({ mediaSourceId: ID, inputDir, files: ['CD1/01 Enter Sandman.flac'] });
    probeBy({ '01 Enter Sandman.flac': FLAC('1', '331.5') });
    h.scanned.mockRejectedValue(gone());

    await expect(handleMusicTorrentScan(asJob({ mediaSourceId: ID }))).resolves.toBeUndefined();

    expect(h.failed).not.toHaveBeenCalled();
    expect(h.fsWrites).toEqual([]);
  });

  it('reports scan_failed when inputDir does not exist', async () => {
    h.details.mockResolvedValue({ mediaSourceId: ID, inputDir: join(root, 'missing'), files: ['a.flac'] });

    await handleMusicTorrentScan(asJob({ mediaSourceId: ID }));

    expect(h.failed).toHaveBeenCalledWith(ID, 'error.music.scan_failed');
    expect(h.scanned).not.toHaveBeenCalled();
  });

  it('reports scan_failed when the details are unreadable', async () => {
    h.details.mockResolvedValue({ mediaSourceId: ID, inputDir, files: null });

    await handleMusicTorrentScan(asJob({ mediaSourceId: ID }));

    expect(h.failed).toHaveBeenCalledWith(ID, 'error.music.scan_failed');
    expect(h.started).not.toHaveBeenCalled();
  });

  it('fails the job without retry when api refuses with another key', async () => {
    h.details.mockRejectedValue(new KeyedError('error.auth.unauthenticated', 'no'));

    await expect(handleMusicTorrentScan(asJob({ mediaSourceId: ID }))).rejects.toBeInstanceOf(UnrecoverableError);
    expect(h.scanned).not.toHaveBeenCalled();
  });
});
