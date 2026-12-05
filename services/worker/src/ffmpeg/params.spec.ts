// Defends src/ffmpeg/params.ts, the most rule-dense file in the worker and
// (per spec.md's Context & Goal) the one with the least test coverage: a
// wrong argument here produces a ProcessJob marked COMPLETED and a file with
// the wrong audio, the wrong subtitles, or the wrong language tags — no
// error in any log (Constitution, Article IX). Every case below reproduces
// one of the ways that used to happen silently: a language dropped because
// nobody normalized ISO-639-2/B vs /T, a commentary track kept because the
// blacklist wasn't applied before ranking, a missing original-language track
// papered over with a copy-all fallback, an image subtitle emitted as text,
// or (031-worker-language-variants) a regional Spanish preference applied
// when nobody asked for it, or ignored when somebody did.

import { NO_AUDIO_VARIANTS } from './variants';
import { describe, expect, it, vi } from 'vitest';
import type { SubtitleFormat } from '../encode/subtitle-formats';
import { getAudioParams, getSubtitleParams, getVideoParams, videoEncodeFacts, selectAudioStreams, selectSubtitleStreams } from './params';
import { detectWithTags } from './variants';

function audioStream(overrides: Record<string, any>) {
  return {
    index: 0,
    codec_type: 'audio',
    codec_name: 'ac3',
    channels: 2,
    bit_rate: '192000',
    tags: {},
    ...overrides,
  };
}

function videoStream(overrides: Record<string, any> = {}) {
  return {
    index: 0,
    codec_type: 'video',
    codec_name: 'hevc',
    width: 3840,
    height: 2160,
    side_data_list: [],
    ...overrides,
  };
}

function subtitleStream(overrides: Record<string, any>) {
  return {
    index: 0,
    codec_type: 'subtitle',
    codec_name: 'subrip',
    tags: {},
    ...overrides,
  };
}

function mapArgCount(params: string[]): number {
  return params.filter((arg) => arg === '-map').length;
}

const TRACK_TITLES: Record<string, string> = { eng: 'English', spa: 'Español' };

function svtav1ParamsOf(args: string[]): string | undefined {
  const i = args.indexOf('-svtav1-params');
  return i === -1 ? undefined : args[i + 1];
}

// Spec 057, REQ-11
function vfOf(args: string[]): string | undefined {
  const i = args.indexOf('-vf');
  return i === -1 ? undefined : args[i + 1];
}

function titleOf(args: string[]): string | undefined {
  const i = args.indexOf('-metadata:s:v:0');
  return i === -1 ? undefined : args[i + 1]?.replace(/^title=/, '');
}

function colorTrcOf(args: string[]): string | undefined {
  const i = args.indexOf('-color_trc');
  return i === -1 ? undefined : args[i + 1];
}

