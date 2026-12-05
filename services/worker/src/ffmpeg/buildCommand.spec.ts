import { afterEach, describe, expect, it } from 'vitest';
import { NO_AUDIO_VARIANTS } from './variants';
import { buildFfmpegCommand } from './buildCommand';
import type { EncodeInput } from '../encode/types';

function details(overrides: Partial<EncodeInput> = {}): EncodeInput {
  return {
    originalLanguageIso3: 'eng',
    allowedAudioLanguagesIso3: ['eng'],
    allowedAudioLanguageTags: ['en'],
    allowedSubtitleLanguagesIso3: ['eng'],
    allowedSubtitleLanguageTags: ['en'],
    allowedSubtitleFormats: ['srt', 'mov_text'],
    contentKind: 'LIVE_ACTION',
    compressionResolution: '1080p',
    grainMode: 'OFF',
    year: null,
    isShort: false,
    dubTrimEnabled: false,
    streamEndTrimEnabled: false,
    allowMissingOriginalAudio: false,
    mediaSourceId: 1,
    containerTitle: 'Some Title',
    sourceTag: 'some/source.mkv',
    trackTitles: { eng: 'English', spa: 'Español' },
    ...overrides,
  };
}

function videoStream(overrides: Record<string, any> = {}) {
  return {
    index: 0,
    codec_type: 'video' as const,
    codec_name: 'h264',
    width: 1920,
    height: 1080,
    avg_frame_rate: '24/1',
    ...overrides,
  };
}

function audioStream(overrides: Record<string, any> = {}) {
  return {
    index: 1,
    codec_type: 'audio' as const,
    codec_name: 'ac3',
    channels: 2,
    tags: { language: 'eng' },
    ...overrides,
  };
}

function crfOf(args: string[]): string | undefined {
  const i = args.indexOf('-crf');
  return i === -1 ? undefined : args[i + 1];
}

