// Spec 169, REQ-1
const JAPANESE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;

export interface CreditedArtist {
  name: string;
  artistId: number | null;
}

export interface ArtistNames {
  name: string;
  nameOverride?: string | null;
}

// Spec 169, REQ-1
export function isJapanese(text: string | null | undefined): boolean {
  return text != null && JAPANESE.test(text);
}

// Spec 169, REQ-6
export function effectiveTrackTitle(track: {
  title: string;
  titleOverride?: string | null;
}): string {
  return track.titleOverride ?? track.title;
}

// Spec 169, REQ-6
export function effectiveArtistName(artist: ArtistNames): string {
  return artist.nameOverride ?? artist.name;
}

// Spec 169, REQ-6
export function effectiveArtistCredit(
  credit: string | null | undefined,
  credited: readonly CreditedArtist[],
  artistsById: ReadonlyMap<number, ArtistNames>,
): string | null {
  if (credit == null) return null;
  let cursor = 0;
  let rebuilt = '';
  for (const entry of credited) {
    const at = credit.indexOf(entry.name, cursor);
    if (at < 0) return credit;
    const artist =
      entry.artistId == null ? undefined : artistsById.get(entry.artistId);
    rebuilt +=
      credit.slice(cursor, at) +
      (artist ? effectiveArtistName(artist) : entry.name);
    cursor = at + entry.name.length;
  }
  return rebuilt + credit.slice(cursor);
}
