// https://wiki.musicbrainz.org/Cover_Art_Archive/API
const COVER_ART_ARCHIVE = 'https://coverartarchive.org/release-group';

// Spec 125, NFR-6
export function coverUrl(releaseGroupMbid: string): string {
  return `${COVER_ART_ARCHIVE}/${releaseGroupMbid}/front-250`;
}
