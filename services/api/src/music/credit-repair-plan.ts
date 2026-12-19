import { CatalogTrackArtist } from './catalog/types';

export interface RepairableTrack {
  id: number;
  discNumber: number;
  position: number;
  recordingMbid: string | null;
  artistMbids: string[];
  credited: CatalogTrackArtist[];
}

export interface ReleaseTrack {
  discNumber: number;
  position: number;
  recordingMbid: string;
  artists: CatalogTrackArtist[];
}

export interface CreditRepair {
  trackId: number;
  artists: CatalogTrackArtist[];
}

// Spec 154, REQ-17
export function needsCreditRepair(
  artistMbids: string[],
  credited: CatalogTrackArtist[],
): boolean {
  return artistMbids.length > credited.length;
}

// Spec 154, REQ-17
export function planCreditRepair(
  tracks: RepairableTrack[],
  release: ReleaseTrack[],
): CreditRepair[] {
  return tracks.flatMap((track) => {
    if (!needsCreditRepair(track.artistMbids, track.credited)) return [];
    const theirs = release.find(
      (candidate) =>
        candidate.discNumber === track.discNumber &&
        candidate.position === track.position,
    );
    if (!theirs) return [];
    if (
      track.recordingMbid !== null &&
      theirs.recordingMbid !== track.recordingMbid
    )
      return [];
    if (theirs.artists.length <= track.credited.length) return [];
    const ids = new Set(theirs.artists.map((artist) => artist.mbid));
    if (!track.artistMbids.every((mbid) => ids.has(mbid))) return [];
    return [{ trackId: track.id, artists: theirs.artists }];
  });
}
