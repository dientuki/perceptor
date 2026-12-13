// Spec 130, NFR-5 T006
export const ARTIST_IMAGE_HOSTS: readonly string[] = [
  'assets.fanart.tv',
  'r2.theaudiodb.com',
];
export const ARTIST_IMAGE_URL_MAX_LENGTH = 512;

// Spec 130, NFR-5
export function isAllowedArtistImageUrl(url: string): boolean {
  if (url.length > ARTIST_IMAGE_URL_MAX_LENGTH) return false;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  return (
    parsed.protocol === 'https:' &&
    parsed.username === '' &&
    parsed.password === '' &&
    parsed.port === '' &&
    ARTIST_IMAGE_HOSTS.includes(parsed.hostname)
  );
}
