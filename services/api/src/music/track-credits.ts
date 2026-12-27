import { Prisma } from '@prisma/client';
import { parseCreditedArtists } from './track-artists';
import { CreditDirectory, creditName } from './credit-names';
import { ArtistNames, effectiveArtistName } from './readable-names';

const MAX_LINK_NAME = 512;

export type CreditArtist = ArtistNames & { id: number };

export interface CreditEntry<A extends CreditArtist = CreditArtist> {
  catalogName: string;
  name: string;
  artistId: number | null;
  artist: A | null;
}

export interface CreditTrack<A extends CreditArtist = CreditArtist> {
  creditedArtists: Prisma.JsonValue;
  album?: { compilation: boolean } | null;
  trackArtists: {
    position: number;
    name: string;
    artist: A | null;
  }[];
  artistOverrides?:
    | {
        position: number;
        name: string | null;
        artist: A | null;
      }[]
    | null;
}

// Spec 173, REQ-5
export const CREDIT_JOIN = ', ';

// Spec 154, REQ-11
export function findTrackArtistLink<
  L extends { position: number; name: string },
>(links: readonly L[], position: number, name: string): L | undefined {
  return links.find(
    (link) =>
      link.position === position && link.name === name.slice(0, MAX_LINK_NAME),
  );
}

function entryOf<A extends CreditArtist>(
  artist: A | null,
  plainName: string,
): CreditEntry<A> {
  return {
    catalogName: artist ? artist.name : plainName,
    name: artist ? effectiveArtistName(artist) : plainName,
    artistId: artist ? artist.id : null,
    artist,
  };
}

function compilationCredits<A extends CreditArtist>(
  track: CreditTrack<A>,
  directory: CreditDirectory | null,
): CreditEntry<A>[] {
  return parseCreditedArtists(track.creditedArtists).map((entry, position) => {
    const link =
      findTrackArtistLink(track.trackArtists, position, entry.name)?.artist ??
      null;
    const credit = entryOf(link, entry.name);
    return directory
      ? { ...credit, name: creditName(entry, link, directory) }
      : credit;
  });
}

// Spec 173, REQ-5 REQ-6
export function hasHandCredits(track: Pick<CreditTrack, 'artistOverrides'>) {
  return (track.artistOverrides?.length ?? 0) > 0;
}

// Spec 173, REQ-5 REQ-10
export function effectiveCredits<A extends CreditArtist>(
  track: CreditTrack<A>,
  directory: CreditDirectory,
): CreditEntry<A>[] {
  const hand = [...(track.artistOverrides ?? [])].sort(
    (a, b) => a.position - b.position,
  );
  if (hand.length > 0) {
    return hand.map((row) => entryOf(row.artist, row.name ?? ''));
  }
  return track.album?.compilation
    ? compilationCredits(track, directory)
    : [];
}

// Spec 173, REQ-2 REQ-6
export function catalogCredits<A extends CreditArtist>(
  track: CreditTrack<A>,
  albumArtist: A,
): CreditEntry<A>[] {
  if (track.album?.compilation) {
    const linked = compilationCredits(track, null);
    return linked.length > 0 ? linked : [entryOf(albumArtist, '')];
  }
  const entries = parseCreditedArtists(track.creditedArtists);
  if (entries.length === 0) return [entryOf(albumArtist, '')];
  const albumName = albumArtist.name.toLocaleLowerCase();
  return entries.map((entry) =>
    entryOf(
      entry.name.toLocaleLowerCase() === albumName ? albumArtist : null,
      entry.name,
    ),
  );
}