// Defends Spec 011, REQ-9: the CRF must land on the right value, evaluated
// in this order — non-live-action first (even on a remux), then remux, then
// everything else. Before this fix `buildFfmpegCommand` guessed "remux" from
// the filename substring, so a correctly named release that omitted the
// word silently got the web-grade CRF, and the job still completed with no
// error in any log (Constitution, Article IX).
describe('buildFfmpegCommand — CRF selection (Spec 011, REQ-9)', () => {
  afterEach(() => {
    delete process.env.ENCODE_SAMPLE_SECONDS;
  });

  it('uses -crf 22 for an ANIME title on a remux (contentKind does not decide CRF)', () => {
    const metadata = {
      streams: [
        videoStream({ bit_rate: '1000' }), // deliberately low, must not matter
        audioStream({ codec_name: 'truehd' }), // makes it a remux
      ],
    };

    const args = buildFfmpegCommand(
      'Some.Anime.Movie.mkv',
      '/out/Some.Anime.Movie.mkv',
      metadata,
      details({ contentKind: 'ANIME' }),
      false,
      null,
      new Set(),
      NO_AUDIO_VARIANTS,
      new Map(),
    );

    expect(crfOf(args)).toBe('22');
  });

  it('uses -crf 22 for a CGI title on a remux (contentKind no longer decides CRF, out of scope)', () => {
    const metadata = {
      streams: [
        videoStream({ bit_rate: '1000' }),
        audioStream({ codec_name: 'truehd' }),
      ],
    };

    const args = buildFfmpegCommand(
      'Some.CGI.Movie.mkv',
      '/out/Some.CGI.Movie.mkv',
      metadata,
      details({ contentKind: 'CGI' }),
      false,
      null,
      new Set(),
      NO_AUDIO_VARIANTS,
      new Map(),
    );

    expect(crfOf(args)).toBe('22');
  });

  it('uses -crf 22 for a live-action remux (detected from metadata, not the filename)', () => {
    const metadata = {
      streams: [
        videoStream({ bit_rate: '1000' }),
        audioStream({ codec_name: 'truehd' }),
      ],
    };

    // Spec 011, REQ-10
    const args = buildFfmpegCommand(
      'Some.Movie.Blu-ray.mkv',
      '/out/Some.Movie.Blu-ray.mkv',
      metadata,
      details({ contentKind: 'LIVE_ACTION' }),
      false,
      null,
      new Set(),
      NO_AUDIO_VARIANTS,
      new Map(),
    );

    expect(crfOf(args)).toBe('22');
  });

  it('uses -crf 24 for a live-action web-DL', () => {
    const metadata = {
      streams: [
        videoStream({ bit_rate: '8000000', avg_frame_rate: '24/1' }), // ~0.16 bpp/frame, below threshold
        audioStream({ codec_name: 'ac3' }),
      ],
    };

    const args = buildFfmpegCommand(
      'Some.Movie.WEB-DL.mkv',
      '/out/Some.Movie.WEB-DL.mkv',
      metadata,
      details({ contentKind: 'LIVE_ACTION' }),
      false,
      null,
      new Set(),
      NO_AUDIO_VARIANTS,
      new Map(),
    );

    expect(crfOf(args)).toBe('24');
  });

  it('still appends -t when ENCODE_SAMPLE_SECONDS is set', () => {
    process.env.ENCODE_SAMPLE_SECONDS = '5';

    const metadata = {
      streams: [
        videoStream({ bit_rate: '8000000' }),
        audioStream({ codec_name: 'ac3' }),
      ],
    };

    const args = buildFfmpegCommand(
      'Some.Movie.WEB-DL.mkv',
      '/out/Some.Movie.WEB-DL.mkv',
      metadata,
      details({ contentKind: 'LIVE_ACTION' }),
      false,
      null,
      new Set(),
      NO_AUDIO_VARIANTS,
      new Map(),
    );

    const i = args.indexOf('-t');
    expect(i).toBeGreaterThan(-1);
    expect(args[i + 1]).toBe('5.000');
  });

  it('forwards allowedAudioLanguagesIso3 into the audio arguments', () => {
    const metadata = {
      streams: [
        videoStream({ bit_rate: '8000000' }),
        audioStream({ codec_name: 'ac3', tags: { language: 'eng' } }),
        audioStream({ index: 2, codec_name: 'ac3', channels: 6, tags: { language: 'spa' } }),
      ],
    };

    const args = buildFfmpegCommand(
      'Some.Movie.WEB-DL.mkv',
      '/out/Some.Movie.WEB-DL.mkv',
      metadata,
      details({
        originalLanguageIso3: 'eng',
        allowedAudioLanguagesIso3: ['eng', 'spa'],
        allowedAudioLanguageTags: ['en', 'es-419'],
      }),
      false,
      null,
      new Set(),
      NO_AUDIO_VARIANTS,
      new Map(),
    );

    // One -map per selected audio stream: 0:0 (video) implicitly handled by
    // getVideoParams, plus 0:1 (eng) and 0:2 (spa) from getAudioParams.
    expect(args).toContain('0:1');
    expect(args).toContain('0:2');
    expect(args.filter((a) => a === '-metadata:s:a:0').length).toBeGreaterThan(0);
    expect(args.filter((a) => a === '-metadata:s:a:1').length).toBeGreaterThan(0);
  });

  it('reaches getAudioParams/getSubtitleParams without throwing when allowedAudioLanguageTags/allowedSubtitleLanguageTags are present — no rule reads them yet', () => {
    const metadata = {
      streams: [
        videoStream({ bit_rate: '8000000' }),
        audioStream({ codec_name: 'ac3', tags: { language: 'eng' } }),
      ],
    };

    expect(() =>
      buildFfmpegCommand(
        'Some.Movie.WEB-DL.mkv',
        '/out/Some.Movie.WEB-DL.mkv',
        metadata,
        details({
          allowedAudioLanguageTags: ['en', 'es-419'],
          allowedSubtitleLanguageTags: ['en', 'es-419'],
        }),
        false,
        null,
        new Set(),
        NO_AUDIO_VARIANTS,
      new Map(),
      ),
    ).not.toThrow();
  });

  // Before the audio/subtitle allow-lists split, both getAudioParams and
  // getSubtitleParams read the same array — swapping the two arguments in
  // buildFfmpegCommand would have been a silent no-op, since every existing
  // fixture used equal lists for both. This case uses disjoint lists so a
  // swap is instead a wrong-track selection: audio must never fall back to
  // 'spa', and no English subtitle may ever be selected.
  it('routes the audio allow-list and the subtitle allow-list independently (disjoint lists)', () => {
    const metadata = {
      streams: [
        videoStream({ bit_rate: '8000000' }),
        audioStream({ codec_name: 'ac3', tags: { language: 'jpn' } }),
        audioStream({ index: 2, codec_name: 'ac3', tags: { language: 'eng' } }),
        audioStream({ index: 3, codec_name: 'ac3', tags: { language: 'spa' } }),
        {
          index: 4,
          codec_type: 'subtitle' as const,
          codec_name: 'subrip',
          tags: { language: 'spa', NUMBER_OF_BYTES: '4000', NUMBER_OF_FRAMES: '100' },
        },
        {
          index: 5,
          codec_type: 'subtitle' as const,
          codec_name: 'subrip',
          tags: { language: 'eng', NUMBER_OF_BYTES: '4000', NUMBER_OF_FRAMES: '100' },
        },
      ],
    };

    const args = buildFfmpegCommand(
      'Some.Movie.WEB-DL.mkv',
      '/out/Some.Movie.WEB-DL.mkv',
      metadata,
      details({
        originalLanguageIso3: 'jpn',
        allowedAudioLanguagesIso3: ['jpn', 'eng'],
        allowedAudioLanguageTags: [],
        allowedSubtitleLanguagesIso3: ['spa'],
        allowedSubtitleLanguageTags: [],
      }),
      false,
      null,
      new Set(),
      NO_AUDIO_VARIANTS,
      new Map(),
    );

    // Audio: 0:1 (jpn) and 0:2 (eng) selected, 0:3 (spa) never — spa is not
    // in the audio allow-list.
    expect(args).toContain('0:1');
    expect(args).toContain('0:2');
    expect(args).not.toContain('0:3');

    // Subtitles: 0:4 (spa) selected, 0:5 (eng) never — eng is not in the
    // subtitle allow-list.
    expect(args).toContain('0:4');
    expect(args).not.toContain('0:5');
  });
});

