import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';

export const MAX_ALBUM_TITLE = 512;

// Spec 144, REQ-16 REQ-17
export function effectiveAlbumTitle(album: {
  title: string;
  titleOverride?: string | null;
}): string {
  return album.titleOverride ?? album.title;
}

// Spec 144, REQ-16
export function validHandTitle(raw: string): string {
  const title = raw.trim();
  const length = [...title].length;
  if (length === 0 || length > MAX_ALBUM_TITLE) {
    throw i18nError.badRequest(ERROR_KEYS.MUSIC_TITLE_INVALID);
  }
  return title;
}
