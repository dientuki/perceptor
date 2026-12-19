"use client";

import { ExternalLink } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { type FormEvent, useEffect, useRef, useState } from "react";
import {
  acquireMusicTrackAction,
  getMusicTrackCandidatesAction,
  setMusicTrackYoutubeAction,
} from "@/actions/music";
import { startMusicTrackUploadAction } from "@/actions/uploads";
import ReplaceMusicSourceModal from "@/components/music/ReplaceMusicSourceModal";
import TrackUploadSection from "@/components/music/TrackUploadSection";
import YoutubeNoticeModal from "@/components/music/YoutubeNoticeModal";
import Button from "@/components/ui/button/Button";
import { Modal } from "@/components/ui/modal";
import { formatTrackDuration } from "@/lib/music-duration";
import {
  startMusicTrackTusUpload,
  type TusErrorInfo,
} from "@/lib/music-track-upload";
import { isMusicAudioFile } from "@/lib/music-upload";
import { hasAcceptedYoutubeNotice } from "@/lib/youtube-notice";
import type { MusicTrackCandidate } from "@/types/music";

type Props = {
  trackId: string;
  trackTitle: string;
  durationMs: number | null;
  status: string;
  onClose: () => void;
};

type Action =
  | { kind: "upload"; file: File }
  | { kind: "youtube"; youtube: string; pickedId: string | null }
  | { kind: "search" };

type Outcome = "done" | "error" | "replace";

const REPLACE_REQUIRED_KEY = "error.music.track_replace_required";
const SESSION_NOT_OPEN_KEY = "error.upload.session_not_open";
const ERROR_KEY_PREFIX = "error.";

const ERROR_CLASS =
  "text-base text-error-500 bg-error-50 dark:bg-error-500/10 p-3 rounded-lg";

const TH_CLASS =
  "px-3 py-2 text-left text-theme-sm font-medium text-gray-500 dark:text-gray-400";

const INPUT_CLASS =
  "h-11 w-full rounded-lg border border-gray-300 bg-transparent px-4 py-2.5 text-base text-gray-800 shadow-theme-xs placeholder:text-gray-400 focus:border-brand-300 focus:outline-hidden focus:ring-3 focus:ring-brand-500/10 dark:border-gray-700 dark:bg-gray-900 dark:text-white/90 dark:placeholder:text-white/30 dark:focus:border-brand-800";

const PICK_CLASS =
  "inline-flex items-center rounded-lg bg-white px-3 py-1.5 text-theme-sm font-medium text-gray-700 ring-1 ring-gray-300 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50 max-md:min-h-11 dark:bg-gray-800 dark:text-gray-300 dark:ring-gray-700 dark:hover:bg-white/[0.03]";

function holdsUpload(status: string): boolean {
  return (
    status === "MISSING" ||
    status === "ERROR" ||
    status === "DOWNLOADED" ||
    status === "COMPLETED"
  );
}

function canSearch(status: string): boolean {
  return status === "MISSING" || status === "ERROR";
}

