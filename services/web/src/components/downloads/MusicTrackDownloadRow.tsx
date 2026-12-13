"use client";

import { RotateCcw, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { retryMusicTrackDownloadAction } from "@/actions/downloads";
import StatusBadge from "@/components/status/StatusBadge";
import Button from "@/components/ui/button/Button";
import { formatTime } from "@/lib/format";
import type { MusicTrackDownload } from "@/types/downloads";
import DiscardMusicTrackModal from "./DiscardMusicTrackModal";
import DownloadErrorLine from "./DownloadErrorLine";
import DownloadProgressBar from "./DownloadProgressBar";

const REFRESH_ON_KEYS = ["error.source.not_found"];

// Spec 131, REQ-11
const TORRENT_PRE_SCAN = ["QUEUED", "DOWNLOADING", "PAUSED"];

interface MusicTrackDownloadRowProps {
  track: MusicTrackDownload;
  canAct: boolean;
  torrentProgress: number | null;
}

// Spec 126, REQ-7 REQ-8; Spec 127, REQ-7; Spec 131, REQ-11; Spec 157, REQ-8
export default function MusicTrackDownloadRow({
  track,
  canAct,
  torrentProgress,
}: MusicTrackDownloadRowProps) {
  const t = useTranslations("downloads.music");
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [rowError, setRowError] = useState<string | null>(null);
  const [isDiscardOpen, setIsDiscardOpen] = useState(false);

  const trackLabel = t("trackLabel", {
    disc: track.discNumber,
    position: track.position,
    title: track.title,
  });
  const progress =
    torrentProgress != null && TORRENT_PRE_SCAN.includes(track.status)
      ? torrentProgress
      : track.progress * 100;
  const canRetry = canAct && track.status === "ERROR" && track.retryable;

  const handleRetry = () => {
    setRowError(null);
    startTransition(async () => {
      const result = await retryMusicTrackDownloadAction(track.id);
      if ("error" in result) {
        setRowError(result.error || t("retryErrorDefault"));
        if (result.errorKey && REFRESH_ON_KEYS.includes(result.errorKey)) {
          router.refresh();
        }
        return;
      }
      router.refresh();
    });
  };

  return (
    <tr className="bg-gray-50/50 dark:bg-white/[0.02]">
      <td className="py-2 pr-4 pl-10 text-gray-700 dark:text-gray-300">
        <span>{trackLabel}</span>
        {track.matchedByHand && (
          <span className="ml-2 rounded bg-gray-100 px-1.5 py-0.5 text-theme-xs text-gray-600 dark:bg-white/10 dark:text-gray-300">
            {t("handMatched")}
          </span>
        )}
        {track.filingHeldUntil && (
          <div className="mt-1 text-theme-sm text-gray-500 dark:text-gray-400">
            {t("filingHeld", { time: formatTime(track.filingHeldUntil) })}
          </div>
        )}
        {track.lastError && <DownloadErrorLine error={track.lastError} />}
        {rowError && (
          <div className="mt-1 text-base text-error-500">{rowError}</div>
        )}
      </td>
      <td className="px-4 py-2">
        <StatusBadge status={track.status} />
      </td>
      <td className="px-4 py-2 text-gray-700 dark:text-gray-300">
        {track.status !== "ENCODING" && (
          <DownloadProgressBar progress={progress} />
        )}
      </td>
      <td className="whitespace-nowrap px-4 py-2 text-gray-700 dark:text-gray-300" />
      <td className="px-4 py-2">
        <div className="flex items-center gap-2">
          {canRetry && (
            <Button
              size="sm"
              variant="outline"
              title={t("retryTitle")}
              disabled={isPending}
              onClick={handleRetry}
            >
              <RotateCcw size={16} />
            </Button>
          )}
          {canAct && (
            <Button
              size="sm"
              variant="outline"
              title={t("discardTitle")}
              disabled={isPending}
              onClick={() => setIsDiscardOpen(true)}
            >
              <X size={16} className="text-error-500" />
            </Button>
          )}
        </div>
        {canAct && (
          <DiscardMusicTrackModal
            isOpen={isDiscardOpen}
            onClose={() => setIsDiscardOpen(false)}
            track={track}
            trackLabel={trackLabel}
          />
        )}
      </td>
    </tr>
  );
}
