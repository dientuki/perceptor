"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import {
  getMusicReadableNamesAction,
  setMusicReadableNamesAction,
} from "@/actions/music";
import Button from "@/components/ui/button/Button";
import { Modal } from "@/components/ui/modal";
import type { MusicReadableNames } from "@/types/music";

type Props = {
  albumId: string;
  onClose: () => void;
};

const MAX_TRACK_LENGTH = 1024;
const MAX_ARTIST_LENGTH = 512;

const ERROR_CLASS =
  "text-base text-error-500 bg-error-50 dark:bg-error-500/10 p-3 rounded-lg";

const INPUT_CLASS =
  "h-11 w-full min-w-0 rounded-lg border border-gray-300 bg-transparent px-4 py-2.5 text-base text-gray-800 shadow-theme-xs placeholder:text-gray-400 focus:border-brand-300 focus:outline-hidden focus:ring-3 focus:ring-brand-500/10 dark:border-gray-700 dark:bg-gray-900 dark:text-white/90 dark:placeholder:text-white/30 dark:focus:border-brand-800";

// Spec 169, REQ-3 REQ-4
export default function ReadableNamesModal({ albumId, onClose }: Props) {
  const t = useTranslations("music.readableNames");
  const tErrors = useTranslations("errors");
  const router = useRouter();
  const [names, setNames] = useState<MusicReadableNames | null>(null);
  const [trackDraft, setTrackDraft] = useState<Record<number, string>>({});
  const [artistDraft, setArtistDraft] = useState<Record<number, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [isPending, setIsPending] = useState(false);

  useEffect(() => {
    let active = true;
    getMusicReadableNamesAction(albumId)
      .then((result) => {
        if (!active) return;
        if ("error" in result) {
          setError(result.error);
          if (result.errorKey === "error.music.not_available") router.refresh();
          return;
        }
        setNames(result.names);
        setTrackDraft(
          Object.fromEntries(
            result.names.tracks.map((row) => [row.trackId, row.proposedTitle]),
          ),
        );
        setArtistDraft(
          Object.fromEntries(
            result.names.artists.map((row) => [row.artistId, row.proposedName]),
          ),
        );
      })
      .catch((err) => {
        console.error("Error al leer los nombres legibles:", err);
        if (active) setError(tErrors("network.connectionFailed"));
      });
    return () => {
      active = false;
    };
  }, [albumId, router, tErrors]);

  const handleSave = async () => {
    if (!names) return;
    setIsPending(true);
    setError(null);
    try {
      const result = await setMusicReadableNamesAction(
        albumId,
        names.tracks.map((row) => ({
          trackId: row.trackId,
          title: trackDraft[row.trackId]?.trim() || null,
        })),
        names.artists.map((row) => ({
          artistId: row.artistId,
          name: artistDraft[row.artistId]?.trim() || null,
        })),
      );
      if ("error" in result) {
        setError(result.error);
        return;
      }
      onClose();
      router.refresh();
    } catch (err) {
      console.error("Error al guardar los nombres legibles:", err);
      setError(tErrors("network.connectionFailed"));
    } finally {
      setIsPending(false);
    }
  };

  const empty =
    names !== null && names.tracks.length === 0 && names.artists.length === 0;

  return (
    <Modal isOpen onClose={onClose} className="max-w-[760px] m-4">
      <div className="relative w-full p-4 overflow-y-auto bg-white no-scrollbar rounded-3xl dark:bg-gray-900 lg:p-11">
        <div className="px-2 pr-14">
          <h4 className="mb-6 text-2xl font-semibold text-gray-800 dark:text-white/90">
            {t("title")}
          </h4>
        </div>
        <div className="px-2 space-y-5">
          {error && (
            <p role="alert" className={ERROR_CLASS}>
              {error}
            </p>
          )}
          {!names && !error && (
            <p className="text-gray-500 dark:text-gray-400">{t("loading")}</p>
          )}
          {empty && (
            <p className="text-gray-500 dark:text-gray-400">{t("empty")}</p>
          )}
          {names && !empty && (
            <p className="text-gray-600 dark:text-gray-300">{t("body")}</p>
          )}
          {names && names.tracks.length > 0 && (
            <div className="space-y-2">
              <p className="font-medium text-gray-800 dark:text-white/90">
                {t("tracks")}
              </p>
              <ul className="max-h-[40vh] space-y-3 overflow-y-auto">
                {names.tracks.map((row) => (
                  <li key={row.trackId} className="space-y-1">
                    <p className="break-words text-theme-sm text-gray-500 dark:text-gray-400">
                      {names.tracks.some((r) => r.discNumber > 1)
                        ? `${row.discNumber}-${row.position}`
                        : row.position}
                      . {row.catalogTitle}
                    </p>
                    <input
                      type="text"
                      value={trackDraft[row.trackId] ?? ""}
                      autoComplete="off"
                      maxLength={MAX_TRACK_LENGTH}
                      disabled={isPending}
                      aria-label={t("trackInput", { title: row.catalogTitle })}
                      onChange={(event) =>
                        setTrackDraft({
                          ...trackDraft,
                          [row.trackId]: event.target.value,
                        })
                      }
                      className={INPUT_CLASS}
                    />
                  </li>
                ))}
              </ul>
            </div>
          )}
          {names && names.artists.length > 0 && (
            <div className="space-y-2">
              <p className="font-medium text-gray-800 dark:text-white/90">
                {t("artists")}
              </p>
              <ul className="space-y-3">
                {names.artists.map((row) => (
                  <li key={row.artistId} className="space-y-1">
                    <p className="break-words text-theme-sm text-gray-500 dark:text-gray-400">
                      {row.catalogName}
                    </p>
                    <input
                      type="text"
                      value={artistDraft[row.artistId] ?? ""}
                      autoComplete="off"
                      maxLength={MAX_ARTIST_LENGTH}
                      disabled={isPending}
                      aria-label={t("artistInput", { name: row.catalogName })}
                      onChange={(event) =>
                        setArtistDraft({
                          ...artistDraft,
                          [row.artistId]: event.target.value,
                        })
                      }
                      className={INPUT_CLASS}
                    />
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-3 px-2 mt-6 lg:justify-end">
          <Button size="sm" variant="outline" onClick={onClose}>
            {t("cancel")}
          </Button>
          <Button
            size="sm"
            disabled={isPending || !names || empty}
            onClick={handleSave}
          >
            {isPending ? t("saving") : t("save")}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
