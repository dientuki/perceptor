// decideConversion is the whole of the downward-only music rule: a
// wrong branch converts a library upward (Opus padded into FLAC), or
// lossy-to-lossy outside the one AAC-to-Opus exception, or re-encodes a file
// that only needed a container change. Every one of those produces a track
// that reads DOWNLOADED with nothing failing anywhere, so the table below
// covers every source rank against every target with conversion on and off,
// using real ffprobe codec and format names rather than mocks.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { decideConversion, normalizeMusicTargetFormat, type MusicProbe } from './decide-conversion';

const MP4_FORMAT = 'mov,mp4,m4a,3gp,3g2,mj2';

interface Source {
  name: string;
  inputPath: string;
  metadata: MusicProbe;
}

function source(name: string, codec: string, inputPath: string, formatName: string): Source {
  return {
    name,
    inputPath,
    metadata: {
      streams: [{ index: 0, codec_type: 'audio', codec_name: codec, sample_rate: '48000' }],
      format: { format_name: formatName },
    },
  };
}

const SOURCES = {
  flac: source('FLAC', 'flac', '/downloads/music/a/01.flac', 'flac'),
  alac: source('ALAC', 'alac', '/downloads/music/a/01.m4a', MP4_FORMAT),
  pcm: source('PCM', 'pcm_s24le', '/downloads/music/a/01.wav', 'wav'),
  opusWebm: source('Opus in WebM', 'opus', '/downloads/music/a/01.webm', 'matroska,webm'),
  opusOgg: source('Opus in Ogg', 'opus', '/downloads/music/a/01.opus', 'ogg'),
  vorbis: source('Vorbis', 'vorbis', '/downloads/music/a/01.ogg', 'ogg'),
  aacM4a: source('AAC in M4A', 'aac', '/downloads/music/a/01.m4a', MP4_FORMAT),
  mp3: source('MP3', 'mp3', '/downloads/music/a/01.mp3', 'mp3'),
  unknown: source('unknown (AC-3)', 'ac3', '/downloads/music/a/01.ac3', 'ac3'),
} as const;

type SourceKey = keyof typeof SOURCES;
type Expected = readonly [outcome: 'CONVERTED' | 'REMUXED' | 'KEPT', extension: string];

const TARGETS = ['flac', 'opus', 'mp3', 'aac-garbage'] as const;
type Target = (typeof TARGETS)[number];

const OFF: Record<SourceKey, Expected> = {
  flac: ['KEPT', '.flac'],
  alac: ['KEPT', '.m4a'],
  pcm: ['KEPT', '.wav'],
  opusWebm: ['REMUXED', '.opus'],
  opusOgg: ['KEPT', '.opus'],
  vorbis: ['KEPT', '.ogg'],
  aacM4a: ['KEPT', '.m4a'],
  mp3: ['KEPT', '.mp3'],
  unknown: ['KEPT', '.ac3'],
};

const ON_OPUS: Record<SourceKey, Expected> = {
  flac: ['CONVERTED', '.opus'],
  alac: ['CONVERTED', '.opus'],
  pcm: ['CONVERTED', '.opus'],
  opusWebm: ['REMUXED', '.opus'],
  opusOgg: ['KEPT', '.opus'],
  vorbis: ['KEPT', '.ogg'],
  aacM4a: ['CONVERTED', '.opus'],
  mp3: ['KEPT', '.mp3'],
  unknown: ['KEPT', '.ac3'],
};

const ON: Record<Target, Record<SourceKey, Expected>> = {
  flac: {
    flac: ['KEPT', '.flac'],
    alac: ['CONVERTED', '.flac'],
    pcm: ['CONVERTED', '.flac'],
    opusWebm: ['REMUXED', '.opus'],
    opusOgg: ['KEPT', '.opus'],
    vorbis: ['KEPT', '.ogg'],
    aacM4a: ['KEPT', '.m4a'],
    mp3: ['KEPT', '.mp3'],
    unknown: ['KEPT', '.ac3'],
  },
  opus: ON_OPUS,
  mp3: {
    flac: ['CONVERTED', '.mp3'],
    alac: ['CONVERTED', '.mp3'],
    pcm: ['CONVERTED', '.mp3'],
    opusWebm: ['CONVERTED', '.mp3'],
    opusOgg: ['CONVERTED', '.mp3'],
    vorbis: ['CONVERTED', '.mp3'],
    aacM4a: ['CONVERTED', '.mp3'],
    mp3: ['KEPT', '.mp3'],
    unknown: ['KEPT', '.ac3'],
  },
  'aac-garbage': ON_OPUS,
};

const CASES = TARGETS.flatMap((target) =>
  (Object.keys(SOURCES) as SourceKey[]).flatMap((key) => [
    { key, target, enabled: true, expected: ON[target][key] },
    { key, target, enabled: false, expected: OFF[key] },
  ]),
);

function decide(key: SourceKey, target: string, enabled: boolean) {
  const { metadata, inputPath } = SOURCES[key];
  return decideConversion({ metadata, inputPath, targetFormat: target, conversionEnabled: enabled });
}

