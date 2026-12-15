"use client";

import { ExternalLink } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import {
  confirmMusicAlbumDiscVideoSegmentsAction,
  dismissMusicAlbumDiscYoutubePlaylistAction,
} from "@/actions/music";
import Button from "@/components/ui/button/Button";
import { Modal } from "@/components/ui/modal";
import {
  allParsed,
  applySuggestion,
  differenceMs,
  editBoundary,
  isOutOfWindow,
  isReorderedSeed,
  lengthMs,
  parseRows,
  seedEdits,
  suggestions,
  videoOrderOf,
} from "@/lib/disc-video-review";
import { formatTrackDuration } from "@/lib/music-duration";
import type { YoutubeDiscSegmentReviewRow } from "@/types/music";
import { MUSIC_DISC_ERROR_KEYS } from "@/types/music";

type Props = {
  albumId: string;
  discNumber: number;
  videoId: string;
  rows: YoutubeDiscSegmentReviewRow[];
  onClose: () => void;
};

const TH_CLASS =
  "px-3 py-2 text-left text-theme-sm font-medium text-gray-500 dark:text-gray-400";

const CLOCK_CLASS =
  "h-9 w-24 rounded-lg border border-gray-300 bg-transparent px-2 text-sm text-gray-800 focus:border-brand-300 focus:outline-hidden focus:ring-3 focus:ring-brand-500/10 dark:border-gray-700 dark:bg-gray-900 dark:text-white/90";

function signed(ms: number): string {
  const sign = ms < 0 ? "-" : "+";
  return `${sign}${formatTrackDuration(Math.abs(ms))}`;
}

