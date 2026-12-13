import {
  FILING_HOLD_MS,
  FilingHoldAlbum,
  awaitsEnrichment,
  holdDeadline,
  isHolding,
} from './filing-hold';

// This rule decides whether a converted track is filed now or waits for the album's enrichment.
// A wrong answer files a track with tags from the wrong catalog, or holds it past the deadline,
// and nothing raises an error: the track just sits in the library mis-tagged or never filed.
describe('filing hold rule', () => {
  const T0 = new Date('2026-12-11T10:00:00Z');
  const album = (over: Partial<FilingHoldAlbum> = {}): FilingHoldAlbum => ({
    source: 'ITUNES',
    editionSource: null,
    enrichmentCheckedAt: null,
    filingHoldSince: T0,
    ...over,
  });
  const at = (ms: number) => new Date(T0.getTime() + ms);

  it.each(['MUSICBRAINZ', 'DISCOGS'] as const)(
    'never holds a %s album',
    (source) => {
      expect(awaitsEnrichment(album({ source }))).toBe(false);
      expect(isHolding(album({ source, filingHoldSince: null }), T0)).toBe(
        false,
      );
    },
  );

  it('never holds an album whose edition comes from MusicBrainz', () => {
    const a = album({ editionSource: 'MUSICBRAINZ' });
    expect(awaitsEnrichment(a)).toBe(false);
    expect(isHolding(a, T0)).toBe(false);
  });

  it('holds an unsettled Apple or Spotify album', () => {
    expect(isHolding(album({ source: 'ITUNES' }), T0)).toBe(true);
    expect(isHolding(album({ source: 'SPOTIFY' }), T0)).toBe(true);
  });

  it('never holds a settled album', () => {
    expect(isHolding(album({ enrichmentCheckedAt: T0 }), T0)).toBe(false);
  });

  it('holds when the clock has not started and has no deadline', () => {
    const a = album({ filingHoldSince: null });
    expect(holdDeadline(a)).toBeNull();
    expect(isHolding(a, at(FILING_HOLD_MS * 100))).toBe(true);
  });

  it('computes the deadline as the start plus ten minutes', () => {
    expect(FILING_HOLD_MS).toBe(600_000);
    expect(holdDeadline(album())).toEqual(at(FILING_HOLD_MS));
  });

  it('is exclusive at exactly ten minutes', () => {
    expect(isHolding(album(), at(FILING_HOLD_MS - 1))).toBe(true);
    expect(isHolding(album(), at(FILING_HOLD_MS))).toBe(false);
  });

  it('stays expired for a later call', () => {
    expect(isHolding(album(), at(FILING_HOLD_MS))).toBe(false);
    expect(isHolding(album(), at(FILING_HOLD_MS + 1))).toBe(false);
    expect(isHolding(album(), at(FILING_HOLD_MS * 5))).toBe(false);
  });
});
