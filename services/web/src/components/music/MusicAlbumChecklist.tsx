"use client";

import { ArrowLeft, Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { type ReactNode, useEffect, useState } from "react";
import { getArtistAlbumChecklistAction } from "@/actions/music-torrents";
import Button from "@/components/ui/button/Button";
import type { MusicAlbumChecklistItem } from "@/types/music";

interface MusicAlbumChecklistProps {
  artistId: string;
  artistName: string;
  releaseLabel: string;
  isPending: boolean;
  error: string | null;
  onBack: () => void;
  onSubmit: (albumIds: string[]) => void;
}

const ERROR_CLASS =
  "flex-shrink-0 rounded-lg bg-red-50 px-4 py-3 text-red-700 dark:bg-red-500/10 dark:text-red-400";

const BUSY_CHIP_CLASS =
  "inline-flex items-center rounded-full bg-warning-50 px-2 py-0.5 text-theme-sm font-medium text-warning-700 dark:bg-warning-500/10 dark:text-warning-400";

function sortChecklist(
  albums: MusicAlbumChecklistItem[],
): MusicAlbumChecklistItem[] {
  return [...albums].sort((a, b) => {
    if (a.year !== b.year) {
      if (a.year === null) return 1;
      if (b.year === null) return -1;
      return a.year - b.year;
    }
    return a.title.localeCompare(b.title);
  });
}

// Spec 132, REQ-2
export default function MusicAlbumChecklist({
  artistId,
  artistName,
  releaseLabel,
  isPending,
  error,
  onBack,
  onSubmit,
}: MusicAlbumChecklistProps) {
  const t = useTranslations("music.torrent.checklist");
  const tErrors = useTranslations("errors");

  const [albums, setAlbums] = useState<MusicAlbumChecklistItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [ticked, setTicked] = useState<Set<string>>(new Set());

  useEffect(() => {
    let cancelled = false;
    getArtistAlbumChecklistAction(artistId)
      .then((outcome) => {
        if (cancelled) return;
        if ("error" in outcome) {
          setLoadError(outcome.error || t("loadErrorDefault"));
          return;
        }
        setAlbums(sortChecklist(outcome.albums));
      })
      .catch((err) => {
        if (cancelled) return;
        console.error("Loading the album checklist failed:", err);
        setLoadError(tErrors("network.connectionFailed"));
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [artistId, t, tErrors]);

  const toggle = (id: string, checked: boolean) => {
    setTicked((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const handleSubmit = () => {
    const ids = albums
      .filter((album) => ticked.has(album.id))
      .map((album) => album.id);
    if (ids.length === 0) return;
    onSubmit(ids);
  };

  const bold = (chunks: ReactNode) => (
    <span className="font-medium text-gray-800 dark:text-white">{chunks}</span>
  );

  return (
    <div className="flex flex-col flex-1 min-h-0 space-y-4 overflow-hidden">
      <div className="flex-shrink-0 space-y-2">
        <button
          type="button"
          onClick={onBack}
          disabled={isPending}
          className="inline-flex items-center gap-1 text-theme-sm text-blue-500 hover:underline disabled:opacity-50 dark:text-blue-400"
        >
          <ArrowLeft className="h-4 w-4" />
          {t("back")}
        </button>
        <h5 className="text-lg font-semibold text-gray-800 dark:text-white/90">
          {t("title")}
        </h5>
        <p className="break-words text-gray-500 dark:text-gray-400">
          {t.rich("description", {
            artist: artistName,
            release: releaseLabel,
            b: bold,
          })}
        </p>
      </div>

      {loadError && (
        <div role="alert" className={ERROR_CLASS}>
          <p>{loadError}</p>
        </div>
      )}

      {error && (
        <div role="alert" className={ERROR_CLASS}>
          <p>{error}</p>
        </div>
      )}

      <div className="flex-1 min-h-0 overflow-y-auto rounded-xl border border-gray-200 bg-white dark:border-gray-800 dark:bg-white/[0.03]">
        {isLoading ? (
          <p className="flex items-center justify-center gap-2 px-4 py-10 text-gray-500 dark:text-gray-400">
            <Loader2 className="h-4 w-4 animate-spin" />
            {t("loading")}
          </p>
        ) : albums.length === 0 ? (
          !loadError && (
            <p className="px-4 py-10 text-center text-gray-500 dark:text-gray-400">
              {t("empty")}
            </p>
          )
        ) : (
          <ul className="divide-y divide-gray-200 dark:divide-gray-800">
            {albums.map((album) => (
              <li key={album.id}>
                <label className="flex items-center gap-3 px-4 py-3 hover:bg-gray-50 max-md:min-h-11 dark:hover:bg-white/[0.01]">
                  <input
                    type="checkbox"
                    checked={ticked.has(album.id)}
                    disabled={isPending}
                    onChange={(e) => toggle(album.id, e.target.checked)}
                  />
                  <span className="w-12 shrink-0 text-theme-sm text-gray-500 dark:text-gray-400">
                    {album.year ?? t("noYear")}
                  </span>
                  <span className="min-w-0 flex-1 break-words font-medium text-gray-700 dark:text-gray-300">
                    {album.title}
                  </span>
                  {album.busy && (
                    <span className={BUSY_CHIP_CLASS}>{t("busy")}</span>
                  )}
                  <span className="shrink-0 text-theme-sm text-gray-500 dark:text-gray-400">
                    {t("trackCount", { count: album.trackCount })}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="flex flex-shrink-0 items-center justify-between gap-3">
        <span className="text-theme-sm text-gray-500 dark:text-gray-400">
          {t("selectedCount", { count: ticked.size })}
        </span>
        <Button
          type="button"
          size="sm"
          disabled={isPending || ticked.size === 0}
          onClick={handleSubmit}
        >
          {isPending ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              {t("adding")}
            </>
          ) : (
            t("add")
          )}
        </Button>
      </div>
    </div>
  );
}
