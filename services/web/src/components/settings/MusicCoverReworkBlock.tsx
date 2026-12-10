"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { startMusicCoverRework } from "@/actions/music-cover-rework";
import Label from "@/components/form/Label";
import Badge from "@/components/ui/badge/Badge";
import Button from "@/components/ui/button/Button";
import { Modal } from "@/components/ui/modal";
import { useDateMonthFirst } from "@/context/DateFormatContext";
import { useModal } from "@/hooks/useModal";
import { formatDateTime } from "@/lib/format";
import type { MusicCoverRework } from "@/types/music";

interface MusicCoverReworkBlockProps {
  rework: MusicCoverRework | null;
}

const POLL_MS = 4000;
const ERROR_CLASS =
  "text-base text-error-500 bg-error-50 dark:bg-error-500/10 p-3 rounded-lg";
const NOTICE_CLASS =
  "text-base text-warning-600 bg-warning-50 dark:bg-warning-500/10 p-3 rounded-lg";
const RUNNING_KEY = "error.music.cover_rework_running";

// Spec 153, REQ-5 REQ-10 REQ-11
export default function MusicCoverReworkBlock({
  rework,
}: MusicCoverReworkBlockProps) {
  const t = useTranslations("settings.music.coverRework");
  const tErrors = useTranslations("errors");
  const router = useRouter();
  const monthFirst = useDateMonthFirst();
  const { isOpen, openModal, closeModal } = useModal();
  const [isPending, setIsPending] = useState(false);
  const [error, setError] = useState<{ text: string; key?: string } | null>(
    null,
  );
  const [mounted, setMounted] = useState(false);
  const inFlight = rework?.status === "QUEUED" || rework?.status === "RUNNING";

  const [lastInFlight, setLastInFlight] = useState(inFlight);
  if (inFlight !== lastInFlight) {
    setLastInFlight(inFlight);
    if (!inFlight) setError(null);
  }

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!inFlight) return;
    const timer = setInterval(() => router.refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [inFlight, router]);

  const stamp = (iso: string) =>
    mounted ? formatDateTime(iso, monthFirst) : "";

  const handleConfirm = async () => {
    setIsPending(true);
    setError(null);

    try {
      const result = await startMusicCoverRework();
      if ("error" in result) {
        setError({ text: result.error, key: result.errorKey });
      }
      router.refresh();
    } catch (err) {
      console.error("Error al rehacer las portadas:", err);
      setError({ text: tErrors("network.connectionFailed") });
    } finally {
      closeModal();
      setIsPending(false);
    }
  };

  const counts = rework
    ? ([
        ["reworked", rework.reworked, "success"],
        ["skippedAdopted", rework.skippedAdopted, "light"],
        ["albumsSkippedBusy", rework.albumsSkippedBusy, "warning"],
        ["missing", rework.missing, "warning"],
        ["noCover", rework.noCover, "warning"],
        ["failed", rework.failed, "error"],
      ] as const)
    : [];

  return (
    <div className="space-y-3">
      <Label>{t("label")}</Label>
      <p className="text-gray-700 dark:text-gray-300">{t("description")}</p>

      {rework && (
        <div className="space-y-2 rounded-lg border border-gray-200 px-4 py-3 dark:border-gray-800">
          <div role="status" className="flex flex-wrap items-center gap-3">
            {rework.status === "QUEUED" && (
              <Badge color="info">{t("queued")}</Badge>
            )}
            {rework.status === "RUNNING" && (
              <Badge color="info">
                {t("running", {
                  processed: rework.albumsProcessed,
                  total: rework.albumsTotal,
                })}
              </Badge>
            )}
            {rework.status === "COMPLETED" && (
              <Badge color="success">{t("completed")}</Badge>
            )}
          </div>
          <div className="text-gray-500 dark:text-gray-400">
            {t("startedAt", { date: stamp(rework.startedAt) })}
          </div>
          {rework.finishedAt && (
            <div className="text-gray-700 dark:text-gray-300">
              {t("finishedAt", { date: stamp(rework.finishedAt) })}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {counts.map(([key, value, color]) => (
              <Badge key={key} color={color}>
                {t(`counts.${key}`, { count: value })}
              </Badge>
            ))}
          </div>
        </div>
      )}

      {error && (
        <p
          role="alert"
          className={error.key === RUNNING_KEY ? NOTICE_CLASS : ERROR_CLASS}
        >
          {error.text}
        </p>
      )}

      <div>
        <Button
          size="sm"
          variant="outline"
          disabled={inFlight || isPending}
          onClick={() => {
            setError(null);
            openModal();
          }}
        >
          {t("start")}
        </Button>
      </div>

      <Modal isOpen={isOpen} onClose={closeModal} className="max-w-[500px] m-4">
        <div className="relative w-full p-4 overflow-y-auto bg-white no-scrollbar rounded-3xl dark:bg-gray-900 lg:p-11">
          <div className="px-2 pr-14">
            <h4 className="mb-6 text-2xl font-semibold text-gray-800 dark:text-white/90">
              {t("confirmTitle")}
            </h4>
          </div>
          <div className="space-y-3 px-2 text-gray-600 dark:text-gray-300">
            <p>{t("confirmScope")}</p>
            <p>{t("confirmSettings")}</p>
            <p>{t("confirmWarning")}</p>
          </div>
          <div className="flex items-center gap-3 px-2 mt-6 lg:justify-end">
            <Button size="sm" variant="outline" onClick={closeModal}>
              {t("cancel")}
            </Button>
            <Button size="sm" disabled={isPending} onClick={handleConfirm}>
              {isPending ? t("starting") : t("confirm")}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