// Spec 162, REQ-16 REQ-17 REQ-18 REQ-19
export default function DiscVideoReviewModal({
  albumId,
  discNumber,
  videoId,
  rows,
  onClose,
}: Props) {
  const t = useTranslations("music.discPlaylist");
  const router = useRouter();
  const [edits, setEdits] = useState(() => seedEdits(rows));
  const [acceptOutOfWindow, setAcceptOutOfWindow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isPending, setIsPending] = useState(false);

  const parsed = useMemo(() => parseRows(rows, edits), [rows, edits]);
  const ready = allParsed(parsed);
  const marked = rows.map((row, index) => isOutOfWindow(row, parsed[index]));
  const anyMarked = marked.some(Boolean);
  const reordered = useMemo(() => isReorderedSeed(rows), [rows]);
  const places = videoOrderOf(parsed);
  const offered = useMemo(() => suggestions(rows, parsed), [rows, parsed]);

  const canCut = ready && !isPending && (!anyMarked || acceptOutOfWindow);

  const cut = async () => {
    if (!canCut) return;
    setIsPending(true);
    setError(null);
    try {
      const result = await confirmMusicAlbumDiscVideoSegmentsAction(
        albumId,
        discNumber,
        parsed.map((row) => ({
          startMs: row.startMs ?? 0,
          endMs: row.endMs ?? 0,
        })),
        anyMarked && acceptOutOfWindow,
      );
      if ("error" in result) {
        if (result.errorKey === MUSIC_DISC_ERROR_KEYS.nothingToConfirm) {
          onClose();
          router.refresh();
          return;
        }
        setError(result.error || t("errorDefault"));
        return;
      }
      onClose();
      router.refresh();
    } catch (err) {
      console.error("Disc video segments failed:", err);
      setError(t("errorDefault"));
    } finally {
      setIsPending(false);
    }
  };

  const discard = async () => {
    setIsPending(true);
    setError(null);
    try {
      const result = await dismissMusicAlbumDiscYoutubePlaylistAction(
        albumId,
        discNumber,
      );
      if ("error" in result) {
        setError(result.error || t("errorDefault"));
        return;
      }
      onClose();
      router.refresh();
    } catch (err) {
      console.error("Disc video discard failed:", err);
      setError(t("errorDefault"));
    } finally {
      setIsPending(false);
    }
  };

  const clock = (index: number, edge: "start" | "end") => {
    const text =
      edge === "start" ? edits[index].startText : edits[index].endText;
    const ms = edge === "start" ? parsed[index].startMs : parsed[index].endMs;
    return (
      <div className="flex items-center gap-1">
        <input
          type="text"
          inputMode="numeric"
          value={text}
          aria-label={`${rows[index].trackTitle} — ${edge === "start" ? t("colStart") : t("colEnd")}`}
          aria-invalid={ms === null}
          onChange={(event) =>
            setEdits(editBoundary(rows, edits, index, edge, event.target.value))
          }
          className={`${CLOCK_CLASS} ${ms === null ? "border-error-500" : ""}`}
        />
        {ms !== null && (
          <a
            href={`https://www.youtube.com/watch?v=${videoId}&t=${Math.floor(ms / 1000)}s`}
            target="_blank"
            rel="noopener noreferrer"
            title={edge === "start" ? t("playStart") : t("playEnd")}
            aria-label={edge === "start" ? t("playStart") : t("playEnd")}
            className="inline-flex items-center gap-0.5 text-brand-500"
          >
            ▶
            <ExternalLink size={12} />
          </a>
        )}
      </div>
    );
  };

  return (
    <Modal isOpen onClose={onClose} className="max-w-[1100px] m-4">
      <div className="relative flex max-h-[90vh] w-full flex-col overflow-hidden rounded-3xl bg-white dark:bg-gray-900">
        <div className="p-6 pr-14">
          <h4 className="text-2xl font-semibold text-gray-800 dark:text-white/90">
            {t("reviewTitle")}
          </h4>
          <p className="mt-1 text-gray-600 dark:text-gray-300">
            {t("reviewHint")}
          </p>
          {reordered && (
            <p className="mt-2 text-warning-600">{t("reorderedNotice")}</p>
          )}
        </div>
        <div className="flex-1 overflow-auto px-6">
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className={TH_CLASS}>#</th>
                <th className={TH_CLASS}>{t("colTrack")}</th>
                <th className={TH_CLASS}>{t("colStart")}</th>
                <th className={TH_CLASS}>{t("colEnd")}</th>
                <th className={TH_CLASS}>{t("colLength")}</th>
                <th className={TH_CLASS}>{t("colCatalog")}</th>
                <th className={TH_CLASS}>{t("colDifference")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => {
                const length = lengthMs(parsed[index]);
                const diff = differenceMs(row, parsed[index]);
                return (
                  <tr
                    key={row.position}
                    className={
                      marked[index]
                        ? "bg-warning-50 dark:bg-warning-500/10"
                        : undefined
                    }
                  >
                    <td className="px-3 py-2 text-gray-500">
                      {row.position}
                      {places[index] !== null &&
                        places[index] !== index + 1 && (
                          <span className="block text-theme-sm">
                            {t("videoPlace", { place: places[index] })}
                          </span>
                        )}
                    </td>
                    <td className="px-3 py-2 text-gray-800 dark:text-white/90">
                      <div>{row.trackTitle}</div>
                      {offered[index].length > 0 && (
                        <div className="mt-1 flex flex-wrap gap-2">
                          {offered[index].map((suggestion) => (
                            <Button
                              key={`${suggestion.kind}-${suggestion.kind === "swap" ? suggestion.otherRow : ""}`}
                              size="sm"
                              variant="outline"
                              type="button"
                              disabled={isPending}
                              onClick={() =>
                                setEdits(
                                  applySuggestion(
                                    rows,
                                    parsed,
                                    edits,
                                    suggestion,
                                  ),
                                )
                              }
                            >
                              {suggestion.kind === "move"
                                ? t("suggestMove", {
                                    next: suggestion.nextTitle,
                                    delta: `${suggestion.deltaMs < 0 ? "-" : "+"}${Math.round(Math.abs(suggestion.deltaMs) / 1000)}`,
                                  })
                                : suggestion.kind === "swap"
                                  ? t("swap", { other: suggestion.otherTitle })
                                  : suggestion.kind === "trimEnd"
                                    ? t("trimEnd")
                                    : t("trimStart")}
                            </Button>
                          ))}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2">{clock(index, "start")}</td>
                    <td className="px-3 py-2">{clock(index, "end")}</td>
                    <td className="px-3 py-2">
                      {length === null || length < 0
                        ? "—"
                        : formatTrackDuration(length)}
                    </td>
                    <td className="px-3 py-2">
                      {formatTrackDuration(row.trackDurationMs)}
                    </td>
                    <td
                      className={`px-3 py-2 ${marked[index] ? "font-medium text-warning-600" : ""}`}
                    >
                      {diff === null ? "—" : signed(diff)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="space-y-3 p-6">
          {anyMarked && (
            <label className="flex items-start gap-2 text-gray-700 dark:text-gray-300">
              <input
                type="checkbox"
                checked={acceptOutOfWindow}
                onChange={(event) => setAcceptOutOfWindow(event.target.checked)}
                className="mt-1"
              />
              <span>
                {t("acceptOutOfWindow")}
                <span className="block text-theme-sm text-gray-500">
                  {t("acceptOutOfWindowHint")}
                </span>
              </span>
            </label>
          )}
          {error && (
            <p role="alert" className="break-words text-error-500">
              {error}
            </p>
          )}
          <div className="flex items-center gap-3 lg:justify-end">
            <Button
              size="sm"
              variant="outline"
              type="button"
              disabled={isPending}
              onClick={onClose}
            >
              {t("reviewClose")}
            </Button>
            <Button
              size="sm"
              variant="outline"
              type="button"
              disabled={isPending}
              onClick={() => void discard()}
            >
              {t("discard")}
            </Button>
            <Button
              size="sm"
              type="button"
              disabled={!canCut}
              onClick={() => void cut()}
            >
              {isPending ? t("cutting") : t("cutReviewed")}
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
