import type {
  MbRecording,
  MbRecordingRelease,
} from '@/clients/musicbrainz/types';
import {
  baseTitle,
  chooseReleaseGroup,
  EditionTrack,
  matchInEdition,
  PlaylistEntryQuery,
  primaryArtist,
  qualifies,
} from './recording-match';

const REC_STUDIO = '1a1a1a1a-0000-4000-8000-000000000001';
const REC_LIVE = '1a1a1a1a-0000-4000-8000-000000000002';
const RG_ALBUM = 'b0000000-0000-4000-8000-00000000000a';
const RG_SINGLE = 'a0000000-0000-4000-8000-00000000000b';
const RG_COMPILATION = '90000000-0000-4000-8000-00000000000c';
const RG_BOOTLEG = '80000000-0000-4000-8000-00000000000d';

function release(
  overrides: Partial<MbRecordingRelease> & { releaseGroupMbid: string },
): MbRecordingRelease {
  return {
    mbid: `rel-${overrides.releaseGroupMbid}`,
    status: 'Official',
    date: null,
    primaryType: 'Album',
    secondaryTypes: [],
    firstReleaseDate: null,
    ...overrides,
  };
}

function recording(overrides: Partial<MbRecording> = {}): MbRecording {
  return {
    mbid: REC_STUDIO,
    title: 'Wonderwall',
    disambiguation: null,
    durationMs: 258_000,
    artistCredit: 'Oasis',
    firstArtistName: 'Oasis',
    releases: [release({ releaseGroupMbid: RG_ALBUM })],
    ...overrides,
  };
}

const ENTRY: PlaylistEntryQuery = {
  title: 'Wonderwall',
  artistLine: 'Oasis',
  durationMs: 258_000,
};

function track(overrides: Partial<EditionTrack>): EditionTrack {
  return {
    id: 1,
    recordingMbid: REC_STUDIO,
    discNumber: 1,
    position: 1,
    title: 'Wonderwall',
    durationMs: 258_000,
    ...overrides,
  };
}

