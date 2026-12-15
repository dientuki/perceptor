import { MusicCatalogSource } from '@prisma/client';
import { MusicBrainzClient } from '@/clients/musicbrainz/client';
import { MbEdition, MbReleaseDetail } from '@/clients/musicbrainz/types';
import { withoutArtistPrefix } from './catalog/musicbrainz-release-match';
import { AlbumOrigin, pickEdition } from './edition';

const INNERMOST_BRACKETS = /\s*(?:\([^()[\]]*\)|\[[^()[\]]*\])/g;

// Spec 142, REQ-8
export function searchableTitle(title: string): string {
  return title.replace(/\s*[([][^)\]]*[)\]]/g, '').trim() || title;
}

// Spec 142, REQ-27
export function releaseSearchTitle(title: string, artistName: string): string {
  let rest = withoutArtistPrefix(title, artistName);
  let previous: string;
  do {
    previous = rest;
    rest = rest.replace(INNERMOST_BRACKETS, '');
  } while (rest !== previous);
  return rest.trim().replace(/^the\s+/i, '') || title;
}

export type EditionOfGroup = MbEdition & { releaseGroupMbid: string };

// Spec 142, REQ-8
export async function editionsWithTrackCount(
  musicBrainz: MusicBrainzClient,
  releaseGroupMbids: string[],
  trackCount: number,
  // Spec 167, REQ-4
  allowExtraTracks = false,
): Promise<EditionOfGroup[]> {
  const editions: EditionOfGroup[] = [];
  for (const releaseGroupMbid of releaseGroupMbids) {
    for (const edition of await musicBrainz.editionsOfReleaseGroup(
      releaseGroupMbid,
    )) {
      if (
        allowExtraTracks
          ? edition.trackCount >= trackCount
          : edition.trackCount === trackCount
      )
        editions.push({ ...edition, releaseGroupMbid });
    }
  }
  return editions;
}

export type ReleaseOfGroup = MbReleaseDetail &
  Pick<
    EditionOfGroup,
    'releaseGroupMbid' | 'status' | 'date' | 'country' | 'trackCount'
  >;

// Spec 142, REQ-8 REQ-17
export async function preferredReleases(
  musicBrainz: MusicBrainzClient,
  editions: EditionOfGroup[],
  originOf: (releaseGroupMbid: string) => AlbumOrigin,
  passes: (release: ReleaseOfGroup) => boolean = () => true,
): Promise<ReleaseOfGroup[]> {
  const found: ReleaseOfGroup[] = [];
  for (const releaseGroupMbid of new Set(
    editions.map((edition) => edition.releaseGroupMbid),
  )) {
    let pool = editions.filter(
      (edition) => edition.releaseGroupMbid === releaseGroupMbid,
    );
    while (pool.length > 0) {
      const next = pickEdition(pool, originOf(releaseGroupMbid))!;
      pool = pool.filter((edition) => edition !== next);
      const { status, date, country, trackCount } = next;
      const release = {
        ...(await musicBrainz.release(next.mbid)),
        releaseGroupMbid,
        status,
        date,
        country,
        trackCount,
      };
      if (!passes(release)) continue;
      found.push(release);
      break;
    }
    if (found.length > 1) break;
  }
  return found;
}

// Spec 142, REQ-16 REQ-17
export async function countryOfArtist(
  musicBrainz: MusicBrainzClient,
  artist: { source: MusicCatalogSource; country: string | null },
  mbid: string | null | undefined,
): Promise<string | null> {
  if (artist.country || artist.source === MusicCatalogSource.MUSICBRAINZ)
    return artist.country;
  return mbid ? (await musicBrainz.artist(mbid)).country : null;
}
