const ALBUM_URI = /^spotify:album:[0-9A-Za-z]{22}$/;
const ALBUM_PATH =
  /^\/(?:intl-[A-Za-z]{2,3}(?:-[A-Za-z0-9]+)*\/)?album\/[0-9A-Za-z]{22}\/?$/;

// Spec 152, REQ-5 AC-3
export function isSpotifyAlbumLink(value: string): boolean {
  const text = value.trim();
  if (ALBUM_URI.test(text)) return true;

  try {
    const url = new URL(text);
    return (
      url.protocol === "https:" &&
      url.hostname.toLowerCase() === "open.spotify.com" &&
      !url.username &&
      !url.password &&
      !url.port &&
      ALBUM_PATH.test(url.pathname)
    );
  } catch {
    return false;
  }
}
