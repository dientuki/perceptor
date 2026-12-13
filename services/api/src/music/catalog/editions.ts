import { normalizeAlbumTitle, normalizeArtistName } from './album-match';
import { CatalogAlbumSummary } from './types';
import { yearOf } from '../rows';

export type EditionCandidate = Pick<
  CatalogAlbumSummary,
  | 'sourceId'
  | 'title'
  | 'primaryType'
  | 'secondaryTypes'
  | 'firstReleaseDate'
  | 'artistName'
  | 'artistSourceId'
  | 'storefront'
  | 'trackCount'
>;

const KARAOKE_OR_INSTRUMENTAL =
  /\s*[([][^()[\]]*\b(karaoke|instrumental)\s+version\b[^()[\]]*[)\]]/gi;
const VOLUME = /\b(?:vol(?:ume)?|part|pt)\b\.?\s*(\d+|[ivx]+)\b/gi;

// Spec 142, REQ-6
export function editionKey(album: {
  title: string;
  primaryType: string | null;
  secondaryTypes: readonly string[];
}): string {
  const volumes = [...album.title.matchAll(VOLUME)].map((match) =>
    match[1].toLowerCase(),
  );
  return JSON.stringify([
    album.primaryType,
    album.secondaryTypes.includes('Compilation'),
    normalizeAlbumTitle(album.title.replace(KARAOKE_OR_INSTRUMENTAL, '')),
    volumes,
  ]);
}

// Spec 142, REQ-6
export function groupEditions<T extends EditionCandidate>(
  albums: readonly T[],
): T[][] {
  const groups = new Map<string, T[]>();
  for (const album of albums) {
    const artist =
      album.artistSourceId ?? normalizeArtistName(album.artistName);
    const key = `${artist}|${editionKey(album)}`;
    groups.set(key, [...(groups.get(key) ?? []), album]);
  }
  return [...groups.values()];
}

// Spec 142, REQ-16
export function editionsInOrder<T extends EditionCandidate>(
  group: readonly T[],
  country: string | null = null,
): T[] {
  const years = group.flatMap((album) => yearOf(album.firstReleaseDate) ?? []);
  const originalYear = years.length > 0 ? Math.min(...years) : null;
  const misses = (album: T) => [
    album.title.search(KARAOKE_OR_INSTRUMENTAL) >= 0,
    originalYear !== null && yearOf(album.firstReleaseDate) !== originalYear,
    country !== null && album.storefront !== country,
  ];
  return [...group].sort((a, b) => {
    const others = misses(b);
    for (const [index, missed] of misses(a).entries()) {
      if (missed !== others[index])
        return Number(missed) - Number(others[index]);
    }
    const tracks = (b.trackCount ?? 0) - (a.trackCount ?? 0);
    if (tracks !== 0) return tracks;
    if (a.firstReleaseDate !== b.firstReleaseDate) {
      if (a.firstReleaseDate === null) return 1;
      if (b.firstReleaseDate === null) return -1;
      return a.firstReleaseDate < b.firstReleaseDate ? -1 : 1;
    }
    return Number(a.sourceId) - Number(b.sourceId);
  });
}

export function defaultEdition<T extends EditionCandidate>(
  group: readonly T[],
  country: string | null = null,
): T {
  return editionsInOrder(group, country)[0];
}
