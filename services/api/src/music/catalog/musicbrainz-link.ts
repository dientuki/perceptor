import { isMbid } from '@/clients/musicbrainz/client';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { i18nError } from '@/i18n/i18n-error';

export interface MusicBrainzLink {
  kind: 'release-group' | 'release';
  mbid: string;
}

const HOSTS = new Set(['musicbrainz.org', 'www.musicbrainz.org']);

// Spec 167, REQ-2
export function parseMusicBrainzLink(
  text: string | null | undefined,
): MusicBrainzLink | null {
  const trimmed = text?.trim() ?? '';
  if (trimmed === '') return null;
  const invalid = () =>
    i18nError.badRequest(ERROR_KEYS.MUSIC_MUSICBRAINZ_LINK_INVALID);
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw invalid();
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw invalid();
  if (!HOSTS.has(url.hostname.toLowerCase())) throw invalid();
  const [, kind, mbid] = url.pathname.split('/');
  if (kind !== 'release-group' && kind !== 'release') throw invalid();
  if (!mbid || !isMbid(mbid)) throw invalid();
  return { kind, mbid: mbid.toLowerCase() };
}
