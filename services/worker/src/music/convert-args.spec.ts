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
