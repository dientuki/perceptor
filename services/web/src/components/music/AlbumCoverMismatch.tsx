"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { retagMusicAlbumAction } from "@/actions/music";
import Badge from "@/components/ui/badge/Badge";
import Button from "@/components/ui/button/Button";
import type { MusicAlbumCoverMismatch } from "@/types/music";

type Props = {
  albumId: string;
  mismatch: MusicAlbumCoverMismatch;
  multiDisc: boolean;
  inLibrary: boolean;
};

const ERROR_CLASS =
  "text-base text-error-500 bg-error-50 dark:bg-error-500/10 p-3 rounded-lg";
const NOTICE_CLASS =
  "text-base text-warning-600 bg-warning-50 dark:bg-warning-500/10 p-3 rounded-lg";
const NOTICE_KEYS = ["error.music.retag_running", "error.music.retag_busy"];

// Spec 182, REQ-4 REQ-5 REQ-6
export default function AlbumCoverMismatch({
  albumId,
  mismatch,
  multiDisc,
  inLibrary,
}: Props) {
  const t = useTranslations("music.coverMismatch");
  const tErrors = useTranslations("errors");
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<{ text: string; key?: string } | null>(
    null,
  );
  const adoptedCount = mismatch.tracks.filter((track) => track.adopted).length;

  const handleRetag = () => {
    setError(null);
    startTransition(async () => {
      try {
        const result = await retagMusicAlbumAction(albumId);
        if ("error" in result) {
          setError({ text: result.error, key: result.errorKey });
        }
        router.refresh();
      } catch (err) {
        console.error("Error al actualizar las portadas:", err);
        setError({ text: tErrors("network.connectionFailed") });
      }
    });
  };

  return (
    <section className="space-y-3 rounded-lg border border-warning-500/40 bg-warning-50 px-4 py-3 dark:bg-warning-500/10">
      <h2 className="font-medium text-gray-800 dark:text-white/90">
        {t("title")}
      </h2>
      <p className="text-gray-700 dark:text-gray-300">{t("tracks")}</p>
      <ul className="space-y-1">
        {mismatch.tracks.map((track) => (
          <li
            key={track.trackId}
            className="flex flex-wrap items-center gap-2 text-gray-700 dark:text-gray-300"
          >
            <span className="min-w-0 break-words tabular-nums">
              {multiDisc
                ? `${track.discNumber}-${track.position} ${track.title}`
                : `${track.position} ${track.title}`}
            </span>
            {track.adopted && <Badge color="light">{t("adopted")}</Badge>}
          </li>
        ))}
      </ul>
      {adoptedCount > 0 && (
        <p className="text-gray-700 dark:text-gray-300">
          {t("adoptedNote", { count: adoptedCount })}
        </p>
      )}
      {error && (
        <p
          role="alert"
          className={
            error.key && NOTICE_KEYS.includes(error.key)
              ? NOTICE_CLASS
              : ERROR_CLASS
          }
        >
          {error.text}
        </p>
      )}
      {mismatch.fixable && inLibrary && (
        <Button
          size="sm"
          variant="outline"
          disabled={isPending}
          onClick={handleRetag}
        >
          {isPending ? t("fixing") : t("fix")}
        </Button>
      )}
    </section>
  );
}
