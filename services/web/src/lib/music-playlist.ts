// Spec 129, REQ-7 REQ-8b
export function playlistEntrySearchText(
  artistLine: string,
  title: string,
): string {
  return `${artistLine} ${title}`.replace(/\s+/gu, " ").trim();
}

// Spec 129, REQ-7
export function playlistEntrySearchHref(
  artistLine: string,
  title: string,
): string {
  return `/search?q=${encodeURIComponent(playlistEntrySearchText(artistLine, title))}`;
}
