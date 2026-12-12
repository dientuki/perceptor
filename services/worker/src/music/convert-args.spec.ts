// buildMusicConvertArgs is the whole FFmpeg argv of a music conversion. A
// wrong flag never fails: CBR instead of LAME V0, a
// lower Opus bitrate, a raised MP3 sample rate, tags or cover carried over,
// or a container FFmpeg guesses from the `.convert.part` name all produce a
// file that reads DOWNLOADED. So each target's argv is asserted whole.

import { describe, expect, it } from 'vitest';

import { buildMusicConvertArgs, convertTempPath } from './convert-args';

const INPUT = '/downloads/music/Artist/Album/01 Track.webm';
const OUTPUT = '/downloads/music/Artist/Album/01 Track.webm.convert.part';

const PREFIX = [
  '-hide_banner',
  '-nostdin',
  '-y',
  '-i', INPUT,
  '-map', '0:a:0',
  '-vn', '-sn', '-dn',
  '-map_metadata', '-1',
  '-threads', '1',
];

describe('convertTempPath', () => {
  it('appends .convert.part to the full input file name', () => {
    expect(convertTempPath(INPUT)).toBe(OUTPUT);
  });
});

describe('buildMusicConvertArgs', () => {
  it('remuxes with a stream copy and an explicit muxer', () => {
    const args = buildMusicConvertArgs(
      INPUT,
      { outcome: 'REMUXED', sourceCodec: 'opus', extension: '.opus', ffmpegFormat: 'ogg' },
      '48000',
    );
    expect(args).toEqual([...PREFIX, '-c:a', 'copy', '-f', 'ogg', OUTPUT]);
  });

  it('remuxes AAC with the ipod muxer', () => {
    const args = buildMusicConvertArgs(
      INPUT,
      { outcome: 'REMUXED', sourceCodec: 'aac', extension: '.m4a', ffmpegFormat: 'ipod' },
      '44100',
    );
    expect(args).toEqual([...PREFIX, '-c:a', 'copy', '-f', 'ipod', OUTPUT]);
  });

  it('converts to FLAC at compression level 8 keeping the sample rate', () => {
    const args = buildMusicConvertArgs(
      INPUT,
      { outcome: 'CONVERTED', sourceCodec: 'alac', target: 'flac', extension: '.flac', ffmpegFormat: 'flac' },
      '96000',
    );
    expect(args).toEqual([...PREFIX, '-c:a', 'flac', '-compression_level', '8', '-f', 'flac', OUTPUT]);
  });

  it.each(['44100', '96000', null])('converts to Opus at 192k VBR and 48 kHz (source %s)', (rate) => {
    const args = buildMusicConvertArgs(
      INPUT,
      { outcome: 'CONVERTED', sourceCodec: 'aac', target: 'opus', extension: '.opus', ffmpegFormat: 'ogg' },
      rate,
    );
    expect(args).toEqual([
      ...PREFIX,
      '-c:a', 'libopus', '-b:a', '192k', '-vbr', 'on', '-ar', '48000', '-f', 'ogg',
      OUTPUT,
    ]);
  });

  it.each([['44100'], ['48000'], [48000], [null], [undefined], ['N/A']])(
    'converts to MP3 V0 without resampling a source at %j',
    (rate) => {
      const args = buildMusicConvertArgs(
        INPUT,
        { outcome: 'CONVERTED', sourceCodec: 'opus', target: 'mp3', extension: '.mp3', ffmpegFormat: 'mp3' },
        rate,
      );
      expect(args).toEqual([...PREFIX, '-c:a', 'libmp3lame', '-q:a', '0', '-f', 'mp3', OUTPUT]);
    },
  );

  it.each([['88200'], ['96000'], [192000]])('caps MP3 at 48 kHz for a source at %j', (rate) => {
    const args = buildMusicConvertArgs(
      INPUT,
      { outcome: 'CONVERTED', sourceCodec: 'flac', target: 'mp3', extension: '.mp3', ffmpegFormat: 'mp3' },
      rate,
    );
    expect(args).toEqual([...PREFIX, '-c:a', 'libmp3lame', '-q:a', '0', '-ar', '48000', '-f', 'mp3', OUTPUT]);
  });

  it('never sets a channel count', () => {
    for (const target of ['flac', 'opus', 'mp3'] as const) {
      const args = buildMusicConvertArgs(
        INPUT,
        { outcome: 'CONVERTED', sourceCodec: 'flac', target, extension: `.${target}`, ffmpegFormat: target },
        '96000',
      );
      expect(args).not.toContain('-ac');
    }
  });
});

