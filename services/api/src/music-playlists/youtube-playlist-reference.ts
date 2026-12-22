import { ERROR_KEYS } from '@/i18n/error-keys';
import { i18nError } from '@/i18n/i18n-error';
import {
  WATCH_HOSTS,
  parseYoutubeVideoId,
} from '@/music-acquisition/youtube-link';

export type YoutubeReferenceKind = 'PLAYLIST' | 'ALBUM' | 'VIDEO';

export interface YoutubePlaylistReference {
  reference: string;
  kind: YoutubeReferenceKind;
}

const LIST_ID = /^[A-Za-z0-9_-]{2,}$/;
const ALBUM_LIST_PREFIX = 'OLAK5uy_';
const ALBUM_BROWSE_PREFIX = 'MPREb_';
const BROWSE_ALBUM = /^\/browse\/(MPREb_[A-Za-z0-9_-]+)\/?$/;

// Spec 161, REQ-1 REQ-20
export function isAlbumReference(reference: string): boolean {
  return (
    reference.startsWith(ALBUM_LIST_PREFIX) ||
    reference.startsWith(ALBUM_BROWSE_PREFIX)
  );
}

function parseUrl(input: string): URL | null {
  const value = input.trim();
  try {
    return new URL(
      /^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `https://${value}`,
    );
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

const BARE_VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

// Spec 162, REQ-1
function videoReference(
  url: URL,
  host: string,
): YoutubePlaylistReference | null {
  if (url.searchParams.has('list')) return null;
  const id =
    host === 'youtu.be'
      ? url.pathname.split('/')[1]
      : url.searchParams.get('v');
  if (host !== 'youtu.be' && url.pathname !== '/watch') return null;
  if (!id || !BARE_VIDEO_ID.test(id) || parseYoutubeVideoId(id) !== id)
    return null;
  return { reference: id, kind: 'VIDEO' };
}

// Spec 161, REQ-1 REQ-2
export function parseYoutubePlaylistReference(
  input: string,
): YoutubePlaylistReference | null {
  const url = parseUrl(input);
  const host = url ? hostOf(url) : null;
  if (url && host !== null && (host === 'youtu.be' || WATCH_HOSTS.has(host))) {
    const video = videoReference(url, host);
    if (video) return video;
  }
  if (!url || host === null || !WATCH_HOSTS.has(host)) return null;

  if (host === 'music.youtube.com') {
    const album = BROWSE_ALBUM.exec(url.pathname);
    if (album) return { reference: album[1], kind: 'ALBUM' };
  }

  if (url.pathname !== '/playlist' && url.pathname !== '/watch') return null;
  const list = url.searchParams.get('list');
  if (list === null || !LIST_ID.test(list)) return null;
  if (list.startsWith('RD') || list === 'LL' || list === 'WL') return null;

  return {
    reference: list,
    kind: isAlbumReference(list) ? 'ALBUM' : 'PLAYLIST',
  };
}

// Spec 161, REQ-2; Spec 162, REQ-1
export function requireYoutubePlaylistReference(
  input: string,
  options: { allowVideo?: boolean } = {},
): YoutubePlaylistReference {
  const reference = parseYoutubePlaylistReference(input);
  if (reference && (reference.kind !== 'VIDEO' || options.allowVideo))
    return reference;
  throw i18nError.badRequest(ERROR_KEYS.MUSIC_PLAYLIST_URL_INVALID);
}
