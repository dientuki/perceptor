"use client";

import { ChevronDown, ChevronRight, Play, Square, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { startDownloadAction, stopDownloadAction } from "@/actions/downloads";
import MusicTorrentFilesButton from "@/components/music/MusicTorrentFilesButton";
import StatusBadge from "@/components/status/StatusBadge";
import Badge from "@/components/ui/badge/Badge";
import Button from "@/components/ui/button/Button";
import { formatEncodeSpeed, formatSpeed } from "@/lib/format";
import type { Download } from "@/types/downloads";
import DownloadErrorLine from "./DownloadErrorLine";
import DownloadJobRow from "./DownloadJobRow";
import DownloadProgressBar from "./DownloadProgressBar";
import MusicTorrentManualMatch from "./MusicTorrentManualMatch";
import MusicTrackDownloadRow from "./MusicTrackDownloadRow";
import SharedMusicTorrentModal, {
  type SharedMusicTorrentAction,
} from "./SharedMusicTorrentModal";

const MUSIC_HOLD_KEY_PREFIX = "error.music.youtube_blocked";

// Spec 143, REQ-3
const MUSIC_STOPPABLE = ["QUEUED", "DOWNLOADING", "ENCODING"];

const MUSIC_TRANSFERRING = ["QUEUED", "DOWNLOADING"];

const STOPPED_TORRENT_STATES = ["stoppedDL", "pausedDL"];

const MUSIC_TORRENT_KINDS = ["TORRENT_SEARCH", "TORRENT_FILE"];

const REFRESH_ON_KEYS = [
  "error.download.retry_replaced",
  "error.download.retry_superseded",
  "error.download.retry_unavailable",
];

interface DownloadRowProps {
  download: Download;
  onDeleteRequest: (download: Download) => void;
  linkTitle?: boolean;
}

function titleHref(download: Download): string | null {
  if (download.musicAlbumId != null) {
    return `/music/albums/${download.musicAlbumId}`;
  }
  if (download.showId != null) return `/shows/${download.showId}`;
  if (download.movieId != null) return `/movies/${download.movieId}`;
  return null;
}

export default function DownloadRow({
  download,
  onDeleteRequest,
  linkTitle = false,
}: DownloadRowProps) {
  const t = useTranslations("downloads.panel");
  const tSeason = useTranslations("shows.seasonAccordion");
  const tMusic = useTranslations("downloads.music");
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [rowError, setRowError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [sharedAction, setSharedAction] =
    useState<SharedMusicTorrentAction | null>(null);

  // Spec 126, REQ-7
  const isMusic = download.musicAlbumId != null;
  // Spec 128, REQ-2
  const musicDone = download.musicTracks.filter(
    (track) => track.status === "DOWNLOADED" || track.status === "COMPLETED",
  ).length;
  const musicTotal = download.musicTracks.length;
  // Spec 131, REQ-11; Spec 132, REQ-8
  const isMusicTorrent = isMusic && MUSIC_TORRENT_KINDS.includes(download.kind);
  // Spec 132, REQ-8 REQ-9
  const isSharedTorrent =
    isMusicTorrent && download.sharedWithAlbums.length > 0;
  // Spec 126, REQ-13
  const musicHoldError =
    download.musicTracks.find((track) =>
      track.lastError?.key.startsWith(MUSIC_HOLD_KEY_PREFIX),
    )?.lastError ?? null;
  const showMusicHold =
    musicHoldError != null && download.lastError?.key !== musicHoldError.key;

  // Spec 095, REQ-19
  const hasChildren = isMusic ? musicTotal >= 1 : download.jobs.length >= 2;
  // Spec 095, REQ-21
  const jobsDone = download.jobs.filter((j) => j.status === "COMPLETED").length;
  const jobsTotal = download.jobs.filter(
    (j) => j.status !== "DISCARDED",
  ).length;

  const isRetired = download.retiredAt != null;

  // Spec 095, REQ-9
  const isControllable =
    download.owned &&
    download.infoHash != null &&
    !isRetired &&
    download.status !== "DISCARDED";

  // Spec 097, REQ-10
  const canStop = isMusic
    ? download.owned &&
      download.musicTracks.some((track) =>
        MUSIC_STOPPABLE.includes(track.status),
      )
    : download.owned &&
      !isRetired &&
      download.status !== "DISCARDED" &&
      (download.status === "ENCODING" || download.infoHash != null);

  // Spec 126, REQ-8
  const canStart = isMusic
    ? download.owned &&
      download.musicTracks.some((track) => track.status === "PAUSED")
    : !isRetired &&
      !download.lostRace &&
      download.status !== "ENCODING" &&
      (download.status === "ERROR"
        ? download.owned && download.retryable
        : download.status === "PAUSED"
          ? download.owned
          : isControllable);

  const handleStart = () => {
    setRowError(null);
    startTransition(async () => {
      const result = await startDownloadAction(download.mediaSourceId);
      if ("error" in result) {
        setRowError(result.error || t("startErrorDefault"));
        if (result.errorKey && REFRESH_ON_KEYS.includes(result.errorKey)) {
          router.refresh();
        }
        return;
      }
      router.refresh();
    });
  };

  const handleStop = () => {
    setRowError(null);
    startTransition(async () => {
      const result = await stopDownloadAction(download.mediaSourceId);
      if ("error" in result) {
        setRowError(result.error || t("stopErrorDefault"));
        return;
      }
      router.refresh();
    });
  };

  // Spec 143, REQ-6 REQ-7
  const startReachesSharedTorrent =
    isSharedTorrent &&
    STOPPED_TORRENT_STATES.includes(download.torrentState ?? "");
  const stopReachesSharedTorrent =
    isSharedTorrent &&
    download.musicTracks.some((track) =>
      MUSIC_TRANSFERRING.includes(track.status),
    );

  const requestStart = () => {
    if (startReachesSharedTorrent) {
      setSharedAction("play");
      return;
    }
    handleStart();
  };

  const requestStop = () => {
    if (stopReachesSharedTorrent) {
      setSharedAction("stop");
      return;
    }
    handleStop();
  };

  const confirmShared = (action: SharedMusicTorrentAction) => {
    setSharedAction(null);
    if (action === "stop") {
      handleStop();
    } else {
      handleStart();
    }
  };

  const musicLabel = tMusic("label", {
    artist: download.musicArtistName ?? "",
    album: download.musicAlbumTitle ?? "",
  });
  // Spec 172, REQ-14
  const displayName = isMusic
    ? download.discNumber != null
      ? `${musicLabel} · ${tMusic("discLabel", { number: download.discNumber })}`
      : musicLabel
    : download.seasonNumber != null && download.showTitle
      ? `${download.showTitle} ${tSeason("seasonLabel", { number: download.seasonNumber })}`
      : download.label;

  const href = linkTitle && download.owned ? titleHref(download) : null;

  const expandLabel = isMusic
    ? expanded
      ? tMusic("collapse")
      : tMusic("expand")
    : expanded
      ? t("collapse")
      : t("expand");

  return (
    <>
      <tr>
        <td className="px-4 py-3 text-gray-700 dark:text-gray-300">
          <div className="flex items-center gap-2">
            {hasChildren && (
              <button
                type="button"
                aria-expanded={expanded}
                aria-label={expandLabel}
                title={expandLabel}
                className="flex items-center justify-center rounded text-gray-500 hover:text-gray-800 max-md:min-h-11 max-md:min-w-11 dark:text-gray-400 dark:hover:text-white"
                onClick={() => setExpanded((v) => !v)}
              >
                {expanded ? (
                  <ChevronDown size={16} />
                ) : (
                  <ChevronRight size={16} />
                )}
              </button>
            )}
            {href ? (
              <Link
                href={href}
                className="font-medium hover:text-brand-500 hover:underline dark:hover:text-brand-400"
              >
                {displayName}
              </Link>
            ) : (
              <span className="font-medium">{displayName}</span>
            )}
            {isRetired && (
              <Badge variant="light" color="light" size="sm">
                {t("replaced")}
              </Badge>
            )}
            {download.lostRace && (
              <Badge variant="light" color="light" size="sm">
                {t("discarded")}
              </Badge>
            )}
          </div>
          {download.releaseTitle && (
            <div className="mt-1 break-words text-base text-gray-500 dark:text-gray-400">
              {download.releaseTitle}
            </div>
          )}
          {isSharedTorrent && (
            <div className="mt-1 break-words text-theme-sm text-gray-500 dark:text-gray-400">
              {tMusic("sharedWith", {
                albums: download.sharedWithAlbums.join(", "),
              })}
            </div>
          )}
          {isMusicTorrent &&
            download.owned &&
            download.awaitingFileSelection && (
              <div className="mt-2">
                <MusicTorrentFilesButton
                  mediaSourceId={download.mediaSourceId}
                  label={displayName}
                />
              </div>
            )}
          {isMusicTorrent && download.assignableFiles.length > 0 && (
            <MusicTorrentManualMatch download={download} />
          )}
          {isMusicTorrent &&
            download.assignableFiles.length === 0 &&
            download.unmatchedFiles.length > 0 && (
              <details className="mt-2 text-theme-sm text-gray-500 dark:text-gray-400">
                <summary className="cursor-pointer max-md:min-h-11 max-md:py-2">
                  {tMusic("unmatchedFiles", {
                    count: download.unmatchedFiles.length,
                  })}
                </summary>
                <ul className="mt-1 space-y-0.5 pl-4">
                  {download.unmatchedFiles.map((file) => (
                    <li key={file} className="break-all">
                      {file}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          {download.lastError && (
            <DownloadErrorLine error={download.lastError} />
          )}
          {showMusicHold && musicHoldError && (
            <DownloadErrorLine error={musicHoldError} />
          )}
          {rowError && (
            <div className="mt-1 text-base text-error-500">{rowError}</div>
          )}
        </td>
        <td className="px-4 py-3">
          <StatusBadge status={download.status} />
        </td>
        <td className="px-4 py-3 text-gray-700 dark:text-gray-300">
          {isMusic ? (
            <div className="flex flex-col gap-2">
              {isMusicTorrent && (
                <DownloadProgressBar progress={download.downloadProgress} />
              )}
              <DownloadProgressBar
                progress={
                  musicTotal === 0 ? null : (musicDone / musicTotal) * 100
                }
              />
              <span className="text-theme-sm text-gray-500 dark:text-gray-400">
                {tMusic("tracksProgress", {
                  done: musicDone,
                  total: musicTotal,
                })}
              </span>
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              <DownloadProgressBar progress={download.downloadProgress} />
              {download.compressionEnabled && (
                <DownloadProgressBar progress={download.encodeProgress} />
              )}
              {download.compressionEnabled && hasChildren && (
                <span className="text-theme-sm text-gray-500 dark:text-gray-400">
                  {t("jobsProgress", { done: jobsDone, total: jobsTotal })}
                </span>
              )}
            </div>
          )}
        </td>
        <td className="whitespace-nowrap px-4 py-3 text-gray-700 dark:text-gray-300">
          {isMusic
            ? isMusicTorrent
              ? formatSpeed(download.downloadSpeed)
              : "—"
            : download.status === "ENCODING"
              ? formatEncodeSpeed(download.encodeSpeed)
              : formatSpeed(download.downloadSpeed)}
        </td>
        <td className="px-4 py-3">
          <div className="flex items-center gap-2">
            {canStart && (
              <Button
                size="sm"
                variant="outline"
                title={t("startTitle")}
                disabled={isPending}
                onClick={requestStart}
              >
                <Play size={16} />
              </Button>
            )}
            {canStop && (
              <Button
                size="sm"
                variant="outline"
                title={t("stopTitle")}
                disabled={isPending}
                onClick={requestStop}
              >
                <Square size={16} />
              </Button>
            )}
            {download.owned && (
              <Button
                size="sm"
                variant="outline"
                title={t("deleteTitle")}
                disabled={isPending}
                onClick={() => onDeleteRequest(download)}
              >
                <Trash2 size={16} className="text-error-500" />
              </Button>
            )}
          </div>
          <SharedMusicTorrentModal
            action={sharedAction}
            albumCount={download.sharedWithAlbums.length + 1}
            onClose={() => setSharedAction(null)}
            onConfirm={confirmShared}
          />
        </td>
      </tr>
      {isMusic &&
        expanded &&
        download.musicTracks.map((track) => (
          <MusicTrackDownloadRow
            key={track.id}
            track={track}
            canAct={download.owned}
            torrentProgress={isMusicTorrent ? download.downloadProgress : null}
          />
        ))}
      {!isMusic &&
        hasChildren &&
        expanded &&
        download.jobs.map((job) => (
          <DownloadJobRow
            key={job.processJobId}
            job={job}
            canAct={download.owned && !isRetired && !download.lostRace}
          />
        ))}
    </>
  );
}