describe('getVideoParams', () => {
  // Spec 092, REQ-7 REQ-8
  it('builds LIVE_ACTION svtav1 params: scm=0, aq-mode=2, sharpness=0, film-grain=0, no enable-qm (grain off)', () => {
    const args = getVideoParams(videoStream({ codec_name: 'h264', width: 1920, height: 1080 }), 'LIVE_ACTION', '1080p', 'web', false);

    const svtav1 = svtav1ParamsOf(args);
    expect(svtav1).toContain('scm=0');
    expect(svtav1).toContain('aq-mode=2');
    expect(svtav1).toContain('sharpness=0');
    expect(svtav1).toContain('film-grain=0');
    expect(svtav1).not.toContain('enable-qm');
    expect(svtav1).not.toContain('film-grain-denoise');
  });

  it('builds LIVE_ACTION svtav1 params with film-grain=8:film-grain-denoise=1 when grain is on', () => {
    const args = getVideoParams(videoStream({ codec_name: 'h264', width: 1920, height: 1080 }), 'LIVE_ACTION', '1080p', 'web', true);

    const svtav1 = svtav1ParamsOf(args);
    expect(svtav1).toContain('scm=0');
    expect(svtav1).toContain('aq-mode=2');
    expect(svtav1).toContain('sharpness=0');
    expect(svtav1).toContain('film-grain=8');
    expect(svtav1).toContain('film-grain-denoise=1');
    expect(svtav1).not.toContain('film-grain=0');
    expect(svtav1).not.toContain('enable-qm');
  });

  it('builds ANIME svtav1 params: scm=2, aq-mode=2, enable-qm=1, qm-min=4, sharpness=2, film-grain=0 (grain off)', () => {
    const args = getVideoParams(videoStream({ codec_name: 'h264', width: 1920, height: 1080 }), 'ANIME', '1080p', 'web', false);

    const svtav1 = svtav1ParamsOf(args);
    expect(svtav1).toContain('scm=2');
    expect(svtav1).toContain('aq-mode=2');
    expect(svtav1).toContain('enable-qm=1');
    expect(svtav1).toContain('qm-min=4');
    expect(svtav1).toContain('sharpness=2');
    expect(svtav1).toContain('film-grain=0');
    expect(svtav1).not.toContain('film-grain-denoise');
  });

  it('builds ANIME svtav1 params with film-grain=8:film-grain-denoise=1 when grain is on', () => {
    const args = getVideoParams(videoStream({ codec_name: 'h264', width: 1920, height: 1080 }), 'ANIME', '1080p', 'web', true);

    const svtav1 = svtav1ParamsOf(args);
    expect(svtav1).toContain('scm=2');
    expect(svtav1).toContain('aq-mode=2');
    expect(svtav1).toContain('enable-qm=1');
    expect(svtav1).toContain('qm-min=4');
    expect(svtav1).toContain('sharpness=2');
    expect(svtav1).toContain('film-grain=8');
    expect(svtav1).toContain('film-grain-denoise=1');
    expect(svtav1).not.toContain('film-grain=0');
  });

  it('builds CGI svtav1 params identical to ANIME today, as its own separately editable case (grain off)', () => {
    const args = getVideoParams(videoStream({ codec_name: 'h264', width: 1920, height: 1080 }), 'CGI', '1080p', 'web', false);

    const svtav1 = svtav1ParamsOf(args);
    expect(svtav1).toContain('scm=2');
    expect(svtav1).toContain('aq-mode=2');
    expect(svtav1).toContain('enable-qm=1');
    expect(svtav1).toContain('qm-min=4');
    expect(svtav1).toContain('sharpness=2');
    expect(svtav1).toContain('film-grain=0');
    expect(svtav1).not.toContain('film-grain-denoise');
  });

  it('builds CGI svtav1 params with film-grain=8:film-grain-denoise=1 when grain is on', () => {
    const args = getVideoParams(videoStream({ codec_name: 'h264', width: 1920, height: 1080 }), 'CGI', '1080p', 'web', true);

    const svtav1 = svtav1ParamsOf(args);
    expect(svtav1).toContain('scm=2');
    expect(svtav1).toContain('aq-mode=2');
    expect(svtav1).toContain('enable-qm=1');
    expect(svtav1).toContain('qm-min=4');
    expect(svtav1).toContain('sharpness=2');
    expect(svtav1).toContain('film-grain=8');
    expect(svtav1).toContain('film-grain-denoise=1');
    expect(svtav1).not.toContain('film-grain=0');
  });

  // Spec 058, REQ-7 NFR-2
  describe('exceeds-box tolerance, per tier', () => {
    const tiers: Array<{ resolution: '1080p' | '720p' | '480p' | '360p'; w: number; h: number }> = [
      { resolution: '1080p', w: 1920, h: 1080 },
      { resolution: '720p', w: 1280, h: 720 },
      { resolution: '480p', w: 854, h: 480 },
      { resolution: '360p', w: 640, h: 360 },
    ];

    tiers.forEach(({ resolution, w, h }) => {
      it(`${resolution}: a source below the box is not scaled`, () => {
        const args = getVideoParams(videoStream({ codec_name: 'h264', width: w - 100, height: h - 100 }), 'LIVE_ACTION', resolution);
        expect(vfOf(args)).toBeUndefined();
      });

      it(`${resolution}: a source exactly at the box is not scaled`, () => {
        const args = getVideoParams(videoStream({ codec_name: 'h264', width: w, height: h }), 'LIVE_ACTION', resolution);
        expect(vfOf(args)).toBeUndefined();
      });

      it(`${resolution}: a source at the box +2% fits and is not scaled`, () => {
        const args = getVideoParams(
          videoStream({ codec_name: 'h264', width: Math.floor(w * 1.02), height: Math.floor(h * 1.02) }),
          'LIVE_ACTION',
          resolution,
        );
        expect(vfOf(args)).toBeUndefined();
      });

      it(`${resolution}: a source at the box +2% +1px on width only exceeds and is scaled`, () => {
        const args = getVideoParams(
          videoStream({ codec_name: 'h264', width: Math.ceil(w * 1.02) + 1, height: h }),
          'LIVE_ACTION',
          resolution,
        );
        expect(vfOf(args)).toBe(`scale=${w}:${h}:force_original_aspect_ratio=decrease:force_divisible_by=2`);
      });

      it(`${resolution}: a source at the box +2% +1px on height only exceeds and is scaled`, () => {
        const args = getVideoParams(
          videoStream({ codec_name: 'h264', width: w, height: Math.ceil(h * 1.02) + 1 }),
          'LIVE_ACTION',
          resolution,
        );
        expect(vfOf(args)).toBe(`scale=${w}:${h}:force_original_aspect_ratio=decrease:force_divisible_by=2`);
      });
    });

    // Spec 058, REQ-6
    it('4k never scales a 4096x2160 DCI source', () => {
      const args = getVideoParams(videoStream({ codec_name: 'hevc', width: 4096, height: 2160 }), 'LIVE_ACTION', '4k');
      expect(vfOf(args)).toBeUndefined();
    });

    it('4k never scales a 7680x4320 8K source', () => {
      const args = getVideoParams(videoStream({ codec_name: 'hevc', width: 7680, height: 4320 }), 'LIVE_ACTION', '4k');
      expect(vfOf(args)).toBeUndefined();
    });

    // Spec 058, REQ-7
    it('a 1920x800 scope film fits 1080p (height well under, width at the box)', () => {
      const args = getVideoParams(videoStream({ codec_name: 'h264', width: 1920, height: 800 }), 'LIVE_ACTION', '1080p');
      expect(vfOf(args)).toBeUndefined();
    });

    it('a 2560x1440 source exceeds 1080p', () => {
      const args = getVideoParams(videoStream({ codec_name: 'h264', width: 2560, height: 1440 }), 'LIVE_ACTION', '1080p');
      expect(vfOf(args)).toBe('scale=1920:1080:force_original_aspect_ratio=decrease:force_divisible_by=2');
    });

    it('a 720x480 DVD fits 480p', () => {
      const args = getVideoParams(videoStream({ codec_name: 'h264', width: 720, height: 480 }), 'LIVE_ACTION', '480p');
      expect(vfOf(args)).toBeUndefined();
    });
  });

  describe('codec recognition and copy fallback', () => {
    it('encodes h264 fitting the box with no -vf', () => {
      const args = getVideoParams(videoStream({ codec_name: 'h264', width: 1920, height: 1080 }), 'LIVE_ACTION', '1080p');
      expect(args).toContain('-c:v');
      expect(args[args.indexOf('-c:v') + 1]).toBe('libsvtav1');
      expect(vfOf(args)).toBeUndefined();
    });

    it('encodes hevc fitting the box with no -vf (Spec 058, REQ-10: HEVC below 4K is now re-encoded, not copied)', () => {
      const args = getVideoParams(videoStream({ codec_name: 'hevc', width: 1920, height: 1080 }), 'LIVE_ACTION', '1080p');
      expect(args[args.indexOf('-c:v') + 1]).toBe('libsvtav1');
      expect(vfOf(args)).toBeUndefined();
    });

    it('encodes vc1 fitting the box with no -vf', () => {
      const args = getVideoParams(videoStream({ codec_name: 'vc1', width: 1920, height: 1080 }), 'LIVE_ACTION', '1080p');
      expect(args[args.indexOf('-c:v') + 1]).toBe('libsvtav1');
      expect(vfOf(args)).toBeUndefined();
    });

    it('copies an av1 source that fits the box (Spec 058, REQ-11)', () => {
      const args = getVideoParams(videoStream({ codec_name: 'av1', width: 1920, height: 1080 }), 'LIVE_ACTION', '1080p');
      expect(args).toEqual(['-map', '0:v:0', '-c:v', 'copy', '-metadata:s:v:0', 'title=Video (Direct Copy)']);
    });

    it('re-encodes an av1 source that exceeds the box, with scale (Spec 058, REQ-11)', () => {
      const args = getVideoParams(videoStream({ codec_name: 'av1', width: 3840, height: 2160 }), 'LIVE_ACTION', '1080p');
      expect(args[args.indexOf('-c:v') + 1]).toBe('libsvtav1');
      expect(vfOf(args)).toBe('scale=1920:1080:force_original_aspect_ratio=decrease:force_divisible_by=2');
    });

    it('copies an unrecognized codec exceeding the box and logs the codec and that the ceiling was not applied (Spec 058, REQ-12 AC-9)', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const args = getVideoParams(videoStream({ codec_name: 'mpeg4', width: 1920, height: 1080 }), 'LIVE_ACTION', '720p');

      expect(args).toEqual(['-map', '0:v:0', '-c:v', 'copy', '-metadata:s:v:0', 'title=Video (Direct Copy)']);
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('mpeg4'));
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('not applied'));
      warnSpy.mockRestore();
    });

    it('encodes mpeg2video to AV1 titled with the MPEG-2 label', () => {
      const args = getVideoParams(videoStream({ codec_name: 'mpeg2video', width: 720, height: 576 }), 'LIVE_ACTION', '1080p');
      expect(args[args.indexOf('-c:v') + 1]).toBe('libsvtav1');
      expect(titleOf(args)).toBe('AV1 (Converted from MPEG-2)');
    });
  });

  describe('HDR colour tags', () => {
    it('tags Dolby Vision as bt2020/smpte2084', () => {
      const args = getVideoParams(
        videoStream({ codec_name: 'hevc', width: 1920, height: 1080, side_data_list: [{ side_data_type: 'DOVI configuration record' }] }),
        'LIVE_ACTION',
        '1080p',
      );
      expect(colorTrcOf(args)).toBe('smpte2084');
      expect(args).toContain('bt2020nc');
      expect(args).toContain('bt2020');
    });

    it('tags HDR10 (color_transfer smpte2084) as bt2020/smpte2084', () => {
      const args = getVideoParams(
        videoStream({ codec_name: 'hevc', width: 1920, height: 1080, color_transfer: 'smpte2084' }),
        'LIVE_ACTION',
        '1080p',
      );
      expect(colorTrcOf(args)).toBe('smpte2084');
      expect(args).toContain('bt2020nc');
    });

    it('tags HLG (color_transfer arib-std-b67) with its own transfer, not smpte2084 (Spec 058, REQ-13)', () => {
      const args = getVideoParams(
        videoStream({ codec_name: 'hevc', width: 1920, height: 1080, color_transfer: 'arib-std-b67' }),
        'LIVE_ACTION',
        '1080p',
      );
      expect(colorTrcOf(args)).toBe('arib-std-b67');
      expect(args).toContain('bt2020nc');
    });

    it('tags SDR explicitly as bt709 on every AV1 encode', () => {
      const args = getVideoParams(videoStream({ codec_name: 'h264', width: 1920, height: 1080 }), 'LIVE_ACTION', '1080p');
      expect(colorTrcOf(args)).toBe('bt709');
      expect(args).toContain('bt709');
    });

    it('re-encodes and preserves HDR tags on an av1 HDR source that exceeds the box', () => {
      const args = getVideoParams(
        videoStream({ codec_name: 'av1', width: 3840, height: 2160, color_transfer: 'smpte2084' }),
        'LIVE_ACTION',
        '1080p',
      );
      expect(args[args.indexOf('-c:v') + 1]).toBe('libsvtav1');
      expect(colorTrcOf(args)).toBe('smpte2084');
      expect(vfOf(args)).toBe('scale=1920:1080:force_original_aspect_ratio=decrease:force_divisible_by=2');
    });
  });

  describe('deinterlacing (Spec 115, REQ-2 REQ-3 REQ-4)', () => {
    const sd = { codec_name: 'mpeg2video', width: 720, height: 576 };

    it.each([
      ['tt', 'tff'],
      ['bt', 'tff'],
      ['bb', 'bff'],
      ['tb', 'bff'],
    ])('field_order %s deinterlaces with parity %s on flagged frames only', (fieldOrder, parity) => {
      const args = getVideoParams(videoStream({ ...sd, field_order: fieldOrder }), 'LIVE_ACTION', '1080p');
      expect(vfOf(args)).toBe(`bwdif=mode=send_frame:parity=${parity}:deint=interlaced`);
    });

    it.each(['progressive', 'unknown', undefined])('field_order %s adds no -vf', (fieldOrder) => {
      const args = getVideoParams(videoStream({ ...sd, field_order: fieldOrder }), 'LIVE_ACTION', '1080p');
      expect(vfOf(args)).toBeUndefined();
      expect(args[args.indexOf('-c:v') + 1]).toBe('libsvtav1');
    });

    it('deinterlaces before scaling when an interlaced 720x576 source is downscaled by 480p', () => {
      const args = getVideoParams(videoStream({ ...sd, field_order: 'tt' }), 'LIVE_ACTION', '480p');
      expect(vfOf(args)).toBe(
        'bwdif=mode=send_frame:parity=tff:deint=interlaced,scale=854:480:force_original_aspect_ratio=decrease:force_divisible_by=2',
      );
      expect(args.filter((arg) => arg === '-vf')).toHaveLength(1);
    });
  });

  describe('SD BT.601 colour tags (Spec 115, REQ-5)', () => {
    const PAL = ['-color_range', 'tv', '-colorspace', 'bt470bg', '-color_primaries', 'bt470bg', '-color_trc', 'gamma28'];
    const NTSC = ['-color_range', 'tv', '-colorspace', 'smpte170m', '-color_primaries', 'smpte170m', '-color_trc', 'smpte170m'];
    const BT709 = ['-color_range', 'tv', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709'];
    const tagsOf = (args: string[]) => args.slice(args.indexOf('-color_range'), args.indexOf('-color_range') + 8);
    const run = (overrides: Record<string, any>) =>
      tagsOf(getVideoParams(videoStream({ codec_name: 'h264', ...overrides }), 'LIVE_ACTION', '1080p'));

    it('keeps bt470bg tags as the PAL set', () => {
      expect(run({ width: 720, height: 576, color_space: 'bt470bg', color_primaries: 'bt470bg', color_transfer: 'bt470bg' })).toEqual(PAL);
    });

    it('writes the NTSC set for a source tagged smpte170m at 480 lines', () => {
      expect(run({ width: 720, height: 480, color_space: 'smpte170m', color_primaries: 'smpte170m', color_transfer: 'smpte170m' })).toEqual(NTSC);
    });

    it('writes the PAL set for an untagged 576-line source at 25 fps', () => {
      expect(run({ width: 720, height: 576, avg_frame_rate: '25/1' })).toEqual(PAL);
    });

    it('writes the NTSC set for an untagged 480-line source at 29.97 fps', () => {
      expect(run({ width: 720, height: 480, avg_frame_rate: '30000/1001' })).toEqual(NTSC);
    });

    it('writes the NTSC set for an untagged 576-line source that is not 25 fps', () => {
      expect(run({ width: 720, height: 576, avg_frame_rate: '30000/1001' })).toEqual(NTSC);
    });

    it('keeps bt709 for an untagged 720-line source', () => {
      expect(run({ width: 1280, height: 720 })).toEqual(BT709);
    });

    it('keeps bt709 for a 576-line source explicitly tagged bt709', () => {
      expect(run({ width: 720, height: 576, color_space: 'bt709', color_primaries: 'bt709', color_transfer: 'bt709' })).toEqual(BT709);
    });

    it('leaves HDR unaffected at SD height', () => {
      expect(run({ width: 720, height: 576, color_transfer: 'smpte2084' })).toContain('smpte2084');
    });
  });

  describe('anamorphic display aspect (Spec 115, REQ-6)', () => {
    const aspectOf = (overrides: Record<string, any>) => {
      const args = getVideoParams(videoStream({ codec_name: 'mpeg2video', width: 720, height: 576, ...overrides }), 'LIVE_ACTION', '1080p');
      const i = args.indexOf('-aspect');
      return i === -1 ? undefined : args.slice(i, i + 2);
    };

    it('writes -aspect for SAR 64:45', () => {
      expect(aspectOf({ sample_aspect_ratio: '64:45', display_aspect_ratio: '16:9' })).toEqual(['-aspect', '16:9']);
    });

    it('omits -aspect for SAR 1:1', () => {
      expect(aspectOf({ sample_aspect_ratio: '1:1', display_aspect_ratio: '4:3' })).toBeUndefined();
    });

    it('omits -aspect for SAR 1385:1384, within 1% of square', () => {
      expect(aspectOf({ sample_aspect_ratio: '1385:1384', display_aspect_ratio: '320:173' })).toBeUndefined();
    });

    it('omits -aspect for SAR 0:1', () => {
      expect(aspectOf({ sample_aspect_ratio: '0:1', display_aspect_ratio: '0:1' })).toBeUndefined();
    });

    it('omits -aspect when there is no SAR', () => {
      expect(aspectOf({})).toBeUndefined();
    });

    it('never writes -aspect on the copy path', () => {
      const args = getVideoParams(videoStream({ codec_name: 'mpeg4', sample_aspect_ratio: '64:45', display_aspect_ratio: '16:9' }), 'LIVE_ACTION', '1080p');
      expect(args).not.toContain('-aspect');
    });
  });

  describe('titles (Spec 058, REQ-14)', () => {
    it('titles a converted (non-scaled) H264 SDR encode', () => {
      const args = getVideoParams(videoStream({ codec_name: 'h264', width: 1920, height: 1080 }), 'LIVE_ACTION', '1080p');
      expect(titleOf(args)).toBe('AV1 (Converted from H264)');
    });

    it('titles a downscaled 4K HEVC DoVi encode, starting with plain AV1 and naming the source tier', () => {
      const args = getVideoParams(
        videoStream({ codec_name: 'hevc', width: 3840, height: 2160, side_data_list: [{ side_data_type: 'DOVI configuration record' }] }),
        'LIVE_ACTION',
        '360p',
      );
      const title = titleOf(args)!;
      expect(title).toBe('AV1 (Downscaled from 4K HEVC)');
      expect(title.startsWith('AV1 (')).toBe(true);
      expect(title).not.toMatch(/360p|480p|720p|1080p/);
    });
  });
});

