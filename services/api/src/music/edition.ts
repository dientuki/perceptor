import { MbEdition } from '@/clients/musicbrainz/types';

export type EditionCandidate = Pick<MbEdition, 'mbid' | 'status' | 'trackCount' | 'date'>;

function compareEditions(a: EditionCandidate, b: EditionCandidate): number {
  if (a.trackCount !== b.trackCount) return b.trackCount - a.trackCount;
  if (a.date !== b.date) {
    if (a.date === null) return 1;
    if (b.date === null) return -1;
    return a.date < b.date ? -1 : 1;
  }
  return a.mbid < b.mbid ? -1 : a.mbid > b.mbid ? 1 : 0;
}

// Spec 125, REQ-8
export function pickEdition<T extends EditionCandidate>(releases: readonly T[]): T | null {
  const official = releases.filter((release) => release.status === 'Official');
  const pool = official.length > 0 ? official : releases;
  return [...pool].sort(compareEditions)[0] ?? null;
}