// Spec 098, REQ-8 REQ-10
// Defends against the tail cut being silently lost or doubled: a missing -t
// keeps the dub-card tail, a second -t makes FFmpeg honour only the last one.
describe('buildFfmpegCommand — trimAt (Spec 098, REQ-8)', () => {
  const metadata = {
    streams: [videoStream({ bit_rate: '8000000' }), audioStream({ codec_name: 'ac3' })],
  };
  const build = (trimAt: number | null) =>
    buildFfmpegCommand('Some.Movie.WEB-DL.mkv', '/out/Some.Movie.WEB-DL.mkv', metadata, details(), false, trimAt, new Set(), NO_AUDIO_VARIANTS, new Map());

  afterEach(() => {
    delete process.env.ENCODE_SAMPLE_SECONDS;
  });

  it('emits -t with three decimals when only trimAt is set', () => {
    delete process.env.ENCODE_SAMPLE_SECONDS;
    const args = build(1234.5673);
    expect(args.filter((a) => a === '-t')).toHaveLength(1);
    expect(args[args.indexOf('-t') + 1]).toBe('1234.567');
    expect(args.indexOf('-t')).toBeLessThan(args.indexOf('-y'));
  });

  it('emits one -t carrying the smaller limit when ENCODE_SAMPLE_SECONDS is below trimAt', () => {
    process.env.ENCODE_SAMPLE_SECONDS = '5';
    const args = build(1234.567);
    expect(args.filter((a) => a === '-t')).toHaveLength(1);
    expect(args[args.indexOf('-t') + 1]).toBe('5.000');
  });

  it('emits one -t carrying trimAt when it is below ENCODE_SAMPLE_SECONDS', () => {
    process.env.ENCODE_SAMPLE_SECONDS = '9999';
    const args = build(100.25);
    expect(args.filter((a) => a === '-t')).toHaveLength(1);
    expect(args[args.indexOf('-t') + 1]).toBe('100.250');
  });

  it('emits no -t when neither limit is set', () => {
    delete process.env.ENCODE_SAMPLE_SECONDS;
    expect(build(null)).not.toContain('-t');
  });
});

