import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { mapRecording } from '@/clients/musicbrainz/mappers';
import type { MbRawSearchRecording } from '@/clients/musicbrainz/types';
import {
  baseTitle,
  chooseReleaseGroup,
  PlaylistEntryQuery,
  primaryArtist,
  qualifies,
} from './recording-match';

type ExpectedAlbum = {
  releaseGroupMbid: string;
  title: string;
  alsoAccept?: string[];
};

type RecordedSearch = {
  title: string;
  artist: string;
  recordings: MbRawSearchRecording[];
};

type CorpusEntry = PlaylistEntryQuery & {
  spotifyTrackId: string;
  expected: ExpectedAlbum | null;
  ambiguous?: boolean;
  note?: string;
  search: RecordedSearch;
};

type CorpusPlaylist = {
  playlist: { name: string; spotifyId: string };
  entries: CorpusEntry[];
};

const CORPUS_DIR = join(__dirname, 'testing', 'recording-corpus');

const playlists: CorpusPlaylist[] = readdirSync(CORPUS_DIR)
  .filter((file) => file.endsWith('.json'))
  .sort()
  .map(
    (file) =>
      JSON.parse(
        readFileSync(join(CORPUS_DIR, file), 'utf8'),
      ) as CorpusPlaylist,
  );

const corpus = playlists.flatMap((p) => p.entries);
const labelled = corpus.filter((entry) => !entry.ambiguous);

const KNOWN_WRONG_AS_BUILT = new Set([
  '0bRXwKfigvpKZUurwqAlEh',
  '0E8q2Fx2XuzXCO2NSAppkR',
  '0RO9W1xJoUEpq5MEelddFb',
  '0VWBsKl936U9OO0zypvRCZ',
  '1h2xVEoJORqrg71HocgqXd',
  '1JLn8RhQzHz3qDqsChcmBl',
  '1orgfjGJoycODSItcGVatE',
  '1p7m9H4H8s0Y7SgRm7j3ED',
  '2C9poZVeujCvZsZ7RmI0gZ',
  '2O9bMJticxbQ8FH3NiQ7Xh',
  '3QiAAp20rPC3dcAtKtMaqQ',
  '3zBhihYUHBmGd2bcQIobrF',
  '46pF1zFimM582ss1PrMy68',
  '4P5KoWXOxwuobLmHXLMobV',
  '53Za5vyGc1x7GxgJVRjRKc',
  '54X78diSLoUDI3joC2bjMz',
  '61Q9oJNd9hJQFhSDh6Qlap',
  '63T7DJ1AFDD6Bn8VzG6JE8',
  '648TTtYB0bH0P8Hfy0FmkL',
  '6PgVDY8GTkxF3GmhVGPzoB',
  '70LcF31zb1H0PyJoS1Sx1r',
]);

const MEASURED_CORRECT_AS_BUILT = 126;

function chosenGroup(
  entry: CorpusEntry,
  search: RecordedSearch,
): string | null {
  const query: PlaylistEntryQuery = {
    title: entry.title,
    artistLine: entry.artistLine,
    durationMs: entry.durationMs,
  };
  const qualifying = search.recordings
    .map(mapRecording)
    .filter((recording) => qualifies(query, recording));
  return chooseReleaseGroup(qualifying)?.releaseGroupMbid ?? null;
}

function isAccepted(entry: CorpusEntry, got: string): boolean {
  if (entry.expected === null) return false;
  return [
    entry.expected.releaseGroupMbid,
    ...(entry.expected.alsoAccept ?? []),
  ].includes(got);
}

function describeEntry(entry: CorpusEntry, got: string | null): string {
  return `${entry.spotifyTrackId} ${entry.artistLine} - ${entry.title} -> ${got ?? 'none'}`;
}

// This suite exists because an automatic playlist match is shared by every
// user of the installation: a wrong release group registers the wrong album
// and downloads the wrong song, and the entry reads "matched" with no error
// anywhere. The corpus under testing/recording-corpus/ is real Spotify embed
// entries (artist lines byte-exact, with Spotify's no-break space after each
// comma) and the MusicBrainz recording searches recorded for them, each
// labelled by hand with the release group it should land on, none when
// MusicBrainz does not hold it, or ambiguous. A change to the normalizer, the
// thresholds or the album-choice order that turns a correct entry into a wrong
// one, or that matches an entry MusicBrainz does not hold, fails here instead
// of in someone's library. Nothing in it reaches the network
// (Spec 129, REQ-4 REQ-8).
describe('recording-match over the recorded playlist corpus', () => {
  it('holds about ten real playlists with a hand-checked answer per entry', () => {
    expect(playlists.length).toBeGreaterThanOrEqual(10);
    expect(corpus.length).toBeGreaterThanOrEqual(150);
    for (const entry of corpus) {
      if (entry.ambiguous) expect(entry.expected).toBeNull();
      else if (entry.expected !== null)
        expect(entry.expected.releaseGroupMbid).toMatch(/^[0-9a-f-]{36}$/);
    }
  });

  it('records each search with the base title and the artist the run sends', () => {
    const stale = corpus.filter(
      (entry) =>
        entry.search.title !== baseTitle(entry.title) ||
        entry.search.artist !== primaryArtist(entry.artistLine),
    );

    expect(stale.map((entry) => describeEntry(entry, null))).toEqual([]);
  });

  it('lands on no wrong release group beyond the ones measured', () => {
    const newlyWrong = labelled.flatMap((entry) => {
      const got = chosenGroup(entry, entry.search);
      if (got === null || isAccepted(entry, got)) return [];
      if (KNOWN_WRONG_AS_BUILT.has(entry.spotifyTrackId)) return [];
      return [describeEntry(entry, got)];
    });

    expect(newlyWrong).toEqual([]);
  });

  it('matches nothing for an entry MusicBrainz does not hold, apart from the measured one', () => {
    const absent = labelled.filter((entry) => entry.expected === null);
    const matched = absent.flatMap((entry) => {
      const got = chosenGroup(entry, entry.search);
      if (got === null || KNOWN_WRONG_AS_BUILT.has(entry.spotifyTrackId))
        return [];
      return [describeEntry(entry, got)];
    });

    expect(absent.length).toBeGreaterThanOrEqual(10);
    expect(matched).toEqual([]);
  });

  it('keeps the measured count of correct albums', () => {
    const correct = labelled.filter((entry) => {
      const got = chosenGroup(entry, entry.search);
      return got !== null && isAccepted(entry, got);
    });

    expect(correct.length).toBeGreaterThanOrEqual(MEASURED_CORRECT_AS_BUILT);
  });
});