// This suite exists because a playlist match is shared installation-wide: the
// first user to import a Spotify track decides which MusicBrainz recording, and
// so which album, every other user's playlist gets for it (Spec 129, REQ-4
// REQ-8). A wrong match registers the wrong album, downloads the wrong track
// and reads "matched" with no error anywhere, so nobody looks again. It pins
// the qualify rule in both directions of the version-marker check (a live
// recording for a studio entry, and a studio recording for a live entry),
// the duration tolerance, an artist whose name holds a comma, the album-choice
// order and the in-edition match's preference for the recording id. It also
// pins the title the search sends: MusicBrainz answers a phrase query such as
// "Dreams - 2004 Remaster" with nothing, and a title stripped too far (a
// leading parenthesis that is part of the name, or down to an empty string)
// searches for the wrong song.
describe('recording-match', () => {
  describe('qualifies', () => {
    it('refuses a live recording for a studio entry', () => {
      expect(qualifies(ENTRY, recording())).toBe(true);
      expect(
        qualifies(
          ENTRY,
          recording({
            mbid: REC_LIVE,
            disambiguation: 'live, 1996-08-10: Knebworth Park',
          }),
        ),
      ).toBe(false);
      expect(
        qualifies(
          ENTRY,
          recording({ mbid: REC_LIVE, title: 'Wonderwall (live)' }),
        ),
      ).toBe(false);
    });

    it('refuses a studio recording for a live entry', () => {
      const live: PlaylistEntryQuery = {
        ...ENTRY,
        title: 'Wonderwall - Live at Knebworth',
      };

      expect(qualifies(live, recording())).toBe(false);
      expect(
        qualifies(
          live,
          recording({
            mbid: REC_LIVE,
            disambiguation: 'live, 1996-08-10: Knebworth Park',
          }),
        ),
      ).toBe(true);
    });

    it('ignores remaster noise in a Spotify title', () => {
      expect(
        qualifies(
          { ...ENTRY, title: 'Wonderwall - Remastered 2014' },
          recording(),
        ),
      ).toBe(true);
    });

    it('refuses a duration outside the greater of 3 s and 2 %', () => {
      expect(qualifies(ENTRY, recording({ durationMs: 258_000 + 5_100 }))).toBe(
        true,
      );
      expect(qualifies(ENTRY, recording({ durationMs: 258_000 + 5_300 }))).toBe(
        false,
      );

      const short: PlaylistEntryQuery = { ...ENTRY, durationMs: 120_000 };
      expect(qualifies(short, recording({ durationMs: 122_900 }))).toBe(true);
      expect(qualifies(short, recording({ durationMs: 123_200 }))).toBe(false);
    });

    it('matches an artist whose name holds a comma, and the first artist of a multi-artist line', () => {
      const csny = recording({
        title: 'Teach Your Children',
        durationMs: 173_000,
        artistCredit: 'Crosby, Stills, Nash & Young',
        firstArtistName: 'Crosby, Stills, Nash & Young',
      });
      expect(
        qualifies(
          {
            title: 'Teach Your Children',
            artistLine: 'Crosby, Stills, Nash & Young',
            durationMs: 173_000,
          },
          csny,
        ),
      ).toBe(true);

      const featured = recording({
        title: 'Get Lucky',
        durationMs: 369_000,
        artistCredit: 'Daft Punk feat. Pharrell Williams & Nile Rodgers',
        firstArtistName: 'Daft Punk',
      });
      expect(
        qualifies(
          {
            title: 'Get Lucky (feat. Pharrell Williams & Nile Rodgers)',
            artistLine: 'Daft Punk, Pharrell Williams, Nile Rodgers',
            durationMs: 369_000,
          },
          featured,
        ),
      ).toBe(true);

      expect(
        qualifies(
          ENTRY,
          recording({ artistCredit: 'Blur', firstArtistName: 'Blur' }),
        ),
      ).toBe(false);
    });
    it('takes the first artist of a line Spotify joins with a comma and a no-break space', () => {
      const line = 'KAROL G,\u00a0Judeline';
      expect(primaryArtist(line)).toBe('KAROL G');
      expect(
        qualifies(
          {
            title: 'Si Antes Te Hubiera Conocido',
            artistLine: line,
            durationMs: 195_000,
          },
          recording({
            title: 'Si Antes Te Hubiera Conocido',
            durationMs: 195_000,
            artistCredit: 'KAROL G',
            firstArtistName: 'KAROL G',
          }),
        ),
      ).toBe(true);
    });
  });

  describe('chooseReleaseGroup', () => {
    it('prefers an Official Album over a Single, a Compilation and an earlier non-official album', () => {
      const choice = chooseReleaseGroup([
        recording({
          releases: [
            release({
              releaseGroupMbid: RG_SINGLE,
              primaryType: 'Single',
              firstReleaseDate: '1995-10-30',
            }),
            release({
              releaseGroupMbid: RG_COMPILATION,
              secondaryTypes: ['Compilation'],
              firstReleaseDate: '1994-01-01',
            }),
            release({
              releaseGroupMbid: RG_BOOTLEG,
              status: 'Bootleg',
              firstReleaseDate: '1993-01-01',
            }),
            release({
              releaseGroupMbid: RG_ALBUM,
              firstReleaseDate: '1995-10-02',
            }),
          ],
        }),
      ]);

      expect(choice).toEqual({
        releaseGroupMbid: RG_ALBUM,
        recordingMbid: REC_STUDIO,
      });
    });

    it('breaks a tie on the earliest first-release date, before the id', () => {
      const choice = chooseReleaseGroup([
        recording({
          mbid: REC_STUDIO,
          releases: [
            release({ releaseGroupMbid: RG_COMPILATION, date: '1996-10-02' }),
          ],
        }),
        recording({
          mbid: REC_LIVE,
          releases: [
            release({ releaseGroupMbid: RG_ALBUM, firstReleaseDate: '1995' }),
          ],
        }),
      ]);

      expect(choice).toEqual({
        releaseGroupMbid: RG_ALBUM,
        recordingMbid: REC_LIVE,
      });
    });

    it('answers null when no qualifying recording has a release', () => {
      expect(chooseReleaseGroup([recording({ releases: [] })])).toBeNull();
    });
  });

  describe('matchInEdition', () => {
    it('prefers the chosen recording over an earlier track with the same title', () => {
      const tracks = [
        track({ id: 1, recordingMbid: REC_LIVE }),
        track({ id: 2, discNumber: 2, position: 3, recordingMbid: REC_STUDIO }),
      ];

      expect(matchInEdition(ENTRY, REC_STUDIO, tracks)?.id).toBe(2);
    });

    it('falls back to title and duration when the recording is not in the edition', () => {
      const tracks = [
        track({
          id: 1,
          title: 'Hello',
          recordingMbid: 'other-1',
          durationMs: 201_000,
        }),
        track({
          id: 2,
          title: 'Wonderwall',
          recordingMbid: 'other-2',
          durationMs: 259_000,
        }),
      ];

      expect(matchInEdition(ENTRY, REC_STUDIO, tracks)?.id).toBe(2);
      expect(
        matchInEdition(ENTRY, REC_STUDIO, [
          track({ recordingMbid: 'other-2', durationMs: 300_000 }),
        ]),
      ).toBeNull();
    });
  });

  describe('baseTitle', () => {
    it.each([
      ['Dreams - 2004 Remaster', 'Dreams'],
      ['Siguiendo la Luna - Remasterizado 2008', 'Siguiendo la Luna'],
      [
        "(Sittin' On) the Dock of the Bay - Mono",
        "(Sittin' On) the Dock of the Bay",
      ],
      ['Superstition - Single Version', 'Superstition'],
      ['Wonderwall - Live at Knebworth', 'Wonderwall'],
      ['Tusa (feat. Nicki Minaj)', 'Tusa'],
      ['Señorita (with Camila Cabello)', 'Señorita'],
      ['Ella Baila Sola [feat. Peso Pluma]', 'Ella Baila Sola'],
      ['Mi Gente (Featuring Beyoncé) - Remix', 'Mi Gente'],
      [
        'Christmas (Baby Please Come Home)',
        'Christmas (Baby Please Come Home)',
      ],
      ['Paint It, Black', 'Paint It, Black'],
      ['Ji-Ji-Ji', 'Ji-Ji-Ji'],
    ])('searches %j as %j', (title, expected) => {
      expect(baseTitle(title)).toBe(expected);
    });

    it('sends the raw title when stripping would leave nothing', () => {
      expect(baseTitle('(feat. Someone)')).toBe('(feat. Someone)');
    });
  });
});
