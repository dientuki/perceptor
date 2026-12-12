"use client";

import { Search } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import {
  dismissYoutubeAlbumImportAction,
  getYoutubeAlbumImport,
} from "@/actions/music-playlists";
import Button from "@/components/ui/button/Button";
import { parseDownloadErrorParams } from "@/lib/download-error-params";
import { translateErrorKey } from "@/lib/graphql-error";
import { playlistEntrySearchHref } from "@/lib/music-playlist";
import {
  MUSIC_PLAYLIST_ERROR_KEYS,
  type YoutubeAlbumImport,
} from "@/types/music";

interface YoutubeAlbumImportListProps {
  imports: YoutubeAlbumImport[];
}

// Spec 161, REQ-3 REQ-6 REQ-7 REQ-15
export default function YoutubeAlbumImportList({
  imports,
}: YoutubeAlbumImportListProps) {
  const t = useTranslations("music.youtubeAlbumImport");
  const tErrors = useTranslations("errors");
  const router = useRouter();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rowError, setRowError] = useState<Record<string, string>>({});

  if (imports.length === 0) return null;

  const refresh = async (item: YoutubeAlbumImport) => {
    setBusyId(item.id);
    try {
      const latest = await getYoutubeAlbumImport(item.id);
      if (latest?.state === "DONE" && latest.album) {
        router.push(`/music/albums/${latest.album.id}`);
        return;
      }
      router.refresh();
    } catch (err) {
      console.error("YouTube album import refresh failed:", err);
      setRowError((prev) => ({ ...prev, [item.id]: t("errorDefault") }));
    } finally {
      setBusyId(null);
    }
  };

  const dismiss = async (item: YoutubeAlbumImport) => {
    setBusyId(item.id);
    setRowError((prev) => ({ ...prev, [item.id]: "" }));
    try {
      const result = await dismissYoutubeAlbumImportAction(item.id);
      if ("error" in result) {
        setRowError((prev) => ({
          ...prev,
          [item.id]: result.error || t("errorDefault"),
        }));
        return;
      }
      router.refresh();
    } catch (err) {
      console.error("YouTube album import dismiss failed:", err);
      setRowError((prev) => ({ ...prev, [item.id]: t("errorDefault") }));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <ul className="space-y-2">
      {imports.map((item) => {
        const params = item.lastError
          ? parseDownloadErrorParams(item.lastError.params)
          : undefined;
        const isNoMatch =
          item.lastError?.key === MUSIC_PLAYLIST_ERROR_KEYS.youtubeAlbumNoMatch;
        const artist = typeof params?.artist === "string" ? params.artist : "";
        const name = typeof params?.name === "string" ? params.name : "";
        const busy = busyId === item.id;
        return (
          <li
            key={item.id}
            className="flex flex-col gap-2 rounded-lg border border-gray-200 p-3 dark:border-gray-800 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="space-y-1">
              {item.state === "FAILED" && item.lastError ? (
                <p role="alert" className="break-words text-error-500">
                  {translateErrorKey(
                    tErrors,
                    item.lastError.key,
                    params,
                    item.lastError.message || t("errorDefault"),
                  )}
                </p>
              ) : (
                <p role="status" className="text-gray-700 dark:text-gray-300">
                  {t("reading")}
                </p>
              )}
              {item.state === "FAILED" && isNoMatch && artist && name && (
                <Link
                  href={playlistEntrySearchHref(artist, name)}
                  className="inline-flex items-center gap-1 text-brand-500 hover:text-brand-600 max-md:min-h-11"
                >
                  <Search size={16} />
                  {t("searchByHand")}
                </Link>
              )}
              {rowError[item.id] && (
                <p role="alert" className="text-error-500">
                  {rowError[item.id]}
                </p>
              )}
            </div>
            <div className="flex gap-2">
              {item.state === "READING" && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void refresh(item)}
                >
                  {busy ? t("refreshing") : t("refresh")}
                </Button>
              )}
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => void dismiss(item)}
              >
                {t("dismiss")}
              </Button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
