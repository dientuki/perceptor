import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';

export const SPOTIFY_ID = /^[0-9A-Za-z]{22}$/;
const SPOTIFY_HOST = 'open.spotify.com';

export function isSpotifyId(value: string): boolean {
  return SPOTIFY_ID.test(value);
}

export type SpotifyReferenceKind = 'playlist' | 'album' | 'track';

export interface SpotifyReference {
  kind: SpotifyReferenceKind;
  id: string;
}

const URI = /^spotify:(playlist|album|track):([0-9A-Za-z]{22})$/;
const PATH =
  /^\/(?:intl-[A-Za-z]{2,3}(?:-[A-Za-z0-9]+)*\/)?(playlist|album|track)\/([0-9A-Za-z]{22})\/?$/;

// Spec 129, REQ-1
export function parseSpotifyReference(input: string): SpotifyReference | null {
  const text = input.trim();
  const uri = URI.exec(text);
  if (uri) return { kind: uri[1] as SpotifyReferenceKind, id: uri[2] };

  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  if (url.hostname.toLowerCase() !== SPOTIFY_HOST) return null;
  if (url.username || url.password || url.port) return null;

  const match = PATH.exec(url.pathname);
  return match
    ? { kind: match[1] as SpotifyReferenceKind, id: match[2] }
    : null;
}

// Spec 129, REQ-1
export function parsePlaylistReference(input: string): string | null {
  const reference = parseSpotifyReference(input);
  return reference?.kind === 'playlist' ? reference.id : null;
}

// Spec 129, REQ-1
export function requireSpotifyReference(input: string): SpotifyReference {
  const reference = parseSpotifyReference(input);
  if (reference === null)
    throw i18nError.badRequest(ERROR_KEYS.MUSIC_PLAYLIST_URL_INVALID);
  return reference;
}

// Spec 129, REQ-1 AC-5
export function requirePlaylistReference(input: string): string {
  const id = parsePlaylistReference(input);
  if (id === null)
    throw i18nError.badRequest(ERROR_KEYS.MUSIC_PLAYLIST_URL_INVALID);
  return id;
}
