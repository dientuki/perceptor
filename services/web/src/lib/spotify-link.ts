const TRACK_URI = /^spotify:track:[0-9A-Za-z]{22}$/;
const TRACK_PATH =
  /^\/(?:intl-[A-Za-z]{2,3}(?:-[A-Za-z0-9]+)*\/)?track\/[0-9A-Za-z]{22}\/?$/;

// Spec 129, REQ-14 REQ-18
export function isSpotifyTrackLink(value: string): boolean {
  const text = value.trim();
  if (TRACK_URI.test(text)) return true;

  try {
    const url = new URL(text);
    return (
      url.protocol === "https:" &&
      url.hostname.toLowerCase() === "open.spotify.com" &&
      !url.username &&
      !url.password &&
      !url.port &&
      TRACK_PATH.test(url.pathname)
    );
  } catch {
    return false;
  }
}
