import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SearchCandidate, TrackQuery } from '../src/match/candidate';

export type MatchingFixtureTrack = {
  track: TrackQuery;
  candidates: SearchCandidate[];
  acceptable: string[];
  note: string;
};

export type MatchingFixture = {
  artist: string;
  album: string;
  musicbrainzReleaseId: string | null;
  recordedAt: string;
  note: string;
  tracks: MatchingFixtureTrack[];
};

export const MATCHING_FIXTURES_DIR = join(__dirname, '..', 'fixtures', 'matching');

export function loadMatchingFixtures(dir: string = MATCHING_FIXTURES_DIR): MatchingFixture[] {
  return readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .sort()
    .map((name) => JSON.parse(readFileSync(join(dir, name), 'utf8')) as MatchingFixture);
}