describe('getAudioParams', () => {
  it('emits exactly one -map per allowed language when a track exists for each', () => {
    const streams = [
      audioStream({ index: 1, tags: { language: 'jpn' } }),
      audioStream({ index: 2, tags: { language: 'spa' } }),
      audioStream({ index: 3, tags: { language: 'eng' } }),
    ];

    const params = getAudioParams(streams, ['jpn', 'spa', 'eng'], 'jpn', [], TRACK_TITLES, NO_AUDIO_VARIANTS, false);

    expect(mapArgCount(params)).toBe(3);
  });

  it('omits an allowed language with no matching track, without throwing', () => {
    const streams = [
      audioStream({ index: 1, tags: { language: 'jpn' } }),
      audioStream({ index: 2, tags: { language: 'eng' } }),
    ];

    const params = getAudioParams(streams, ['jpn', 'spa', 'eng'], 'jpn', [], TRACK_TITLES, NO_AUDIO_VARIANTS, false);

    expect(mapArgCount(params)).toBe(2);
    expect(params).toContain('0:1');
    expect(params).toContain('0:2');
  });

  it('never selects a track titled "Director\'s Commentary"', () => {
    const streams = [
      audioStream({ index: 1, tags: { language: 'eng', title: "Director's Commentary" } }),
      audioStream({ index: 2, tags: { language: 'eng', title: 'Original' } }),
    ];

    const params = getAudioParams(streams, ['eng'], 'eng', [], TRACK_TITLES, NO_AUDIO_VARIANTS, false);

    expect(mapArgCount(params)).toBe(1);
    expect(params).toContain('0:2');
    expect(params).not.toContain('0:1');
  });

  it('picks the truehd 5.1 track over an eac3 7.1 track in the same language — codec outranks channels', () => {
    const streams = [
      audioStream({ index: 1, codec_name: 'eac3', channels: 8, tags: { language: 'eng' } }),
      audioStream({ index: 2, codec_name: 'truehd', channels: 6, tags: { language: 'eng' } }),
    ];

    const params = getAudioParams(streams, ['eng'], 'eng', [], TRACK_TITLES, NO_AUDIO_VARIANTS, false);

    expect(mapArgCount(params)).toBe(1);
    expect(params).toContain('0:2');
  });

  // Spec 031, REQ-6
  it('picks the higher-channel Spanish track over the Latino-titled one when no variant was requested (Spec 031, REQ-6)', () => {
    const streams = [
      audioStream({ index: 1, channels: 2, tags: { language: 'spa', title: 'Latino' } }),
      audioStream({ index: 2, channels: 6, tags: { language: 'spa', title: 'Spanish (Spain)' } }),
    ];

    const params = getAudioParams(streams, ['spa'], 'spa', [], TRACK_TITLES, NO_AUDIO_VARIANTS, false);

    expect(mapArgCount(params)).toBe(1);
    expect(params).toContain('0:2');
  });

  // Spec 031, AC-5 REQ-2 REQ-6
  it('picks the 5.1 track over the Latino-titled one when only the bare "es" tag is present (Spec 031, AC-5)', () => {
    const streams = [
      audioStream({ index: 1, channels: 2, tags: { language: 'spa', title: 'Latino' } }),
      audioStream({ index: 2, channels: 6, tags: { language: 'spa', title: 'BTM' } }),
    ];

    const params = getAudioParams(streams, ['spa'], 'spa', ['es'], TRACK_TITLES, NO_AUDIO_VARIANTS, false);

    expect(mapArgCount(params)).toBe(1);
    expect(params).toContain('0:2');
    expect(params).not.toContain('0:1');
  });

  it('picks the Latino-titled Spanish track when es-419 is requested and it matches (Spec 031, AC-1)', () => {
    const streams = [
      audioStream({ index: 1, channels: 2, tags: { language: 'spa', title: 'Latino' } }),
      audioStream({ index: 2, channels: 6, tags: { language: 'spa', title: 'BTM' } }),
    ];

    const params = getAudioParams(streams, ['spa'], 'spa', ['es-419'], TRACK_TITLES, NO_AUDIO_VARIANTS, false);

    expect(mapArgCount(params)).toBe(1);
    expect(params).toContain('0:1');
    expect(params).not.toContain('0:2');
  });

  it('maps only the Latin American track when es-419 is requested against a Castellano-marked alternative (Spec 031, AC-2)', () => {
    const streams = [
      audioStream({ index: 1, channels: 2, tags: { language: 'spa', title: 'Latino' } }),
      audioStream({ index: 2, channels: 6, tags: { language: 'spa', title: 'Castellano' } }),
    ];

    const params = getAudioParams(streams, ['spa'], 'spa', ['es-419'], TRACK_TITLES, NO_AUDIO_VARIANTS, false);

    expect(mapArgCount(params)).toBe(1);
    expect(params).toContain('0:1');
    expect(params).not.toContain('0:2');
  });

  it('keeps every Spanish track when the requested es-ES variant matches nothing (Spec 031, REQ-5 AC-4)', () => {
    const streams = [
      audioStream({ index: 1, channels: 6, tags: { language: 'spa', title: 'BTM' } }),
      audioStream({ index: 2, channels: 2, tags: { language: 'spa', title: 'Latino' } }),
    ];

    const params = getAudioParams(streams, ['spa'], 'spa', ['es-ES'], TRACK_TITLES, NO_AUDIO_VARIANTS, false);

    expect(mapArgCount(params)).toBe(2);
    expect(params).toContain('0:1');
    expect(params).toContain('0:2');
  });

  it('maps one track per matched variant when both es-419 and es-ES are requested and present, each titled for its variant (Spec 031, AC-3)', () => {
    const streams = [
      audioStream({ index: 1, channels: 2, tags: { language: 'spa', title: 'Latino' } }),
      audioStream({ index: 2, channels: 2, tags: { language: 'spa', title: 'Castellano' } }),
    ];

    const params = getAudioParams(streams, ['spa'], 'spa', ['es-419', 'es-ES'], TRACK_TITLES, NO_AUDIO_VARIANTS, false);

    expect(mapArgCount(params)).toBe(2);
    expect(params).toContain('0:1');
    expect(params).toContain('0:2');
    expect(params).toContain('title=Latino Stereo (Opus)');
    expect(params).toContain('title=Español (España) Stereo (Opus)');
  });

  // Spec 031, AC-3b REQ-12
  it('falls back to the ISO-639-2 code for a language the title table does not cover (Spec 031, AC-3b)', () => {
    const streams = [audioStream({ index: 1, channels: 2, tags: { language: 'jpn' } })];

    const params = getAudioParams(streams, ['jpn'], 'jpn', [], {}, NO_AUDIO_VARIANTS, false);

    expect(params).toContain('title=jpn Stereo (Opus)');
  });

  it('titles a Japanese track from the injected map (Spec 051, AC-3)', () => {
    const streams = [audioStream({ index: 1, channels: 2, tags: { language: 'jpn' } })];

    const params = getAudioParams(streams, ['jpn'], 'jpn', [], { jpn: '日本語' }, NO_AUDIO_VARIANTS, false);

    expect(params).toContain('title=日本語 Stereo (Opus)');
  });

  it('resolves a track tagged "fra" against a map keyed by the /B form "fre" (Spec 051, AC-4)', () => {
    const streams = [audioStream({ index: 1, channels: 2, tags: { language: 'fra' } })];

    const params = getAudioParams(streams, ['fre'], 'fre', [], { fre: 'Français' }, NO_AUDIO_VARIANTS, false);

    expect(params).toContain('title=Français Stereo (Opus)');
  });

  it('never lets a Latin-American-marked commentary track win a variant match (Spec 031, REQ-11 REQ-4 AC-8)', () => {
    const streams = [
      audioStream({ index: 1, channels: 2, tags: { language: 'spa', title: 'Latino Commentary' } }),
      audioStream({ index: 2, channels: 6, tags: { language: 'spa', title: 'BTM' } }),
    ];

    const params = getAudioParams(streams, ['spa'], 'spa', ['es-419'], TRACK_TITLES, NO_AUDIO_VARIANTS, false);

    expect(mapArgCount(params)).toBe(1);
    expect(params).toContain('0:2');
    expect(params).not.toContain('0:1');
  });

  it('throws naming the original iso3 when no track in the original language survives filtering, variant narrowing notwithstanding (Spec 031, AC-6)', () => {
    const streams = [
      audioStream({ index: 1, tags: { language: 'spa', title: 'Latino' } }),
    ];

    expect(() => getAudioParams(streams, ['jpn', 'spa'], 'jpn', ['es-419'], TRACK_TITLES, NO_AUDIO_VARIANTS, false)).toThrow(/jpn/);
  });

  it('matches an allowed "fre" against a track tagged "fra" (ISO-639-2/T)', () => {
    const streams = [audioStream({ index: 1, tags: { language: 'fra' } })];

    const params = getAudioParams(streams, ['fre'], 'fre', [], TRACK_TITLES, NO_AUDIO_VARIANTS, false);

    expect(mapArgCount(params)).toBe(1);
    expect(params).toContain('0:1');
  });

  it('matches an allowed "fra" against a track tagged "fre" (the reverse pairing)', () => {
    const streams = [audioStream({ index: 1, tags: { language: 'fre' } })];

    const params = getAudioParams(streams, ['fra'], 'fra', [], TRACK_TITLES, NO_AUDIO_VARIANTS, false);

    expect(mapArgCount(params)).toBe(1);
    expect(params).toContain('0:1');
  });

  it('selectAudioStreams returns exactly the indices getAudioParams maps (Spec 099, REQ-7)', () => {
    const streams = [
      audioStream({ index: 1, tags: { language: 'jpn' } }),
      audioStream({ index: 2, tags: { language: 'eng', title: "Director's Commentary" } }),
      audioStream({ index: 3, tags: { language: 'eng' } }),
      audioStream({ index: 4, tags: { language: 'fra' } }),
    ];
    const allowed = ['jpn', 'eng', 'spa'];

    const selection = selectAudioStreams(streams, allowed, 'jpn', [], NO_AUDIO_VARIANTS, false);
    const params = getAudioParams(streams, allowed, 'jpn', [], TRACK_TITLES, NO_AUDIO_VARIANTS, false);

    const mapped = params.filter((arg) => /^0:\d+$/.test(arg));
    expect(selection.streams.map((s) => `0:${s.index}`)).toEqual(mapped);
    expect(mapped).toEqual(['0:1', '0:3']);
    expect(selection.missingLanguages).toEqual(['spa']);
  });

  describe('Opus copy (Spec 115, REQ-11 REQ-12)', () => {
    const ENCODE_FLAGS = /^-(b|vbr|filter|mapping_family):a:/;

    it('copies an Opus 5.1 track and replaces its title (AC-7)', () => {
      const streams = [audioStream({ index: 2, codec_name: 'opus', channels: 6, tags: { language: 'eng', title: 'Surround 5.1' } })];

      const params = getAudioParams(streams, ['eng'], 'eng', [], TRACK_TITLES, NO_AUDIO_VARIANTS, false);

      expect(params).toEqual([
        '-map', '0:2',
        '-c:a:0', 'copy',
        '-metadata:s:a:0', 'title=English Surround 5.1 (Opus)',
        '-metadata:s:a:0', 'language=eng',
      ]);
      expect(params.some((arg) => ENCODE_FLAGS.test(arg))).toBe(false);
    });

    it('titles Opus 7.1 and stereo from their own channel count', () => {
      const surround = getAudioParams(
        [audioStream({ index: 1, codec_name: 'opus', channels: 8, tags: { language: 'eng' } })],
        ['eng'], 'eng', [], TRACK_TITLES, NO_AUDIO_VARIANTS, false,
      );
      const stereo = getAudioParams(
        [audioStream({ index: 1, codec_name: 'opus', channels: 2, tags: { language: 'eng', title: 'Stereo' } })],
        ['eng'], 'eng', [], TRACK_TITLES, NO_AUDIO_VARIANTS, false,
      );

      expect(surround).toContain('title=English Surround 7.1 (Opus)');
      expect(surround).toContain('-c:a:0');
      expect(surround).not.toContain('libopus');
      expect(stereo).toContain('title=English Stereo (Opus)');
      expect(stereo).not.toContain('libopus');
    });

    it('applies regional-variant titles to a copied track', () => {
      const streams = [audioStream({ index: 1, codec_name: 'opus', channels: 6, tags: { language: 'spa', title: 'Spanish Latino' } })];

      const params = getAudioParams(streams, ['spa'], 'spa', ['es-419'], TRACK_TITLES, NO_AUDIO_VARIANTS, false);

      expect(params).toContain('title=Latino Surround 5.1 (Opus)');
      expect(params).toContain('copy');
    });

    it('keeps per-track indices when one language is copied and another encoded (AC-8)', () => {
      const streams = [
        audioStream({ index: 1, codec_name: 'opus', channels: 6, tags: { language: 'eng' } }),
        audioStream({ index: 2, codec_name: 'ac3', channels: 6, tags: { language: 'spa' } }),
      ];

      const params = getAudioParams(streams, ['eng', 'spa'], 'eng', [], TRACK_TITLES, NO_AUDIO_VARIANTS, false);

      expect(params).toEqual([
        '-map', '0:1',
        '-c:a:0', 'copy',
        '-metadata:s:a:0', 'title=English Surround 5.1 (Opus)',
        '-metadata:s:a:0', 'language=eng',
        '-map', '0:2',
        '-c:a:1', 'libopus', '-vbr:a:1', 'on',
        '-b:a:1', '320k', '-filter:a:1', 'channelmap=channel_layout=5.1', '-mapping_family:a:1', '1',
        '-metadata:s:a:1', 'title=Español Surround 5.1 (Opus)',
        '-metadata:s:a:1', 'language=spa',
      ]);
    });

    it('still selects and encodes the AC3 when Opus and AC3 share a language (AC-9)', () => {
      const streams = [
        audioStream({ index: 1, codec_name: 'opus', channels: 6, tags: { language: 'eng' } }),
        audioStream({ index: 2, codec_name: 'ac3', channels: 6, tags: { language: 'eng' } }),
      ];

      const params = getAudioParams(streams, ['eng'], 'eng', [], TRACK_TITLES, NO_AUDIO_VARIANTS, false);

      expect(mapArgCount(params)).toBe(1);
      expect(params).toContain('0:2');
      expect(params).not.toContain('0:1');
      expect(params).toContain('libopus');
      expect(params).not.toContain('copy');
    });
  });
});

