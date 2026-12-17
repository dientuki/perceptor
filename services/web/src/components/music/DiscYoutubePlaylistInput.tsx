"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  type FormEvent,
  type ReactNode,
  useEffect,
  useState,
  useTransition,
} from "react";
import {
  confirmMusicAlbumDiscVideoDurationsAction,
  dismissMusicAlbumDiscYoutubePlaylistAction,
  setMusicAlbumDiscYoutubePlaylistAction,
} from "@/actions/music";
import AlbumReplaceWarning from "@/components/import/AlbumReplaceWarning";
import DiscVideoReviewModal from "@/components/music/DiscVideoReviewModal";
import YoutubeNoticeModal from "@/components/music/YoutubeNoticeModal";
import Button from "@/components/ui/button/Button";
import { Modal } from "@/components/ui/modal";
import { useModal } from "@/hooks/useModal";
import { formatDiscVideoErrorParams } from "@/lib/disc-video-error-params";
import { parseDownloadErrorParams } from "@/lib/download-error-params";
import { translateErrorKey } from "@/lib/graphql-error";
import { formatTrackDuration } from "@/lib/music-duration";
import { hasAcceptedYoutubeNotice } from "@/lib/youtube-notice";
import type { MusicAlbumDiscYoutubePlaylist } from "@/types/music";

type Props = {
  albumId: string;
  discNumber: number;
  playlist: MusicAlbumDiscYoutubePlaylist | null;
  leading?: ReactNode;
};

type PendingReplace = { files: number; inFlight: boolean };

const INPUT_CLASS =
  "h-11 w-full rounded-lg border border-gray-300 bg-transparent px-4 py-2.5 text-sm text-gray-800 shadow-theme-xs placeholder:text-gray-400 focus:border-brand-300 focus:outline-hidden focus:ring-3 focus:ring-brand-500/10 dark:border-gray-700 dark:bg-gray-900 dark:text-white/90 dark:placeholder:text-white/30";

