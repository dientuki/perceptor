import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';

// Spec 169, REQ-1
const JAPANESE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;

export interface CreditedName {
  name: string;
  resolved: string;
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

// Spec 169, REQ-6; Spec 180, REQ-5
export function effectiveArtistCredit(
  credit: string | null | undefined,
  credited: readonly CreditedName[],
): string | null {
  if (credit == null) return null;
  let cursor = 0;
  let rebuilt = '';
  for (const entry of credited) {
    const at = credit.indexOf(entry.name, cursor);
    if (at < 0) return credit;
    rebuilt += credit.slice(cursor, at) + entry.resolved;
    cursor = at + entry.name.length;
  }
  return rebuilt + credit.slice(cursor);
}

export const MAX_TITLE = 1024;

// Spec 169, REQ-4
export function normalized(
  raw: string | null | undefined,
  catalog: string,
  max: number,
): string | null {
  const value = (raw ?? '').trim();
  if (value === '' || value === catalog) return null;
  if ([...value].length > max) {
    throw i18nError.badRequest(ERROR_KEYS.MUSIC_READABLE_NAME_TOO_LONG, {
      name: catalog,
    });
  }
  return value;
}
