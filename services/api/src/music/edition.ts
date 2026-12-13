import { MbEdition } from '@/clients/musicbrainz/types';

export type EditionCandidate = Pick<
  MbEdition,
  'mbid' | 'status' | 'trackCount' | 'date' | 'country'
>;

export interface AlbumOrigin {
  year: number | null;
  country: string | null;
}

function compareEditions(a: EditionCandidate, b: EditionCandidate): number {
  if (a.trackCount !== b.trackCount) return b.trackCount - a.trackCount;
  if (a.date !== b.date) {
    if (a.date === null) return 1;
    if (b.date === null) return -1;
    return a.date < b.date ? -1 : 1;
  }
  return a.mbid < b.mbid ? -1 : a.mbid > b.mbid ? 1 : 0;
}

// Spec 142, REQ-16
export function pickEdition<T extends EditionCandidate>(
  releases: readonly T[],
  origin: AlbumOrigin = { year: null, country: null },
): T | null {
  let pool = narrow([...releases], (release) => release.status === 'Official');
  if (origin.year !== null) {
    const year = String(origin.year);
    pool = narrow(pool, (release) => release.date?.slice(0, 4) === year);
  }
  if (origin.country !== null) {
    pool = narrow(pool, (release) => release.country === origin.country);
  }
  return pool.sort(compareEditions)[0] ?? null;
}

export interface EditionHint {
  year: number | null;
  trackCount: number;
}

function narrow<T>(pool: T[], keep: (release: T) => boolean): T[] {
  const kept = pool.filter(keep);
  return kept.length > 0 ? kept : pool;
}

// Spec 129, REQ-15b
export function pickEditionMatching<T extends EditionCandidate>(
  releases: readonly T[],
  hint: EditionHint,
): T | null {
  const official = releases.filter((release) => release.status === 'Official');
  let pool = official.length > 0 ? official : [...releases];
  if (hint.year !== null) {
    const year = String(hint.year);
    pool = narrow(pool, (release) => release.date?.slice(0, 4) === year);
  }
  pool = narrow(pool, (release) => release.trackCount === hint.trackCount);
  return pickEdition(pool);
}