describe('buildMusicConvertArgs with a segment of a disc image', () => {
  const IMAGE = '/downloads/music/Album/album.flac';
  const segment = { startFrame: 33, endFrame: 18074, trackNumber: 2 };
  const flac = {
    outcome: 'CONVERTED',
    sourceCodec: 'flac',
    target: 'flac',
    extension: '.flac',
    ffmpegFormat: 'flac',
  } as const;

  it.each([
    ['44100', 'atrim=start_sample=19404:end_sample=10627512,asetpts=PTS-STARTPTS'],
    ['48000', 'atrim=start_sample=21120:end_sample=11567360,asetpts=PTS-STARTPTS'],
    ['96000', 'atrim=start_sample=42240:end_sample=23134720,asetpts=PTS-STARTPTS'],
  ])('cuts by sample number at %s Hz', (rate, filter) => {
    const args = buildMusicConvertArgs(IMAGE, flac, rate, segment);
    expect(args[args.indexOf('-af') + 1]).toBe(filter);
  });

  it('leaves the last track open-ended', () => {
    const args = buildMusicConvertArgs(IMAGE, flac, '44100', { ...segment, endFrame: null });
    expect(args[args.indexOf('-af') + 1]).toBe('atrim=start_sample=19404,asetpts=PTS-STARTPTS');
  });

  it('lets the FLAC encoder write 32 bits only for a source deeper than 24', () => {
    expect(buildMusicConvertArgs(IMAGE, flac, '96000', segment, 32)).toContain('experimental');
    expect(buildMusicConvertArgs(IMAGE, flac, '96000', segment, 24)).not.toContain('-strict');
  });

  it('writes a scratch file of its own per track and never stream copies', () => {
    const args = buildMusicConvertArgs(IMAGE, flac, '44100', segment);
    expect(args[args.length - 1]).toBe(`${IMAGE}.track-02.convert.part`);
    expect(args).not.toContain('copy');
  });

  it('refuses a stream copy or an unknown sample rate rather than converting the whole disc', () => {
    const remux = { outcome: 'REMUXED', sourceCodec: 'flac', extension: '.flac', ffmpegFormat: 'flac' } as const;
    expect(() => buildMusicConvertArgs(IMAGE, remux, '44100', segment)).toThrow();
    expect(() => buildMusicConvertArgs(IMAGE, flac, undefined, segment)).toThrow();
  });
});

// Spec 162, REQ-6
describe('buildMusicConvertArgs with a millisecond segment', () => {
  const segment = { startMs: 61000, endMs: 245500, trackNumber: 4 };
  const remux = { outcome: 'REMUXED', sourceCodec: 'opus', extension: '.opus', ffmpegFormat: 'ogg' } as const;
  const mp3 = { outcome: 'CONVERTED', sourceCodec: 'aac', target: 'mp3', extension: '.mp3', ffmpegFormat: 'mp3' } as const;
  const TEMP = `${INPUT}.track-04.convert.part`;

  it('seeks on the output side when stream copying (input-side repeats the seam packet), never filters', () => {
    expect(buildMusicConvertArgs(INPUT, remux, '48000', segment)).toEqual([
      '-hide_banner',
      '-nostdin',
      '-y',
      '-i', INPUT,
      '-map', '0:a:0',
      '-vn', '-sn', '-dn',
      '-map_metadata', '-1',
      '-threads', '1',
      '-ss', '61.000',
      '-to', '245.500',
      '-c:a', 'copy', '-f', 'ogg',
      TEMP,
    ]);
  });

  it('leaves the last track without -to', () => {
    const args = buildMusicConvertArgs(INPUT, remux, '48000', { ...segment, endMs: null });
    expect(args).not.toContain('-to');
    expect(args.slice(args.indexOf('-threads') + 2, args.indexOf('-threads') + 4)).toEqual(['-ss', '61.000']);
    expect(args).not.toContain('-af');
  });

  it('uses the encoder arm with an input-side seek for a converted cut', () => {
    const args = buildMusicConvertArgs(INPUT, mp3, undefined, segment);
    expect(args.indexOf('-ss')).toBeLessThan(args.indexOf('-i'));
    expect(args).toEqual(expect.arrayContaining(['-c:a', 'libmp3lame', '-q:a', '0', '-f', 'mp3']));
    expect(args).not.toContain('-af');
    expect(args).not.toContain('copy');
  });

  it('keeps a frame segment on atrim with no input-side seek', () => {
    const flac = { outcome: 'CONVERTED', sourceCodec: 'flac', target: 'flac', extension: '.flac', ffmpegFormat: 'flac' } as const;
    const args = buildMusicConvertArgs(INPUT, flac, '44100', { startFrame: 33, endFrame: 18074, trackNumber: 2 });
    expect(args).not.toContain('-ss');
    expect(args[args.indexOf('-af') + 1]).toBe('atrim=start_sample=19404:end_sample=10627512,asetpts=PTS-STARTPTS');
  });
});
