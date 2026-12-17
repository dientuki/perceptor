"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import Badge from "@/components/ui/badge/Badge";
import { useDateMonthFirst } from "@/context/DateFormatContext";
import { formatDateTime } from "@/lib/format";
import { translateErrorKey } from "@/lib/graphql-error";
import type { MusicAlbumRetag } from "@/types/music";

type Props = {
  retag: MusicAlbumRetag;
};

const POLL_MS = 4000;

// Spec 144, REQ-9
export default function AlbumRetagStatus({ retag }: Props) {
  const t = useTranslations("music.retag.status");
  const tMove = useTranslations("music.retag");
  const tErrors = useTranslations("errors");
  const router = useRouter();
  const monthFirst = useDateMonthFirst();
  const [mounted, setMounted] = useState(false);
  const inFlight = retag.status === "QUEUED" || retag.status === "RUNNING";

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!inFlight) return;
    const timer = setInterval(() => router.refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [inFlight, router]);

  // Spec 153, REQ-8
  const { coverOnly } = retag;
  const counts = [
    ["retagged", retag.retagged, "success"],
    ["skippedAdopted", retag.skippedAdopted, "light"],
    ["missing", retag.missing, "warning"],
    ...(coverOnly
      ? ([["noCover", retag.noCover, "warning"]] as const)
      : ([] as const)),
    ["failed", retag.failed, "error"],
  ] as const;

  const { rename } = retag;
  const showCounters = !(rename && retag.total === 0);
  // Spec 171, REQ-8
  const isMove = rename?.kind === "COMPILATION";
  const moveFailure =
    rename?.reasonKey === "error.music.rename_refused"
      ? tMove("moveRefused")
      : rename?.reasonKey === "error.music.rename_failed"
        ? tMove("moveFailed")
        : null;

  return (
    <section className="space-y-2 rounded-lg border border-gray-200 px-4 py-3 dark:border-gray-800">
      <h2 className="font-medium text-gray-800 dark:text-white/90">
        {t(coverOnly ? "coverTitle" : "title")}
      </h2>
      {rename && (
        <div className="space-y-1">
          {isMove ? (
            <p className="break-words text-gray-700 dark:text-gray-300">
              {tMove("moveTo", {
                destination: tMove(
                  rename.toCompilation ? "moveToCompilations" : "moveToArtist",
                ),
              })}
            </p>
          ) : (
            <p className="break-words text-gray-700 dark:text-gray-300">
              {t("renameArrow", { from: rename.fromTitle, to: rename.toTitle })}
            </p>
          )}
          {rename.outcome === null && (
            <p className="text-gray-700 dark:text-gray-300">
              {isMove ? tMove("movePending") : t("renaming")}
            </p>
          )}
          {rename.outcome === "FAILED" && (
            <p role="alert" className="text-error-500">
              {(isMove && moveFailure) ||
                translateErrorKey(
                  tErrors,
                  rename.reasonKey ?? undefined,
                  undefined,
                  isMove ? tMove("moveFailed") : t("failureGeneric"),
                )}
            </p>
          )}
        </div>
      )}
      {inFlight ? (
        <div role="status" className="flex flex-wrap items-center gap-3">
          <Badge color="info">
            {t(
              retag.status === "QUEUED"
                ? "queued"
                : coverOnly
                  ? "coverRunning"
                  : "running",
            )}
          </Badge>
          {showCounters && (
            <span className="text-gray-700 tabular-nums dark:text-gray-300">
              {t("progress", {
                processed: retag.processed,
                total: retag.total,
              })}
            </span>
          )}
        </div>
      ) : (
        <>
          {retag.finishedAt && mounted && (
            <p className="text-gray-700 dark:text-gray-300">
              {t("finishedAt", {
                date: formatDateTime(retag.finishedAt, monthFirst),
              })}
            </p>
          )}
          {showCounters && (
            <div className="flex flex-wrap items-center gap-2">
              {counts.map(([key, value, color]) => (
                <Badge key={key} color={color}>
                  {t(`counts.${key}`, { count: value })}
                </Badge>
              ))}
            </div>
          )}
          {coverOnly && retag.noCover > 0 && (
            <p className="text-gray-700 dark:text-gray-300">
              {t("noCoverNote")}
            </p>
          )}
          {retag.failures.length > 0 && (
            <div className="space-y-1">
              <p className="font-medium text-gray-800 dark:text-white/90">
                {t("failuresTitle")}
              </p>
              <ul className="space-y-1">
                {retag.failures.map((failure) => (
                  <li
                    key={failure.trackId}
                    className="break-words text-gray-700 dark:text-gray-300"
                  >
                    {`${failure.discNumber}-${failure.position} ${failure.title} — `}
                    {translateErrorKey(
                      tErrors,
                      failure.reasonKey,
                      undefined,
                      t(coverOnly ? "coverFailureGeneric" : "failureGeneric"),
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