describe('decideConversion', () => {
  let warnSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    warnSpy.mockRestore();
  });

  it('covers every source rank against every target with conversion on and off', () => {
    expect(CASES).toHaveLength(Object.keys(SOURCES).length * TARGETS.length * 2);
  });

  it.each(CASES)('$key, target $target, conversion $enabled -> $expected', ({ key, target, enabled, expected }) => {
    const decision = decide(key, target, enabled);
    expect(decision.outcome).toBe(expected[0]);
    expect(decision.outcome === 'UNREADABLE' ? null : decision.extension).toBe(expected[1]);
  });

  it.each(CASES)('$key, target $target, conversion $enabled never writes a higher rank', ({ key, target, enabled }) => {
    const decision = decide(key, target, enabled);
    if (decision.outcome !== 'CONVERTED') return;
    const rank = { flac: 3, opus: 2, mp3: 1 } as const;
    const sourceRank = key === 'flac' || key === 'alac' || key === 'pcm' ? 3 : key === 'mp3' ? 1 : 2;
    expect(rank[decision.target]).toBeLessThanOrEqual(sourceRank);
    expect(enabled).toBe(true);
  });

  it('never turns Opus into FLAC (AC-3)', () => {
    for (const key of ['opusWebm', 'opusOgg'] as const) {
      const decision = decide(key, 'flac', true);
      expect(decision.outcome).not.toBe('CONVERTED');
      expect(decision.outcome === 'UNREADABLE' ? null : decision.extension).toBe('.opus');
    }
  });

  it('converts AAC to Opus when the target is opus and conversion is on (AC-4)', () => {
    expect(decide('aacM4a', 'opus', true)).toEqual({
      outcome: 'CONVERTED',
      sourceCodec: 'aac',
      target: 'opus',
      extension: '.opus',
      ffmpegFormat: 'ogg',
    });
  });

  it('remuxes WebM Opus to .opus in Ogg when conversion is off (AC-1)', () => {
    expect(decide('opusWebm', 'opus', false)).toEqual({
      outcome: 'REMUXED',
      sourceCodec: 'opus',
      extension: '.opus',
      ffmpegFormat: 'ogg',
    });
  });

  it('keeps an M4A AAC byte for byte when conversion is off', () => {
    expect(decide('aacM4a', 'opus', false)).toEqual({ outcome: 'KEPT', sourceCodec: 'aac', extension: '.m4a' });
  });

  it('keeps an unknown codec whatever the target and logs the codec', () => {
    for (const target of TARGETS) {
      expect(decide('unknown', target, true)).toEqual({ outcome: 'KEPT', sourceCodec: 'ac3', extension: '.ac3' });
    }
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('"ac3"'));
  });

  it('keeps Vorbis with target opus, outside the AAC exception', () => {
    expect(decide('vorbis', 'opus', true).outcome).toBe('KEPT');
  });

  it('remuxes Opus in Ogg named .ogg into .opus', () => {
    const decision = decideConversion({
      metadata: SOURCES.opusOgg.metadata,
      inputPath: '/downloads/music/a/01.ogg',
      targetFormat: 'opus',
      conversionEnabled: false,
    });
    expect(decision).toMatchObject({ outcome: 'REMUXED', extension: '.opus', ffmpegFormat: 'ogg' });
  });

  it('remuxes ADTS AAC into .m4a with the ipod muxer', () => {
    const decision = decideConversion({
      metadata: source('ADTS', 'aac', '/downloads/music/a/01.aac', 'aac').metadata,
      inputPath: '/downloads/music/a/01.aac',
      targetFormat: 'flac',
      conversionEnabled: true,
    });
    expect(decision).toEqual({ outcome: 'REMUXED', sourceCodec: 'aac', extension: '.m4a', ffmpegFormat: 'ipod' });
  });

  it('decides on the first audio stream, ignoring an embedded cover', () => {
    const decision = decideConversion({
      metadata: {
        streams: [
          { index: 0, codec_type: 'video', codec_name: 'mjpeg' },
          { index: 1, codec_type: 'audio', codec_name: 'flac', sample_rate: '96000' },
        ],
        format: { format_name: 'flac' },
      },
      inputPath: '/downloads/music/a/01.flac',
      targetFormat: 'mp3',
      conversionEnabled: true,
    });
    expect(decision).toMatchObject({ outcome: 'CONVERTED', target: 'mp3', extension: '.mp3' });
  });

  it('reads the codec case-insensitively', () => {
    const decision = decideConversion({
      metadata: source('upper', 'OPUS', '/downloads/music/a/01.webm', 'matroska,webm').metadata,
      inputPath: '/downloads/music/a/01.webm',
      targetFormat: 'flac',
      conversionEnabled: true,
    });
    expect(decision.outcome).toBe('REMUXED');
  });

  it.each([
    ['no streams at all', { format: { format_name: 'mp3' } }],
    ['an empty stream list', { streams: [], format: { format_name: 'webm' } }],
    ['only a video stream', { streams: [{ codec_type: 'video', codec_name: 'mjpeg' }] }],
  ] as const)('reads UNREADABLE with %s', (_label, metadata) => {
    const decision = decideConversion({
      metadata: metadata as MusicProbe,
      inputPath: '/downloads/music/a/01.webm',
      targetFormat: 'opus',
      conversionEnabled: true,
    });
    expect(decision).toEqual({ outcome: 'UNREADABLE' });
  });
});

describe('normalizeMusicTargetFormat', () => {
  let warnSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    warnSpy.mockRestore();
  });

  it.each(['flac', 'opus', 'mp3'] as const)('returns %s unchanged with no warning', (value) => {
    expect(normalizeMusicTargetFormat(value)).toBe(value);
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it.each([null, undefined, '', 'aac', 'FLAC', ' opus'])('reads %j as opus and logs', (value) => {
    expect(normalizeMusicTargetFormat(value)).toBe('opus');
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });
});
