import {
  buildUnmatchedFacts,
  readUnmatchedFacts,
  withoutPaths,
} from './unmatched-facts';
import type { ScannedFile } from './torrent-match';

const file = (
  relativePath: string,
  overrides: Partial<ScannedFile> = {},
): ScannedFile => ({
  relativePath,
  readable: true,
  durationMs: 200_000,
  discTag: null,
  trackTag: null,
  titleTag: null,
  cueTrackCount: null,
  ...overrides,
});

// This suite exists because a manual match offers files by the duration and image flag stored at
// scan time (Spec 165, NFR-1): a disc image read back as a plain file is offered as one track and
// filed as a 45-minute song, and a malformed stored value that throws instead of reading as "no
// facts" blanks the whole download row, with no error anywhere.
describe('unmatched file facts', () => {
  it('records the reported duration of each listed path and nothing for a path the scan did not report', () => {
    const facts = buildUnmatchedFacts(
      ['a.flac', 'b.flac', 'ghost.flac'],
      [file('a.flac'), file('b.flac', { durationMs: null })],
    );

    expect(facts).toEqual([
      { path: 'a.flac', durationMs: 200_000, image: false },
      { path: 'b.flac', durationMs: null, image: false },
      { path: 'ghost.flac', durationMs: null, image: false },
    ]);
  });

  it('flags a file with more than one cue track as an image', () => {
    const facts = buildUnmatchedFacts(
      ['disc.flac', 'single.flac'],
      [
        file('disc.flac', { cueTrackCount: 12 }),
        file('single.flac', { cueTrackCount: 1 }),
      ],
    );

    expect(facts.map((fact) => fact.image)).toEqual([true, false]);
  });

  it('reads null, a non-array and a non-object as no facts', () => {
    expect(readUnmatchedFacts(null)).toEqual([]);
    expect(readUnmatchedFacts({ path: 'a' })).toEqual([]);
    expect(readUnmatchedFacts('x')).toEqual([]);
    expect(readUnmatchedFacts([1, null, 'a'])).toEqual([]);
  });

  it('skips a malformed entry and keeps the valid ones, reading a bad duration as unknown', () => {
    const facts = readUnmatchedFacts([
      { path: 'ok.flac', durationMs: 5000, image: true },
      { durationMs: 1 },
      { path: '' },
      { path: 'odd.flac', durationMs: 'long', image: 'yes' },
    ]);

    expect(facts).toEqual([
      { path: 'ok.flac', durationMs: 5000, image: true },
      { path: 'odd.flac', durationMs: null, image: false },
    ]);
  });

  it('removes paths from the list and from the facts together', () => {
    const result = withoutPaths(
      ['a.flac', 'b.flac', 'c.flac'],
      [
        { path: 'a.flac', durationMs: 1, image: false },
        { path: 'b.flac', durationMs: 2, image: false },
      ],
      ['b.flac', 'c.flac'],
    );

    expect(result).toEqual({
      unmatchedFiles: ['a.flac'],
      unmatchedFileFacts: [{ path: 'a.flac', durationMs: 1, image: false }],
    });
  });
});
