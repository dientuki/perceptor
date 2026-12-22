const YOUTUBE_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtu.be",
]);

function parseHttpUrl(value: string): URL | null {
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:" || url.protocol === "http:" ? url : null;
  } catch {
    return null;
  }
}

// Spec 161, REQ-1
export function isYoutubeLink(value: string): boolean {
  const url = parseHttpUrl(value);
  return url !== null && YOUTUBE_HOSTS.has(url.hostname.toLowerCase());
}

// Spec 161, REQ-3
export function isYoutubeAlbumLink(value: string): boolean {
  const url = parseHttpUrl(value);
  if (!url || !YOUTUBE_HOSTS.has(url.hostname.toLowerCase())) return false;
  const list = url.searchParams.get("list") ?? "";
  return list.startsWith("OLAK5uy_") || /^\/browse\/MPREb_/.test(url.pathname);
}

// Spec 161, REQ-19
export function isYoutubePlaylistLink(value: string): boolean {
  if (!isYoutubeLink(value) || isYoutubeAlbumLink(value)) return false;
  const list = parseHttpUrl(value)?.searchParams.get("list") ?? "";
  return (
    list !== "" && !list.startsWith("RD") && list !== "LL" && list !== "WL"
  );
}
