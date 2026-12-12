"use client";

import { ChevronDown } from "lucide-react";
import { useTranslations } from "next-intl";
import { type ReactNode, useState } from "react";
import { useArtistAlbumView } from "@/components/music/ArtistAlbumView";

type Item = {
  key: string;
  downloaded: boolean;
  card: ReactNode;
  row: ReactNode;
};

type Props = {
  title: string;
  downloadedCount: number;
  total: number;
  items: Item[];
  defaultOpen?: boolean;
};

const GRID_CLASS =
  "grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5";

const FILTERS = ["downloaded", "all"] as const;
type Filter = (typeof FILTERS)[number];

const filterButtonClass = (active: boolean) =>
  `inline-flex min-h-11 items-center justify-center rounded-lg border px-4 font-medium disabled:cursor-not-allowed disabled:opacity-50 ${
    active
      ? "border-brand-500 bg-brand-500 text-white"
      : "border-gray-300 text-gray-700 hover:bg-gray-100 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-white/[0.05]"
  }`;

// Spec 125, REQ-13
export default function ArtistAlbumGroup({
  title,
  downloadedCount,
  total,
  items,
  defaultOpen = false,
}: Props) {
  const t = useTranslations("music.artist");
  const view = useArtistAlbumView();
  const [isOpen, setIsOpen] = useState(defaultOpen || downloadedCount > 0);
  const [filter, setFilter] = useState<Filter>(
    downloadedCount > 0 ? "downloaded" : "all",
  );

  const visible =
    filter === "downloaded" ? items.filter((item) => item.downloaded) : items;

  return (
    <section className="overflow-hidden rounded-2xl border border-gray-200 bg-white dark:border-gray-800 dark:bg-white/[0.03]">
      <div className="flex w-full items-center justify-between px-5 py-4">
        <button
          type="button"
          aria-expanded={isOpen}
          onClick={() => setIsOpen((open) => !open)}
          className="flex flex-1 items-baseline gap-3 text-left max-md:min-h-11"
        >
          <h4 className="text-base font-semibold text-gray-800 dark:text-white/90">
            {title}
          </h4>
          <span className="text-theme-sm text-gray-500 dark:text-gray-400">
            {t("downloadedCount", { downloaded: downloadedCount, total })}
          </span>
        </button>
        <div className="ml-4 flex items-center gap-3">
          <button
            type="button"
            tabIndex={-1}
            aria-hidden="true"
            onClick={() => setIsOpen((open) => !open)}
            className="flex items-center max-md:min-h-11 max-md:min-w-11 max-md:justify-center"
          >
            <ChevronDown
              size={20}
              className={`text-gray-400 transition-transform ${
                isOpen ? "rotate-180" : ""
              }`}
            />
          </button>
          <fieldset className="flex gap-1">
            <legend className="sr-only">{t("filter.label")}</legend>
            {FILTERS.map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={filter === option}
                disabled={option === "downloaded" && downloadedCount === 0}
                onClick={() => setFilter(option)}
                className={filterButtonClass(filter === option)}
              >
                {t(`filter.${option}`)}
              </button>
            ))}
          </fieldset>
        </div>
      </div>
      {isOpen && (
        <div className="border-t border-gray-200 p-5 dark:border-gray-800">
          {view === "list" ? (
            <div className="divide-y divide-gray-200 dark:divide-gray-800">
              {visible.map((item) => (
                <div key={item.key}>{item.row}</div>
              ))}
            </div>
          ) : (
            <div className={GRID_CLASS}>
              {visible.map((item) => (
                <div key={item.key} className="contents">
                  {item.card}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
