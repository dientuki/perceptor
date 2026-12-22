import { startOfUtcDay } from './acquisition-window';

const RECENT_DAYS = 14;

export interface AutoSearchRow {
  id: number;
  episodeNumber: number;
  releaseDate: Date | null;
  lastAutoSearchAt: Date | null;
  season: { seasonNumber: number };
}

// Spec 073, REQ-14
export function orderForAutoSearch<T extends AutoSearchRow>(
  rows: readonly T[],
  now: Date,
): T[] {
  const recentSince = startOfUtcDay(now);
  recentSince.setUTCDate(recentSince.getUTCDate() - RECENT_DAYS);

  const sortKey = (row: T): [number, number] => {
    const aired = row.releaseDate?.getTime() ?? 0;
    if (row.releaseDate && aired >= recentSince.getTime()) return [0, aired];
    if (!row.lastAutoSearchAt) return [1, aired];
    return [2, row.lastAutoSearchAt.getTime()];
  };

  return [...rows].sort((a, b) => {
    const [groupA, timeA] = sortKey(a);
    const [groupB, timeB] = sortKey(b);
    return (
      groupA - groupB ||
      timeA - timeB ||
      a.season.seasonNumber - b.season.seasonNumber ||
      a.episodeNumber - b.episodeNumber ||
      a.id - b.id
    );
  });
}
