import { MusicCatalogSource } from '@prisma/client';
import { normalizeBarcode, sameAlbum } from './catalog/album-match';
import {
  editionKey,
  EditionCandidate,
  editionsInOrder,
} from './catalog/editions';
import {
  sameRelease,
  sameTracklist,
  TracklistTrack,
} from './catalog/tracklist-match';
import { CATALOG_SOURCE_PRIORITY } from './catalog/types';

export interface DedupTrack extends TracklistTrack {
  id: number;
}

export interface DedupRow {
  id: number;
  source: MusicCatalogSource;
  sourceId: string;
  title: string;
  primaryType: string | null;
  // Spec 150, T017
  secondaryTypes?: readonly string[];
  firstReleaseDate?: string | null;
  storefront?: string | null;
  year: number | null;
  barcode: string | null;
  createdAt: Date;
  tracks: readonly DedupTrack[];
  started: boolean;
  hasSource: boolean;
  hasOverride: boolean;
  hasRetag: boolean;
  hasClean: boolean;
  matchedTrackIds: readonly number[];
  busy: boolean;
}

export type DedupSkipReason =
  | 'in_flight'
  | 'two_started'
  | 'two_touched'
  | 'match_unplaceable'
  | 'same_catalog';

export interface DedupFold<R extends DedupRow> {
  survivor: R;
  folded: R[];
}

export interface DedupSkip<R extends DedupRow> {
  rows: R[];
  reason: DedupSkipReason;
}

export interface DedupPlan<R extends DedupRow> {
  folds: DedupFold<R>[];
  skips: DedupSkip<R>[];
}

// Spec 168, REQ-10
const SURVIVOR_PRIORITY: readonly MusicCatalogSource[] =
  CATALOG_SOURCE_PRIORITY.flatMap((source) =>
    source === MusicCatalogSource.DISCOGS
      ? [MusicCatalogSource.SPOTIFY, source]
      : [source],
  );

// Spec 168, REQ-10
function isAnchored(row: DedupRow): boolean {
  return (
    row.started ||
    row.hasSource ||
    row.hasOverride ||
    row.hasRetag ||
    row.hasClean
  );
}

function hasMatches(row: DedupRow): boolean {
  return row.matchedTrackIds.length > 0;
}

// Spec 168, REQ-10
function bySurvival(a: DedupRow, b: DedupRow): number {
  return (
    Number(isAnchored(b)) - Number(isAnchored(a)) ||
    Number(hasMatches(b)) - Number(hasMatches(a)) ||
    SURVIVOR_PRIORITY.indexOf(a.source) - SURVIVOR_PRIORITY.indexOf(b.source) ||
    a.createdAt.getTime() - b.createdAt.getTime() ||
    a.id - b.id
  );
}

interface Link {
  first: number;
  second: number;
  weakness: number;
  typeMismatch: number;
}

export interface DedupOptions {
  mode: 'apple';
  country: string | null;
}

// Spec 150, REQ-17
function appleLinkOf(
  rows: readonly DedupRow[],
  first: number,
  second: number,
): Link | null {
  const a = rows[first];
  const b = rows[second];
  if (
    a.source !== MusicCatalogSource.ITUNES ||
    b.source !== MusicCatalogSource.ITUNES
  ) {
    return null;
  }
  const sameKey =
    editionKey({ ...a, secondaryTypes: a.secondaryTypes ?? [] }) ===
    editionKey({ ...b, secondaryTypes: b.secondaryTypes ?? [] });
  const heard = sameTracklist(a.tracks, b.tracks);
  if (!sameKey && !heard) return null;
  return { first, second, weakness: heard ? 0 : 1, typeMismatch: 0 };
}

// Spec 168, REQ-10
function linkOf(
  rows: readonly DedupRow[],
  first: number,
  second: number,
): Link | null {
  const a = rows[first];
  const b = rows[second];
  if (a.source === b.source) return null;
  const barcode = normalizeBarcode(a.barcode);
  const sameBarcode =
    barcode !== null && barcode === normalizeBarcode(b.barcode);
  const known =
    (sameBarcode || a.tracks.length === b.tracks.length) &&
    sameAlbum(
      { ...a, artistName: '' },
      { ...b, artistName: '' },
      { withinArtist: true },
    );
  const heard = sameRelease(a, b);
  if (!known && !heard) return null;
  return {
    first,
    second,
    weakness: known ? (heard ? 0 : 1) : 2,
    typeMismatch: Number(a.primaryType !== b.primaryType),
  };
}

