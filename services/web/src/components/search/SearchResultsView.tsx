"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import PageBreadcrumb from "@/components/common/PageBreadCrumb";
import MusicSearchSections from "@/components/music/MusicSearchSections";
import { MultiSearchResults } from "@/components/search/MultiSearchResults";
import {
  type SearchFilter,
  type SearchSection,
  writeSearchFilterCookie,
} from "@/lib/search-filter";
import type { MusicSearchResults } from "@/types/music";
import type { MediaSearchResult } from "@/types/search";

type Props = {
  title: string;
  searched: boolean;
  moviesEnabled: boolean;
  showsEnabled: boolean;
  shortsEnabled: boolean;
  musicEnabled: boolean;
  media: { results: MediaSearchResult[]; error: string | null };
  music: { results: MusicSearchResults | null; error: string | null };
  initialFilter: SearchFilter;
};

const toggleClass = (active: boolean) =>
  `rounded-lg border px-3 py-2 text-theme-sm font-medium max-md:min-h-11 ${
    active
      ? "border-brand-500 bg-brand-500 text-white"
      : "border-gray-300 text-gray-700 hover:bg-gray-100 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-white/[0.05]"
  }`;

export default function SearchResultsView({
  title,
  searched,
  moviesEnabled,
  showsEnabled,
  shortsEnabled,
  musicEnabled,
  media,
  music,
  initialFilter,
}: Props) {
  const t = useTranslations("pages.search.filter");
  const tMusic = useTranslations("music.search");
  const mediaEnabled = moviesEnabled || showsEnabled;
  const [visible, setVisible] = useState<SearchFilter>(initialFilter);

  const mediaLabel =
    moviesEnabled && showsEnabled
      ? t("moviesAndShows")
      : moviesEnabled
        ? t("movies")
        : t("shows");

  const toggles: { key: SearchSection; label: string }[] = [
    ...(mediaEnabled ? [{ key: "media" as const, label: mediaLabel }] : []),
    ...(musicEnabled
      ? [
          { key: "artists" as const, label: t("artists") },
          { key: "albums" as const, label: t("albums") },
        ]
      : []),
  ];

  const nothingSelected = toggles.every(({ key }) => !visible[key]);

  const toggle = (key: SearchSection) => {
    const next = { ...visible, [key]: !visible[key] };
    setVisible(next);
    writeSearchFilterCookie(next);
  };

  return (
    <div>
      <PageBreadcrumb pageTitle={title}>
        {musicEnabled && (
          <fieldset className="flex flex-wrap gap-2">
            <legend className="sr-only">{t("legend")}</legend>
            {toggles.map(({ key, label }) => (
              <button
                key={key}
                type="button"
                aria-pressed={visible[key]}
                onClick={() => toggle(key)}
                className={toggleClass(visible[key])}
              >
                {label}
              </button>
            ))}
          </fieldset>
        )}
      </PageBreadcrumb>
      <div className="rounded-2xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-white/[0.03] lg:p-6">
        <div className="space-y-10">
          {nothingSelected && (
            <p className="text-gray-500 dark:text-gray-400">
              {t("nothingSelected")}
            </p>
          )}
          {mediaEnabled && (
            <div hidden={!visible.media}>
              <MultiSearchResults
                results={media.results}
                searched={searched}
                initialError={media.error}
                shortsEnabled={shortsEnabled}
              />
            </div>
          )}
          {musicEnabled && (
            <MusicSearchSections
              results={music.results}
              error={music.error}
              showArtists={visible.artists}
              showAlbums={visible.albums}
            />
          )}
          {!mediaEnabled && !searched && !nothingSelected && (
            <p className="text-gray-500 dark:text-gray-400">
              {tMusic("prompt")}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
