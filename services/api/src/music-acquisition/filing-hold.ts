// Spec 157, REQ-2
export const PENDING_FILING = {
  status: 'READY',
  convertedAt: { not: null },
  filedAt: null,
  discardedAt: null,
} as const;

export const FILING_HOLD_MS = 10 * 60_000;

export type CatalogSourceName =
  'MUSICBRAINZ' | 'DISCOGS' | 'ITUNES' | 'SPOTIFY';

export interface FilingHoldAlbum {
  source: CatalogSourceName;
  editionSource: CatalogSourceName | null;
  enrichmentCheckedAt: Date | null;
  filingHoldSince: Date | null;
}

// Spec 157, REQ-1
export function awaitsEnrichment(
  album: Pick<
    FilingHoldAlbum,
    'source' | 'editionSource' | 'enrichmentCheckedAt'
  >,
): boolean {
  return (
    (album.source === 'ITUNES' || album.source === 'SPOTIFY') &&
    album.editionSource !== 'MUSICBRAINZ' &&
    album.enrichmentCheckedAt === null
  );
}

// Spec 157, REQ-4
export function holdDeadline(
  album: Pick<FilingHoldAlbum, 'filingHoldSince'>,
): Date | null {
  return album.filingHoldSince === null
    ? null
    : new Date(album.filingHoldSince.getTime() + FILING_HOLD_MS);
}

// Spec 157, REQ-4 REQ-6
export function isHolding(album: FilingHoldAlbum, now: Date): boolean {
  if (!awaitsEnrichment(album)) return false;
  const deadline = holdDeadline(album);
  return deadline === null || now.getTime() < deadline.getTime();
}
