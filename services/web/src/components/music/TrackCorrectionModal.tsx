"use client";

import { ExternalLink } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { type FormEvent, useEffect, useState } from "react";
import {
  getMusicTrackCandidatesAction,
  setMusicTrackYoutubeAction,
} from "@/actions/music";
import Button from "@/components/ui/button/Button";
import { Modal } from "@/components/ui/modal";
import { formatTrackDuration } from "@/lib/music-duration";
import type { MusicTrackCandidate } from "@/types/music";

type Props = {
  trackId: string;
  trackTitle: string;
  onClose: () => void;
};

const ERROR_CLASS =
  "text-base text-error-500 bg-error-50 dark:bg-error-500/10 p-3 rounded-lg";

const TH_CLASS =
  "px-3 py-2 text-left text-theme-sm font-medium text-gray-500 dark:text-gray-400";

const INPUT_CLASS =
  "h-11 w-full rounded-lg border border-gray-300 bg-transparent px-4 py-2.5 text-base text-gray-800 shadow-theme-xs placeholder:text-gray-400 focus:border-brand-300 focus:outline-hidden focus:ring-3 focus:ring-brand-500/10 dark:border-gray-700 dark:bg-gray-900 dark:text-white/90 dark:placeholder:text-white/30 dark:focus:border-brand-800";

const PICK_CLASS =
  "inline-flex items-center rounded-lg bg-white px-3 py-1.5 text-theme-sm font-medium text-gray-700 ring-1 ring-gray-300 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50 max-md:min-h-11 dark:bg-gray-800 dark:text-gray-300 dark:ring-gray-700 dark:hover:bg-white/[0.03]";

// Spec 126, REQ-6 AC-5 AC-6
export default function TrackCorrectionModal({
  trackId,
  trackTitle,
  onClose,
}: Props) {
  const t = useTranslations("music.correction");
  const tErrors = useTranslations("errors");
  const router = useRouter();
  const [candidates, setCandidates] = useState<MusicTrackCandidate[] | null>(
    null,
  );
  const [link, setLink] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pendingVideoId, setPendingVideoId] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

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

  const busy = isSubmitting || pendingVideoId !== null;

  const submit = async (youtube: string): Promise<boolean> => {
    setError(null);
    try {
      const result = await setMusicTrackYoutubeAction(trackId, youtube);
      if ("error" in result) {
        setError(result.error || t("errorDefault"));
        return false;
      }
      onClose();
      router.refresh();
      return true;
    } catch (err) {
      console.error("Track correction failed:", err);
      setError(t("errorDefault"));
      return false;
    }
  };

  const handlePick = async (videoId: string) => {
    setPendingVideoId(videoId);
    try {
      await submit(videoId);
    } finally {
      setPendingVideoId(null);
    }
  };

  const handlePaste = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const youtube = link.trim();
    if (!youtube) return;
    setIsSubmitting(true);
    try {
      await submit(youtube);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal isOpen onClose={onClose} className="max-w-[1000px] m-4">
      <div className="relative w-full p-4 overflow-y-auto bg-white no-scrollbar rounded-3xl dark:bg-gray-900 lg:p-11">
        <div className="px-2 pr-14">
          <h4 className="mb-2 text-2xl font-semibold text-gray-800 dark:text-white/90">
            {t("title")}
          </h4>
          <p className="mb-6 text-gray-600 dark:text-gray-300">
            {t("subtitle", { track: trackTitle })}
          </p>
        </div>
        <div className="px-2 space-y-5">
          {error && (
            <p role="alert" className={ERROR_CLASS}>
              {error}
            </p>
          )}
          {candidates === null ? (
            <p className="text-gray-500 dark:text-gray-400">{t("loading")}</p>
          ) : candidates.length === 0 ? (
            <p className="text-gray-500 dark:text-gray-400">{t("empty")}</p>
          ) : (
            <div className="max-h-[50vh] overflow-auto">
              <table className="w-full">
                <thead className="border-b border-gray-200 dark:border-gray-800">
                  <tr>
                    <th className={`${TH_CLASS} w-28`}>
                      <span className="sr-only">{t("watchHeader")}</span>
                    </th>
                    <th className={TH_CLASS}>{t("titleHeader")}</th>
                    <th className={TH_CLASS}>{t("channelHeader")}</th>
                    <th className={`${TH_CLASS} text-right`}>
                      {t("durationHeader")}
                    </th>
                    <th className={TH_CLASS}>{t("kindHeader")}</th>
                    <th className={`${TH_CLASS} text-right`}>
                      {t("scoreHeader")}
                    </th>
                    <th className={`${TH_CLASS} w-px`}>
                      <span className="sr-only">{t("pick")}</span>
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
                              {t("selected")}
                            </span>
                          )}
                          <a
                            href={candidate.watchUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-theme-sm text-brand-500 hover:text-brand-600 max-md:min-h-11"
                          >
                            <ExternalLink size={14} />
                            {t("watch")}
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
                        {t(`kind.${candidate.kind}`)}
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
                          {candidate.passed ? t("passed") : t("notPassed")}
                        </span>
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <button
                          type="button"
                          disabled={busy || candidate.selected}
                          onClick={() => void handlePick(candidate.videoId)}
                          className={PICK_CLASS}
                        >
                          {pendingVideoId === candidate.videoId
                            ? t("picking")
                            : t("pick")}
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
              {t("pasteLabel")}
            </label>
            <div className="flex flex-col gap-3 sm:flex-row">
              <input
                id={`music-track-youtube-${trackId}`}
                type="text"
                value={link}
                onChange={(event) => setLink(event.target.value)}
                placeholder={t("pastePlaceholder")}
                autoComplete="off"
                className={INPUT_CLASS}
              />
              <Button
                size="sm"
                type="submit"
                disabled={busy || link.trim() === ""}
              >
                {isSubmitting ? t("submitting") : t("submit")}
              </Button>
            </div>
          </form>
        </div>
        <div className="flex items-center gap-3 px-2 mt-6 lg:justify-end">
          <Button size="sm" variant="outline" type="button" onClick={onClose}>
            {t("cancel")}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
