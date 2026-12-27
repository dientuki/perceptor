// Defends against a silent failure: a wrong ordinal or a loose match translates the wrong track,
// and the result is embedded under the right language with no error anywhere.

import { describe, expect, it } from 'vitest';
import { embeddedSubtitleSources, resolveTextSource } from './subtitle-sources';

const streams = [
  { codec_type: 'video', codec_name: 'hevc' },
  { codec_type: 'audio', codec_name: 'opus', tags: { language: 'eng' } },
  { codec_type: 'subtitle', codec_name: 'hdmv_pgs_subtitle', tags: { language: 'eng' } },
  {
    codec_type: 'subtitle',
    codec_name: 'subrip',
    tags: { language: 'eng', title: 'Forced' },
    disposition: { forced: 1 },
  },
  { codec_type: 'subtitle', codec_name: 'subrip', tags: { language: 'und' } },
  { codec_type: 'subtitle', codec_name: 'ass' },
  {
    codec_type: 'subtitle',
    codec_name: 'subrip',
    tags: { language: 'fra', title: 'Français' },
    disposition: { forced: 0 },
  },
];

describe('embeddedSubtitleSources', () => {
  it('numbers every subtitle stream, image and forced ones included, as 0:s:N does', () => {
    expect(embeddedSubtitleSources(streams)).toEqual([
      { ordinal: 0, codec: 'hdmv_pgs_subtitle', languageIso3: 'eng', title: null, forced: false },
      { ordinal: 1, codec: 'subrip', languageIso3: 'eng', title: 'Forced', forced: true },
      { ordinal: 2, codec: 'subrip', languageIso3: null, title: null, forced: false },
      { ordinal: 3, codec: 'ass', languageIso3: null, title: null, forced: false },
      { ordinal: 4, codec: 'subrip', languageIso3: 'fre', title: 'Français', forced: false },
    ]);
  });

  it('returns nothing for a file with no subtitle stream', () => {
    expect(embeddedSubtitleSources(streams.slice(0, 2))).toEqual([]);
  });
});

describe('resolveTextSource', () => {
  it('finds the text track at the ordinal, with either ISO 639-2 form of the language', () => {
    expect(resolveTextSource(streams, 4, 'fre')?.ordinal).toBe(4);
    expect(resolveTextSource(streams, 4, 'fra')?.ordinal).toBe(4);
  });

  it.each(['subrip', 'ass', 'ssa', 'webvtt', 'mov_text'])('accepts a %s track', (codec) => {
    const one = [{ codec_type: 'subtitle', codec_name: codec, tags: { language: 'eng' } }];
    expect(resolveTextSource(one, 0, 'eng')).not.toBeNull();
  });

  it.each([
    ['an image track', 0, 'eng'],
    ['a forced track', 1, 'eng'],
    ['an und track', 2, 'eng'],
    ['an und track asked for as und', 2, 'und'],
    ['an untagged track', 3, 'eng'],
    ['another language', 4, 'eng'],
    ['an ordinal past the last track', 5, 'fre'],
    ['a negative ordinal', -1, 'fre'],
  ])('refuses %s', (_name, ordinal, iso3) => {
    expect(resolveTextSource(streams, ordinal, iso3)).toBeNull();
  });
});