// Spec 161, REQ-16 REQ-17 REQ-18; Spec 162, REQ-1 REQ-6 REQ-13 REQ-16 REQ-20
export default function DiscYoutubePlaylistInput({
  albumId,
  discNumber,
  playlist,
  leading,
}: Props) {
  const t = useTranslations("music.discPlaylist");
  const tErrors = useTranslations("errors");
  const router = useRouter();
  const notice = useModal();
  const review = useModal();
  const [url, setUrl] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isPending, setIsPending] = useState(false);
  const [pendingReplace, setPendingReplace] = useState<PendingReplace | null>(
    null,
  );
  const [replacing, setReplacing] = useState(false);
  const [isRefreshing, startRefresh] = useTransition();
  const [busyAction, setBusyAction] = useState<"confirm" | "dismiss" | null>(
    null,
  );
  const inputId = `disc-youtube-playlist-${discNumber}`;

  const send = async (force: boolean) => {
    setIsPending(true);
    setError(null);
    try {
      const result = await setMusicAlbumDiscYoutubePlaylistAction(
        albumId,
        discNumber,
        url.trim(),
        force,
      );
      if ("replaceRequired" in result) {
        setPendingReplace(result.replaceRequired);
        return;
      }
      if ("error" in result) {
        setPendingReplace(null);
        setError(result.error || t("errorDefault"));
        return;
      }
      setPendingReplace(null);
      setReplacing(force);
      setUrl("");
      router.refresh();
    } catch (err) {
      console.error("Disc YouTube playlist failed:", err);
      setPendingReplace(null);
      setError(t("errorDefault"));
    } finally {
      setIsPending(false);
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!url.trim()) return;
    if (hasAcceptedYoutubeNotice()) {
      void send(false);
      return;
    }
    notice.openModal();
  };

  const refresh = () => {
    startRefresh(() => router.refresh());
  };

  const runVideoAction = async (action: "confirm" | "dismiss") => {
    setBusyAction(action);
    setError(null);
    try {
      const result =
        action === "confirm"
          ? await confirmMusicAlbumDiscVideoDurationsAction(albumId, discNumber)
          : await dismissMusicAlbumDiscYoutubePlaylistAction(
              albumId,
              discNumber,
            );
      if ("error" in result) {
        setError(result.error || t("errorDefault"));
        return;
      }
      if (action === "confirm") setReplacing(true);
      router.refresh();
    } catch (err) {
      console.error("Disc video action failed:", err);
      setError(t("errorDefault"));
    } finally {
      setBusyAction(null);
    }
  };

  const isVideo = playlist?.kind === "DISC_VIDEO";
  const reading = playlist?.state === "READING";
  const requestPending = isPending || busyAction !== null;

  useEffect(() => {
    if (!reading || requestPending) return;
    const timer = setInterval(() => router.refresh(), 3000);
    return () => clearInterval(timer);
  }, [reading, requestPending, router]);

  const awaiting =
    playlist?.state === "AWAITING_CONFIRMATION" ||
    playlist?.state === "AWAITING_REVIEW";
  const segmentSuffix = (() => {
    switch (playlist?.segmentSource) {
      case "CHAPTERS":
        return t("segmentChapters");
      case "DESCRIPTION":
        return t("segmentDescription");
      case "TRACK_DURATIONS":
        return t("segmentTrackDurations");
      default:
        return "";
    }
  })();
  const stateLine = (() => {
    if (!playlist) return null;
    if (playlist.state === "READING") {
      return (
        <p role="status" className="text-gray-600 dark:text-gray-300">
          {replacing
            ? t("replacing")
            : isVideo
              ? t("readingVideo")
              : t("reading")}
        </p>
      );
    }
    if (playlist.state === "AWAITING_CONFIRMATION") {
      return (
        <div
          role="status"
          className="space-y-2 rounded-lg border border-warning-300 p-3 text-gray-700 dark:border-warning-500/40 dark:text-gray-300"
        >
          <p className="font-medium">{t("awaitingTitle")}</p>
          <p>
            {t("awaitingMessage", {
              tracks: formatTrackDuration(playlist.tracksDurationMs),
              video: formatTrackDuration(playlist.videoDurationMs),
            })}
          </p>
          <div className="flex gap-2">
            <Button
              size="sm"
              type="button"
              disabled={busyAction !== null}
              onClick={() => void runVideoAction("confirm")}
            >
              {busyAction === "confirm" ? t("cutting") : t("cutAnyway")}
            </Button>
            <Button
              size="sm"
              variant="outline"
              type="button"
              disabled={busyAction !== null}
              onClick={review.openModal}
            >
              {t("reviewCuts")}
            </Button>
            <Button
              size="sm"
              variant="outline"
              type="button"
              disabled={busyAction !== null}
              onClick={() => void runVideoAction("dismiss")}
            >
              {busyAction === "dismiss" ? t("discarding") : t("discard")}
            </Button>
          </div>
        </div>
      );
    }
    if (playlist.state === "AWAITING_REVIEW") {
      return (
        <div
          role="status"
          className="space-y-2 rounded-lg border border-warning-300 p-3 text-gray-700 dark:border-warning-500/40 dark:text-gray-300"
        >
          <p className="font-medium">{t("reviewTitle")}</p>
          <p>{t("reviewHint")}</p>
          <div className="flex gap-2">
            <Button
              size="sm"
              type="button"
              disabled={busyAction !== null}
              onClick={review.openModal}
            >
              {t("reviewCuts")}
            </Button>
            <Button
              size="sm"
              variant="outline"
              type="button"
              disabled={busyAction !== null}
              onClick={() => void runVideoAction("dismiss")}
            >
              {busyAction === "dismiss" ? t("discarding") : t("discard")}
            </Button>
          </div>
        </div>
      );
    }
    if (playlist.state === "DONE") {
      return (
        <p role="status" className="text-gray-600 dark:text-gray-300">
          {isVideo
            ? `${t("doneVideo", { replaced: playlist.replacedCount ?? 0 })}${segmentSuffix}${playlist.segmentsReviewed ? t("doneReviewed") : ""}`
            : t("done", { replaced: playlist.replacedCount ?? 0 })}
        </p>
      );
    }
    if (!playlist.lastError) return null;
    return (
      <div className="flex flex-wrap items-center gap-2">
        <p role="alert" className="break-words text-error-500">
          {translateErrorKey(
            tErrors,
            playlist.lastError.key,
            formatDiscVideoErrorParams(
              playlist.lastError.key,
              parseDownloadErrorParams(playlist.lastError.params),
            ),
            playlist.lastError.message || t("errorDefault"),
          )}
        </p>
        {isVideo && (
          <Button
            size="sm"
            variant="outline"
            type="button"
            disabled={busyAction !== null}
            onClick={() => void runVideoAction("dismiss")}
          >
            {busyAction === "dismiss" ? t("discarding") : t("discard")}
          </Button>
        )}
      </div>
    );
  })();

  return (
    <div className="space-y-2">
      <form onSubmit={handleSubmit} className="space-y-2">
        <label htmlFor={inputId} className="sr-only">
          {t("label")}
        </label>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          {leading}
          <input
            id={inputId}
            type="url"
            value={url}
            onChange={(event) => {
              setUrl(event.target.value);
              setError(null);
            }}
            placeholder={t("placeholder")}
            disabled={isPending}
            className={INPUT_CLASS}
          />
          <Button
            size="sm"
            type="submit"
            className="shrink-0 whitespace-nowrap"
            disabled={isPending || reading || awaiting || url.trim() === ""}
          >
            {isPending ? t("submitting") : t("submit")}
          </Button>
        </div>
      </form>
      {error && (
        <p role="alert" className="break-words text-error-500">
          {error}
        </p>
      )}
      {stateLine}
      {reading && (
        <Button
          size="sm"
          variant="outline"
          type="button"
          disabled={isRefreshing}
          onClick={refresh}
        >
          {isRefreshing ? t("refreshing") : t("refresh")}
        </Button>
      )}
      <YoutubeNoticeModal
        isOpen={notice.isOpen}
        onAccept={() => void send(false)}
        onClose={notice.closeModal}
      />
      {review.isOpen && playlist?.reviewSegments && (
        <DiscVideoReviewModal
          albumId={albumId}
          discNumber={discNumber}
          videoId={playlist.youtubePlaylistId}
          rows={playlist.reviewSegments}
          onClose={review.closeModal}
        />
      )}
      {pendingReplace && (
        <Modal
          isOpen
          onClose={() => setPendingReplace(null)}
          className="max-w-[540px] m-4"
        >
          <div className="relative w-full p-4 overflow-y-auto bg-white no-scrollbar rounded-3xl dark:bg-gray-900 lg:p-11">
            <h4 className="mb-6 pr-14 text-2xl font-semibold text-gray-800 dark:text-white/90">
              {t("confirmTitle", { number: discNumber })}
            </h4>
            <AlbumReplaceWarning
              target={String(discNumber)}
              files={pendingReplace.files}
              inFlight={pendingReplace.inFlight}
              otherOwners={0}
              variant="disc"
            />
            <p className="text-gray-600 dark:text-gray-300">
              {t("confirmMessage")}
            </p>
            <div className="mt-6 flex items-center gap-3 lg:justify-end">
              <Button
                size="sm"
                variant="outline"
                type="button"
                disabled={isPending}
                onClick={() => setPendingReplace(null)}
              >
                {t("cancel")}
              </Button>
              <Button
                size="sm"
                type="button"
                disabled={isPending}
                onClick={() => void send(true)}
              >
                {isPending ? t("confirming") : t("confirm")}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
