import { MusicCatalogSource } from '@prisma/client';
import { MusicBrainzClient } from '@/clients/musicbrainz/client';
import { MbEdition, MbReleaseDetail } from '@/clients/musicbrainz/types';
import { AlbumOrigin, pickEdition } from './edition';

// Spec 142, REQ-8
export function searchableTitle(title: string): string {
  return title.replace(/\s*[([][^)\]]*[)\]]/g, '').trim() || title;
}

export type EditionOfGroup = MbEdition & { releaseGroupMbid: string };

// Spec 142, REQ-8
export async function editionsWithTrackCount(
  musicBrainz: MusicBrainzClient,
  releaseGroupMbids: string[],
  trackCount: number,
): Promise<EditionOfGroup[]> {
  const editions: EditionOfGroup[] = [];
  for (const releaseGroupMbid of releaseGroupMbids) {
    for (const edition of await musicBrainz.editionsOfReleaseGroup(releaseGroupMbid)) {
      if (edition.trackCount === trackCount) editions.push({ ...edition, releaseGroupMbid });
    }
  }
  return editions;
}

export type ReleaseOfGroup = MbReleaseDetail &
  Pick<EditionOfGroup, 'releaseGroupMbid' | 'status' | 'date' | 'country' | 'trackCount'>;

// Spec 142, REQ-8 REQ-17
export async function preferredReleases(
  musicBrainz: MusicBrainzClient,
  editions: EditionOfGroup[],
  originOf: (releaseGroupMbid: string) => AlbumOrigin,
  passes: (release: ReleaseOfGroup) => boolean = () => true,
): Promise<ReleaseOfGroup[]> {
  const found: ReleaseOfGroup[] = [];
  for (const releaseGroupMbid of new Set(editions.map((edition) => edition.releaseGroupMbid))) {
    let pool = editions.filter((edition) => edition.releaseGroupMbid === releaseGroupMbid);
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
  if (artist.country || artist.source === MusicCatalogSource.MUSICBRAINZ) return artist.country;
  return mbid ? (await musicBrainz.artist(mbid)).country : null;
}