describe('getSubtitleParams', () => {
  it('removes exactly the content-dropped indices and renumbers the remaining outputs', () => {
    const streams = [
      subtitleStream({ index: 3, tags: { language: 'eng' } }),
      subtitleStream({ index: 4, tags: { language: 'eng' } }),
      subtitleStream({ index: 5, tags: { language: 'eng' } }),
    ];

    const params = getSubtitleParams(streams, ['srt'], ['eng'], [], TRACK_TITLES, new Set([3, 4]));

    expect(params).toEqual(['-map', '0:5', '-c:s:0', 'srt', '-metadata:s:s:0', 'title=English', '-metadata:s:s:0', 'language=eng']);
  });

  it('emits no subtitle arguments when the content drops empty the selection', () => {
    const streams = [subtitleStream({ index: 3, tags: { language: 'eng' } })];

    expect(getSubtitleParams(streams, ['srt'], ['eng'], [], TRACK_TITLES, new Set([3]))).toEqual([]);
  });

  it('emits zero subtitle arguments when the only tracks are image subtitles (PGS)', () => {
    const streams = [
      subtitleStream({ index: 4, codec_name: 'hdmv_pgs_subtitle', tags: { language: 'eng' } }),
    ];

    const params = getSubtitleParams(streams, ['srt', 'mov_text'], ['eng'], [], TRACK_TITLES, new Set());

    expect(params).toEqual([]);
  });

  it('drops a subtitle track whose BPS tag is 1', () => {
    const streams = [
      subtitleStream({ index: 4, tags: { language: 'eng', BPS: '1' } }),
    ];

    const params = getSubtitleParams(streams, ['srt', 'mov_text'], ['eng'], [], TRACK_TITLES, new Set());

    expect(params).toEqual([]);
  });

  it('replaces an ALL-CAPS subtitle title with the language name', () => {
    const streams = [
      subtitleStream({ index: 4, tags: { language: 'eng', title: 'FORCED' } }),
    ];

    const params = getSubtitleParams(streams, ['srt', 'mov_text'], ['eng'], [], TRACK_TITLES, new Set());

    expect(params).toContain('title=English');
  });

  // The corpus covers hearing-impaired tracks that carry the disposition flag
  // (3.json sets it and titles itself SDH). No real file here tags it in the
  // title alone, and no real file offers a hearing-impaired track as the only
  // candidate — both are the cases where dropping it outright, instead of
  // ranking it last, would silently ship a file with no subtitle at all.
  it('drops a hearing-impaired track detected by title alone when another candidate exists', () => {
    const streams = [
      subtitleStream({ index: 4, tags: { language: 'eng', title: 'English SDH' } }),
      subtitleStream({ index: 5, tags: { language: 'eng', title: 'English' } }),
    ];

    const params = getSubtitleParams(streams, ['srt', 'mov_text'], ['eng'], [], TRACK_TITLES, new Set());

    expect(mapArgCount(params)).toBe(1);
    expect(params).toContain('0:5');
  });

  it('keeps a hearing-impaired track when it is the only candidate in its language', () => {
    const streams = [
      subtitleStream({ index: 4, tags: { language: 'eng', title: 'SDH' }, disposition: { hearing_impaired: 1 } }),
    ];

    const params = getSubtitleParams(streams, ['srt', 'mov_text'], ['eng'], [], TRACK_TITLES, new Set());

    expect(mapArgCount(params)).toBe(1);
    expect(params).toContain('0:4');
  });

  it('keeps every Spanish track when nothing marks any of them as regional', () => {
    const streams = [
      subtitleStream({ index: 4, tags: { language: 'spa', title: 'BTM' } }),
      subtitleStream({ index: 5, tags: { language: 'spa', title: 'BTM' } }),
    ];

    const params = getSubtitleParams(streams, ['srt', 'mov_text'], ['spa'], [], TRACK_TITLES, new Set());

    expect(mapArgCount(params)).toBe(2);
    expect(params.filter((arg) => arg === 'title=Español')).toHaveLength(2);
  });

  // Spec 031, REQ-6 REQ-15
  it('keeps every Spanish subtitle when no variant was requested, regardless of a Latin American marker (Spec 031, REQ-6)', () => {
    const streams = [
      subtitleStream({ index: 4, tags: { language: 'spa', title: 'Balaclava' } }),
      subtitleStream({ index: 5, tags: { language: 'spa', title: 'Español LA' } }),
    ];

    const params = getSubtitleParams(streams, ['srt', 'mov_text'], ['spa'], [], TRACK_TITLES, new Set());

    expect(mapArgCount(params)).toBe(2);
    expect(params).toContain('0:4');
    expect(params).toContain('0:5');
  });

  it('does not read "la" out of the middle of a word when es-419 is requested', () => {
    const streams = [
      subtitleStream({ index: 4, tags: { language: 'spa', title: 'Balaclava' } }),
      subtitleStream({ index: 5, tags: { language: 'spa', title: 'Español LA' } }),
    ];

    const params = getSubtitleParams(streams, ['srt', 'mov_text'], ['spa'], ['es-419'], TRACK_TITLES, new Set());

    expect(mapArgCount(params)).toBe(1);
    expect(params).toContain('0:5');
    expect(params).toContain('title=Latino');
  });

  it('maps only the Castellano SRT when es-ES is requested against a Latino alternative, titled `Español (España)` (Spec 031, AC-9)', () => {
    const streams = [
      subtitleStream({ index: 4, tags: { language: 'spa', title: 'Castellano' } }),
      subtitleStream({ index: 5, tags: { language: 'spa', title: 'Latino' } }),
    ];

    const params = getSubtitleParams(streams, ['srt', 'mov_text'], ['spa'], ['es-ES'], TRACK_TITLES, new Set());

    expect(mapArgCount(params)).toBe(1);
    expect(params).toContain('0:4');
    expect(params).not.toContain('0:5');
    expect(params).toContain('title=Español (España)');
  });

  it('drops the SDH Latino track before variant narrowing, keeping the plain one (Spec 031, REQ-17 AC-10)', () => {
    const streams = [
      subtitleStream({ index: 4, tags: { language: 'spa', title: 'Latino SDH' } }),
      subtitleStream({ index: 5, tags: { language: 'spa', title: 'Latino' } }),
    ];

    const params = getSubtitleParams(streams, ['srt', 'mov_text'], ['spa'], ['es-419'], TRACK_TITLES, new Set());

    expect(mapArgCount(params)).toBe(1);
    expect(params).toContain('0:5');
    expect(params).not.toContain('0:4');
  });

  it('keeps a Latino SDH track when it is the only Spanish subtitle in the file (Spec 031, REQ-17 AC-11)', () => {
    const streams = [
      subtitleStream({
        index: 4,
        tags: { language: 'spa', title: 'Latino SDH' },
        disposition: { hearing_impaired: 1 },
      }),
    ];

    const params = getSubtitleParams(streams, ['srt', 'mov_text'], ['spa'], ['es-419'], TRACK_TITLES, new Set());

    expect(mapArgCount(params)).toBe(1);
    expect(params).toContain('0:4');
  });

  it('never lets variant narrowing drop the original-language subtitle (Spec 031, REQ-14 AC-12)', () => {
    const streams = [
      subtitleStream({ index: 4, tags: { language: 'eng', title: 'English' } }),
      subtitleStream({ index: 5, tags: { language: 'spa', title: 'BTM' } }),
    ];

    const params = getSubtitleParams(streams, ['srt', 'mov_text'], ['eng', 'spa'], ['es-ES'], TRACK_TITLES, new Set());

    expect(mapArgCount(params)).toBe(2);
    expect(params).toContain('0:4');
    expect(params).toContain('0:5');
  });

  it('builds a valid, empty subtitle argument list when the file has no subtitle stream at all (Spec 031, REQ-13 AC-13)', () => {
    const params = getSubtitleParams([], ['srt', 'mov_text'], ['eng'], [], TRACK_TITLES, new Set());

    expect(params).toEqual([]);
  });

  describe('commentary (102, C0)', () => {
    it('drops a track whose comment disposition is 1, keeping the plain one', () => {
      const streams = [
        subtitleStream({ index: 4, tags: { language: 'eng' }, disposition: { comment: 1 } }),
        subtitleStream({ index: 5, tags: { language: 'eng' } }),
      ];

      const params = getSubtitleParams(streams, ['srt'], ['eng'], [], TRACK_TITLES, new Set());

      expect(mapArgCount(params)).toBe(1);
      expect(params).toContain('0:5');
    });

    it('drops a track titled "Commentary with Director" and logs the drop', () => {
      const log = vi.spyOn(console, 'log').mockImplementation(() => {});
      const streams = [
        subtitleStream({ index: 4, tags: { language: 'eng', title: 'Commentary with Director' } }),
        subtitleStream({ index: 5, tags: { language: 'eng', title: 'English' } }),
      ];

      const params = getSubtitleParams(streams, ['srt'], ['eng'], [], TRACK_TITLES, new Set());

      expect(params).not.toContain('0:4');
      expect(params).toContain('0:5');
      expect(log).toHaveBeenCalledWith('[subs] 4 drop (commentary)');
      log.mockRestore();
    });

    it('emits no English subtitle when the only English track is a commentary', () => {
      const streams = [
        subtitleStream({ index: 4, tags: { language: 'eng', title: 'Commentary' } }),
        subtitleStream({ index: 5, tags: { language: 'spa' } }),
      ];

      const params = getSubtitleParams(streams, ['srt'], ['eng', 'spa'], [], TRACK_TITLES, new Set());

      expect(mapArgCount(params)).toBe(1);
      expect(params).toContain('0:5');
      expect(params).not.toContain('0:4');
    });

    it('keeps a track whose title has commentary only inside another word', () => {
      const streams = [
        subtitleStream({ index: 4, tags: { language: 'eng', title: 'Uncommentaryed' } }),
      ];

      const params = getSubtitleParams(streams, ['srt'], ['eng'], [], TRACK_TITLES, new Set());

      expect(params).toContain('0:4');
    });
  });

  describe('format selection (070)', () => {
    const ALL: SubtitleFormat[] = ['srt', 'ass', 'webvtt', 'mov_text', 'pgs', 'vobsub', 'dvb'];
    const cases: Array<[string, SubtitleFormat, string]> = [
      ['subrip', 'srt', 'srt'],
      ['ass', 'ass', 'srt'],
      ['ssa', 'ass', 'srt'],
      ['webvtt', 'webvtt', 'srt'],
      ['mov_text', 'mov_text', 'srt'],
      ['tx3g', 'mov_text', 'srt'],
      ['hdmv_pgs_subtitle', 'pgs', 'copy'],
      ['dvd_subtitle', 'vobsub', 'copy'],
      ['dvb_subtitle', 'dvb', 'copy'],
    ];

    it.each(cases)('%s is selected when %s is allowed and written with %s', (codec, format, output) => {
      const streams = [subtitleStream({ index: 4, codec_name: codec, tags: { language: 'eng' } })];

      const params = getSubtitleParams(streams, [format], ['eng'], [], TRACK_TITLES, new Set());

      expect(params).toEqual(['-map', '0:4', '-c:s:0', output, '-metadata:s:s:0', 'title=English', '-metadata:s:s:0', 'language=eng']);
    });

    it.each(cases)('%s is dropped when %s is not allowed', (codec, format) => {
      const streams = [subtitleStream({ index: 4, codec_name: codec, tags: { language: 'eng' } })];

      const params = getSubtitleParams(
        streams,
        ALL.filter((id) => id !== format),
        ['eng'],
        [],
        TRACK_TITLES,
        new Set(),
      );

      expect(params).toEqual([]);
    });

    it('never selects a closed-caption codec, even with every format allowed', () => {
      const streams = [subtitleStream({ index: 4, codec_name: 'eia_608', tags: { language: 'eng' } })];

      expect(getSubtitleParams(streams, ALL, ['eng'], [], TRACK_TITLES, new Set())).toEqual([]);
    });

    it('emits nothing and logs when the allowed list is empty', () => {
      const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
      const streams = [subtitleStream({ index: 4, tags: { language: 'eng' } })];

      expect(getSubtitleParams(streams, [], ['eng'], [], TRACK_TITLES, new Set())).toEqual([]);
      expect(log).toHaveBeenCalledWith(expect.stringContaining('disabled by settings'));
      log.mockRestore();
    });

    it('keeps text over image per language and the image track of a language with no text (Spec 070, AC-7)', () => {
      const streams = [
        subtitleStream({ index: 4, codec_name: 'subrip', tags: { language: 'spa' } }),
        subtitleStream({ index: 5, codec_name: 'hdmv_pgs_subtitle', tags: { language: 'spa' } }),
        subtitleStream({ index: 6, codec_name: 'hdmv_pgs_subtitle', tags: { language: 'eng' } }),
      ];

      const params = getSubtitleParams(streams, ALL, ['spa', 'eng'], [], TRACK_TITLES, new Set());

      expect(params).toEqual([
        '-map', '0:4', '-c:s:0', 'srt', '-metadata:s:s:0', 'title=Español', '-metadata:s:s:0', 'language=spa',
        '-map', '0:6', '-c:s:1', 'copy', '-metadata:s:s:1', 'title=English', '-metadata:s:s:1', 'language=eng',
      ]);
    });

    it('keeps the text track and drops the image track even when only the image track carries the requested variant', () => {
      const streams = [
        subtitleStream({ index: 4, codec_name: 'subrip', tags: { language: 'spa', title: 'Spanish' } }),
        subtitleStream({ index: 5, codec_name: 'hdmv_pgs_subtitle', tags: { language: 'spa', title: 'Latino' } }),
      ];

      const params = getSubtitleParams(streams, ALL, ['spa'], ['es-419'], TRACK_TITLES, new Set());

      expect(mapArgCount(params)).toBe(1);
      expect(params).toContain('0:4');
    });

    it('keeps a PGS-only language with the language track title when only image is allowed', () => {
      const streams = [subtitleStream({ index: 4, codec_name: 'hdmv_pgs_subtitle', tags: { language: 'spa' } })];

      const params = getSubtitleParams(streams, ['pgs'], ['spa'], [], TRACK_TITLES, new Set());

      expect(params).toContain('title=Español');
      expect(params).toContain('copy');
    });

    it('drops a small image track by the cue-payload floor', () => {
      const streams = [
        subtitleStream({
          index: 4,
          codec_name: 'hdmv_pgs_subtitle',
          tags: { language: 'eng', NUMBER_OF_BYTES: '10' },
        }),
      ];

      expect(getSubtitleParams(streams, ['pgs'], ['eng'], [], TRACK_TITLES, new Set())).toEqual([]);
    });

    it('prefers a plain image track over a hearing-impaired one', () => {
      const streams = [
        subtitleStream({ index: 4, codec_name: 'hdmv_pgs_subtitle', tags: { language: 'eng', title: 'English SDH' } }),
        subtitleStream({ index: 5, codec_name: 'hdmv_pgs_subtitle', tags: { language: 'eng' } }),
      ];

      const params = getSubtitleParams(streams, ['pgs'], ['eng'], [], TRACK_TITLES, new Set());

      expect(mapArgCount(params)).toBe(1);
      expect(params).toContain('0:5');
    });
  });
});

