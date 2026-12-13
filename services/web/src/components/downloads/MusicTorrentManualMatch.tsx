"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { assignMusicTorrentFilesAction } from "@/actions/music-torrents";
import Button from "@/components/ui/button/Button";
import { Modal } from "@/components/ui/modal";
import { formatTrackDuration } from "@/lib/music-duration";
import type { Download, MusicTrackDownload } from "@/types/downloads";

const NOT_IN_TORRENT_KEY = "error.music.not_in_torrent";

const KEEP_CHOICES_KEY = "error.music.manual_match_invalid";

const ERROR_CLASS =
  "text-base text-error-500 bg-error-50 dark:bg-error-500/10 p-3 rounded-lg";

interface MusicTorrentManualMatchProps {
  download: Download;
}

// Spec 165, REQ-3 REQ-4 REQ-6
export default function MusicTorrentManualMatch({
  download,
}: MusicTorrentManualMatchProps) {
  const t = useTranslations("downloads.music");
  const router = useRouter();

  const [choices, setChoices] = useState<Record<string, string>>({});
  const [isOpen, setIsOpen] = useState(false);
  const [isPending, setIsPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const waiting = download.musicTracks.filter(
    (track) =>
      track.status === "ERROR" && track.lastError?.key === NOT_IN_TORRENT_KEY,
  );
  const multiDisc =
    new Set(download.musicTracks.map((x) => x.discNumber)).size > 1;

  const trackText = (track: MusicTrackDownload): string => {
    const number = String(track.position).padStart(2, "0");
    const prefix = multiDisc ? `${track.discNumber}-` : "";
    return `${prefix}${number} ${track.title} · ${formatTrackDuration(track.trackDurationMs)}`;
  };

  const pairs = download.assignableFiles
    .map((file) => ({
      file,
      track: waiting.find((x) => String(x.trackId) === choices[file.path]),
    }))
    .filter(
      (pair): pair is typeof pair & { track: MusicTrackDownload } =>
        pair.track !== undefined,
    );
  const taken = new Set(Object.values(choices));

  const handleChoice = (path: string, value: string) => {
    setChoices((current) => {
      const next = { ...current };
      if (value === "") delete next[path];
      else next[path] = value;
      return next;
    });
  };

  const handleConfirm = async () => {
    setIsPending(true);
    setError(null);
    try {
      const result = await assignMusicTorrentFilesAction(
        download.mediaSourceId,
        pairs.map((pair) => ({
          path: pair.file.path,
          trackId: pair.track.trackId,
        })),
      );
      if ("error" in result) {
        setError(result.error || t("assignErrorDefault"));
        setIsOpen(false);
        if (result.errorKey !== KEEP_CHOICES_KEY) router.refresh();
        return;
      }
      setIsOpen(false);
      setChoices({});
      router.refresh();
    } finally {
      setIsPending(false);
    }
  };

  return (
    <div className="mt-2 text-theme-sm text-gray-500 dark:text-gray-400">
      <div>
        {t("unmatchedFiles", { count: download.assignableFiles.length })}
      </div>
      <ul className="mt-1 space-y-2">
        {download.assignableFiles.map((file) => (
          <li key={file.path} className="flex flex-col gap-1">
            <span className="break-all">
              {file.path} · {formatTrackDuration(file.durationMs)}
            </span>
            <select
              value={choices[file.path] ?? ""}
              onChange={(event) => handleChoice(file.path, event.target.value)}
              className="h-9 w-full rounded-lg border border-gray-300 bg-transparent px-3 text-theme-sm text-gray-800 dark:border-gray-700 dark:bg-gray-900 dark:text-white/90"
            >
              <option value="">{t("assignPlaceholder")}</option>
              {waiting.map((track) => (
                <option
                  key={track.trackId}
                  value={String(track.trackId)}
                  disabled={
                    taken.has(String(track.trackId)) &&
                    choices[file.path] !== String(track.trackId)
                  }
                >
                  {trackText(track)}
                </option>
              ))}
            </select>
          </li>
        ))}
      </ul>
      {error && <div className={`mt-2 ${ERROR_CLASS}`}>{error}</div>}
      <div className="mt-2">
        <Button
          size="sm"
          variant="outline"
          type="button"
          disabled={pairs.length === 0 || isPending}
          onClick={() => setIsOpen(true)}
        >
          {t("assignButton")}
        </Button>
      </div>
      <Modal
        isOpen={isOpen}
        onClose={() => setIsOpen(false)}
        className="max-w-[500px] m-4"
      >
        <div className="relative w-full p-4 overflow-y-auto bg-white no-scrollbar rounded-3xl dark:bg-gray-900 lg:p-11">
          <div className="px-2 pr-14">
            <h4 className="mb-6 text-2xl font-semibold text-gray-800 dark:text-white/90">
              {t("assignTitle")}
            </h4>
          </div>
          <div className="px-2 space-y-4">
            <ul className="space-y-1 text-gray-700 dark:text-gray-300">
              {pairs.map((pair) => (
                <li key={pair.file.path} className="break-all">
                  {t("assignedTo", {
                    file: pair.file.path,
                    track: trackText(pair.track),
                  })}
                </li>
              ))}
            </ul>
            <p className="text-gray-600 dark:text-gray-300">
              {t("assignWarning")}
            </p>
          </div>
          <div className="flex items-center gap-3 px-2 mt-6 lg:justify-end">
            <Button
              size="sm"
              variant="outline"
              type="button"
              onClick={() => setIsOpen(false)}
            >
              {t("assignCancel")}
            </Button>
            <Button
              size="sm"
              type="button"
              disabled={isPending}
              onClick={handleConfirm}
            >
              {isPending ? t("assigning") : t("assignConfirm")}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
