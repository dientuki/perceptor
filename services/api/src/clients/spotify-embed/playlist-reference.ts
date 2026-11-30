import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';

export const SPOTIFY_ID = /^[0-9A-Za-z]{22}$/;
const PLAYLIST_URI = /^spotify:playlist:([0-9A-Za-z]{22})$/;
const PLAYLIST_PATH =
  /^\/(?:intl-[A-Za-z]{2,3}(?:-[A-Za-z0-9]+)*\/)?playlist\/([0-9A-Za-z]{22})\/?$/;
const SPOTIFY_HOST = 'open.spotify.com';

export function isSpotifyId(value: string): boolean {
  return SPOTIFY_ID.test(value);
}

// Spec 129, REQ-1
export function parsePlaylistReference(input: string): string | null {
  const text = input.trim();
  const uri = PLAYLIST_URI.exec(text);
  if (uri) return uri[1];

  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  if (url.hostname.toLowerCase() !== SPOTIFY_HOST) return null;
  if (url.username || url.password || url.port) return null;

  const match = PLAYLIST_PATH.exec(url.pathname);
  return match ? match[1] : null;
}

// Spec 129, REQ-1 AC-5
export function requirePlaylistReference(input: string): string {
  const id = parsePlaylistReference(input);
  if (id === null)
    throw i18nError.badRequest(ERROR_KEYS.MUSIC_PLAYLIST_URL_INVALID);
  return id;
}
