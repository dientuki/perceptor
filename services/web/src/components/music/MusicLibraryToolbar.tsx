"use client";

import { ListMusic, Search, Smartphone, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { setMusicDisplay } from "@/actions/music";
import Select from "@/components/form/Select";
import { PAGE_SIZES } from "@/lib/library-params";
import {
  type MusicDisplay,
  type MusicLibraryState,
  musicGenreLabel,
  musicHref,
} from "@/lib/music-params";
import {
  MUSIC_ALBUM_SORTS,
  MUSIC_LIBRARY_VIEWS,
  type MusicAlbumSort,
  type MusicLibraryView,
} from "@/types/music";

type Props = {
  state: MusicLibraryState;
  defaults: MusicDisplay;
  phoneSyncAvailable: boolean;
};

// Spec 125, REQ-12; Spec 129, REQ-11; Spec 156, REQ-1
export default function MusicLibraryToolbar({
  state,
  defaults,
  phoneSyncAvailable,
}: Props) {
  const t = useTranslations("music.library");
  const tPlaylists = useTranslations("music.playlists");
  const tDevices = useTranslations("music.devices");
  const tLibrary = useTranslations("media.library");
  const router = useRouter();

  const apply = async (next: Partial<MusicDisplay>, genre: string | null) => {
    const display: MusicDisplay = {
      view: next.view ?? state.view,
      sort: next.sort ?? state.sort,
      pageSize: next.pageSize ?? state.pageSize,
    };
    await setMusicDisplay(display.view, display.sort, display.pageSize);
    router.push(musicHref(state, { ...display, genre, page: 1 }, display));
  };

  const changeView = (view: MusicLibraryView) => {
    if (view === state.view) return;
    void apply({ view }, null);
  };

  // Spec 125, REQ-23
  const submitSearch = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const value = new FormData(event.currentTarget).get("q");
    const search = typeof value === "string" ? value.trim() : "";
    router.push(
      musicHref(state, { search: search || null, page: 1 }, defaults),
    );
  };

  const viewButtonClass = (active: boolean) =>
    `inline-flex min-h-11 items-center justify-center rounded-lg border px-4 font-medium ${
      active
        ? "border-brand-500 bg-brand-500 text-white"
        : "border-gray-300 text-gray-700 hover:bg-gray-100 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-white/[0.05]"
    }`;

  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <search className="w-full">
        <form
          key={state.search ?? ""}
          onSubmit={submitSearch}
          className="flex items-center gap-2"
        >
          <div className="relative flex-1">
            <Search
              size={18}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-400"
            />
            <input
              name="q"
              type="text"
              defaultValue={state.search ?? ""}
              aria-label={t("searchLabel")}
              placeholder={t(`searchPlaceholder.${state.view}`)}
              className="min-h-11 w-full rounded-lg border border-gray-300 bg-transparent pl-10 pr-11 text-gray-800 placeholder:text-gray-400 focus:border-brand-300 focus:outline-none focus:ring-3 focus:ring-brand-500/10 dark:border-gray-700 dark:text-white/90"
            />
            {state.search !== null && (
              <Link
                href={musicHref(state, { search: null, page: 1 }, defaults)}
                aria-label={t("clearSearch")}
                title={t("clearSearch")}
                className="absolute right-0 top-0 inline-flex h-11 w-11 items-center justify-center text-gray-400 hover:text-gray-700 dark:hover:text-gray-200"
              >
                <X size={16} />
              </Link>
            )}
          </div>
          <button
            type="submit"
            className="inline-flex min-h-11 items-center justify-center rounded-lg border border-gray-300 px-4 font-medium text-gray-700 hover:bg-gray-100 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-white/[0.05]"
          >
            {t("searchButton")}
          </button>
        </form>
      </search>
      <div className="flex flex-wrap items-center gap-3">
        <fieldset className="flex gap-1">
          <legend className="sr-only">{t("viewLabel")}</legend>
          {MUSIC_LIBRARY_VIEWS.map((view) => (
            <button
              key={view}
              type="button"
              aria-pressed={state.view === view}
              onClick={() => changeView(view)}
              className={viewButtonClass(state.view === view)}
            >
              {t(`view.${view}`)}
            </button>
          ))}
        </fieldset>
        <Link
          href="/music/playlists"
          className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-gray-300 px-4 font-medium text-gray-700 hover:bg-gray-100 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-white/[0.05]"
        >
          <ListMusic size={18} />
          {tPlaylists("link")}
        </Link>
        {phoneSyncAvailable && (
          <Link
            href="/music/devices"
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-gray-300 px-4 font-medium text-gray-700 hover:bg-gray-100 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-white/[0.05]"
          >
            <Smartphone size={18} />
            {tDevices("link")}
          </Link>
        )}
        {state.view === "ALBUMS" && state.genre !== null && (
          <span className="inline-flex items-center gap-1 rounded-full bg-brand-50 py-1 pl-3 pr-1 text-theme-sm font-medium text-brand-600 dark:bg-brand-500/15 dark:text-brand-400">
            {t("genreFilter", { genre: musicGenreLabel(state.genre) })}
            <Link
              href={musicHref(state, { genre: null, page: 1 }, defaults)}
              aria-label={t("clearGenre")}
              title={t("clearGenre")}
              className="inline-flex h-7 w-7 items-center justify-center rounded-full hover:bg-brand-100 max-md:min-h-11 max-md:min-w-11 dark:hover:bg-brand-500/25"
            >
              <X size={14} />
            </Link>
          </span>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        {state.view === "ALBUMS" && (
          <div className="flex items-center gap-2">
            <span className="text-gray-500 dark:text-gray-400">
              {t("sortLabel")}
            </span>
            <div className="w-40">
              <Select
                value={state.sort}
                options={MUSIC_ALBUM_SORTS.map((value) => ({
                  value,
                  label: t(`sort.${value}`),
                }))}
                onChange={(e) =>
                  void apply(
                    { sort: e.target.value as MusicAlbumSort },
                    state.genre,
                  )
                }
              />
            </div>
          </div>
        )}
        <div className="flex items-center gap-2">
          <span className="text-gray-500 dark:text-gray-400">
            {tLibrary("perPage")}
          </span>
          <div className="w-24">
            <Select
              value={String(state.pageSize)}
              options={PAGE_SIZES.map((size) => ({
                value: String(size),
                label: String(size),
              }))}
              onChange={(e) =>
                void apply(
                  {
                    pageSize: Number(
                      e.target.value,
                    ) as MusicLibraryState["pageSize"],
                  },
                  state.genre,
                )
              }
            />
          </div>
        </div>
      </div>
    </div>
  );
}
