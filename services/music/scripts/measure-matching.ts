import type { SearchCandidate } from '../src/match/candidate';
import {
  DEFAULT_MATCH_OPTIONS,
  DURATION_TOLERANCE_MIN_MS,
  DURATION_TOLERANCE_RATIO,
  MATCH_THRESHOLD,
  SAME_ALBUM_TOLERANCE_RATIO,
  SONG_DURATION_TOLERANCE_MIN_MS,
  SONG_DURATION_TOLERANCE_RATIO,
  scoreCandidates,
  type MatchOptions,
} from '../src/match/score';
import { loadMatchingFixtures, type MatchingFixtureTrack } from './matching-fixture';

type Case = { label: string; entry: MatchingFixtureTrack; candidates: SearchCandidate[]; acceptable: string[] };

type Tally = { tp: number; fp: number; fn: number; tn: number; failures: string[] };

const THRESHOLDS = [0.6, 0.65, 0.7, 0.75, 0.8, 0.85, 0.9, 0.95];
const TOLERANCES: Array<[number, number]> = [
  [3_000, 0.02],
  [3_000, 0.03],
  [5_000, 0.02],
  [5_000, 0.03],
  [8_000, 0.03],
  [10_000, 0.05],
];
const SONG_TOLERANCES: Array<[number, number]> = [
  [3_000, 0.02],
  [5_000, 0.03],
  [8_000, 0.04],
  [10_000, 0.05],
  [15_000, 0.08],
];
const SAME_ALBUM_RATIOS = [0.04, 0.06, 0.08, 0.1, 0.15, 0.25];

function cases(videoOnly: boolean): Case[] {
  return loadMatchingFixtures().flatMap((fixture) =>
    fixture.tracks.map((entry) => {
      const candidates = videoOnly ? entry.candidates.filter((c) => c.kind !== 'SONG') : entry.candidates;
      const ids = new Set(candidates.map((c) => c.videoId));
      return {
        label: `${entry.track.artistName} - ${entry.track.trackTitle}`,
        entry,
        candidates,
        acceptable: entry.acceptable.filter((id) => ids.has(id)),
      };
    }),
  );
}

function tally(all: Case[], options: MatchOptions): Tally {
  const result: Tally = { tp: 0, fp: 0, fn: 0, tn: 0, failures: [] };
  for (const item of all) {
    const { chosen } = scoreCandidates(item.entry.track, item.candidates, options);
    const expected = item.acceptable.length > 0;
    if (chosen && item.acceptable.includes(chosen.videoId)) result.tp += 1;
    else if (chosen) {
      result.fp += 1;
      if (expected) result.fn += 1;
      result.failures.push(`wrong pick  ${item.label}: ${chosen.kind} ${chosen.videoId} "${chosen.title}" (${chosen.channel})`);
    } else if (expected) {
      result.fn += 1;
      result.failures.push(`no match    ${item.label}`);
    } else result.tn += 1;
  }
  return result;
}

function ratio(numerator: number, denominator: number): string {
  return denominator === 0 ? '  n/a ' : `${((100 * numerator) / denominator).toFixed(1).padStart(5)}%`;
}

function row(label: string, t: Tally, current: boolean): string {
  return (
    `${label}  ${ratio(t.tp, t.tp + t.fp).padStart(9)}  ${ratio(t.tp, t.tp + t.fn).padStart(6)}` +
    `  ${String(t.tp).padStart(3)} ${String(t.fp).padStart(3)} ${String(t.fn).padStart(3)} ${String(t.tn).padStart(3)}` +
    (current ? ' <- current' : '')
  );
}

function toleranceLabel(minMs: number, ratio: number): string {
  return `${String(minMs).padStart(6)} ms, ${(ratio * 100).toFixed(0)} %`.padEnd(15);
}

function report(title: string, all: Case[]) {
  const withAnswer = all.filter((c) => c.acceptable.length > 0).length;
  console.log(`\n${title}: ${all.length} tracks, ${withAnswer} with an acceptable candidate`);
  console.log('threshold  precision  recall   tp  fp  fn  tn');
  for (const threshold of THRESHOLDS) {
    const t = tally(all, { ...DEFAULT_MATCH_OPTIONS, threshold });
    console.log(row(threshold.toFixed(2).padStart(9), t, threshold === MATCH_THRESHOLD));
  }
  console.log('VIDEO/UPLOAD tolerance (min ms, ratio) at the current threshold and SONG window');
  console.log('tolerance        precision  recall   tp  fp  fn  tn');
  for (const [toleranceMinMs, toleranceRatio] of TOLERANCES) {
    const t = tally(all, { ...DEFAULT_MATCH_OPTIONS, toleranceMinMs, toleranceRatio });
    const current = toleranceMinMs === DURATION_TOLERANCE_MIN_MS && toleranceRatio === DURATION_TOLERANCE_RATIO;
    console.log(row(toleranceLabel(toleranceMinMs, toleranceRatio), t, current));
  }
  console.log('SONG tolerance (min ms, ratio) at the current threshold and VIDEO/UPLOAD window');
  console.log('tolerance        precision  recall   tp  fp  fn  tn');
  for (const [songToleranceMinMs, songToleranceRatio] of SONG_TOLERANCES) {
    const t = tally(all, { ...DEFAULT_MATCH_OPTIONS, songToleranceMinMs, songToleranceRatio });
    const current =
      songToleranceMinMs === SONG_DURATION_TOLERANCE_MIN_MS && songToleranceRatio === SONG_DURATION_TOLERANCE_RATIO;
    console.log(row(toleranceLabel(songToleranceMinMs, songToleranceRatio), t, current));
  }
  console.log('SONG on the same album: ratio at the current threshold and windows');
  console.log('ratio            precision  recall   tp  fp  fn  tn');
  for (const sameAlbumToleranceRatio of SAME_ALBUM_RATIOS) {
    const t = tally(all, { ...DEFAULT_MATCH_OPTIONS, sameAlbumToleranceRatio });
    const label = `${(sameAlbumToleranceRatio * 100).toFixed(0)} %`.padStart(4).padEnd(15);
    console.log(row(label, t, sameAlbumToleranceRatio === SAME_ALBUM_TOLERANCE_RATIO));
  }
  for (const failure of tally(all, DEFAULT_MATCH_OPTIONS).failures) console.log(`  ${failure}`);
}

const fixtures = loadMatchingFixtures();
console.log(`corpus: ${fixtures.length} albums, ${fixtures.reduce((n, f) => n + f.tracks.length, 0)} tracks`);
console.log(
  `current threshold: ${MATCH_THRESHOLD}, duration tolerance: VIDEO/UPLOAD max(${DURATION_TOLERANCE_MIN_MS} ms, ${DURATION_TOLERANCE_RATIO * 100} %), ` +
    `SONG max(${SONG_DURATION_TOLERANCE_MIN_MS} ms, ${SONG_DURATION_TOLERANCE_RATIO * 100} %), ` +
    `SONG on the same album max(${SONG_DURATION_TOLERANCE_MIN_MS} ms, ${SAME_ALBUM_TOLERANCE_RATIO * 100} %)`,
);
report('as searched', cases(false));
report('song results removed (official upload only on a video)', cases(true));
