import {
  CoveredTrack,
  coverMismatch,
  fileCoverColumns,
  filedCoversDiffer,
} from './file-cover';

const A = 'a'.repeat(64);
const B = 'b'.repeat(64);
const C = 'c'.repeat(64);

const track = (
  id: number,
  coverSha256: string | null,
  extra: Partial<CoveredTrack> = {},
): CoveredTrack => ({
  id,
  discNumber: 1,
  position: id,
  filePath: `Music/A/${id}.flac`,
  fileAdopted: false,
  coverSha256,
  coverReadAt: new Date(),
  ...extra,
});
const unread = (id: number) => track(id, null, { coverReadAt: null });
const adopted = (id: number, sha: string | null) =>
  track(id, sha, { fileAdopted: true });

// This suite exists because every wrong answer here is silent (Spec 182, REQ-4 REQ-5 REQ-6 NFR-3
// NFR-7): a failed read taken for "no picture" warns about a sound album or retags it, a missing
// picture taken for "never read" hides a real mix, the wrong album picture lists the good tracks as
// the odd ones, and an action offered for adopted files promises a change that cannot happen.
describe('file cover', () => {
  describe('fileCoverColumns', () => {
    it('keeps a hash and stamps the read', () => {
      expect(fileCoverColumns({ sha256: A })).toEqual({
        coverSha256: A,
        coverReadAt: expect.any(Date),
      });
    });

    it('reads a null hash as read with no picture', () => {
      expect(fileCoverColumns({ sha256: null })).toEqual({
        coverSha256: null,
        coverReadAt: expect.any(Date),
      });
    });

    it.each([
      ['null', null],
      ['undefined', undefined],
      ['a short hash', { sha256: 'abc' }],
      ['an upper-case hash', { sha256: A.toUpperCase() }],
      ['an empty string', { sha256: '' }],
    ])('reads %s as not read', (_name, cover) => {
      expect(fileCoverColumns(cover)).toEqual({
        coverSha256: null,
        coverReadAt: null,
      });
    });
  });

  it('lists the minority against the majority picture', () => {
    const tracks = [track(1, B), track(2, A), track(3, A)];

    expect(coverMismatch(tracks)).toEqual({ trackIds: [1], fixable: true });
    expect(filedCoversDiffer(tracks)).toBe(true);
  });

  it('takes the first track by disc and position among tied pictures', () => {
    const tracks = [
      track(1, B, { discNumber: 2, position: 1 }),
      track(2, C, { discNumber: 1, position: 1 }),
      track(3, A, { discNumber: 1, position: 2 }),
      track(4, C, { discNumber: 1, position: 3 }),
      track(5, B, { discNumber: 2, position: 2 }),
    ];

    expect(coverMismatch(tracks)!.trackIds).toEqual([3, 1, 5]);
  });

  it('counts "no picture" as a value', () => {
    const tracks = [track(1, A), track(2, null), track(3, A)];

    expect(filedCoversDiffer(tracks)).toBe(true);
    expect(coverMismatch(tracks)).toEqual({ trackIds: [2], fixable: true });
  });

  it('never compares a track never read, or one with no file', () => {
    const tracks = [
      track(1, A),
      unread(2),
      track(3, B, { filePath: null }),
      track(4, A),
    ];

    expect(filedCoversDiffer(tracks)).toBe(false);
    expect(coverMismatch(tracks)).toBeNull();
  });

  it('chooses among adopted files when no filed track was read', () => {
    const tracks = [adopted(1, B), adopted(2, A), adopted(3, A), unread(4)];

    expect(coverMismatch(tracks)).toEqual({ trackIds: [1], fixable: false });
    expect(filedCoversDiffer(tracks)).toBe(false);
  });

  it('never lets adopted files outvote the filed ones, and offers no action when only they differ', () => {
    const tracks = [adopted(1, B), adopted(2, B), track(3, A)];

    expect(coverMismatch(tracks)).toEqual({
      trackIds: [1, 2],
      fixable: false,
    });
  });

  it('answers null for one picture everywhere', () => {
    expect(coverMismatch([track(1, A), adopted(2, A)])).toBeNull();
    expect(coverMismatch([track(1, null), track(2, null)])).toBeNull();
    expect(coverMismatch([])).toBeNull();
  });
});