describe('buildFfmpegCommand — subtitleVariants (Spec 118, REQ-8)', () => {
  const metadata = {
    streams: [
      videoStream({ bit_rate: '8000000' }),
      audioStream({ codec_name: 'ac3', tags: { language: 'eng' } }),
      { index: 4, codec_type: 'subtitle' as const, codec_name: 'subrip', tags: { language: 'spa' } },
      { index: 5, codec_type: 'subtitle' as const, codec_name: 'subrip', tags: { language: 'spa' } },
    ],
  };
  const build = (tags: string[], variants: Map<number, string>) =>
    buildFfmpegCommand(
      'Some.Movie.WEB-DL.mkv',
      '/out/Some.Movie.WEB-DL.mkv',
      metadata,
      details({ allowedSubtitleLanguagesIso3: ['spa'], allowedSubtitleLanguageTags: tags }),
      false,
      null,
      new Set(),
      NO_AUDIO_VARIANTS,
      variants,
    );
  const decided = new Map([[4, 'es-ES'], [5, 'es-419']]);

  it('keeps only the decided es-419 stream, titled Latino, when es-419 is requested', () => {
    const args = build(['es-419'], decided);

    expect(args).toContain('0:5');
    expect(args).not.toContain('0:4');
    expect(args).toContain('title=Latino');
  });

  it('keeps both, titled by variant, when plain es is requested', () => {
    const args = build(['es'], decided);

    expect(args).toContain('title=Latino');
    expect(args).toContain('title=Español (España)');
  });

  it('keeps both and writes the same output as before with an empty map', () => {
    const args = build(['es-419'], new Map());

    expect(args).toContain('0:4');
    expect(args).toContain('0:5');
    expect(args).toEqual(build(['es-419'], new Map()));
  });
});

// Defends Spec 122, REQ-5 REQ-6: a main track the resolver decided is English must reach the
// command builder as a tagged stream. Without the re-labelled copy the builder sees an untagged
// original, refuses the job, and a decided track would still be dropped.
describe('buildFfmpegCommand — audio language re-labelling (Spec 122, REQ-5 REQ-6)', () => {
  const untagged = (): { streams: any[] } => ({
    streams: [videoStream(), audioStream({ index: 1, codec_name: 'dts', channels: 6, tags: {} })],
  });
  const relabelled = () => {
    return { streams: [videoStream(), audioStream({ index: 1, codec_name: 'dts', channels: 6, tags: { language: 'eng' } })] };
  };
  const build = (metadata: any) =>
    buildFfmpegCommand(
      'Some.Movie.mkv',
      '/out/Some.Movie.mkv',
      metadata,
      details({ allowedAudioLanguagesIso3: ['eng', 'spa'] }),
      false,
      null,
      new Set(),
      NO_AUDIO_VARIANTS,
      new Map(),
    );

  it('writes language=eng for a track the resolver re-labelled', () => {
    const args = build(relabelled());

    expect(args).toContain('0:1');
    expect(args.join(' ')).toContain('-metadata:s:a:0 language=eng');
  });

  it('refuses the same file without the re-label with no_original_audio', () => {
    let thrown: any;
    try {
      build(untagged());
    } catch (e) {
      thrown = e;
    }

    expect(thrown?.i18nKey ?? thrown?.key ?? thrown?.message).toMatch(/no_original_audio|no audio track in the original language \(eng\)/);
  });
});
