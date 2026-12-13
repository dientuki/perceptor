import { durationMs, parseTracklist } from './positions';
import { DiscogsRawTrack } from './types';

function tracklist(...positions: string[]): DiscogsRawTrack[] {
  return positions.map((position, i) => ({
    position,
    type_: 'track',
    title: `T${i + 1}`,
  }));
}

function numbers(list: DiscogsRawTrack[]): [number, number][] {
  return parseTracklist(list).tracks.map((t) => [t.discNumber, t.position]);
}

// This suite exists because a misread Discogs position raises nothing: the
// tracks are tagged and named with wrong numbers, or two of them land on the
// same (disc, position) and the insert's skipDuplicates drops one silently (Spec 140, REQ-8).
// The tracklists follow the position notations of the
// Discogs submission guidelines:
// https://support.discogs.com/hc/en-us/articles/360005055373
describe('parseTracklist', () => {
  it('reads plain numbers in their three spellings as disc 1', () => {
    expect(numbers(tracklist('1', '2.', '03'))).toEqual([
      [1, 1],
      [1, 2],
      [1, 3],
    ]);
  });

  it('reads disc and track from "1-3", "CD2-4" and "2.05"', () => {
    expect(numbers(tracklist('1-3', 'CD2-4', '2.05'))).toEqual([
      [1, 3],
      [2, 4],
      [2, 5],
    ]);
  });

  it('numbers vinyl sides sequentially on one disc', () => {
    expect(numbers(tracklist('A1', 'A2', 'B1', 'B2', 'C', 'D1'))).toEqual([
      [1, 1],
      [1, 2],
      [1, 3],
      [1, 4],
      [1, 5],
      [1, 6],
    ]);
  });

  it('skips heading rows and video positions', () => {
    const parsed = parseTracklist([
      { position: '', type_: 'heading', title: 'Side One' },
      ...tracklist('1', '2', 'DVD-1'),
    ]);

    expect(parsed.tracks.map((t) => t.title)).toEqual(['T1', 'T2']);
    expect(parsed.collision).toBe(false);
  });

  it('folds an index track and its sub-tracks into one track', () => {
    const parsed = parseTracklist([
      { position: '1', type_: 'track', title: 'Intro' },
      {
        position: '',
        type_: 'index',
        title: 'Suite',
        sub_tracks: [
          { position: '2a', type_: 'track', title: 'Part A', duration: '1:00' },
          { position: '2b', type_: 'track', title: 'Part B', duration: '2:30' },
        ],
      },
      { position: '3', type_: 'track', title: 'Outro' },
    ]);

    expect(
      parsed.tracks.map((t) => [t.position, t.title, t.durationMs]),
    ).toEqual([
      [1, 'Intro', null],
      [2, 'Suite', 210000],
      [3, 'Outro', null],
    ]);
  });

  it('folds loose sub-tracks and keeps numbered ones under an index apart', () => {
    expect(
      parseTracklist(tracklist('A1a', 'A1.b', 'A2')).tracks.map((t) => t.title),
    ).toEqual(['T1 / T2', 'T3']);
    const parsed = parseTracklist([
      {
        position: '',
        type_: 'index',
        title: 'Symphony',
        sub_tracks: tracklist('1', '2'),
      },
    ]);
    expect(parsed.tracks.map((t) => t.title)).toEqual(['T1', 'T2']);
  });

  it('renumbers everything and reports a collision, dropping no track', () => {
    const parsed = parseTracklist(tracklist('1', '2', '1'));

    expect(parsed.collision).toBe(true);
    expect(parsed.tracks.map((t) => [t.position, t.title])).toEqual([
      [1, 'T1'],
      [2, 'T2'],
      [3, 'T3'],
    ]);
  });

  it('reads durations, leaving an empty one unknown', () => {
    expect([durationMs('3:42'), durationMs('1:02:03'), durationMs('')]).toEqual(
      [222000, 3723000, null],
    );
  });
});
