// Spec 126, REQ-15
export const YOUTUBE_NOTICE_COOKIE = "perceptor_youtube_notice";

export const YOUTUBE_NOTICE_ACCEPTED = "accepted";

const MAX_AGE_SECONDS = 60 * 60 * 24 * 365;

export function parseYoutubeNoticeCookie(raw: string | undefined): boolean {
  return raw === YOUTUBE_NOTICE_ACCEPTED;
}

export function readCookieValue(
  cookieHeader: string,
  name: string,
): string | undefined {
  for (const part of cookieHeader.split(";")) {
    const separator = part.indexOf("=");
    if (separator === -1) continue;
    if (part.slice(0, separator).trim() !== name) continue;
    return decodeURIComponent(part.slice(separator + 1).trim());
  }
  return undefined;
}

export function hasAcceptedYoutubeNotice(): boolean {
  if (typeof document === "undefined") return false;
  return parseYoutubeNoticeCookie(
    readCookieValue(document.cookie, YOUTUBE_NOTICE_COOKIE),
  );
}

export function acceptYoutubeNotice(): void {
  if (typeof document === "undefined") return;
  // biome-ignore lint/suspicious/noDocumentCookie: a browser-only consent flag, never read by the server, needs no server round trip.
  document.cookie = `${YOUTUBE_NOTICE_COOKIE}=${YOUTUBE_NOTICE_ACCEPTED}; path=/; max-age=${MAX_AGE_SECONDS}; samesite=lax`;
}
