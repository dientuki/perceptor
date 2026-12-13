const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

export const WATCH_HOSTS = new Set([
  'youtube.com',
  'm.youtube.com',
  'music.youtube.com',
]);
const PATH_ID = /^\/(?:shorts|embed|live|v)\/([^/]+)/;

// Spec 126, REQ-6
export function parseYoutubeVideoId(input: string): string | null {
  const value = input.trim();
  if (VIDEO_ID.test(value)) return value;

  let url: URL;
  try {
    url = new URL(
      /^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `https://${value}`,
    );
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;

  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  let candidate: string | null = null;
  if (host === 'youtu.be') {
    candidate = url.pathname.split('/')[1] ?? null;
  } else if (WATCH_HOSTS.has(host)) {
    candidate =
      url.pathname === '/watch'
        ? url.searchParams.get('v')
        : (url.pathname.match(PATH_ID)?.[1] ?? null);
  }

  return candidate !== null && VIDEO_ID.test(candidate) ? candidate : null;
}

// Spec 126, REQ-6
export function youtubeWatchUrl(videoId: string): string {
  return `https://music.youtube.com/watch?v=${videoId}`;
}