describe('getSubtitleParams — detected subtitle variants (Spec 118, REQ-8)', () => {
  const streams = [
    subtitleStream({ index: 4, tags: { language: 'spa' } }),
    subtitleStream({ index: 5, tags: { language: 'spa' } }),
  ];
  const detect = detectWithTags(new Map([[4, 'es-ES'], [5, 'es-419']]));

  it('keeps only the detected es-419 stream, titled Latino, when es-419 is requested', () => {
    const params = getSubtitleParams(streams, ['srt'], ['spa'], ['es-419'], TRACK_TITLES, new Set(), detect);

    expect(mapArgCount(params)).toBe(1);
    expect(params).toContain('0:5');
    expect(params).toContain('title=Latino');
  });

  it('keeps both and titles each by its detected variant when plain es is requested', () => {
    const params = getSubtitleParams(streams, ['srt'], ['spa'], ['es'], TRACK_TITLES, new Set(), detect);

    expect(mapArgCount(params)).toBe(2);
    expect(params).toContain('title=Español (España)');
    expect(params).toContain('title=Latino');
  });

  it('keeps every stream when the requested variant matches none of the detected ones', () => {
    const onlyCastilian = detectWithTags(new Map([[4, 'es-ES'], [5, 'es-ES']]));
    const params = getSubtitleParams(streams, ['srt'], ['spa'], ['es-419'], TRACK_TITLES, new Set(), onlyCastilian);

    expect(mapArgCount(params)).toBe(2);
  });

  it('is unchanged with an empty map', () => {
    const withEmpty = getSubtitleParams(streams, ['srt'], ['spa'], ['es-419'], TRACK_TITLES, new Set(), detectWithTags(new Map()));
    const withDefault = getSubtitleParams(streams, ['srt'], ['spa'], ['es-419'], TRACK_TITLES, new Set());

    expect(withEmpty).toEqual(withDefault);
    expect(mapArgCount(withEmpty)).toBe(2);
  });

  it('still hands both streams to the default selection, so content rules see them', () => {
    expect(selectSubtitleStreams(streams, ['srt'], ['spa'], ['es-419']).selected.map((s) => s.index)).toEqual([4, 5]);
  });
});

