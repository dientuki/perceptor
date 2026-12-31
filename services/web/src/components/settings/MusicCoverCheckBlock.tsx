"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { startMusicCoverCheck } from "@/actions/music-cover-check";
import Label from "@/components/form/Label";
import Badge from "@/components/ui/badge/Badge";
import Button from "@/components/ui/button/Button";
import { useDateMonthFirst } from "@/context/DateFormatContext";
import { formatDateTime } from "@/lib/format";
import type { MusicCoverCheck } from "@/types/music";

interface MusicCoverCheckBlockProps {
  check: MusicCoverCheck | null;
}

const POLL_MS = 4000;
const ERROR_CLASS =
  "text-base text-error-500 bg-error-50 dark:bg-error-500/10 p-3 rounded-lg";
const NOTICE_CLASS =
  "text-base text-warning-600 bg-warning-50 dark:bg-warning-500/10 p-3 rounded-lg";
const RUNNING_KEY = "error.music.cover_check_running";

// Spec 182, REQ-7 REQ-8
export default function MusicCoverCheckBlock({
  check,
}: MusicCoverCheckBlockProps) {
  const t = useTranslations("settings.music.coverCheck");
  const tErrors = useTranslations("errors");
  const router = useRouter();
  const monthFirst = useDateMonthFirst();
  const [isPending, setIsPending] = useState(false);
  const [error, setError] = useState<{ text: string; key?: string } | null>(
    null,
  );
  const [mounted, setMounted] = useState(false);
  const inFlight = check?.status === "QUEUED" || check?.status === "RUNNING";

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

  const handleStart = async () => {
    setIsPending(true);
    setError(null);

    try {
      const result = await startMusicCoverCheck();
      if ("error" in result) {
        setError({ text: result.error, key: result.errorKey });
      }
      router.refresh();
    } catch (err) {
      console.error("Error al revisar las portadas:", err);
      setError({ text: tErrors("network.connectionFailed") });
    } finally {
      setIsPending(false);
    }
  };

  return (
    <div className="space-y-3">
      <Label>{t("label")}</Label>
      <p className="text-gray-700 dark:text-gray-300">{t("description")}</p>

      {check && (
        <div className="space-y-2 rounded-lg border border-gray-200 px-4 py-3 dark:border-gray-800">
          <div role="status" className="flex flex-wrap items-center gap-3">
            {check.status === "QUEUED" && (
              <Badge color="info">{t("queued")}</Badge>
            )}
            {check.status === "RUNNING" && (
              <Badge color="info">
                {t("running", {
                  processed: check.processed,
                  total: check.total,
                })}
              </Badge>
            )}
            {check.status === "COMPLETED" && (
              <Badge color="success">{t("completed")}</Badge>
            )}
          </div>
          <div className="text-gray-500 dark:text-gray-400">
            {t("startedAt", { date: stamp(check.startedAt) })}
          </div>
          {check.finishedAt && (
            <div className="text-gray-700 dark:text-gray-300">
              {t("finishedAt", { date: stamp(check.finishedAt) })}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Badge color="warning">
              {t("counts.missing", { count: check.missing })}
            </Badge>
            <Badge color="error">
              {t("counts.failed", { count: check.failed })}
            </Badge>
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
          onClick={handleStart}
        >
          {isPending ? t("starting") : t("start")}
        </Button>
      </div>
    </div>
  );
}
