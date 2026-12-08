import {
  DEFAULT_PAGE,
  DEFAULT_PAGE_SIZE,
  type LibraryPageSize,
  PAGE_SIZES,
  type RawSearchParams,
} from "@/lib/library-params";
import {
  MUSIC_ALBUM_SORTS,
  MUSIC_LIBRARY_VIEWS,
  type MusicAlbumSort,
  type MusicLibraryView,
} from "@/types/music";

export const MUSIC_PATHNAME = "/music";

export const MUSIC_DISPLAY_COOKIE = "perceptor_music_display";

export const DEFAULT_MUSIC_VIEW: MusicLibraryView = "ALBUMS";
export const DEFAULT_MUSIC_SORT: MusicAlbumSort = "ARTIST";

export type MusicDisplay = {
  view: MusicLibraryView;
  sort: MusicAlbumSort;
  pageSize: LibraryPageSize;
};

export type MusicLibraryState = MusicDisplay & {
  genre: string | null;
  search: string | null;
  page: number;
};

export const DEFAULT_MUSIC_DISPLAY: MusicDisplay = {
  view: DEFAULT_MUSIC_VIEW,
  sort: DEFAULT_MUSIC_SORT,
  pageSize: DEFAULT_PAGE_SIZE,
};

function asView(value: string | undefined): MusicLibraryView | undefined {
  return MUSIC_LIBRARY_VIEWS.find((v) => v === value);
}

function asSort(value: string | undefined): MusicAlbumSort | undefined {
  return MUSIC_ALBUM_SORTS.find((s) => s === value);
}

function asPageSize(value: string | undefined): LibraryPageSize | undefined {
  if (value === undefined || !/^\d+$/.test(value)) return undefined;
  const n = Number(value);
  return PAGE_SIZES.find((s) => s === n);
}

function asPage(value: string | undefined): number | undefined {
  if (value === undefined || !/^\d+$/.test(value)) return undefined;
  const n = Number(value);
  return Number.isSafeInteger(n) && n >= 1 ? n : undefined;
}

function asGenre(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed === value ? trimmed : undefined;
}

export function serializeMusicDisplayCookie(display: MusicDisplay): string {
  return `${display.view}:${display.sort}:${display.pageSize}`;
}

export function parseMusicDisplayCookie(raw: string | undefined): MusicDisplay {
  if (!raw) return DEFAULT_MUSIC_DISPLAY;
  const [view, sort, size, ...rest] = raw.split(":");
  if (rest.length > 0) return DEFAULT_MUSIC_DISPLAY;
  return {
    view: asView(view) ?? DEFAULT_MUSIC_VIEW,
    sort: asSort(sort) ?? DEFAULT_MUSIC_SORT,
    pageSize: asPageSize(size) ?? DEFAULT_PAGE_SIZE,
  };
}

// Spec 125, REQ-12
export function normalizeMusicParams(
  raw: RawSearchParams,
  cookie: string | undefined,
): { state: MusicLibraryState; invalid: boolean } {
  const defaults = parseMusicDisplayCookie(cookie);
  let invalid = false;

  function read<T>(
    key: string,
    parse: (value: string | undefined) => T | undefined,
    fallback: T,
  ): T {
    const value = raw[key];
    if (value === undefined) return fallback;
    const parsed = typeof value === "string" ? parse(value) : undefined;
    if (parsed === undefined) {
      invalid = true;
      return fallback;
    }
    return parsed;
  }

  const view = read("view", asView, defaults.view);
  const sort = read("sort", asSort, defaults.sort);
  const pageSize = read("pageSize", asPageSize, defaults.pageSize);
  const page = read("page", asPage, DEFAULT_PAGE);
  const genre = read<string | null>("genre", asGenre, null);
  const search = read<string | null>("q", asGenre, null);

  if (view !== "ALBUMS" && (raw.sort !== undefined || raw.genre !== undefined))
    invalid = true;

  const state: MusicLibraryState = {
    view,
    sort,
    pageSize,
    page,
    search,
    genre: view === "ALBUMS" ? genre : null,
  };

  return { state, invalid };
}

export function musicHref(
  state: MusicLibraryState,
  overrides: Partial<MusicLibraryState> = {},
  defaults: MusicDisplay = DEFAULT_MUSIC_DISPLAY,
): string {
  const next = { ...state, ...overrides };
  const params = new URLSearchParams();
  if (next.view !== defaults.view) params.set("view", next.view);
  if (next.view === "ALBUMS" && next.sort !== defaults.sort)
    params.set("sort", next.sort);
  if (next.view === "ALBUMS" && next.genre !== null)
    params.set("genre", next.genre);
  if (next.search !== null) params.set("q", next.search);
  if (next.pageSize !== defaults.pageSize)
    params.set("pageSize", String(next.pageSize));
  if (next.page !== DEFAULT_PAGE) params.set("page", String(next.page));
  const query = params.toString();
  return query ? `${MUSIC_PATHNAME}?${query}` : MUSIC_PATHNAME;
}

export function musicGenreHref(genre: string): string {
  const params = new URLSearchParams({ view: "ALBUMS", genre });
  return `${MUSIC_PATHNAME}?${params.toString()}`;
}

export function musicGenreLabel(genre: string): string {
  return genre.charAt(0).toLocaleUpperCase() + genre.slice(1);
}
