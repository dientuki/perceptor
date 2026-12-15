// This suite exists because the readable title and name (spec 169) must reach
// every display through the mappers while the catalog value stays available
// for matchers; a mapper that returned the raw column would show the Japanese
// text with no error anywhere.
import { MusicCatalogSource } from '@prisma/client';
import { toMusicArtist, toMusicTrack, toMusicTrackArtists } from './rows';

const artistRow = (nameOverride: string | null) =>
  ({
    id: 7,
    mbid: null,
    source: MusicCatalogSource.MUSICBRAINZ,
    name: '藤間仁',
    nameOverride,
    disambiguation: null,
    artistType: null,
    country: null,
    logoUrl: null,
    thumbUrl: null,
    discographySyncedAt: null,
    genres: [],
  }) as never;

const trackRow = (extra: object = {}) =>
  ({
    id: 1,
    recordingMbid: null,
    discNumber: 1,
    position: 1,
    title: 'ソウゲンノカゼ',
    titleOverride: null,
    durationMs: 1000,
    status: 'MISSING',
    youtubeVideoId: null,
    youtubeChosenByUser: false,
    artistCredit: '藤間仁 & Other',
    creditedArtists: [
      { name: '藤間仁', source: 'MUSICBRAINZ' },
      { name: 'Other', source: 'MUSICBRAINZ' },
    ],
    filePath: null,
    fileAdopted: false,
    ...extra,
  }) as never;

describe('readable names in the row mappers', () => {
  it('returns the override as name and the raw value as catalogName', () => {
    const artist = toMusicArtist(artistRow('Fujima Jin'));
    expect(artist.name).toBe('Fujima Jin');
    expect(artist.catalogName).toBe('藤間仁');
    expect(artist.nameEdited).toBe(true);
    expect(toMusicArtist(artistRow(null)).nameEdited).toBe(false);
  });

  it('returns the override as title and the raw value as catalogTitle', () => {
    const track = toMusicTrack(trackRow({ titleOverride: 'Sougen no Kaze' }));
    expect(track.title).toBe('Sougen no Kaze');
    expect(track.catalogTitle).toBe('ソウゲンノカゼ');
    expect(track.titleEdited).toBe(true);
    expect(toMusicTrack(trackRow()).title).toBe('ソウゲンノカゼ');
  });

  it('rebuilds the credit and the compilation credits with the effective name', () => {
    const trackArtists = [
      { position: 0, name: '藤間仁', artist: artistRow('Fujima Jin') },
      { position: 1, name: 'Other', artist: null },
    ];
    const row = trackRow({ trackArtists, album: { compilation: true } });
    expect(toMusicTrack(row).artistCredit).toBe('Fujima Jin & Other');
    expect(toMusicTrackArtists(row as never).map((a) => a.name)).toEqual([
      'Fujima Jin',
      'Other',
    ]);
  });
});