describe('videoEncodeFacts', () => {
  it('reports copy with null crf and preset for an AV1 source that fits', () => {
    expect(videoEncodeFacts(videoStream({ codec_name: 'av1', width: 1920, height: 1080 }), 'LIVE_ACTION', '1080p'))
      .toEqual({ videoCodec: 'copy', crf: null, preset: null });
  });

  it('reports copy with null crf and preset for an unrecognized codec', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(videoEncodeFacts(videoStream({ codec_name: 'mpeg4', width: 1920, height: 1080 }), 'LIVE_ACTION', '1080p'))
      .toEqual({ videoCodec: 'copy', crf: null, preset: null });
  });

  it('reports av1 with CRF 24 and preset 4 for a web encode', () => {
    expect(videoEncodeFacts(videoStream({ codec_name: 'h264', width: 1920, height: 1080 }), 'LIVE_ACTION', '1080p', 'web'))
      .toEqual({ videoCodec: 'av1', crf: 24, preset: 4 });
  });

  it('reports av1 with CRF 22 and preset 4 for a remux encode', () => {
    expect(videoEncodeFacts(videoStream({ codec_name: 'hevc', width: 3840, height: 2160 }), 'LIVE_ACTION', '1080p', 'remux'))
      .toEqual({ videoCodec: 'av1', crf: 22, preset: 4 });
  });

  it('reports av1 for an AV1 source above the box', () => {
    expect(videoEncodeFacts(videoStream({ codec_name: 'av1', width: 3840, height: 2160 }), 'LIVE_ACTION', '1080p').videoCodec)
      .toBe('av1');
  });

  it('matches the argv getVideoParams writes', () => {
    const stream = videoStream({ codec_name: 'h264', width: 1920, height: 1080 });
    const args = getVideoParams(stream, 'ANIME', '1080p', 'remux');
    const facts = videoEncodeFacts(stream, 'ANIME', '1080p', 'remux');
    expect(args[args.indexOf('-crf') + 1]).toBe(String(facts.crf));
    expect(args[args.indexOf('-preset') + 1]).toBe(String(facts.preset));
  });

  it('throws without a video stream', () => {
    expect(() => videoEncodeFacts(undefined, 'LIVE_ACTION', '1080p')).toThrow();
  });
});
