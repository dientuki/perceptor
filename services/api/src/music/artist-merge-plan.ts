export interface MergeLink {
  source: string;
  sourceId: string;
}

export interface MergeArtist {
  id: number;
  mbid: string | null;
  source: string;
  albumCount: number;
  links: MergeLink[];
}

export type MergeRefusal = 'mbid_conflict' | 'link_conflict';

// Spec 168, REQ-2
export function pickSurvivor(a: MergeArtist, b: MergeArtist): MergeArtist {
  if (!!a.mbid !== !!b.mbid) return a.mbid ? a : b;
  const aMb = a.source === 'MUSICBRAINZ';
  const bMb = b.source === 'MUSICBRAINZ';
  if (aMb !== bMb) return aMb ? a : b;
  if (a.albumCount !== b.albumCount) {
    return a.albumCount > b.albumCount ? a : b;
  }
  return a.id < b.id ? a : b;
}

// Spec 168, REQ-3
export function refusal(a: MergeArtist, b: MergeArtist): MergeRefusal | null {
  if (a.mbid && b.mbid && a.mbid !== b.mbid) return 'mbid_conflict';
  for (const la of a.links) {
    const clash = b.links.some(
      (lb) => lb.source === la.source && lb.sourceId !== la.sourceId,
    );
    if (clash) return 'link_conflict';
  }
  return null;
}

export interface Split<T> {
  move: T[];
  drop: T[];
}

function split<T>(
  survivor: T[],
  merged: T[],
  key: (item: T) => string,
): Split<T> {
  const held = new Set(survivor.map(key));
  const out: Split<T> = { move: [], drop: [] };
  for (const item of merged) {
    (held.has(key(item)) ? out.drop : out.move).push(item);
  }
  return out;
}

// Spec 168, REQ-4
export function splitLinks<T extends { source: string }>(
  survivor: T[],
  merged: T[],
): Split<T> {
  return split(survivor, merged, (l) => l.source);
}

export function splitFollows<T extends { userId: string }>(
  survivor: T[],
  merged: T[],
): Split<T> {
  return split(survivor, merged, (f) => f.userId);
}

export function splitGenres<T extends { genreId: number }>(
  survivor: T[],
  merged: T[],
): Split<T> {
  return split(survivor, merged, (g) => String(g.genreId));
}

export function splitDeviceRules<T extends { deviceId: number; kind: string }>(
  survivor: T[],
  merged: T[],
): Split<T> {
  return split(survivor, merged, (r) => `${r.deviceId}:${r.kind}`);
}
