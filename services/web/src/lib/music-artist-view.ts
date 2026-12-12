// Spec 125, REQ-13
export const MUSIC_ARTIST_VIEW_COOKIE = "perceptor_music_artist_view";

export const ARTIST_VIEWS = ["grid", "list"] as const;

export type ArtistView = (typeof ARTIST_VIEWS)[number];

export function parseArtistView(raw: string | undefined): ArtistView {
  return raw === "list" ? "list" : "grid";
}

export function writeArtistViewCookie(view: ArtistView): void {
  // biome-ignore lint/suspicious/noDocumentCookie: a client write avoids the server re-render a Server Action cookie set triggers
  document.cookie = `${MUSIC_ARTIST_VIEW_COOKIE}=${view}; path=/; max-age=${60 * 60 * 24 * 365}; samesite=lax`;
}