// Spec 168, REQ-10
function groupRows<R extends DedupRow>(
  rows: readonly R[],
  apple = false,
): { groups: R[][]; refused: R[][] } {
  const links: Link[] = [];
  for (let first = 0; first < rows.length; first++) {
    for (let second = first + 1; second < rows.length; second++) {
      const link = apple
        ? appleLinkOf(rows, first, second)
        : linkOf(rows, first, second);
      if (link) links.push(link);
    }
  }
  links.sort(
    (a, b) =>
      a.weakness - b.weakness ||
      a.typeMismatch - b.typeMismatch ||
      a.first - b.first ||
      a.second - b.second,
  );

  const groupOf = rows.map((_, index) => index);
  const members = new Map(rows.map((_, index) => [index, [index]]));
  const refusedLinks: Link[] = [];
  for (const link of links) {
    const kept = groupOf[link.first];
    const joined = groupOf[link.second];
    if (kept === joined) continue;
    const keptMembers = members.get(kept)!;
    const joinedMembers = members.get(joined)!;
    const sources = new Set(keptMembers.map((index) => rows[index].source));
    if (
      !apple &&
      joinedMembers.some((index) => sources.has(rows[index].source))
    ) {
      refusedLinks.push(link);
      continue;
    }
    for (const index of joinedMembers) groupOf[index] = kept;
    keptMembers.push(...joinedMembers);
    members.delete(joined);
  }

  const refused = new Map<string, R[]>();
  for (const link of refusedLinks) {
    const key = [groupOf[link.first], groupOf[link.second]]
      .sort((a, b) => a - b)
      .join(':');
    if (!refused.has(key)) {
      refused.set(key, [rows[link.first], rows[link.second]]);
    }
  }

  return {
    groups: [...members.values()]
      .filter((indexes) => indexes.length > 1)
      .map((indexes) => indexes.sort((a, b) => a - b).map((i) => rows[i])),
    refused: [...refused.values()],
  };
}

// Spec 168, REQ-10
function skipReason(group: readonly DedupRow[]): DedupSkipReason | null {
  if (group.some((row) => row.busy)) return 'in_flight';
  if (group.filter((row) => row.started || row.hasSource).length > 1) {
    return 'two_started';
  }
  if (group.filter(isAnchored).length > 1) return 'two_touched';
  const [survivor, ...folded] = group;
  const unplaceable = folded.some(
    (row) => hasMatches(row) && row.tracks.length !== survivor.tracks.length,
  );
  if (unplaceable) return 'match_unplaceable';
  return null;
}

// Spec 150, REQ-17
function byAppleSurvival<R extends DedupRow>(
  group: readonly R[],
  country: string | null,
): R[] {
  const rank = new Map<R, number>(
    editionsInOrder<EditionCandidate & { row: R }>(
      group.map((row) => ({
        row,
        sourceId: row.sourceId,
        title: row.title,
        primaryType: row.primaryType,
        secondaryTypes: [...(row.secondaryTypes ?? [])],
        firstReleaseDate: row.firstReleaseDate ?? null,
        artistName: '',
        artistSourceId: null,
        storefront: row.storefront ?? undefined,
        trackCount: row.tracks.length,
      })),
      country,
    ).map((candidate, index) => [candidate.row, index]),
  );
  return [...group].sort(
    (a, b) =>
      Number(isAnchored(b)) - Number(isAnchored(a)) ||
      Number(hasMatches(b)) - Number(hasMatches(a)) ||
      rank.get(a)! - rank.get(b)! ||
      a.createdAt.getTime() - b.createdAt.getTime() ||
      a.id - b.id,
  );
}

// Spec 168, REQ-10
export function planAlbumDedup<R extends DedupRow>(
  rows: readonly R[],
  options?: DedupOptions,
): DedupPlan<R> {
  const apple = options?.mode === 'apple';
  const grouped = groupRows([...rows].sort(bySurvival), apple);
  const refused = grouped.refused;
  const groups = apple
    ? grouped.groups.map((group) => byAppleSurvival(group, options.country))
    : grouped.groups;
  const plan: DedupPlan<R> = {
    folds: [],
    skips: refused.map((pair) => ({ rows: pair, reason: 'same_catalog' })),
  };
  for (const group of groups) {
    const reason = skipReason(group);
    if (reason) {
      plan.skips.push({ rows: group, reason });
      continue;
    }
    const [survivor, ...folded] = group;
    plan.folds.push({ survivor, folded });
  }
  return plan;
}