// Spec 170, REQ-2 REQ-2a REQ-2b REQ-4 REQ-9 REQ-14; Spec 126, REQ-6 AC-5 AC-6
export default function TrackAcquireModal({
  trackId,
  trackTitle,
  durationMs,
  status,
  onClose,
}: Props) {
  const t = useTranslations("music.trackAcquire");
  const tCorr = useTranslations("music.correction");
  const tErrors = useTranslations("errors");
  const router = useRouter();
  const [candidates, setCandidates] = useState<MusicTrackCandidate[] | null>(
    null,
  );
  const [link, setLink] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [noticeAction, setNoticeAction] = useState<Action | null>(null);
  const [replacing, setReplacing] = useState<Action | null>(null);
  const [isConfirming, setIsConfirming] = useState(false);
  const [uploadName, setUploadName] = useState<string | null>(null);
  const [uploadPercent, setUploadPercent] = useState<number | null>(null);
  const uploadRef = useRef<{ abort: () => void } | null>(null);

  useEffect(() => {
    let cancelled = false;
    getMusicTrackCandidatesAction(trackId)
      .then((result) => {
        if (cancelled) return;
        if ("error" in result) {
          setError(result.error);
          setCandidates([]);
          return;
        }
        setCandidates(result.candidates);
      })
      .catch((err) => {
        if (cancelled) return;
        console.error("Loading track candidates failed:", err);
        setError(tErrors("network.connectionFailed"));
        setCandidates([]);
      });
    return () => {
      cancelled = true;
    };
  }, [trackId, tErrors]);

  useEffect(
    () => () => {
      uploadRef.current?.abort();
    },
    [],
  );

  const busy = pending !== null || uploadPercent !== null || isConfirming;
  const title =
    durationMs === null
      ? t("titleNoDuration", { track: trackTitle })
      : t("title", {
          track: trackTitle,
          duration: formatTrackDuration(durationMs),
        });

  const translateTusError = (info: TusErrorInfo): string => {
    if (info.key?.startsWith(ERROR_KEY_PREFIX)) {
      const path = info.key.slice(ERROR_KEY_PREFIX.length);
      if (tErrors.has(path)) {
        try {
          return tErrors(path, info.params);
        } catch {
          // fall through to the raw message
        }
      }
    }
    return info.message || t("errorDefault");
  };

  const resetUpload = () => {
    uploadRef.current = null;
    setUploadName(null);
    setUploadPercent(null);
  };

  const beginUpload = (
    file: File,
    session: { endpoint: string; token: string; mediaSourceId: number },
  ) => {
    setUploadName(file.name);
    setUploadPercent(0);
    uploadRef.current = startMusicTrackTusUpload({
      file,
      endpoint: session.endpoint,
      token: session.token,
      mediaSourceId: session.mediaSourceId,
      onProgress: setUploadPercent,
      onSuccess: () => {
        resetUpload();
        onClose();
        router.refresh();
      },
      onError: (info) => {
        resetUpload();
        setError(translateTusError(info));
        if (info.key === SESSION_NOT_OPEN_KEY) router.refresh();
      },
    });
  };

  const execute = async (
    action: Action,
    options: { force: boolean },
  ): Promise<Outcome> => {
    setError(null);
    try {
      if (action.kind === "upload") {
        setPending("upload");
        const started = await startMusicTrackUploadAction(
          Number(trackId),
          options.force,
        );
        if ("error" in started) {
          if (started.errorKey === REPLACE_REQUIRED_KEY) return "replace";
          setError(started.error || t("errorDefault"));
          return "error";
        }
        beginUpload(action.file, started);
        return "done";
      }
      setPending(
        action.kind === "search"
          ? "search"
          : `youtube:${action.pickedId ?? "link"}`,
      );
      const result =
        action.kind === "search"
          ? await acquireMusicTrackAction(trackId)
          : await setMusicTrackYoutubeAction(
              trackId,
              action.youtube,
              options.force,
            );
      if ("error" in result) {
        if (result.errorKey === REPLACE_REQUIRED_KEY) return "replace";
        setError(result.error || t("errorDefault"));
        return "error";
      }
      onClose();
      router.refresh();
      return "done";
    } catch (err) {
      console.error("Track acquisition failed:", err);
      setError(t("errorDefault"));
      return "error";
    } finally {
      setPending(null);
    }
  };

  const run = async (action: Action) => {
    const outcome = await execute(action, { force: false });
    if (outcome === "replace") setReplacing(action);
  };

  const request = (action: Action) => {
    if (action.kind !== "upload" && !hasAcceptedYoutubeNotice()) {
      setNoticeAction(action);
      return;
    }
    void run(action);
  };

  const handleFile = (file: File) => {
    if (!isMusicAudioFile(file.name)) {
      setError(tErrors("music.upload_not_audio"));
      return;
    }
    request({ kind: "upload", file });
  };

  const handlePaste = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const youtube = link.trim();
    if (!youtube) return;
    request({ kind: "youtube", youtube, pickedId: null });
  };

  const confirmReplace = async () => {
    if (!replacing) return;
    setIsConfirming(true);
    try {
      const outcome = await execute(replacing, { force: true });
      if (outcome !== "replace") setReplacing(null);
    } finally {
      setIsConfirming(false);
    }
  };

  const handleCancelUpload = () => {
    uploadRef.current?.abort();
    resetUpload();
  };

  const handleClose = () => {
    uploadRef.current?.abort();
    onClose();
  };

  const releaseLabel = (action: Action | null): string => {
    if (action?.kind === "upload")
      return t("replaceUpload", { name: action.file.name });
    if (action?.kind === "youtube")
      return t("replaceVideo", { video: action.youtube });
    return t("replaceSearch");
  };

  return (
    <>
      <Modal isOpen onClose={handleClose} className="max-w-[1000px] m-4">
        <div className="relative w-full p-4 overflow-y-auto bg-white no-scrollbar rounded-3xl dark:bg-gray-900 lg:p-11">
          <div className="px-2 pr-14">
            <h4 className="mb-6 text-2xl font-semibold text-gray-800 dark:text-white/90">
              {title}
            </h4>
          </div>
          <div className="px-2 space-y-6">
            {error && (
              <p role="alert" className={ERROR_CLASS}>
                {error}
              </p>
            )}
            <section className="space-y-3">
              <h5 className="font-semibold text-gray-800 dark:text-white/90">
                {t("candidatesHeading")}
              </h5>
              {candidates === null ? (
                <p className="text-gray-500 dark:text-gray-400">
                  {tCorr("loading")}
                </p>
              ) : candidates.length === 0 ? (
                <p className="text-gray-500 dark:text-gray-400">
                  {tCorr("empty")}
                </p>
              ) : (
                <div className="max-h-[50vh] overflow-auto">
                  <table className="w-full">
                    <thead className="border-b border-gray-200 dark:border-gray-800">
                      <tr>
                        <th className={`${TH_CLASS} w-28`}>
                          <span className="sr-only">
                            {tCorr("watchHeader")}
                          </span>
                        </th>
                        <th className={TH_CLASS}>{tCorr("titleHeader")}</th>
                        <th className={TH_CLASS}>{tCorr("channelHeader")}</th>
                        <th className={`${TH_CLASS} text-right`}>
                          {tCorr("durationHeader")}
                        </th>
                        <th className={TH_CLASS}>{tCorr("kindHeader")}</th>
                        <th className={`${TH_CLASS} text-right`}>
                          {tCorr("scoreHeader")}
                        </th>
                        <th className={`${TH_CLASS} w-px`}>
                          <span className="sr-only">{tCorr("pick")}</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                      {candidates.map((candidate) => (
                        <tr
                          key={candidate.videoId}
                          className={
                            candidate.selected
                              ? "bg-brand-50 dark:bg-brand-500/10"
                              : undefined
                          }
                        >
                          <td className="px-3 py-2">
                            {candidate.thumbnailUrl ? (
                              // biome-ignore lint/performance/noImgElement: YouTube thumbnails are third-party and not in next.config images.remotePatterns.
                              <img
                                src={candidate.thumbnailUrl}
                                alt=""
                                loading="lazy"
                                className="aspect-video w-24 rounded object-cover"
                              />
                            ) : (
                              <div className="aspect-video w-24 rounded bg-gray-100 dark:bg-gray-800" />
                            )}
                          </td>
                          <td className="px-3 py-2 text-gray-800 dark:text-white/90">
                            <span className="block">{candidate.title}</span>
                            <span className="mt-1 flex flex-wrap items-center gap-2">
                              {candidate.selected && (
                                <span className="rounded-full bg-brand-500/10 px-2 py-0.5 text-theme-sm text-brand-500">
                                  {tCorr("selected")}
                                </span>
                              )}
                              <a
                                href={candidate.watchUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-theme-sm text-brand-500 hover:text-brand-600 max-md:min-h-11"
                              >
                                <ExternalLink size={14} />
                                {tCorr("watch")}
                              </a>
                            </span>
                          </td>
                          <td className="px-3 py-2 text-gray-600 dark:text-gray-300">
                            {candidate.channel ?? "—"}
                          </td>
                          <td className="px-3 py-2 text-right text-gray-600 tabular-nums dark:text-gray-300">
                            {formatTrackDuration(candidate.durationMs)}
                          </td>
                          <td className="px-3 py-2 text-gray-600 dark:text-gray-300">
                            {tCorr(`kind.${candidate.kind}`)}
                          </td>
                          <td className="px-3 py-2 text-right">
                            <span className="block text-gray-800 tabular-nums dark:text-white/90">
                              {candidate.score.toFixed(2)}
                            </span>
                            <span
                              className={`block text-theme-sm ${
                                candidate.passed
                                  ? "text-success-600 dark:text-success-500"
                                  : "text-gray-500 dark:text-gray-400"
                              }`}
                            >
                              {candidate.passed
                                ? tCorr("passed")
                                : tCorr("notPassed")}
                            </span>
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap">
                            <button
                              type="button"
                              disabled={busy || candidate.selected}
                              onClick={() =>
                                request({
                                  kind: "youtube",
                                  youtube: candidate.videoId,
                                  pickedId: candidate.videoId,
                                })
                              }
                              className={PICK_CLASS}
                            >
                              {pending === `youtube:${candidate.videoId}`
                                ? tCorr("picking")
                                : tCorr("pick")}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <form onSubmit={handlePaste} className="space-y-2">
                <label
                  htmlFor={`music-track-youtube-${trackId}`}
                  className="block text-sm font-medium text-gray-700 dark:text-gray-400"
                >
                  {tCorr("pasteLabel")}
                </label>
                <div className="flex flex-col gap-3 sm:flex-row">
                  <input
                    id={`music-track-youtube-${trackId}`}
                    type="text"
                    value={link}
                    onChange={(event) => setLink(event.target.value)}
                    placeholder={tCorr("pastePlaceholder")}
                    autoComplete="off"
                    className={INPUT_CLASS}
                  />
                  <Button
                    size="sm"
                    type="submit"
                    disabled={busy || link.trim() === ""}
                    className="shrink-0 whitespace-nowrap sm:min-w-40"
                  >
                    {pending === "youtube:link"
                      ? tCorr("submitting")
                      : tCorr("submit")}
                  </Button>
                </div>
              </form>
            </section>
            {holdsUpload(status) && (
              <TrackUploadSection
                fileName={uploadName}
                percent={uploadPercent}
                disabled={busy}
                onFile={handleFile}
                onCancel={handleCancelUpload}
              />
            )}
            {canSearch(status) && (
              <section className="space-y-2">
                <h5 className="font-semibold text-gray-800 dark:text-white/90">
                  {t("searchHeading")}
                </h5>
                <p className="text-theme-sm text-gray-500 dark:text-gray-400">
                  {t("searchHelp")}
                </p>
                <Button
                  size="sm"
                  type="button"
                  disabled={busy}
                  onClick={() => request({ kind: "search" })}
                >
                  {pending === "search" ? t("searching") : t("searchButton")}
                </Button>
              </section>
            )}
          </div>
          <div className="flex items-center gap-3 px-2 mt-6 lg:justify-end">
            <Button
              size="sm"
              variant="outline"
              type="button"
              onClick={handleClose}
            >
              {t("close")}
            </Button>
          </div>
        </div>
      </Modal>
      <YoutubeNoticeModal
        isOpen={noticeAction !== null}
        onAccept={() => {
          if (noticeAction) void run(noticeAction);
        }}
        onClose={() => setNoticeAction(null)}
      />
      {replacing && (
        <ReplaceMusicSourceModal
          albumTitle={trackTitle}
          trackReplace={{ trackTitle }}
          releaseLabel={releaseLabel(replacing)}
          isPending={isConfirming}
          error={null}
          onConfirm={() => void confirmReplace()}
          onClose={() => setReplacing(null)}
        />
      )}
    </>
  );
}
