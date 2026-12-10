"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import Badge from "@/components/ui/badge/Badge";
import { useDateMonthFirst } from "@/context/DateFormatContext";
import { formatDateTime } from "@/lib/format";
import { translateErrorKey } from "@/lib/graphql-error";
import type { MusicAlbumClean } from "@/types/music";

type Props = {
  clean: MusicAlbumClean;
};

const POLL_MS = 4000;
const REMOVAL_POLLS = 15;

// Spec 146, REQ-9 REQ-11
export default function AlbumCleanStatus({ clean }: Props) {
  const t = useTranslations("music.clean.status");
  const tErrors = useTranslations("errors");
  const router = useRouter();
  const monthFirst = useDateMonthFirst();
  const [mounted, setMounted] = useState(false);
  const [finishPolls, setFinishPolls] = useState(0);
  const inFlight = clean.status === "QUEUED" || clean.status === "RUNNING";
  // Spec 146, REQ-11
  const removalDue =
    !inFlight && clean.removeAfter && !clean.removed && clean.failed === 0;
  const removing = removalDue && finishPolls < REMOVAL_POLLS;
  // Spec 151, REQ-3 REQ-7 NFR-3
  const switchDue =
    !inFlight && clean.switchAfter && !clean.switched && clean.failed === 0;
  const switching = switchDue && finishPolls < REMOVAL_POLLS;
  const awaitingFinish = removing || switching;

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!inFlight && !awaitingFinish) return;
    const timer = setInterval(() => {
      if (awaitingFinish) setFinishPolls((polls) => polls + 1);
      router.refresh();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [inFlight, awaitingFinish, router]);

  const counts = [
    ["deleted", clean.deleted, "success"],
    ["skippedAdopted", clean.skippedAdopted, "light"],
    ["missing", clean.missing, "warning"],
    ["failed", clean.failed, "error"],
  ] as const;

  return (
    <section className="space-y-2 rounded-lg border border-gray-200 px-4 py-3 dark:border-gray-800">
      <h2 className="font-medium text-gray-800 dark:text-white/90">
        {t("title")}
      </h2>
      {inFlight ? (
        <div role="status" className="flex flex-wrap items-center gap-3">
          <Badge color="info">
            {t(clean.status === "QUEUED" ? "queued" : "running")}
          </Badge>
          <span className="text-gray-700 tabular-nums dark:text-gray-300">
            {t("progress", {
              processed: clean.processed,
              total: clean.total,
            })}
          </span>
          {clean.switchAfter && (
            <p className="w-full text-gray-500 dark:text-gray-400">
              {t("switchPending")}
            </p>
          )}
        </div>
      ) : (
        <>
          {clean.finishedAt && mounted && (
            <p className="text-gray-700 dark:text-gray-300">
              {t("finishedAt", {
                date: formatDateTime(clean.finishedAt, monthFirst),
              })}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {counts.map(([key, value, color]) => (
              <Badge key={key} color={color}>
                {t(`counts.${key}`, { count: value })}
              </Badge>
            ))}
          </div>
          {removalDue && (
            <p
              role="status"
              className={removing ? "text-gray-500" : "text-error-500"}
            >
              {t(removing ? "removing" : "removalFailed")}
            </p>
          )}
          {clean.removeAfter && !clean.removed && clean.failed > 0 && (
            <p className="text-error-500">{t("removalFailedFiles")}</p>
          )}
          {switchDue && (
            <p
              role="status"
              className={switching ? "text-gray-500" : "text-error-500"}
            >
              {switching ? t("switching") : tErrors("music.edition_locked")}
            </p>
          )}
          {clean.switchAfter && !clean.switched && clean.failed > 0 && (
            <p className="text-error-500">{t("switchFailedFiles")}</p>
          )}
          {clean.failures.length > 0 && (
            <div className="space-y-1">
              <p className="font-medium text-gray-800 dark:text-white/90">
                {t("failuresTitle")}
              </p>
              <ul className="space-y-1">
                {clean.failures.map((failure) => (
                  <li
                    key={failure.trackId}
                    className="break-words text-gray-700 dark:text-gray-300"
                  >
                    {`${failure.discNumber}-${failure.position} ${failure.title} — `}
                    {translateErrorKey(
                      tErrors,
                      failure.reasonKey,
                      undefined,
                      t("failureGeneric"),
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </section>
  );
}
