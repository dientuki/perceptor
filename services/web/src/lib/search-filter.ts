export const SEARCH_FILTER_COOKIE = "perceptor_search_filter";

export const SEARCH_SECTIONS = ["media", "artists", "albums"] as const;

export type SearchSection = (typeof SEARCH_SECTIONS)[number];

export type SearchFilter = Record<SearchSection, boolean>;

export const DEFAULT_SEARCH_FILTER: SearchFilter = {
  media: true,
  artists: true,
  albums: true,
};

export function parseSearchFilterCookie(raw: string | undefined): SearchFilter {
  if (raw === undefined || !/^[01]{3}$/.test(raw)) return DEFAULT_SEARCH_FILTER;
  return {
    media: raw[0] === "1",
    artists: raw[1] === "1",
    albums: raw[2] === "1",
  };
}

export function serializeSearchFilterCookie(filter: SearchFilter): string {
  return SEARCH_SECTIONS.map((section) => (filter[section] ? "1" : "0")).join(
    "",
  );
}

export function writeSearchFilterCookie(filter: SearchFilter): void {
  // biome-ignore lint/suspicious/noDocumentCookie: a client write avoids the server re-render (and repeated catalog searches) a Server Action cookie set triggers
  document.cookie = `${SEARCH_FILTER_COOKIE}=${serializeSearchFilterCookie(filter)}; path=/; max-age=${60 * 60 * 24 * 365}; samesite=lax`;
}
