import { ERROR_KEYS } from '@/i18n/error-keys';
import { i18nError } from '@/i18n/i18n-error';
import { WATCH_HOSTS } from '@/music-acquisition/youtube-link';

export type YoutubeReferenceKind = 'PLAYLIST' | 'ALBUM';

export interface YoutubePlaylistReference {
  reference: string;
  kind: YoutubeReferenceKind;
}

const LIST_ID = /^[A-Za-z0-9_-]{2,}$/;
const ALBUM_LIST_PREFIX = 'OLAK5uy_';
const BROWSE_ALBUM = /^\/browse\/(MPREb_[A-Za-z0-9_-]+)\/?$/;

function parseUrl(input: string): URL | null {
  const value = input.trim();
  try {
    return new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `https://${value}`);
  } catch {
    return null;
  }
}

function hostOf(url: URL): string | null {
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  return url.hostname.toLowerCase().replace(/^www\./, '');
}

// Spec 161, REQ-1
export function isYoutubeHost(input: string): boolean {
  const url = parseUrl(input);
  const host = url ? hostOf(url) : null;
  return host !== null && (host === 'youtu.be' || WATCH_HOSTS.has(host));
}

// Spec 161, REQ-1 REQ-2
export function parseYoutubePlaylistReference(input: string): YoutubePlaylistReference | null {
  const url = parseUrl(input);
  const host = url ? hostOf(url) : null;
  if (!url || host === null || !WATCH_HOSTS.has(host)) return null;

  if (host === 'music.youtube.com') {
    const album = BROWSE_ALBUM.exec(url.pathname);
    if (album) return { reference: album[1], kind: 'ALBUM' };
  }

  if (url.pathname !== '/playlist' && url.pathname !== '/watch') return null;
  const list = url.searchParams.get('list');
  if (list === null || !LIST_ID.test(list)) return null;
  if (list.startsWith('RD') || list === 'LL' || list === 'WL') return null;

  return { reference: list, kind: list.startsWith(ALBUM_LIST_PREFIX) ? 'ALBUM' : 'PLAYLIST' };
}

// Spec 161, REQ-2
export function requireYoutubePlaylistReference(input: string): YoutubePlaylistReference {
  const reference = parseYoutubePlaylistReference(input);
  if (reference) return reference;
  throw i18nError.badRequest(ERROR_KEYS.MUSIC_PLAYLIST_URL_INVALID);
}
